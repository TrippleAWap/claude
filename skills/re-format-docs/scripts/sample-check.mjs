#!/usr/bin/env node
// Parse every sample with the documented layout and report what the header doesn't explain.
//
//   node sample-check.mjs <layout.ksy> <sample files or dirs...> --tools <dir> [--type <name>] [--at <offset>]
//
// <layout.ksy> is the header's layout in Kaitai form: the docs site's Kaitai export, or written
// from the header by hand (a line-for-line translation). <dir> holds node_modules with
// kaitai-struct-compiler, kaitai-struct and js-yaml (npm i --prefix <dir> ...; not globally).
// --type parses a type from the .ksy's types: instead of the top level; --at skips a prefix
// (decimal or 0x hex). With --type, bytes after the record are expected and only listed.
//
// Per sample: over-reads (the layout wants more bytes than the file has), bytes no field covers
// (after the layout ends, or gaps between regions reached through offsets), enum values the layout
// doesn't list, flag bits outside the known mask (flags are recognised from instances of the form
// `(field & 0x..) != 0`).
// Over all samples: per field, how many samples had it (the N of [seen:N]), how many values that
// was in total (list elements count separately), and fields that never changed (candidates for
// magic, reserved or a constant you can document).
// Exit 1 if any sample had one of these problems, or if there was no sample to check.
import fs from 'node:fs';
import path from 'node:path';
import { loader, kaitai } from './kaitai.mjs';

const die = m => { console.error('sample-check: ' + m); process.exit(1); };
const argv = process.argv.slice(2);
const opt = k => { const i = argv.indexOf(k); return i < 0 ? null : argv.splice(i, 2)[1] ?? die(`${k} needs a value`); };
const tools = opt('--tools'), typeName = opt('--type'), atArg = opt('--at') ?? '0';
for (const a of argv) if (a.startsWith('--')) die(`unknown option ${a}`);
const [ksy, ...inputs] = argv;
if (!ksy || !inputs.length || !tools) die('usage: node sample-check.mjs <layout.ksy> <samples...> --tools <dir> [--type t] [--at n]');
if (!/^(0x[0-9a-f]+|\d+)$/i.test(atArg)) die(`--at must be a decimal or 0x offset, not "${atArg}"`);
const at = Number(atArg);
for (const p of [ksy, ...inputs]) if (!fs.existsSync(p)) die(`no such file: ${p}`);
const files = inputs.flatMap(p => fs.statSync(p).isDirectory() ? fs.readdirSync(p).map(f => path.join(p, f)).filter(f => fs.statSync(f).isFile()) : [p]);
if (!files.length) die(`no sample files in ${inputs.join(', ')}`);

const { yaml, compile, Stream } = kaitai(loader(tools, die));
let spec, Cls;
try { spec = yaml.load(fs.readFileSync(ksy, 'utf8')); } catch (e) { die(`${ksy} is not valid YAML: ${e.message.split('\n')[0]}`); }
if (typeName && !spec.types?.[typeName]) die(`--type ${typeName}: not in ${ksy}; it has ${Object.keys(spec.types || {}).join(', ') || 'no types'}`);
const root = typeName ? { ...spec.types[typeName], meta: { ...spec.meta, id: typeName }, types: { ...spec.types, ...spec.types[typeName].types }, enums: { ...spec.enums, ...spec.types[typeName].enums } } : spec;
if (!root.seq && !root.instances) die(`${ksy} describes no fields (an enum-only file?)`);
try { Cls = await compile(root); } catch (e) { die(`${ksy} does not compile: ${String(e.message || e).split('\n').slice(0, 2).join(' ')}`); }

const camel = s => s.replace(/_+(\w)/g, (_, c) => c.toUpperCase());
const pascal = s => { const c = camel(s); return c[0].toUpperCase() + c.slice(1); };
// every type in the file by its generated class name, so `switch-on` bodies are found as well
const byClass = {};
(function collect(types) { for (const [n, t] of Object.entries(types || {})) { byClass[pascal(n)] = t; collect(t.types); } })(root.types);
const enumOf = n => { const k = String(n).split('::').pop(); return root.enums?.[k] || Object.values(byClass).map(t => t.enums?.[k]).find(Boolean); };
// known bits of flag fields: instances like  x_bit: { value: (field & 0x08) != 0 }
const masks = t => {
  const m = {};
  for (const ins of Object.values(t.instances || {})) {
    const r = /^\((\w+) & (0x[0-9a-f]+|\d+)\) != 0$/i.exec(String(ins.value ?? '').trim());
    if (r) m[r[1]] = (m[r[1]] || 0n) | BigInt(r[2]);
  }
  return m;
};
const x = n => '0x' + n.toString(16);

