#!/usr/bin/env node
// Load every Export file that site-check.mjs wrote into the tool or parser it is for.
//
//   node export-check.mjs <site-check out-dir> --tools <dir with node_modules>
//
// <dir> needs (install into a scratch folder, not globally):
//   npm i --prefix <dir> kaitai-struct-compiler kaitai-struct js-yaml \
//         @apidevtools/swagger-parser @asyncapi/parser mermaid
//
// Checks, for each file in <out>/code/export/:
//   *.ksy     compiled with the Kaitai compiler (JavaScript target); a struct with a sample in
//             <out>/code/samples/ is parsed and every scalar compared with the documented value
//   *.hexpat  run by ImHex's CLI (imhex --pl format) on the sample, same comparison. ImHex
//             exits 0 even when a pattern fails, so failure = no output file. Set IMHEX to the
//             executable if it isn't on PATH or in the default install folder.
//   *.yaml    OpenAPI (swagger-parser validate) or AsyncAPI (@asyncapi/parser, errors only)
//   *.sh      bash -n
//   *.mmd     written into <out>/mermaid-check.html, which renders each diagram with mermaid;
//             load it with mockup-sheet's shoot.mjs --page (exit 2 = a diagram failed)
//   *.bt      not checked: 010 Editor has no free CLI. Reported as unchecked.
// A documented field that the parse does not have is a failure. Nested records are not compared
// here (each has its own page and sample) and are named in the output.
// Exit 1 if anything failed, or if there was nothing to check.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { loader, kaitai } from './kaitai.mjs';

const args = process.argv.slice(2);
const ti = args.indexOf('--tools'), tools = ti < 0 ? null : args.splice(ti, 2)[1];
const out = args[0];
const die = m => { console.error('export-check: ' + m); process.exit(1); };
if (!out || !tools) die('usage: node export-check.mjs <site-check out-dir> --tools <dir>');
const E = path.join(out, 'code', 'export'), SAMPLES = path.join(out, 'code', 'samples');
if (!fs.existsSync(E)) die(`${E} does not exist; run site-check.mjs first`);
const need = loader(tools, die);
const files = fs.readdirSync(E).sort();
if (!files.length) die(`${E} is empty`);
let failed = 0, passed = 0, unchecked = 0;
const res = (f, ok, msg = '') => { if (ok === false) failed++; else if (ok) passed++; else unchecked++; console.log(`${ok === true ? 'ok  ' : ok === false ? 'FAIL' : '--  '} ${f}${msg ? '  ' + msg : ''}`); };

