#!/usr/bin/env node
// Check a docs site built from assets/site-template.html.
//
//   node site-check.mjs <site/index.html> <out-dir>
//
// Validates the data first and exits 1 with a list of problems: names used twice, pages missing from
// the sidebar, dead links, sizes, ranges and example values that contradict the layout, unknown types,
// transitions to unknown states, unreachable states, leftover sample text.
//
// Writes, under <out-dir>:
//   index.html + sheet.json   every page x view route, for mockup-sheet's shoot.mjs
//                             (node <mockup-sheet>/scripts/shoot.mjs <out-dir>; exit 2 = JS errors)
//   code/<lang>/...           the text of every Code and Export view, laid out to compile:
//     cpp/   clang++ / g++ -std=c++20 -fsyntax-only (one namespace per unit)
//     cs/    dotnet build              rust/  cargo check (--offline if deps are cached)
//     go/    go vet ./... && go build ./... && gofmt -l .
//     js/    node --check each file, then import it      c/  clang -x c -std=c11 -fsyntax-only: one per
//                                                         type, and types.h with all of them
//     samples/<Type>.bin/.json the Hex tab's example bytes and documented values
//     export/<page>.<ext>      ImHex, 010 Editor, Kaitai, OpenAPI, AsyncAPI, Mermaid: one standalone
//                              file per page (check them with export-check.mjs)
// All struct/enum pages share one namespace/package/module (they reference each other);
// each HTTP, WebSocket and state-machine page gets its own.
import fs from 'node:fs';
import path from 'node:path';

