#!/usr/bin/env node
// Screenshot HTML mockups with a headless Chromium browser (Chrome, Edge,
// Chromium) over the DevTools protocol, then lay the shots out on a contact
// sheet and screenshot that too. No npm dependencies: needs Node 22+ (global
// WebSocket) and an installed Chromium-family browser.
//
//   node shoot.mjs <dir>                 shoot everything in <dir>/sheet.json
//   node shoot.mjs <dir> --only 1D.3     re-shoot one panel, then rebuild sheet
//   node shoot.mjs <dir> --no-sheet      panels only
//   node shoot.mjs --page <file.html> --out x.png [--width 1440 --height 900 --scale 2 --full]
//   node shoot.mjs --stop                close the kept-alive browser now
//
// Speed: starting a browser is the slow part (10-20 s on Windows), so the first
// run starts a hidden "warm" browser and later runs reuse it. It closes itself
// after $MOCKUP_KEEPALIVE minutes unused (default 15; 0 = start and close a
// browser on every run). Panels are shot in parallel.
//
// Browser: $MOCKUP_BROWSER, else the usual Chrome/Edge/Chromium install paths.

import { spawn } from 'node:child_process';
import {
  existsSync, mkdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync, statSync, utimesSync, openSync, closeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : dflt;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const KEEPALIVE_MIN = Number(process.env.MOCKUP_KEEPALIVE ?? 15);
const STATE_DIR = path.join(tmpdir(), 'mockup-sheet');
const STATE = path.join(STATE_DIR, 'browser.json'); // { ws, pid }; mtime = last use
const LOCK = path.join(STATE_DIR, 'starting.lock');
const PARALLEL = Number(process.env.MOCKUP_PARALLEL || 8);

function findBrowser() {
  if (process.env.MOCKUP_BROWSER) return process.env.MOCKUP_BROWSER;
  const L = process.env.LOCALAPPDATA || '';
  const candidates = {
    win32: [
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
      `${L}/Google/Chrome/Application/chrome.exe`,
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
      'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
      `${L}/Chromium/Application/chrome.exe`,
    ],
    darwin: [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    ],
    linux: [
      '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium',
      '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/microsoft-edge',
    ],
  }[process.platform] || [];
  const hit = candidates.find((p) => existsSync(p));
  if (!hit) throw new Error('No Chromium-family browser found. Set MOCKUP_BROWSER to its executable.');
  return hit;
}

// Start a headless browser; resolves once its DevTools endpoint is up.
async function startBrowser() {
  const profile = mkdtempSync(path.join(tmpdir(), 'mockup-sheet-profile-'));
  const proc = spawn(findBrowser(), [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
    '--disable-gpu', '--allow-file-access-from-files', '--force-color-profile=srgb',
    '--disable-extensions', '--disable-component-update', '--disable-background-networking',
    '--disable-sync', '--disable-default-apps',
    // panels render in parallel tabs; don't let background tabs stall
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    'about:blank',
  ], { stdio: 'ignore', windowsHide: true });
  let exited = false;
  proc.on('exit', () => { exited = true; });
  // The browser writes "<port>\n<path>" here once DevTools is listening.
  const portFile = path.join(profile, 'DevToolsActivePort');
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    if (exited) throw new Error('Browser exited during startup.');
    if (existsSync(portFile)) {
      const [port, wsPath] = readFileSync(portFile, 'utf8').trim().split(/\r?\n/);
      if (port && wsPath) return { proc, profile, ws: `ws://127.0.0.1:${port}${wsPath}` };
    }
    await sleep(100);
  }
  proc.kill();
  throw new Error('Browser did not start within 60 s.');
}

function cleanupProfile(profile) {
  for (let i = 0; i < 10; i++) {
    try { rmSync(profile, { recursive: true, force: true }); return; } catch { /* files still locked */ }
  }
}