// Compare a parsed value with the documented one ("3600 (1 h 0 min)", "0x09 Hardcore | …", "\"Wren\"",
// "1, 2, 3"). true / false, or null when it is a nested record.
const lead = d => { const q = /^\s*"([^"]*)"/.exec(d); return q ? q[1] : String(d).trim().split(/\s|→|\(|,/)[0]; };
const isInt = t => /^-?(0x[0-9a-f]+|\d+)$/i.test(t);
const toBig = t => t[0] === '-' ? -BigInt(t.slice(1)) : BigInt(t);
const list = d => String(d).replace(/[{}[\]()]/g, '').split(/[\s,]+/).filter(Boolean);
const num = (t, got) => {
  if (typeof got === 'bigint') return isInt(t) && toBig(t) === got;
  if (isInt(t) && Number.isInteger(got)) return toBig(t) === BigInt(got);
  return /^-?[\d.]+(e[-+]?\d+)?$/i.test(t) && Math.abs(Number(t) - got) <= 1e-6 * Math.max(1, Math.abs(got));
};
function same(doc, got) {
  if (typeof got === 'bigint' || typeof got === 'number') return num(lead(doc), got);
  if (typeof got === 'string') {                   // text, or an ImHex enum such as Opcode::Login
    if (/^\w+::\w+$/.test(got)) return new RegExp(`(^|\\W)${got.split('::').pop().replace(/_$/, '')}_?(\\W|$)`).test(String(doc));
    return lead(doc) === got.replace(/\0+$/, '');
  }
  if (ArrayBuffer.isView(got)) got = Array.from(got);
  if (Array.isArray(got)) {
    if (got.some(x => typeof x === 'object')) return null;
    const d = list(doc);
    if (d.length === got.length && got.every((x, i) => typeof x === 'string' ? same(d[i], x) || isInt(d[i]) && null : num(d[i], x))) return true;
    if (!got.every(x => typeof x === 'number')) return got.every(x => typeof x === 'string') ? null : false;
    const text = String.fromCharCode(...got).replace(/\0+$/, '');
    if (/^\s*"/.test(doc)) return text === lead(doc).replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\x([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
    const [head, tail = ''] = String(doc).replace(/\s/g, '').toUpperCase().split('…'), h = got.map(x => x.toString(16).toUpperCase().padStart(2, '0')).join('');
    return /^[0-9A-F]+$/.test(head) && (String(doc).includes('…') ? h.startsWith(head) && h.endsWith(tail) : h === head);
  }
  return got === undefined || got === null ? false : null;
}
// find: how the tool names a documented field
function compare(f, values, parsed, find) {
  const wrong = [], skip = [], keys = Object.keys(values);
  for (const k of keys) {
    const got = find(parsed, k, values[k]), v = same(values[k], got);
    if (v === false) wrong.push(got === undefined || got === null ? `${k}: documented as ${values[k]}, but the parse has no such field` : `${k}: got ${JSON.stringify(got, (_, x) => typeof x === 'bigint' ? String(x) : x)}, documented ${values[k]}`); else if (v === null) skip.push(k);
  }
  const n = keys.length - skip.length;
  if (wrong.length) res(f, false, '\n       ' + wrong.join('\n       '));
  else if (!n) res(f, null, keys.length ? `loads; only nested fields, nothing compared (${skip.join(', ')})` : 'loads; the example documents no values, nothing compared');
  else res(f, true, `${n} values match${skip.length ? `; nested, not compared: ${skip.join(', ')}` : ''}`);
}
const snake = s => s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[^A-Za-z0-9_]+/g, '_').toLowerCase();
const kaitaiName = (o, k) => { const id = snake(k), a = (/^[a-z]/.test(id) ? id : 'n_' + id).replace(/_+(\w)/g, (_, c) => c.toUpperCase()); return o[a]; };
const sample = n => fs.existsSync(path.join(SAMPLES, n + '.bin')) ? { bin: path.join(SAMPLES, n + '.bin'), values: JSON.parse(fs.readFileSync(path.join(SAMPLES, n + '.json'), 'utf8')) } : null;

// ---- Kaitai
const { yaml, compile, Stream } = kaitai(need);
for (const f of files.filter(f => f.endsWith('.ksy'))) {
  const n = f.slice(0, -4);
  try {
    const spec = yaml.load(fs.readFileSync(path.join(E, f), 'utf8'));
    const Cls = await compile(spec), s = sample(n);
    if (!s || !spec.seq || !Cls) { res(f, true, 'compiles'); continue; }
    const obj = new Cls(new Stream(fs.readFileSync(s.bin)));
    compare(f + ' on sample', s.values, obj, kaitaiName);
  } catch (e) { res(f, false, String(e.message || e).split('\n').slice(0, 2).join(' ')); }
}

// ---- ImHex
const unescape8 = v => { try { return decodeURIComponent(v); } catch { return v; } };
const imhex = process.env.IMHEX || [path.join(process.env.ProgramFiles || 'C:/Program Files', 'ImHex', 'imhex.exe'), '/usr/bin/imhex', '/Applications/ImHex.app/Contents/MacOS/imhex'].find(p => fs.existsSync(p)) || 'imhex';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'exck-'));
for (const f of files.filter(f => f.endsWith('.hexpat'))) {
  const n = f.slice(0, -7), s = sample(n), o = path.join(tmp, n + '.json');
  const empty = path.join(tmp, 'empty.bin'); fs.writeFileSync(empty, Buffer.alloc(0));
  const isStruct = /@ 0x00;\s*$/.test(fs.readFileSync(path.join(E, f), 'utf8'));
  // no sample: run on an empty file with the placement removed, which still compiles the pattern
  let pat = path.join(E, f);
  if (!s && isStruct) { pat = path.join(tmp, f); fs.writeFileSync(pat, fs.readFileSync(path.join(E, f), 'utf8').replace(/\n[^\n]*@ 0x00;\s*$/, '\n')); }
  const r = spawnSync(imhex, ['--pl', 'format', s ? s.bin : empty, pat, o], { encoding: 'utf8', timeout: 120000 });
  if (r.error) { res(f, null, `not checked: ImHex not found (${r.error.code}); set IMHEX`); continue; }
  if (!fs.existsSync(o)) { res(f, false, (r.stdout + r.stderr).split('\n').filter(l => /error/i.test(l)).slice(0, 2).join(' | ') || 'no output'); continue; }
  if (!s || !isStruct) { res(f, true, 'compiles'); continue; }
  // whole numbers above 2^53 must stay exact; text is URL-encoded
  const exact = (k, v, c) => typeof v === 'number' && Number.isInteger(v) && !Number.isSafeInteger(v) && isInt(c?.source || '') ? BigInt(c.source) : typeof v === 'string' ? unescape8(v) : v;
  // a bitfield comes back as {name: bits}: rebuild the number from the known bits and compare those
  const fields = [...fs.readFileSync(pat, 'utf8').matchAll(/bitfield (\w+) \{([^}]*)\}/g)].map(m => { let at = 0n; const b = {}; for (const [, n, w] of m[2].matchAll(/(\w+) : (\d+);/g)) { if (n !== 'padding') b[n] = [at, BigInt(w)]; at += BigInt(w); } return b; });
  compare(f + ' on sample', s.values, Object.values(JSON.parse(fs.readFileSync(o, 'utf8'), exact))[0], (obj, k, doc) => {
    const id = k.replace(/\W/g, '_'), got = [id, id + '_', '_' + id].map(x => obj[x]).find(x => x !== undefined);
    const bf = got && typeof got === 'object' && !Array.isArray(got) && fields.find(b => Object.keys(b).length === Object.keys(got).length && Object.keys(b).every(x => x in got));
    if (!bf || !isInt(lead(doc))) return got;
    let v = 0n, known = 0n;
    for (const [n, [at, w]] of Object.entries(bf)) { v |= BigInt(got[n]) << at; known |= ((1n << w) - 1n) << at; }
    return v | toBig(lead(doc)) & ~known;
  });
}

