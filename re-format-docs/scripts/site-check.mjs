#!/usr/bin/env node
// Check a docs site built from assets/site-template.html.
//
//   node site-check.mjs <site/index.html> <out-dir>
//
// Writes, under <out-dir>:
//   index.html + sheet.json   every page x view route, for mockup-sheet's shoot.mjs
//                             (node <mockup-sheet>/scripts/shoot.mjs <out-dir>; exit 2 = JS errors)
//   code/<lang>/...           the text of every Code and Export view, laid out to compile:
//     cpp/   clang++ / g++ -std=c++20 -fsyntax-only (one namespace per unit)
//     cs/    dotnet build              rust/  cargo check (--offline if deps are cached)
//     go/    go vet ./... && go build ./... && gofmt -l .
//     js/    node --check each file, then import it      c/  clang -x c -fsyntax-only
//     samples/<Type>.bin/.json the Hex tab's example bytes and documented values
//     export/<page>.<ext>      ImHex, 010 Editor, Kaitai, OpenAPI, AsyncAPI, Mermaid: one standalone
//                              file per page (check them with export-check.mjs)
// All struct/enum pages share one namespace/package/module (they reference each other);
// each HTTP, WebSocket and state-machine page gets its own.
import fs from 'node:fs';
import path from 'node:path';

const [, , html, out] = process.argv;
if (!html || !out) { console.error('usage: node site-check.mjs <index.html> <out-dir>'); process.exit(1); }
const src = fs.readFileSync(html, 'utf8');
const js = [...src.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n');

// Run the page script with a do-nothing DOM; page functions are pure string builders.
const P = new Proxy(function () {}, { get: (t, k) => k === Symbol.toPrimitive ? () => '' : P, apply: () => P, set: () => true, construct: () => P });
Object.assign(globalThis, { document: P, window: P, location: { hash: '' }, localStorage: { getItem: () => null, setItem() {} } });
const S = new Function(js + `
return {TYPES, PAGES, CODE_LANGS, EXPORTS, typePage, httpPage, wsPage, smPage, last: () => LASTCODE};`)();

const VIEWS = { http: ['request', 'responses', 'exchange'], ws: ['messages', 'sequence', 'transcript'], sm: ['diagram', 'transitions', 'matrix'] };
const pageFn = { http: S.httpPage, ws: S.wsPage, sm: S.smPage };
const text = (name, mode, k) => {
  if (S.TYPES[name]) S.typePage(name, mode, k); else pageFn[S.PAGES[name].kind](name, mode, k);
  return S.last();
};
const mod = n => n.replace(/[^A-Za-z0-9]/g, '').toLowerCase();

// ---- routes for the screenshot smoke test
const items = [{ label: 'overview', file: 'index.html#/', caption: '.' }];
const add = (n, v) => items.push({ label: `${n} ${v}`, file: `index.html#/${n}/${v}`, caption: '.' });
for (const [n, ty] of Object.entries(S.TYPES)) {
  add(n, 'table'); if (ty.example) add(n, 'hex');
  for (const [k] of S.CODE_LANGS) add(n, 'code/' + k);
  for (const [k] of S.EXPORTS.type) add(n, 'export/' + k);
}
for (const [n, p] of Object.entries(S.PAGES)) {
  for (const v of VIEWS[p.kind] || []) add(n, v);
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
  const deps = n => (S.TYPES[n].fields || []).map(f => f.t.name || f.t.of).filter(x => S.TYPES[x]);
  while (left.length) { const i = left.findIndex(n => deps(n).every(d => done.includes(d))); done.push(...left.splice(i < 0 ? 0 : i, 1)); }
  return done;
})();
const units = [['types', typeOrder], ...Object.keys(S.PAGES).map(n => [n, [n]])];
const CPP_PRELUDE = '#pragma once\n#include <array>\n#include <bit>\n#include <cstddef>\n#include <cstdint>\n#include <optional>\n#include <string>\n#include <variant>\n#include <vector>\n';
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
    // C headers concatenate into one unit; every other export is one standalone file per page
    if (k === 'c') w(path.join(C, 'c', unit + '.h'), names.map(n => text(n, 'export', k)).join('\n\n'));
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
  w(path.join(C, 'samples', n + '.json'), JSON.stringify(t.example.values, null, 1));
}
console.log(`${items.length} routes -> ${path.join(out, 'sheet.json')}\ncode -> ${C}`);