// Background process that owns the warm browser and closes it when idle.
async function keeper() {
  mkdirSync(STATE_DIR, { recursive: true });
  let b;
  try { b = await startBrowser(); } finally { rmSync(LOCK, { force: true }); }
  writeFileSync(STATE, JSON.stringify({ ws: b.ws, pid: b.proc.pid }));
  const done = () => {
    try { if (JSON.parse(readFileSync(STATE, 'utf8')).pid === b.proc.pid) rmSync(STATE, { force: true }); } catch {}
  };
  b.proc.on('exit', () => { done(); setTimeout(() => { cleanupProfile(b.profile); process.exit(0); }, 1000); });
  for (;;) {
    await sleep(15000);
    let last = 0;
    try { last = statSync(STATE).mtimeMs; } catch {}
    if (Date.now() - last > KEEPALIVE_MIN * 60000) { done(); b.proc.kill(); }
  }
}

class Cdp {
  constructor() { this.id = 0; this.pending = new Map(); this.listeners = []; }
  connect(url, ms = 5000) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { try { this.ws.close(); } catch {} reject(new Error('CDP connect timeout')); }, ms);
      this.ws = new WebSocket(url);
      this.ws.onopen = () => { clearTimeout(t); resolve(); };
      this.ws.onerror = () => { clearTimeout(t); reject(new Error('CDP socket error')); };
      this.ws.onclose = () => { for (const { rej } of this.pending.values()) rej(new Error('Browser connection closed')); this.pending.clear(); };
      this.ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id && this.pending.has(msg.id)) {
          const { res, rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          msg.error ? rej(new Error(msg.error.message)) : res(msg.result);
        } else if (msg.method) {
          for (const l of this.listeners) l(msg);
        }
      };
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise((res, rej) => this.pending.set(id, { res, rej }));
  }
  waitFor(method, sessionId, ms = 30000) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { done(); reject(new Error(`Timed out waiting for ${method}`)); }, ms);
      const l = (m) => { if (m.method === method && m.sessionId === sessionId) { done(); resolve(m.params); } };
      const done = () => { clearTimeout(t); this.listeners = this.listeners.filter((x) => x !== l); };
      this.listeners.push(l);
    });
  }
  async shoot(url, out, { width = 1440, height = 900, scale = 1, full = false, delay = 150 } = {}) {
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank', newWindow: true });
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    const s = (m, p) => this.send(m, p, sessionId);
    const problems = [];
    const onEvt = (m) => {
      if (m.sessionId !== sessionId) return;
      if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params.exceptionDetails;
        problems.push(`JS error: ${d.exception?.description || d.text}`);
      } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
        problems.push(`console.error: ${m.params.args.map((a) => a.value ?? a.description).join(' ')}`);
      } else if (m.method === 'Network.loadingFailed' && !m.params.canceled) {
        problems.push(`Failed to load resource: ${m.params.errorText}`);
      }
    };
    this.listeners.push(onEvt);
    try {
      await Promise.all([s('Page.enable'), s('Runtime.enable'), s('Network.enable'),
        s('Emulation.setFocusEmulationEnabled', { enabled: true }),
        s('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false })]);
      const loaded = this.waitFor('Page.loadEventFired', sessionId);
      const nav = await s('Page.navigate', { url });
      if (nav.errorText) throw new Error(`Cannot open ${url}: ${nav.errorText}`);
      await loaded;
      await s('Runtime.evaluate', {
        expression: 'document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))',
        awaitPromise: true,
      });
      if (delay) await sleep(delay);
      let h = height;
      if (full) {
        const r = await s('Runtime.evaluate', {
          expression: 'Math.ceil(Math.max(document.documentElement.scrollHeight, document.body.scrollHeight))',
          returnByValue: true,
        });
        h = r.result.value;
        await s('Emulation.setDeviceMetricsOverride', { width, height: h, deviceScaleFactor: scale, mobile: false });
        await sleep(100);
      }
      const { data } = await s('Page.captureScreenshot', {
        format: 'png', clip: { x: 0, y: 0, width, height: h, scale: 1 }, captureBeyondViewport: true,
      });
      mkdirSync(path.dirname(out), { recursive: true });
      writeFileSync(out, Buffer.from(data, 'base64'));
      return { problems, size: `${width * scale}x${h * scale}` };
    } finally {
      this.listeners = this.listeners.filter((x) => x !== onEvt);
      await this.send('Target.closeTarget', { targetId }).catch(() => {});
    }
  }
}

// Connect to the warm browser, starting one if needed. Returns { cdp, release }.
async function getBrowser() {
  if (KEEPALIVE_MIN <= 0) {
    const b = await startBrowser();
    const cdp = new Cdp();
    await cdp.connect(b.ws);
    return {
      cdp,
      release: async () => {
        try { await cdp.send('Browser.close'); } catch {}
        await new Promise((r) => { if (b.proc.exitCode !== null) r(); else { b.proc.on('exit', r); setTimeout(r, 3000); } });
        cleanupProfile(b.profile);
      },
    };
  }
  mkdirSync(STATE_DIR, { recursive: true });
  const deadline = Date.now() + 75000;
  let spawned = false;
  while (Date.now() < deadline) {
    if (existsSync(STATE)) {
      try {
        const { ws } = JSON.parse(readFileSync(STATE, 'utf8'));
        const cdp = new Cdp();
        await cdp.connect(ws, 3000);
        const touch = () => { try { const n = new Date(); utimesSync(STATE, n, n); } catch {} };
        touch();
        return { cdp, release: async () => { touch(); cdp.ws.close(); } };
      } catch {
        // stale state from a browser that died; only drop it if nobody is starting one
        if (!existsSync(LOCK)) rmSync(STATE, { force: true });
      }
    }
    if (!spawned) {
      // Exactly one process starts the keeper; a lock older than 90 s is stale.
      try { if (Date.now() - statSync(LOCK).mtimeMs > 90000) rmSync(LOCK, { force: true }); } catch {}
      try {
        closeSync(openSync(LOCK, 'wx'));
        spawn(process.execPath, [fileURLToPath(import.meta.url), '--keeper'], {
          detached: true, stdio: 'ignore', windowsHide: true,
        }).unref();
        spawned = true;
      } catch { /* someone else is starting it */ }
    }
    await sleep(150);
  }
  throw new Error('Could not start or reach the browser (try MOCKUP_KEEPALIVE=0 to see why).');
}

async function stop() {
  if (!existsSync(STATE)) { console.log('No warm browser running.'); return; }
  try {
    const { ws } = JSON.parse(readFileSync(STATE, 'utf8'));
    const cdp = new Cdp();
    await cdp.connect(ws, 3000);
    cdp.send('Browser.close').catch(() => {});
    await sleep(300);
    console.log('Closed the warm browser.');
  } catch { console.log('Warm browser was not reachable; cleared its state.'); }
  rmSync(STATE, { force: true });
}

// "app.html?v=rail#x" -> file URL with the query/hash kept
function fileUrl(base, ref) {
  const m = ref.match(/^([^?#]*)(.*)$/);
  const abs = path.resolve(base, m[1]);
  if (!existsSync(abs)) throw new Error(`Missing mockup file: ${abs}`);
  return pathToFileURL(abs).href + m[2];
}

const slug = (s) => String(s).replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'panel';
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function sheetHtml(cfg, items) {
  const light = cfg.theme === 'light';
  const c = light
    ? { bg: '#f6f7f9', fg: '#16181d', sub: '#5c6370', frame: '#d5d9e0' }
    : { bg: '#1b1c1f', fg: '#eceef2', sub: '#9aa0aa', frame: '#34363c' };
  const cols = cfg.columns || 3;
  const v = Date.now(); // bust image cache: the warm browser outlives a run
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(cfg.title)}</title><style>
*{box-sizing:border-box;margin:0}
body{background:${c.bg};color:${c.fg};font:15px/1.5 "Segoe UI",system-ui,-apple-system,"Helvetica Neue",Arial,sans-serif;padding:44px 48px 56px}
h1{font-size:30px;font-weight:700;letter-spacing:-.01em;margin-bottom:6px}
.sub{color:${c.sub};font-size:15px;max-width:1700px;margin-bottom:34px}
.grid{display:grid;grid-template-columns:repeat(${cols},1fr);column-gap:28px;row-gap:38px}
.cell h2{font-size:20px;font-weight:500;margin-bottom:10px}
.cell img{display:block;width:100%;height:auto;border-radius:6px;outline:1px solid ${c.frame};outline-offset:-1px;box-shadow:0 2px 10px rgba(0,0,0,${light ? '.08' : '.35'})}
.cell p{color:${c.sub};margin-top:12px;font-size:15px}
</style></head><body>
<h1>${esc(cfg.title)}</h1>
${cfg.subtitle ? `<div class="sub">${esc(cfg.subtitle)}</div>` : ''}
<div class="grid">
${items.map((it) => `<div class="cell"><h2>${esc(it.label)}</h2><img src="shots/${esc(it.png)}?${v}" alt="${esc(it.label)}">${it.caption ? `<p>${esc(it.caption)}</p>` : ''}</div>`).join('\n')}
</div></body></html>`;
}

async function pool(list, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (i < list.length) { const k = i++; await fn(list[k], k); }
  }));
}

async function main() {
  if (flag('--keeper')) return keeper();
  if (flag('--stop')) return stop();

  // Validate inputs before paying for a browser.
  let job;
  if (opt('--page')) {
    const page = opt('--page');
    job = {
      page: fileUrl(process.cwd(), page),
      out: path.resolve(opt('--out', page.replace(/\.html?(\?.*)?$/i, '') + '.png')),
      o: { width: +opt('--width', 1440), height: +opt('--height', 900), scale: +opt('--scale', 1), full: flag('--full') },
    };
  } else {
    const dir = path.resolve(args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--only') || '.');
    const cfgPath = path.join(dir, 'sheet.json');
    if (!existsSync(cfgPath)) throw new Error(`No sheet.json in ${dir}`);
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
    const vp = { width: 1440, height: 900, ...(cfg.viewport || {}) };
    const only = opt('--only');
    const items = cfg.items.map((it) => ({ ...it, png: slug(it.shot || it.label) + '.png' }));
    if (only && !items.some((it) => it.label === only)) throw new Error(`No item labelled ${only}`);
    const todo = items.filter((it) => !only || it.label === only).map((it) => {
      const v = { ...vp, ...(it.viewport || {}) };
      return { it, url: fileUrl(dir, it.file), out: path.join(dir, 'shots', it.png), o: { ...v, scale: v.scale ?? 1 } };
    });
    job = { dir, cfg, items, todo };
  }

  const t0 = Date.now();
  const { cdp, release } = await getBrowser();
  const tReady = Date.now();
  let failed = false;
  try {
    if (job.page) {
      const r = await cdp.shoot(job.page, job.out, job.o);
      console.log(`${job.out} (${r.size})`);
      r.problems.forEach((p) => console.log(`  ! ${p}`));
      if (r.problems.length) failed = true;
    } else {
      const lines = [];
      await pool(job.todo, PARALLEL, async (t, k) => {
        const r = await cdp.shoot(t.url, t.out, t.o);
        lines[k] = [`${t.it.label.padEnd(10)} ${t.out} (${r.size})`, ...r.problems.map((p) => `  ! ${p}`)];
        if (r.problems.length) failed = true;
      });
      lines.flat().forEach((l) => console.log(l));
      if (!flag('--no-sheet')) {
        writeFileSync(path.join(job.dir, 'sheet.html'), sheetHtml(job.cfg, job.items));
        const out = path.join(job.dir, job.cfg.output || 'sheet.png');
        const r = await cdp.shoot(pathToFileURL(path.join(job.dir, 'sheet.html')).href, out, {
          width: job.cfg.sheetWidth || 2000, height: 200, scale: job.cfg.sheetScale || 1, full: true, delay: 300,
        });
        console.log(`SHEET      ${out} (${r.size})`);
      }
    }
  } finally {
    await release();
  }
  const secs = (ms) => (ms / 1000).toFixed(1);
  console.log(`done in ${secs(Date.now() - t0)} s (browser ${tReady - t0 > 1500 ? `start ${secs(tReady - t0)} s` : 'warm'})`);
  if (failed) { console.log('\nSome panels reported errors (marked !). Fix them and re-shoot.'); process.exitCode = 2; }
}

main().catch((e) => { console.error(e.message || e); process.exit(1); });