// ---- OpenAPI / AsyncAPI
for (const f of files.filter(f => f.endsWith('.yaml'))) {
  const text = fs.readFileSync(path.join(E, f), 'utf8');
  try {
    if (/^openapi:/m.test(text)) { await need('@apidevtools/swagger-parser').validate(path.join(E, f)); res(f, true, 'valid OpenAPI'); }
    else if (/^asyncapi:/m.test(text)) {
      const { Parser } = need('@asyncapi/parser');
      const { diagnostics } = await new Parser().parse(text);
      const errs = diagnostics.filter(d => d.severity === 0);
      res(f, !errs.length, errs.length ? errs.slice(0, 3).map(d => `${d.path.join('.')}: ${d.message}`).join(' | ') : `valid AsyncAPI${diagnostics.length ? ` (${diagnostics.length} warnings/hints)` : ''}`);
    } else res(f, null, 'unknown YAML kind');
  } catch (e) { res(f, false, String(e.message || e).split('\n').slice(0, 2).join(' ')); }
}

// ---- curl scripts
for (const f of files.filter(f => f.endsWith('.sh'))) {
  const r = spawnSync('bash', ['-n', path.join(E, f)], { encoding: 'utf8' });
  res(f, r.error ? null : r.status === 0, r.error ? 'not checked: no bash' : r.stderr.trim());
}

// ---- Mermaid: a page that renders every diagram and throws on the first that fails
const mmd = files.filter(f => f.endsWith('.mmd'));
if (mmd.length) {
  const lib = fs.readFileSync(path.join(tools, 'node_modules', 'mermaid', 'dist', 'mermaid.min.js'), 'utf8');
  const page = `<!DOCTYPE html><html><body style="background:#fff"><script>${lib.replace(/<\/script/g, '<\\/script')}</script><script>
const D=${JSON.stringify(mmd.map(f => [f, fs.readFileSync(path.join(E, f), 'utf8')]))};
mermaid.initialize({startOnLoad:false});
(async()=>{for(const [f,t] of D){try{const {svg}=await mermaid.render('m'+D.indexOf(D.find(x=>x[0]===f)),t);document.body.insertAdjacentHTML('beforeend','<h3>'+f+'</h3>'+svg)}catch(e){document.body.insertAdjacentHTML('beforeend','<h3>FAIL '+f+'</h3>');setTimeout(()=>{throw new Error('mermaid '+f+': '+e.message)})}}})();
</script></body></html>`;
  fs.writeFileSync(path.join(out, 'mermaid-check.html'), page);
  for (const f of mmd) res(f, null, 'see mermaid-check.html');
}
for (const f of files.filter(f => f.endsWith('.bt'))) res(f, null, 'not checked: needs 010 Editor');
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`${passed} passed, ${failed} failed, ${unchecked} not checked`);
process.exit(failed || !passed ? 1 : 0);