// Remember which bytes of the sample were read. Substreams (sized types) hold bytes their parent
// already read, so only reads on the outermost stream count.
let main = null, used = null, depth = 0;
for (const k of Object.getOwnPropertyNames(Stream.prototype)) {
  if (!/^(read|ensureFixedContents)/.test(k) || typeof Stream.prototype[k] !== 'function') continue;
  const f = Stream.prototype[k];
  Stream.prototype[k] = function (...a) {
    if (this !== main || depth) return f.apply(this, a);
    const from = this.pos; depth++;
    try { return f.apply(this, a); } finally { depth--; used.fill(1, from, Math.max(from, this.pos)); }
  };
}

const stats = {}; // path -> {samples:Set, n, values:Set}
let bad = 0;
const note = (f, msg) => { bad++; console.log(`  ${path.basename(f)}: ${msg}`); };
function value(p, e, v, f, mask) {
  const items = Array.isArray(v) ? v : [v], s = (stats[p] ??= { samples: new Set(), n: 0, values: new Set() });
  s.samples.add(f); s.n += items.length;
  for (const it of items) {
    if (s.values.size < 1000) s.values.add(ArrayBuffer.isView(it) ? Buffer.from(it).toString('hex') : String(it));
    if (e.enum) { const en = enumOf(e.enum); if (en && !Object.keys(en).some(k => BigInt(k) === BigInt(it))) note(f, `${p} = ${it} (${x(it)}) is not in enum ${e.enum}`); }
    if (mask != null && (typeof it === 'number' || typeof it === 'bigint')) { const extra = BigInt(it) & ~mask; if (extra) note(f, `${p} = ${x(it)} has unknown bits ${x(extra)} (known mask ${x(mask)})`); }
  }
}
function walk(t, obj, prefix, f) {
  const fm = masks(t);
  const fields = [...(t.seq || []), ...Object.entries(t.instances || {}).filter(([, i]) => i.value === undefined).map(([id, i]) => ({ ...i, id }))];
  for (const e of fields) {
    const p = prefix + e.id, v = obj[camel(e.id)];   // reading an instance parses it
    if (v === undefined || v === null) continue;     // `if:` was false
    const items = Array.isArray(v) ? v : [v], sub = items.find(i => i && typeof i === 'object' && !ArrayBuffer.isView(i));
    if (!sub) { value(p, e, v, f, fm[e.id]); continue; }
    for (const it of items) { const st = byClass[it.constructor.name]; if (st) walk(st, it, p + (Array.isArray(v) ? '[].' : '.'), f); }
  }
}

console.log(`${files.length} sample(s), layout ${path.basename(ksy)}${typeName ? ' type ' + typeName : ''}`);
for (const f of files) {
  const all = fs.readFileSync(f);
  if (at >= all.length) { note(f, `is only ${all.length} bytes, --at is ${atArg}`); continue; }
  const buf = Uint8Array.from(all.subarray(at));
  main = new Stream(buf.buffer); used = new Uint8Array(buf.length); depth = 0;
  try { walk(root, new Cls(main), '', f); }
  catch (e) { note(f, `parse failed: ${String(e.message || e).split('\n')[0]} (over-read, bad value or wrong type)`); continue; }
  const holes = [];
  for (let i = 0; i < used.length; i++) if (!used[i]) { const s = i; while (i < used.length && !used[i]) i++; holes.push([s + at, i + at]); }
  const tail = holes.length && holes[holes.length - 1][1] === all.length ? holes[holes.length - 1] : null;
  for (const h of holes) {
    const n = h[1] - h[0];
    if (h === tail && typeName) console.log(`  ${path.basename(f)}: record ends at ${x(h[0])}, ${n} bytes follow`);
    else note(f, h === tail ? `${n} bytes left over after the layout ends at ${x(h[0])}` : `${n} bytes at ${x(h[0])} belong to no field`);
  }
}
if (Object.keys(stats).length) {
  const w = Math.max(30, ...Object.keys(stats).map(p => p.length));
  console.log(`\n${'field'.padEnd(w)}   seen   values   distinct  note`);
  for (const [p, s] of Object.entries(stats)) {
    const one = s.values.size === 1 && s.samples.size > 1 ? `never changes: ${[...s.values][0].slice(0, 40)}` : '';
    console.log(`${p.padEnd(w)} ${String(s.samples.size).padStart(6)}   ${String(s.n).padStart(6)}   ${String(s.values.size).padStart(8)}  ${one}`.trimEnd());
  }
}
console.log(bad ? `\n${bad} problem(s)` : '\nno problems');
process.exit(bad ? 1 : 0);
