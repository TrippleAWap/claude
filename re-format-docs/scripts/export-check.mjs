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
// Exit 1 if anything failed.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const out = args.find(a => !a.startsWith('--') && a !== args[args.indexOf('--tools') + 1]);
const tools = args.includes('--tools') ? args[args.indexOf('--tools') + 1] : null;
if (!out || !tools) { console.error('usage: node export-check.mjs <site-check out-dir> --tools <dir>'); process.exit(1); }
const req = createRequire(path.resolve(tools, 'node_modules', 'x.js'));
const E = path.join(out, 'code', 'export'), SAMPLES = path.join(out, 'code', 'samples');
const files = fs.readdirSync(E).sort();
let failed = 0;
const res = (f, ok, msg = '') => { if (ok === false) failed++; console.log(`${ok === true ? 'ok  ' : ok === false ? 'FAIL' : '--  '} ${f}${msg ? '  ' + msg : ''}`); };

// Compare a parsed value with the documented one ("3600 (1 h 0 min)", "0x09 Hardcore | …", "\"Wren\"").
const lead = d => String(d).replace(/^"([^"]*)".*$/, '$1').split(/\s|→|\(/)[0];
function same(doc, got) {
  if (typeof got === 'bigint' || typeof got === 'number') { const n = lead(doc); return /^(0x[0-9a-f]+|-?\d+)$/i.test(n) && BigInt(n) === BigInt(got); }
  if (typeof got === 'string') { got = decodeURIComponent(got); return got.includes('::') ? String(doc).includes(got.split('::').pop()) : lead(doc) === got; }
  if (ArrayBuffer.isView(got)) got = Array.from(got);
  if (Array.isArray(got) && got.length && got.every(x => typeof x === 'number')) {
    const d = String(doc).split('…')[0].replace(/\s/g, '');
    if (!/^[0-9A-F]+$/i.test(d)) return String.fromCharCode(...got) === lead(doc); // "GSAV"
    return got.map(x => x.toString(16).toUpperCase().padStart(2, '0')).join('').startsWith(d.toUpperCase());
  }
  return null; // nested: not compared
}
function compare(f, values, parsed) {
  const bad = [], skip = [];
  for (const [k, doc] of Object.entries(values)) {
    const got = k in parsed ? parsed[k] : parsed[k.replace(/_(\w)/g, (_, c) => c.toUpperCase())]; // Kaitai JS is camelCase
    const v = same(doc, got);
    if (v === false) bad.push(`${k}: got ${JSON.stringify(got, (_, x) => typeof x === 'bigint' ? String(x) : x)}, documented ${doc}`); else if (v === null) skip.push(k);
  }
  res(f, bad.length ? false : true, bad.length ? '\n       ' + bad.join('\n       ') : `${Object.keys(values).length - skip.length} values match${skip.length ? ` (not compared: ${skip.join(', ')})` : ''}`);
}
const sample = n => fs.existsSync(path.join(SAMPLES, n + '.bin')) ? { bin: path.join(SAMPLES, n + '.bin'), values: JSON.parse(fs.readFileSync(path.join(SAMPLES, n + '.json'), 'utf8')) } : null;

// ---- Kaitai
const yaml = req('js-yaml'), ksc = req('kaitai-struct-compiler'), KaitaiStream = req('kaitai-struct/KaitaiStream');
for (const f of files.filter(f => f.endsWith('.ksy'))) {
  const n = f.slice(0, -4);
  try {
    const spec = yaml.load(fs.readFileSync(path.join(E, f), 'utf8'));
    const gen = await ksc.compile('javascript', spec, null, false);
    const s = sample(n);
    if (!s || !spec.seq) { res(f, true, 'compiles'); continue; }
    const mod = { exports: {} };
    const code = Object.values(gen)[0];
    new Function('module', 'exports', 'require', code)(mod, mod.exports, x => x.endsWith('KaitaiStream') ? KaitaiStream : req(x));
    const Cls = Object.values(mod.exports)[0];
    const obj = new Cls(new KaitaiStream(fs.readFileSync(s.bin)));
    compare(f + ' on sample', s.values, obj);
  } catch (e) { res(f, false, String(e.message || e).split('\n').slice(0, 2).join(' ')); }
}

// ---- ImHex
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
  compare(f + ' on sample', s.values, Object.values(JSON.parse(fs.readFileSync(o, 'utf8')))[0]);
}

// ---- OpenAPI / AsyncAPI
for (const f of files.filter(f => f.endsWith('.yaml'))) {
  const text = fs.readFileSync(path.join(E, f), 'utf8');
  try {
    if (/^openapi:/m.test(text)) { await req('@apidevtools/swagger-parser').validate(path.join(E, f)); res(f, true, 'valid OpenAPI'); }
    else if (/^asyncapi:/m.test(text)) {
      const { Parser } = req('@asyncapi/parser');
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
  const lib = fs.readFileSync(req.resolve('mermaid/dist/mermaid.min.js'), 'utf8');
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
console.log(failed ? `${failed} failed` : 'all checked files passed');
process.exit(failed ? 1 : 0);
