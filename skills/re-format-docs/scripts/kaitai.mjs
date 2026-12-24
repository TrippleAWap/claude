// Shared by export-check.mjs and sample-check.mjs: load the npm tools, compile a .ksy, parse with it.
import path from 'node:path';
import { createRequire } from 'node:module';

export const PACKAGES = 'kaitai-struct-compiler kaitai-struct js-yaml @apidevtools/swagger-parser @asyncapi/parser mermaid';

/** loader for packages under <tools>/node_modules; says what to install instead of throwing a stack trace */
export function loader(tools, die) {
  const req = createRequire(path.resolve(tools, 'node_modules', 'x.js'));
  const need = m => { try { return req(m); } catch { die(`"${m}" is not installed under ${tools}. Run: npm i --prefix "${tools}" ${PACKAGES}`); } };
  need.resolve = m => { need(m); return req.resolve(m); };
  return need;
}

/** {yaml, compile(spec) -> root class or null, Stream} */
export function kaitai(need) {
  const yaml = need('js-yaml'), ksc = need('kaitai-struct-compiler'), Stream = need('kaitai-struct/KaitaiStream');
  // The JS runtime returns 64-bit integers as rounded Numbers (and small negative s8 values wrong).
  // Return the exact value, as a BigInt only when a Number cannot hold it.
  for (const [k, get, le] of [['readU8le', 'getBigUint64', true], ['readU8be', 'getBigUint64', false], ['readS8le', 'getBigInt64', true], ['readS8be', 'getBigInt64', false]])
    Stream.prototype[k] = function () {
      const b = this.readBytes(8), v = new DataView(b.buffer, b.byteOffset, 8)[get](0, le), n = Number(v);
      return Number.isSafeInteger(n) ? n : v;
    };
  const compile = async (spec, debug = false) => {
    const code = Object.values(await ksc.compile('javascript', spec, null, debug))[0];
    if (!code) return null;
    const mod = { exports: {} };
    new Function('module', 'exports', 'require', code)(mod, mod.exports, x => x.endsWith('KaitaiStream') ? Stream : need(x));
    return Object.values(mod.exports)[0];
  };
  return { yaml, compile, Stream };
}
