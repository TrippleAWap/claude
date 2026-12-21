#!/usr/bin/env node
// Parse every sample with the documented layout and report what the header doesn't explain.
//
//   node sample-check.mjs <layout.ksy> <sample files or dirs...> --tools <dir> [--type <name>] [--at <offset>]
//
// <layout.ksy> is the header's layout in Kaitai form: the docs site's Kaitai export, or written
// from the header by hand (a line-for-line translation). <dir> holds node_modules with
// kaitai-struct-compiler, kaitai-struct and js-yaml (npm i --prefix <dir> ...; not globally).
// --type parses a type from the .ksy's types: instead of the top level; --at skips a prefix.
//
// Per sample: over-reads (the layout wants more bytes than the file has), bytes left over
// after the layout ends, enum values the layout doesn't list, flag bits outside the known mask
// (flags are recognised from instances of the form `(field & 0x..) != 0`).
// Over all samples: per field, how many samples had it ([seen:N]), and fields that never
// changed (candidates for magic, reserved or a constant you can document).
// Exit 1 if any sample over-read, had leftover bytes, an unknown enum value or an unknown bit.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const argv = process.argv.slice(2);
const opt = k => { const i = argv.indexOf(k); return i < 0 ? null : argv.splice(i, 2)[1]; };
const tools = opt('--tools'), typeName = opt('--type'), at = Number(opt('--at') || 0);
const [ksy, ...inputs] = argv;
if (!ksy || !inputs.length || !tools) { console.error('usage: node sample-check.mjs <layout.ksy> <samples...> --tools <dir> [--type t] [--at n]'); process.exit(1); }
const req = createRequire(path.resolve(tools, 'node_modules', 'x.js'));
const yaml = req('js-yaml'), ksc = req('kaitai-struct-compiler'), KaitaiStream = req('kaitai-struct/KaitaiStream');

const spec = yaml.load(fs.readFileSync(ksy, 'utf8'));
let root = spec;
if (typeName) { root = { ...spec.types[typeName], meta: { ...spec.meta, id: typeName } }; root.types = spec.types; root.enums = spec.enums; }
const gen = await ksc.compile('javascript', root, null, false);
const mod = { exports: {} };
new Function('module', 'exports', 'require', Object.values(gen)[0])(mod, mod.exports, x => x.endsWith('KaitaiStream') ? KaitaiStream : req(x));
const Cls = Object.values(mod.exports)[0];

const camel = s => s.replace(/_(\w)/g, (_, c) => c.toUpperCase());
const enums = spec.enums || {};
// fields that hold flags: instances like  x_bit: { value: (field & 0x08) != 0 }
const masks = t => {
  const m = {};
  for (const ins of Object.values(t.instances || {})) {
    const r = /^\((\w+) & (0x[0-9a-f]+|\d+)\) != 0$/i.exec(String(ins.value || '').trim());
    if (r) m[r[1]] = (m[r[1]] || 0) | Number(r[2]);
  }
  return m;
};
const files = inputs.flatMap(p => fs.statSync(p).isDirectory() ? fs.readdirSync(p).map(f => path.join(p, f)).filter(f => fs.statSync(f).isFile()) : [p]);
const stats = {}; // path -> {seen, values:Set}
let bad = 0;
const note = (f, msg) => { bad++; console.log(`  ${path.basename(f)}: ${msg}`); };

function walk(t, obj, prefix, f) {
  const fm = masks(t);
  for (const e of t.seq || []) {
    const p = prefix + e.id;
    let v = obj[camel(e.id)];
    if (v === undefined || v === null) continue; // `if:` was false
    const items = e.repeat ? v : [v];
    const sub = typeof e.type === 'string' && spec.types?.[e.type];
    if (sub) { for (const it of items) walk(sub, it, p + (e.repeat ? '[].' : '.'), f); continue; }
    const s = (stats[p] ??= { seen: 0, values: new Set() }); s.seen++;
    for (const it of items) {
      const val = ArrayBuffer.isView(it) ? Buffer.from(it).toString('hex') : typeof it === 'object' ? JSON.stringify(it) : String(it);
      if (s.values.size < 1000) s.values.add(val);
      if (e.enum) { const en = enums[e.enum]; if (en && !(String(it) in en)) note(f, `${p} = ${it} (0x${Number(it).toString(16)}) is not in enum ${e.enum}`); }
      if (fm[e.id] != null && typeof it === 'number' && (it & ~fm[e.id])) note(f, `${p} = 0x${it.toString(16)} has unknown bits 0x${(it & ~fm[e.id]).toString(16)} (known mask 0x${fm[e.id].toString(16)})`);
    }
  }
}

console.log(`${files.length} samples, layout ${path.basename(ksy)}${typeName ? ' type ' + typeName : ''}`);
for (const f of files) {
  const buf = fs.readFileSync(f).subarray(at);
  let obj;
  try { obj = new Cls(new KaitaiStream(buf)); }
  catch (e) { note(f, `parse failed: ${String(e.message || e).split('\n')[0]} (over-read or bad value)`); continue; }
  const end = obj._io.pos;
  if (end < buf.length) note(f, `${buf.length - end} bytes left over after the layout ends at 0x${(end + at).toString(16)}`);
  walk(root, obj, '', f);
}
console.log('\nfield                          seen   distinct  note');
for (const [p, s] of Object.entries(stats)) {
  const one = s.values.size === 1 && files.length > 1 ? `never changes: ${[...s.values][0].slice(0, 40)}` : '';
  console.log(`${p.padEnd(30)} ${String(s.seen).padStart(4)}   ${String(s.values.size).padStart(8)}  ${one}`);
}
console.log(bad ? `\n${bad} problems` : '\nno problems');
process.exit(bad ? 1 : 0);