const [, , html, out] = process.argv;
if (!html || !out) { console.error('usage: node site-check.mjs <index.html> <out-dir>'); process.exit(1); }
if (!fs.existsSync(html)) { console.error(`site-check: no such file: ${html}`); process.exit(1); }
const src = fs.readFileSync(html, 'utf8');
const js = [...src.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n');

// Run the page script with a do-nothing DOM; page functions are pure string builders.
const P = new Proxy(function () {}, { get: (t, k) => k === Symbol.toPrimitive ? () => '' : k === Symbol.iterator ? () => [][Symbol.iterator]() : P, apply: () => P, set: () => true, construct: () => P });
Object.assign(globalThis, { document: P, window: P, getComputedStyle: () => ({ getPropertyValue: () => '#888' }), location: { hash: '' }, localStorage: { getItem: () => null, setItem() {} } });
let S;
try {
  S = new Function(js + `
return {SITE, TYPES, PAGES, GROUPS, NAV, CODE_LANGS, EXPORTS, PRIM, JT, typePage, httpPage, wsPage, smPage, overview, layout, sizeOf, exRanges, genC, docNum, docFloat, pascal, snake, plain, last: () => LASTCODE};`)();
} catch (e) { console.error(`site-check: the page does not load: ${e.message}`); process.exit(1); }

const problems = [];
const bad = (where, msg) => problems.push(`${where}: ${msg}`);
const VIEWS = { http: ['request', 'responses', 'exchange'], ws: ['messages', 'sequence', 'transcript'], sm: ['diagram', 'transitions', 'matrix'] };
const viewsOf = n => S.TYPES[n] ? ['table', ...(S.TYPES[n].example ? ['hex'] : [])]
  : VIEWS[S.PAGES[n].kind].filter(v => ({ exchange: S.PAGES[n].exchange, sequence: S.PAGES[n].seq, transcript: S.PAGES[n].capture })[v] !== undefined || !['exchange', 'sequence', 'transcript'].includes(v));
const pageFn = { http: S.httpPage, ws: S.wsPage, sm: S.smPage };
const render = (n, v, k) => S.TYPES[n] ? S.typePage(n, v, k) : pageFn[S.PAGES[n].kind](n, v, k);
const text = (name, mode, k) => { render(name, mode, k); return S.last(); };
const mod = n => n.replace(/[^A-Za-z0-9]/g, '').toLowerCase();

// ---- data checks
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const IDENT = /^[A-Za-z_]\w*$/;
const all = [...Object.keys(S.TYPES), ...Object.keys(S.PAGES)];
const dupes = a => [...new Set(a.filter((x, i) => a.indexOf(x) !== i))];
for (const n of dupes(all)) bad(n, 'is both a TYPES and a PAGES entry; one hides the other. Rename the PAGES key (the enum of a state machine or channel is already on its page)');
for (const n of Object.keys(S.TYPES)) if (!IDENT.test(n)) bad(n, 'a type name must be an identifier');
const grouped = S.GROUPS.flatMap(g => g[2]);
for (const n of dupes(grouped)) bad('GROUPS', `lists ${n} more than once`);
for (const n of grouped) if (!all.includes(n)) bad('GROUPS', `lists ${n}, which does not exist`);
for (const n of all) {
  const e = S.TYPES[n] || S.PAGES[n], g = S.GROUPS.find(g => g[2].includes(n));
  if (!g) bad(n, 'is in no GROUPS entry, so the sidebar does not show it');
  else if (g[0] !== e.group) bad(n, `has group "${e.group}" but is listed under "${g[0]}"`);
}
for (const [l, k] of S.NAV) if (k && !all.includes(k)) bad('NAV', `"${l}" points to ${k}, which does not exist`);
if (S.SITE.name !== 'glimmer') {
  const left = js.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map((l, i) => [i, l.replace(/\/\/.*$/, '')]).filter(([, l]) => /glimmer/i.test(l));
  if (left.length) bad('SITE', `sample text left over ("glimmer", ${left.length} line(s)), first: ${left[0][1].trim().slice(0, 90)}`);
}
const readNum = (b, base, be) => {                 // the value stored in b
  const q = S.PRIM[base], v = new DataView(Uint8Array.from(b).buffer);
  return q.f ? v['get' + q.dv](0, !be) : BigInt(v['get' + q.dv](0, !be));
};
const colliding = (n, F, what) => {
  for (const d of dupes(F)) bad(n, `${what} "${d}" appears twice`);
  const p = [...new Set(F)].map(f => S.pascal(f)); for (const d of dupes(p)) bad(n, `two ${what}s become "${d}" in C# and Go`);
};
for (const [n, ty] of Object.entries(S.TYPES)) {
  if (ty.kind !== 'struct') {
    const q = S.PRIM[ty.base];
    if (!q || q.f) { bad(n, `bad base type "${ty.base}"`); continue; }
    colliding(n, ty.values.map(v => v.n), 'value name');
    const lo = q.s ? -(1n << BigInt(q.z * 8 - 1)) : 0n, hi = (1n << BigInt(q.z * 8 - (q.s ? 1 : 0))) - 1n;
    for (const v of ty.values) {
      if (typeof v.v === 'number' && !Number.isSafeInteger(v.v)) bad(n, `${v.n}: write values above 2^53 as BigInt (0x…n)`);
      else if (BigInt(v.v) < lo || BigInt(v.v) > hi) bad(n, `${v.n} = ${v.v} does not fit in ${ty.base}`);
      if (ty.kind === 'flags' && BigInt(v.v) === 0n) bad(n, `${v.n} is 0, which is not a bit`);
    }
    continue;
  }
  let lay, size;
  try { lay = S.layout(ty); size = S.sizeOf(ty); } catch (e) { bad(n, e.message); continue; }
  const names = ty.fields.map(f => f.n);
  colliding(n, names, 'field name');
  lay.forEach((f, i) => {
    const inner = f.t.k === 'opt' ? f.t.el : f.t;
    for (const r of [inner.len, inner.count].filter(x => x && typeof x === 'object').map(x => x.field).concat(f.at ? [f.at] : [], f.t.cond ? [f.t.cond.f] : [], inner.k === 'one' ? [inner.tag] : []))
      if (names.indexOf(r) < 0 || names.indexOf(r) >= i) bad(n, `${f.n} depends on "${r}", which is not an earlier field`);
    for (const x of [inner.len, inner.count]) if (typeof x === 'string' && x !== 'eos' && !own(S.PRIM, x)) bad(n, `${f.n}: unknown length prefix "${x}"`);
    if (f.magic && (f.t.k !== 'arr' || f.magic.length !== f.t.len)) bad(n, `${f.n}: magic is ${f.magic.length} bytes, the field is not`);
  });
  if (ty.size != null && ty.size !== size) bad(n, `size says ${ty.size}, the fields add up to ${size ?? 'a variable size'}`);
  const fact = (ty.facts || []).find(f => f[0] === 'Size'), said = fact && /^0x[0-9a-f]+(?=\s*(\(|$))/i.exec(fact[1]);
  if (size != null && said && Number(said[0]) !== size) bad(n, `the Size fact says ${said[0]}, the fields add up to 0x${size.toString(16).toUpperCase()}`);
  const ex = ty.example;
  if (!ex) continue;
  const B = (ex.hex || '').trim().split(/\s+/).map(h => /^[0-9a-f]{2}$/i.test(h) ? parseInt(h, 16) : NaN);
  if (!ex.hex || B.some(Number.isNaN)) { bad(n, 'example.hex must be bytes separated by spaces'); continue; }
  if (size != null && B.length !== size) bad(n, `the example has ${B.length} bytes, the type ${size}`);
  const R = S.exRanges(ty);
  for (const k of [...Object.keys(R), ...Object.keys(ex.values || {})]) if (!names.includes(k)) bad(n, `the example mentions "${k}", which is not a field`);
  const used = new Map();
  for (const f of lay) {
    const r = R[f.n];
    if (!r) { if (f.t.k !== 'opt') bad(n, `example.ranges has no entry for ${f.n}`); continue; }
    if (r[0] < 0 || r[0] + r[1] > B.length) { bad(n, `the range of ${f.n} is outside the example`); continue; }
    if (f.off != null && r[0] !== f.off) bad(n, `${f.n} is at 0x${f.off.toString(16)} in the layout but at 0x${r[0].toString(16)} in example.ranges`);
    const t = f.t.k === 'opt' ? f.t.el : f.t, z = f.size ?? ({ p: S.PRIM[t.t]?.z, enum: S.PRIM[t.base]?.z, flags: S.PRIM[t.base]?.z })[t.k];
    if (z != null && r[1] !== z) bad(n, `${f.n} is ${z} bytes but its range covers ${r[1]}`);
    for (let i = r[0]; i < r[0] + r[1]; i++) { if (used.has(i)) { bad(n, `the ranges of ${used.get(i)} and ${f.n} overlap`); break; } used.set(i, f.n); }
    const b = B.slice(r[0], r[0] + r[1]), doc = ex.values?.[f.n];
    if (f.magic && String.fromCharCode(...b) !== f.magic) bad(n, `the example's ${f.n} is not the documented magic`);
    if (doc == null || r[1] !== z || !['p', 'enum', 'flags'].includes(t.k)) continue;
    const base = t.k === 'p' ? t.t : t.base, got = readNum(b, base, t.be), want = S.PRIM[base].f ? S.docFloat(doc) : S.docNum(doc);
    if (want == null) continue;
    if (S.PRIM[base].f ? Math.abs(got - want) > 1e-5 * Math.max(1, Math.abs(want)) : BigInt.asUintN(64, got) !== BigInt.asUintN(64, want)) bad(n, `${f.n} is documented as ${doc}, the example bytes say ${got}`);
  }
  if (used.size < B.length) bad(n, `${B.length - used.size} example byte(s) belong to no field, first at 0x${[...B.keys()].find(i => !used.has(i)).toString(16)}`);
}
const shapeCheck = (n, shapes, extra = []) => {
  for (const [s, F] of [...Object.entries(shapes || {}), ...extra]) {
    if (!IDENT.test(s)) bad(n, `shape "${s}" must be an identifier`);
    colliding(`${n} ${s}`, F.map(f => f.n), 'field name');
    for (const f of F) { const t = f.t.replace(/(\[\])+$/, ''); if (!own(S.JT, t) && !own(shapes || {}, t)) bad(n, `${s}.${f.n} has the unknown type "${f.t}"`); }
  }
};
const fits = (n, what, F, ex) => {                 // example JSON against its shape
  if (!ex || typeof ex !== 'object') return;
  for (const k of Object.keys(ex)) if (!F.some(f => f.n === k)) bad(n, `${what} example has "${k}", which is not a field`);
  for (const f of F) if (!f.opt && !own(ex, f.n)) bad(n, `${what} example lacks the required field "${f.n}"`);
};
const enumMatches = (n, name, vals) => {           // an enum kept both on a page and in TYPES must not drift
  if (!own(S.TYPES, name) || !S.TYPES[name].values) return;
  const show = a => a.map(v => `${v.n}=${v.v}`).sort().join(' ');
  if (show(S.TYPES[name].values) !== show(vals)) bad(n, `its values differ from the ${name} type page`);
};
for (const [n, p] of Object.entries(S.PAGES)) {
  if (!VIEWS[p.kind]) { bad(n, `unknown page kind "${p.kind}"`); continue; }
  if (p.kind === 'http') {
    shapeCheck(n, p.shapes, p.body ? [[p.body.name, p.body.fields]] : []);
    if (p.body && own(p.shapes || {}, p.body.name)) bad(n, `body and shapes both define ${p.body.name}`);
    for (const c of dupes(p.resp.map(r => r.code))) bad(n, `status ${c} is listed twice`);
    if (p.body) fits(n, 'request', p.body.fields, p.body.ex);
    for (const r of p.resp) { if (r.shape && !own(p.shapes || {}, r.shape)) bad(n, `status ${r.code} uses the unknown shape "${r.shape}"`); else if (r.shape) fits(n, String(r.code), p.shapes[r.shape], r.ex); }
    if (p.path.includes('?')) bad(n, 'the path holds a query string; list query parameters in "query"');
    const inPath = [...p.path.matchAll(/\{([\w-]+)\}/g)].map(m => m[1]);
    for (const x of inPath) if (!p.params.some(q => q.n === x)) bad(n, `{${x}} in the path has no params entry`);
    for (const x of p.params) { if (!inPath.includes(x.n)) bad(n, `param ${x.n} is not in the path (query parameters go in "query")`); if (x.ex == null) bad(n, `param ${x.n} needs an example value (ex)`); }
    for (const x of [...p.params, ...(p.query || [])]) if (!own(S.JT, x.t)) bad(n, `parameter ${x.n} has the unknown type "${x.t}"`);
    for (const h of p.headers) if (h.from) { const f = p.body?.fields.find(f => f.n === h.from); if (!f || f.opt || !own(S.JT, f.t)) bad(n, `header ${h.n}: "from" must name a required, plain body field`); }
  } else if (p.kind === 'ws') {
    const text = p.format === 'json' || p.format === 'text';
    if (p.format && !text && p.format !== 'binary') bad(n, `unknown format "${p.format}"`);
    if (!text && !own(S.PRIM, p.opBase)) bad(n, `unknown opBase "${p.opBase}"`);
    shapeCheck(n, p.shapes);
    colliding(n, p.msgs.map(m => m.n), 'message name');
    for (const m of p.msgs) { if (!IDENT.test(m.n)) bad(n, `message name "${m.n}" must be an identifier`); if (typeof m.op !== (text ? 'string' : 'number')) bad(n, `${m.n}: op must be a ${text ? 'string on a text channel' : 'number on a binary channel'}`); }
    if (p.header && !own(S.TYPES, p.header)) bad(n, `header "${p.header}" is not a type`);
    if (p.sm && !own(S.PAGES, p.sm)) bad(n, `sm "${p.sm}" is not a page`);
    enumMatches(n, p.opEnum, p.msgs.map(m => ({ n: m.n, v: m.op })));
    for (const [i, f] of (p.capture?.frames || []).entries()) {
      if (!p.msgs.some(m => m.op === f.op && m.dir === f.dir)) bad(n, `capture frame ${i} (${f.op}, ${f.dir}) matches no message in that direction`);
      if (f.hex && f.hex.trim().split(/\s+/).length !== f.len) bad(n, `capture frame ${i} says ${f.len} bytes but shows ${f.hex.trim().split(/\s+/).length}`);
    }
    for (const s of p.seq?.steps || []) {
      for (const a of [s[0], s[1]]) if (!p.seq.actors.some(x => x[0] === a)) bad(n, `sequence step "${s[2]}" uses the unknown actor "${a}"`);
      if (s[4] && p.sm && own(S.PAGES, p.sm) && !S.PAGES[p.sm].states.some(x => x.n === s[4])) bad(n, `sequence step "${s[2]}" names the unknown state "${s[4]}"`);
    }
  } else {
    const st = p.states.map(s => s.n), ev = p.events.map(e => e.n);
    colliding(n, st, 'state'); colliding(n, ev, 'event');
    for (const x of [...st, ...ev]) if (!IDENT.test(x) || x === 'Self') bad(n, `"${x}" is not usable as an identifier`);
    for (const [what, L, base] of [['state', p.states, p.base], ['event', p.events, p.evBase || p.base]]) {
      if (!own(S.PRIM, base)) { bad(n, `unknown base "${base}"`); continue; }
      const given = L.filter(x => x.v != null).length;
      if (given && given < L.length) bad(n, `give every ${what} a value (v) or none`);
      for (const d of dupes(L.map((x, i) => x.v ?? i))) bad(n, `two ${what}s have the value ${d}`);
    }
    if (!st.includes(p.initial)) bad(n, `the initial state "${p.initial}" does not exist`);
    for (const t of p.trs) { for (const x of [t.f, t.t]) if (!st.includes(x)) bad(n, `a transition uses the unknown state "${x}"`); if (!ev.includes(t.e)) bad(n, `a transition uses the unknown event "${t.e}"`); }
    for (const u of p.unknown || []) if (!st.includes(u.s)) bad(n, `unknown[] uses the unknown state "${u.s}"`);
    const seen = [p.initial]; for (const s of seen) for (const t of p.trs) if (t.f === s && !seen.includes(t.t)) seen.push(t.t);
    for (const s of p.states) {
      if (!seen.includes(s.n)) bad(n, `${s.n} cannot be reached from ${p.initial}; add the missing transition, or list what is known in "unknown"`);
      const exits = p.trs.some(t => t.f === s.n);
      if (s.final && exits) bad(n, `${s.n} is final but has transitions out`);
      if (!s.final && !exits) bad(n, `${s.n} has no transition out; mark it final:true if it is meant to be the end`);
    }
    enumMatches(n, p.enumName, p.states.map((s, i) => ({ n: s.n, v: s.v ?? i })));
  }
}
// render everything once; follow every internal link
const subs = (n, v) => n in S.TYPES ? (S.TYPES[n].fields || S.TYPES[n].values).map(f => f.n)
  : v === 'responses' ? S.PAGES[n].resp.map(r => String(r.code)) : v === 'diagram' ? S.PAGES[n].states.map(s => s.n) : v === 'transcript' ? (S.PAGES[n].capture?.frames || []).map((_, i) => String(i)) : [];
const modeSubs = (n, v) => (v === 'code' ? S.CODE_LANGS : S.EXPORTS[S.TYPES[n] ? 'type' : S.PAGES[n].kind]).map(x => x[0]);
const linkOk = h => {
  const [n, v, x] = h.split('/').map(decodeURIComponent);
  if (!n) return true;
  if (!own(S.TYPES, n) && !own(S.PAGES, n)) return false;
  if (!v) return true;
  if (v === 'code' || v === 'export') return !x || modeSubs(n, v).includes(x);
  return viewsOf(n).includes(v) && (!x || subs(n, v).includes(x));
};
const dead = new Map(), broken = new Set();
const scan = (from, h) => { for (const m of h.matchAll(/href="#\/([^"]*)"/g)) if (!linkOk(m[1])) { if (!dead.has(m[1])) dead.set(m[1], new Set()); dead.get(m[1]).add(from); } };
try { scan('overview', S.overview()); } catch (e) { bad('overview', e.message); }
for (const n of new Set(all)) for (const v of [...viewsOf(n), 'code', 'export'])
  for (const k of v === 'code' || v === 'export' ? modeSubs(n, v) : [undefined, ...(v === 'table' || v === 'hex' ? [] : subs(n, v))])
    try { scan(n, render(n, v, k)); if (/\b(undefined|NaN)\b/.test((v === 'code' || v === 'export') && k !== 'js' ? S.last() : '')) bad(n, `${v}/${k} contains "undefined" or "NaN"`); } catch (e) { broken.add(n); bad(n, `${v}${k ? '/' + k : ''} does not render: ${e.message}`); }
for (const [h, from] of dead) bad([...from].join(', '), `dead link #/${h}`);
if (broken.size) report();                         // no code to write for pages that do not render
function report() {
  const list = [...new Set(problems)];
  if (!list.length) return;
  console.error(`${list.length} problem(s) in the site data:`);
  for (const p of list) console.error('  ' + p);
  process.exit(1);
}

// ---- routes for the screenshot smoke test
const items = [{ label: 'overview', file: 'index.html#/', caption: '.' }];
const add = (n, v) => items.push({ label: `${n} ${v}`, file: `index.html#/${n}/${v}`, caption: '.' });
for (const n of Object.keys(S.TYPES)) {
  for (const v of viewsOf(n)) add(n, v);
  for (const [k] of S.CODE_LANGS) add(n, 'code/' + k);
  for (const [k] of S.EXPORTS.type) add(n, 'export/' + k);
}
for (const [n, p] of Object.entries(S.PAGES)) {
  for (const v of viewsOf(n)) add(n, v);
  for (const [k] of S.CODE_LANGS) add(n, 'code/' + k);
  for (const [k] of S.EXPORTS[p.kind]) add(n, 'export/' + k);
}
fs.mkdirSync(out, { recursive: true });
fs.copyFileSync(html, path.join(out, 'index.html'));
fs.writeFileSync(path.join(out, 'sheet.json'), JSON.stringify({ title: 'Site smoke test', subtitle: `${items.length} routes`, columns: 6, viewport: { width: 1280, height: 860 }, theme: 'dark', items }, null, 1));

// ---- code, grouped into compile units: 'types' (all struct/enum pages) + one per other page
const C = path.join(out, 'code');
fs.rmSync(C, { recursive: true, force: true });
// C++ needs a type declared before use: enums, then structs once everything they name exists.
const typeOrder = (() => {
  const left = Object.keys(S.TYPES), done = [];
  const names = t => typeof t === 'string' ? [t] : !t ? [] : [t.name, ...names(t.of), ...Object.values(t.cases || {})];
  const deps = n => (S.TYPES[n].fields || []).flatMap(f => names(f.t)).filter(x => S.TYPES[x] && x !== n);
  while (left.length) { const i = left.findIndex(n => deps(n).every(d => done.includes(d))); done.push(...left.splice(i < 0 ? 0 : i, 1)); }
  return done;
})();
const units = [...(typeOrder.length ? [['types', typeOrder]] : []), ...Object.keys(S.PAGES).map(n => [n, [n]])];
const CPP_PRELUDE = '#pragma once\n#include <array>\n#include <bit>\n#include <cstddef>\n#include <cstdint>\n#include <optional>\n#include <string>\n#include <string_view>\n#include <variant>\n#include <vector>\n';
const w = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s.endsWith('\n') ? s : s + '\n'); };
const rsMods = [];
let rsDeps = '';
for (const [unit, names] of units) {
  const get = k => names.map(n => text(n, 'code', k)).join('\n\n');
  // C++ (the Code tab's C++ is what the headers should contain)
  w(path.join(C, 'cpp', unit + '.hpp'), `${CPP_PRELUDE}\nnamespace ${mod(unit)} {\n\n${get('cpp')}\n\n} // namespace ${mod(unit)}`);
  // C#
  let cs = get('cs');
  if (!/^\s*namespace\s/m.test(cs)) cs = `using System.Runtime.InteropServices;\nnamespace Site.${mod(unit)};\n\n` + cs;
  else cs = cs.replace(/^namespace ([\w.]+);/m, `namespace $1.${S.pascal(unit)}Unit;`);        // two pages may both define e.g. an Error shape
  w(path.join(C, 'cs', unit + '.cs'), cs);
  // Rust
  const rs = get('rust'); rsMods.push(mod(unit)); w(path.join(C, 'rust', 'src', mod(unit) + '.rs'), rs);
  if (/\bserde\b/.test(rs) && !rsDeps.includes('serde')) rsDeps += 'serde = { version = "1", features = ["derive"] }\n';
  if (/\breqwest\b/.test(rs) && !rsDeps.includes('reqwest')) rsDeps += 'reqwest = { version = "0.12", default-features = false, features = ["json"] }\n';
  // Go: one package per unit; keep a package clause the page already has
  let go = names.map(n => text(n, 'code', 'go')).join('\n\n');
  if (!/^package\s/m.test(go)) go = `package ${mod(unit)}\n\n` + go;
  w(path.join(C, 'go', mod(unit), mod(unit) + '.go'), go);
  // JS
  w(path.join(C, 'js', unit + '.mjs'), get('js'));
  // Exports: the C header compiles; the rest are files for their tools
  const ex = unit === 'types' ? S.EXPORTS.type : S.EXPORTS[S.PAGES[unit].kind];
  for (const [k, , ext] of ex) {
    // every export is one standalone file per page
    if (k === 'c') w(path.join(C, 'c', 'types.h'), '#include <stddef.h>\n#include <stdint.h>\n\n' + names.map(n => { const g = S.genC(n, S.TYPES[n]); return typeof g === 'string' ? g : g.code; }).join('\n\n')); // all types once, for Ghidra
    if (k === 'c') for (const n of names) w(path.join(C, 'c', `${n}.h`), text(n, 'export', k));
    else for (const n of names) w(path.join(C, 'export', `${n}.${ext}`), text(n, 'export', k));
  }
}
w(path.join(C, 'cs', 'site.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net8.0</TargetFramework><Nullable>enable</Nullable><ImplicitUsings>enable</ImplicitUsings><AllowUnsafeBlocks>true</AllowUnsafeBlocks><TreatWarningsAsErrors>true</TreatWarningsAsErrors></PropertyGroup></Project>');
w(path.join(C, 'rust', 'src', 'lib.rs'), rsMods.map(m => `pub mod ${m};`).join('\n'));
w(path.join(C, 'rust', 'Cargo.toml'), `[package]\nname = "site_check"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\n${rsDeps}`);
w(path.join(C, 'go', 'go.mod'), 'module sitecheck\n\ngo 1.22');
// Example bytes from each type's Hex tab, with the documented values, for export-check.mjs
for (const [n, t] of Object.entries(S.TYPES)) if (t.example?.hex) {
  fs.mkdirSync(path.join(C, 'samples'), { recursive: true });
  fs.writeFileSync(path.join(C, 'samples', n + '.bin'), Buffer.from(t.example.hex.replace(/\s+/g, ''), 'hex'));
  w(path.join(C, 'samples', n + '.json'), JSON.stringify(t.example.values || {}, null, 1));
}
report();
console.log(`${items.length} routes -> ${path.join(out, 'sheet.json')}\ncode -> ${C}`);
