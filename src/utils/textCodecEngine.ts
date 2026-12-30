/**
 * Pure TypeScript synchronous text encoding, decoding, and cryptographic digest engine.
 * Works identically on HTTPS and plain HTTP origins (zero dependency on window.crypto.subtle).
 */

export type CodecCategory = 'encoding' | 'hash' | 'hmac' | 'decode';

export interface CodecResultItem {
  id: string;
  label: string;
  badge?: string;
  category: CodecCategory;
  value: string;
  ok: boolean;
  error?: string;
}

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8', { fatal: false });

export function toUtf8Bytes(str: string): Uint8Array {
  return utf8Encoder.encode(str);
}

function bytesToHex(bytes: Uint8Array, uppercase = false): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return uppercase ? out.toUpperCase() : out;
}

// ============================================================
// Pure TS MD5 (RFC 1321)
// ============================================================
const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

const MD5_K = new Uint32Array(64);
for (let i = 0; i < 64; i++) {
  MD5_K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
}

function md5Bytes(msg: Uint8Array): Uint8Array {
  const bitLen = msg.length * 8;
  const padLen = ((56 - ((msg.length + 1) % 64)) + 64) % 64;
  const totalLen = msg.length + 1 + padLen + 8;
  const buf = new Uint8Array(totalLen);
  buf.set(msg);
  buf[msg.length] = 0x80;

  const dv = new DataView(buf.buffer);
  dv.setUint32(totalLen - 8, bitLen >>> 0, true);
  dv.setUint32(totalLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  const M = new Uint32Array(16);
  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let j = 0; j < 16; j++) {
      M[j] = dv.getUint32(offset + j * 4, true);
    }

    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;

    for (let i = 0; i < 64; i++) {
      let F: number;
      let g: number;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }
      const sum = (F + A + MD5_K[i] + M[g]) >>> 0;
      A = D;
      D = C;
      C = B;
      const rot = ((sum << MD5_S[i]) | (sum >>> (32 - MD5_S[i]))) >>> 0;
      B = (B + rot) >>> 0;
    }

    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const outDv = new DataView(out.buffer);
  outDv.setUint32(0, a0, true);
  outDv.setUint32(4, b0, true);
  outDv.setUint32(8, c0, true);
  outDv.setUint32(12, d0, true);
  return out;
}

// ============================================================
// Pure TS SHA-1 (FIPS 180-4)
// ============================================================
function sha1Bytes(msg: Uint8Array): Uint8Array {
  const bitLen = msg.length * 8;
  const padLen = ((56 - ((msg.length + 1) % 64)) + 64) % 64;
  const totalLen = msg.length + 1 + padLen + 8;
  const buf = new Uint8Array(totalLen);
  buf.set(msg);
  buf[msg.length] = 0x80;

  const dv = new DataView(buf.buffer);
  dv.setUint32(totalLen - 8, Math.floor(bitLen / 0x100000000) >>> 0, false);
  dv.setUint32(totalLen - 4, bitLen >>> 0, false);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;

  const W = new Uint32Array(80);
  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      W[i] = dv.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 80; i++) {
      const t = W[i - 3] ^ W[i - 8] ^ W[i - 14] ^ W[i - 16];
      W[i] = ((t << 1) | (t >>> 31)) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;

    for (let i = 0; i < 80; i++) {
      let f: number;
      let k: number;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const temp = ((((a << 5) | (a >>> 27)) >>> 0) + f + e + k + W[i]) >>> 0;
      e = d;
      d = c;
      c = ((b << 30) | (b >>> 2)) >>> 0;
      b = a;
      a = temp;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }

  const out = new Uint8Array(20);
  const outDv = new DataView(out.buffer);
  outDv.setUint32(0, h0, false);
  outDv.setUint32(4, h1, false);
  outDv.setUint32(8, h2, false);
  outDv.setUint32(12, h3, false);
  outDv.setUint32(16, h4, false);
  return out;
}

// ============================================================
// Pure TS SHA-256 (FIPS 180-4)
// ============================================================
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr32(x: number, n: number): number {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}

function sha256Bytes(msg: Uint8Array): Uint8Array {
  const bitLen = msg.length * 8;
  const padLen = ((56 - ((msg.length + 1) % 64)) + 64) % 64;
  const totalLen = msg.length + 1 + padLen + 8;
  const buf = new Uint8Array(totalLen);
  buf.set(msg);
  buf[msg.length] = 0x80;

  const dv = new DataView(buf.buffer);
  dv.setUint32(totalLen - 8, Math.floor(bitLen / 0x100000000) >>> 0, false);
  dv.setUint32(totalLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const W = new Uint32Array(64);
  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      W[i] = dv.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = (rotr32(W[i - 15], 7) ^ rotr32(W[i - 15], 18) ^ (W[i - 15] >>> 3)) >>> 0;
      const s1 = (rotr32(W[i - 2], 17) ^ rotr32(W[i - 2], 19) ^ (W[i - 2] >>> 10)) >>> 0;
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = (rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const temp1 = (h + S1 + ch + SHA256_K[i] + W[i]) >>> 0;
      const S0 = (rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outDv = new DataView(out.buffer);
  outDv.setUint32(0, h0, false);
  outDv.setUint32(4, h1, false);
  outDv.setUint32(8, h2, false);
  outDv.setUint32(12, h3, false);
  outDv.setUint32(16, h4, false);
  outDv.setUint32(20, h5, false);
  outDv.setUint32(24, h6, false);
  outDv.setUint32(28, h7, false);
  return out;
}

// ============================================================
// Pure TS SHA-512 (FIPS 180-4, using BigInt)
// ============================================================
const MASK64 = 0xffffffffffffffffn;
const SHA512_K: bigint[] = [
  0x428a2f98d728ae22n, 0x7137449123ef65cdn, 0xb5c0fbcfec4d3b2fn, 0xe9b5dba58189dbbcn,
  0x3956c25bf348b538n, 0x59f111f1b605d019n, 0x923f82a4af194f9bn, 0xab1c5ed5da6d8118n,
  0xd807aa98a3030242n, 0x12835b0145706fben, 0x243185be4ee4b28cn, 0x550c7dc3d5ffb4e2n,
  0x72be5d74f27b896fn, 0x80deb1fe3b1696b1n, 0x9bdc06a725c71235n, 0xc19bf174cf692694n,
  0xe49b69c19ef14ad2n, 0xefbe4786384f25e3n, 0x0fc19dc68b8cd5b5n, 0x240ca1cc77ac9c65n,
  0x2de92c6f592b0275n, 0x4a7484aa6ea6e483n, 0x5cb0a9dcbd41fbd4n, 0x76f988da831153b5n,
  0x983e5152ee66dfabn, 0xa831c66d2db43210n, 0xb00327c898fb213fn, 0xbf597fc7beef0ee4n,
  0xc6e00bf33da88fc2n, 0xd5a79147930aa725n, 0x06ca6351e003826fn, 0x142929670a0e6e70n,
  0x27b70a8546d22ffcn, 0x2e1b21385c26c926n, 0x4d2c6dfc5ac42aedn, 0x53380d139d95b3dfn,
  0x650a73548baf63den, 0x766a0abb3c77b2a8n, 0x81c2c92e47edaee6n, 0x92722c851482353bn,
  0xa2bfe8a14cf10364n, 0xa81a664bbc423001n, 0xc24b8b70d0f89791n, 0xc76c51a30654be30n,
  0xd192e819d6ef5218n, 0xd69906245565a910n, 0xf40e35855771202an, 0x106aa07032bbd1b8n,
  0x19a4c116b8d2d0c8n, 0x1e376c085141ab53n, 0x2748774cdf8eeb99n, 0x34b0bcb5e19b48a8n,
  0x391c0cb3c5c95a63n, 0x4ed8aa4ae3418acbn, 0x5b9cca4f7763e373n, 0x682e6ff3d6b2b8a3n,
  0x748f82ee5defb2fcn, 0x78a5636f43172f60n, 0x84c87814a1f0ab72n, 0x8cc702081a6439ecn,
  0x90befffa23631e28n, 0xa4506cebde82bde9n, 0xbef9a3f7b2c67915n, 0xc67178f2e372532bn,
  0xca273eceea26619cn, 0xd186b8c721c0c207n, 0xeada7dd6cde0eb1en, 0xf57d4f7fee6ed178n,
  0x06f067aa72176fban, 0x0a637dc5a2c898a6n, 0x113f9804bef90daen, 0x1b710b35131c471bn,
  0x28db77f523047d84n, 0x32caab7b40c72493n, 0x3c9ebe0a15c9bebcn, 0x431d67c49c100d4cn,
  0x4cc5d4becb3e42b6n, 0x597f299cfc657e2an, 0x5fcb6fab3ad6faecn, 0x6c44198c4a475817n,
];

function rotr64(x: bigint, n: bigint): bigint {
  return ((x >> n) | ((x << (64n - n)) & MASK64)) & MASK64;
}

function sha512Bytes(msg: Uint8Array): Uint8Array {
  const bitLen = BigInt(msg.length) * 8n;
  const padLen = ((112 - ((msg.length + 1) % 128)) + 128) % 128;
  const totalLen = msg.length + 1 + padLen + 16;
  const buf = new Uint8Array(totalLen);
  buf.set(msg);
  buf[msg.length] = 0x80;

  const dv = new DataView(buf.buffer);
  dv.setBigUint64(totalLen - 16, bitLen >> 64n, false);
  dv.setBigUint64(totalLen - 8, bitLen & MASK64, false);

  let h0 = 0x6a09e667f3bcc908n;
  let h1 = 0xbb67ae8584caa73bn;
  let h2 = 0x3c6ef372fe94f82bn;
  let h3 = 0xa54ff53a5f1d36f1n;
  let h4 = 0x510e527fade682d1n;
  let h5 = 0x9b05688c2b3e6c1fn;
  let h6 = 0x1f83d9abfb41bd6bn;
  let h7 = 0x5be0cd19137e2179n;

  const W = new Array<bigint>(80);
  for (let offset = 0; offset < totalLen; offset += 128) {
    for (let i = 0; i < 16; i++) {
      W[i] = dv.getBigUint64(offset + i * 8, false);
    }
    for (let i = 16; i < 80; i++) {
      const s0 = rotr64(W[i - 15], 1n) ^ rotr64(W[i - 15], 8n) ^ (W[i - 15] >> 7n);
      const s1 = rotr64(W[i - 2], 19n) ^ rotr64(W[i - 2], 61n) ^ (W[i - 2] >> 6n);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) & MASK64;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 80; i++) {
      const S1 = rotr64(e, 14n) ^ rotr64(e, 18n) ^ rotr64(e, 41n);
      const ch = (e & f) ^ ((~e & MASK64) & g);
      const temp1 = (h + S1 + ch + SHA512_K[i] + W[i]) & MASK64;
      const S0 = rotr64(a, 28n) ^ rotr64(a, 34n) ^ rotr64(a, 39n);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) & MASK64;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) & MASK64;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) & MASK64;
    }

    h0 = (h0 + a) & MASK64;
    h1 = (h1 + b) & MASK64;
    h2 = (h2 + c) & MASK64;
    h3 = (h3 + d) & MASK64;
    h4 = (h4 + e) & MASK64;
    h5 = (h5 + f) & MASK64;
    h6 = (h6 + g) & MASK64;
    h7 = (h7 + h) & MASK64;
  }

  const out = new Uint8Array(64);
  const outDv = new DataView(out.buffer);
  outDv.setBigUint64(0, h0, false);
  outDv.setBigUint64(8, h1, false);
  outDv.setBigUint64(16, h2, false);
  outDv.setBigUint64(24, h3, false);
  outDv.setBigUint64(32, h4, false);
  outDv.setBigUint64(40, h5, false);
  outDv.setBigUint64(48, h6, false);
  outDv.setBigUint64(56, h7, false);
  return out;
}

// ============================================================
// Generic HMAC (RFC 2104)
// ============================================================
function hmacBytes(
  hashFn: (data: Uint8Array) => Uint8Array,
  blockSize: number,
  keyBytes: Uint8Array,
  msgBytes: Uint8Array
): Uint8Array {
  let k = keyBytes.length > blockSize ? hashFn(keyBytes) : keyBytes;
  const kPad = new Uint8Array(blockSize);
  kPad.set(k);

  const oPad = new Uint8Array(blockSize + hashFn(new Uint8Array(0)).length);
  const iPad = new Uint8Array(blockSize + msgBytes.length);
  for (let i = 0; i < blockSize; i++) {
    oPad[i] = kPad[i] ^ 0x5c;
    iPad[i] = kPad[i] ^ 0x36;
  }
  iPad.set(msgBytes, blockSize);
  const innerHash = hashFn(iPad);
  oPad.set(innerHash, blockSize);
  return hashFn(oPad);
}

// ============================================================
// Encoders & Decoders
// ============================================================
export function encodeBase64Utf8(str: string): string {
  const bytes = toUtf8Bytes(str);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function encodeBase64Url(str: string): string {
  return encodeBase64Utf8(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeBase64Utf8(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const cleaned = raw.trim().replace(/\s+/g, '');
  if (!cleaned) return { ok: false, error: '空内容' };
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(cleaned)) {
    return { ok: false, error: '包含非 Base64 字符' };
  }
  try {
    const std = cleaned.replace(/-/g, '+').replace(/_/g, '/');
    const padded = std + '='.repeat((4 - (std.length % 4)) % 4);
    const bin = atob(padded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { ok: true, value: utf8Decoder.decode(bytes) };
  } catch {
    return { ok: false, error: 'Base64 解码失败' };
  }
}

export function encodeUnicodeEscape(str: string): string {
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x20 || code > 0x7e) {
      out += `\\u${code.toString(16).padStart(4, '0')}`;
    } else {
      out += str[i];
    }
  }
  return out;
}

export function decodeUnicodeEscape(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  if (!/\\u[0-9a-fA-F]{4}|\\u\{[0-9a-fA-F]+\}|\\x[0-9a-fA-F]{2}/.test(raw)) {
    return { ok: false, error: '未检测到 \\uXXXX / \\xXX 转义序列' };
  }
  const value = raw
    .replace(/\\u\{([0-9a-fA-F]+)\}/g, (_, hex) => {
      try {
        return String.fromCodePoint(parseInt(hex, 16));
      } catch {
        return _;
      }
    })
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  return { ok: true, value };
}

const HTML_ENCODE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function encodeHtmlEntities(str: string): string {
  return str.replace(/[&<>"']/g, (ch) => HTML_ENCODE_MAP[ch] || ch);
}

const HTML_NAMED_DECODE: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function decodeHtmlEntities(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  if (!/&(?:#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/.test(raw)) {
    return { ok: false, error: '未检测到 HTML 实体' };
  }
  const value = raw.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const cp = parseInt(body.slice(2), 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : full;
    }
    if (body.startsWith('#')) {
      const cp = parseInt(body.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : full;
    }
    return HTML_NAMED_DECODE[body.toLowerCase()] ?? full;
  });
  return { ok: true, value };
}

export function decodeHexUtf8(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const cleaned = raw.trim().replace(/(?:0x|\\x)/gi, '').replace(/[\s,:-]+/g, '');
  if (!cleaned || cleaned.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(cleaned)) {
    return { ok: false, error: '非合法偶数位十六进制字符串' };
  }
  const bytes = new Uint8Array(cleaned.length / 2);
  for (let i = 0; i < cleaned.length; i += 2) {
    bytes[i / 2] = parseInt(cleaned.slice(i, i + 2), 16);
  }
  return { ok: true, value: utf8Decoder.decode(bytes) };
}

export function decodeJwt(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = raw.trim().replace(/^Bearer\s+/i, '');
  const parts = trimmed.split('.');
  if (parts.length !== 3) return { ok: false, error: '非三段式 JWT 格式' };
  const h = decodeBase64Utf8(parts[0]);
  const p = decodeBase64Utf8(parts[1]);
  if (!h.ok || !p.ok) return { ok: false, error: 'JWT 段 Base64 解码失败' };
  try {
    const headerObj = JSON.parse(h.value);
    const payloadObj = JSON.parse(p.value);
    return {
      ok: true,
      value: JSON.stringify({ header: headerObj, payload: payloadObj }, null, 2),
    };
  } catch {
    return { ok: false, error: 'JWT Header/Payload 非合法 JSON' };
  }
}

export function decodeTimestamp(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!/^\d{10}(?:\d{3})?$/.test(trimmed)) {
    return { ok: false, error: '非 10 位或 13 位 Unix 时间戳' };
  }
  const ms = trimmed.length === 10 ? Number(trimmed) * 1000 : Number(trimmed);
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return { ok: false, error: '无效时间戳' };
  const pad = (n: number) => String(n).padStart(2, '0');
  const localStr = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  return {
    ok: true,
    value: `本地时间: ${localStr}\nUTC ISO: ${d.toISOString()}`,
  };
}

// ============================================================
// Batch Generators for UI
// ============================================================
export function computeAllEncodings(
  input: string,
  options: { uppercaseHash?: boolean; hmacKey?: string } = {}
): CodecResultItem[] {
  if (!input) return [];
  const { uppercaseHash = false, hmacKey = '' } = options;
  const bytes = toUtf8Bytes(input);
  const md5Full = bytesToHex(md5Bytes(bytes), uppercaseHash);

  const items: CodecResultItem[] = [
    {
      id: 'base64',
      label: 'Base64',
      badge: '编码',
      category: 'encoding',
      value: encodeBase64Utf8(input),
      ok: true,
    },
    {
      id: 'base64url',
      label: 'Base64 URL-Safe',
      badge: '编码',
      category: 'encoding',
      value: encodeBase64Url(input),
      ok: true,
    },
    {
      id: 'urlencode-component',
      label: 'URL Encode (Component)',
      badge: '编码',
      category: 'encoding',
      value: encodeURIComponent(input),
      ok: true,
    },
    {
      id: 'urlencode-uri',
      label: 'URL Encode (Full URI)',
      badge: '编码',
      category: 'encoding',
      value: encodeURI(input),
      ok: true,
    },
    {
      id: 'unicode',
      label: 'Unicode (\\uXXXX)',
      badge: '编码',
      category: 'encoding',
      value: encodeUnicodeEscape(input),
      ok: true,
    },
    {
      id: 'html-entity',
      label: 'HTML 实体编码',
      badge: '编码',
      category: 'encoding',
      value: encodeHtmlEntities(input),
      ok: true,
    },
    {
      id: 'hex',
      label: 'Hex (UTF-8 十六进制)',
      badge: '编码',
      category: 'encoding',
      value: bytesToHex(bytes, uppercaseHash),
      ok: true,
    },
    {
      id: 'md5-32',
      label: 'MD5 (32位)',
      badge: '哈希',
      category: 'hash',
      value: md5Full,
      ok: true,
    },
    {
      id: 'md5-16',
      label: 'MD5 (16位)',
      badge: '哈希',
      category: 'hash',
      value: md5Full.slice(8, 24),
      ok: true,
    },
    {
      id: 'sha1',
      label: 'SHA-1',
      badge: '哈希',
      category: 'hash',
      value: bytesToHex(sha1Bytes(bytes), uppercaseHash),
      ok: true,
    },
    {
      id: 'sha256',
      label: 'SHA-256',
      badge: '哈希',
      category: 'hash',
      value: bytesToHex(sha256Bytes(bytes), uppercaseHash),
      ok: true,
    },
    {
      id: 'sha512',
      label: 'SHA-512',
      badge: '哈希',
      category: 'hash',
      value: bytesToHex(sha512Bytes(bytes), uppercaseHash),
      ok: true,
    },
  ];

  if (hmacKey) {
    const keyBytes = toUtf8Bytes(hmacKey);
    items.push(
      {
        id: 'hmac-md5',
        label: 'HMAC-MD5',
        badge: 'HMAC',
        category: 'hmac',
        value: bytesToHex(hmacBytes(md5Bytes, 64, keyBytes, bytes), uppercaseHash),
        ok: true,
      },
      {
        id: 'hmac-sha1',
        label: 'HMAC-SHA1',
        badge: 'HMAC',
        category: 'hmac',
        value: bytesToHex(hmacBytes(sha1Bytes, 64, keyBytes, bytes), uppercaseHash),
        ok: true,
      },
      {
        id: 'hmac-sha256',
        label: 'HMAC-SHA256',
        badge: 'HMAC',
        category: 'hmac',
        value: bytesToHex(hmacBytes(sha256Bytes, 64, keyBytes, bytes), uppercaseHash),
        ok: true,
      },
      {
        id: 'hmac-sha512',
        label: 'HMAC-SHA512',
        badge: 'HMAC',
        category: 'hmac',
        value: bytesToHex(hmacBytes(sha512Bytes, 128, keyBytes, bytes), uppercaseHash),
        ok: true,
      }
    );
  }

  return items;
}

export function computeAllDecodings(input: string): CodecResultItem[] {
  if (!input.trim()) return [];
  const items: CodecResultItem[] = [];

  // 1. URL Decode
  try {
    const decoded = decodeURIComponent(input.replace(/\+/g, '%20'));
    const changed = decoded !== input;
    items.push({
      id: 'urldecode',
      label: 'URL Decode',
      badge: changed ? '命中' : '无变化',
      category: 'decode',
      value: decoded,
      ok: true,
    });
  } catch {
    items.push({
      id: 'urldecode',
      label: 'URL Decode',
      category: 'decode',
      value: '',
      ok: false,
      error: '包含非法 % 编码序列',
    });
  }

  // 2. Base64 / Base64URL Decode
  const b64 = decodeBase64Utf8(input);
  items.push({
    id: 'base64-decode',
    label: 'Base64 / Base64URL 解码',
    badge: b64.ok ? '解码' : undefined,
    category: 'decode',
    value: b64.ok ? b64.value : '',
    ok: b64.ok,
    error: b64.ok ? undefined : b64.error,
  });

  // 3. JWT Decode
  const jwt = decodeJwt(input);
  items.push({
    id: 'jwt-decode',
    label: 'JWT Payload 解析',
    badge: jwt.ok ? 'JWT' : undefined,
    category: 'decode',
    value: jwt.ok ? jwt.value : '',
    ok: jwt.ok,
    error: jwt.ok ? undefined : jwt.error,
  });

  // 4. Unicode Unescape
  const uni = decodeUnicodeEscape(input);
  items.push({
    id: 'unicode-decode',
    label: 'Unicode 反转义',
    badge: uni.ok ? '反转义' : undefined,
    category: 'decode',
    value: uni.ok ? uni.value : '',
    ok: uni.ok,
    error: uni.ok ? undefined : uni.error,
  });

  // 5. HTML Entity Decode
  const html = decodeHtmlEntities(input);
  items.push({
    id: 'html-decode',
    label: 'HTML 实体解码',
    badge: html.ok ? '反转义' : undefined,
    category: 'decode',
    value: html.ok ? html.value : '',
    ok: html.ok,
    error: html.ok ? undefined : html.error,
  });

  // 6. Hex Decode
  const hex = decodeHexUtf8(input);
  items.push({
    id: 'hex-decode',
    label: 'Hex 十六进制转文本',
    badge: hex.ok ? '解码' : undefined,
    category: 'decode',
    value: hex.ok ? hex.value : '',
    ok: hex.ok,
    error: hex.ok ? undefined : hex.error,
  });

  // 7. Unix Timestamp Decode
  const ts = decodeTimestamp(input);
  if (ts.ok) {
    items.unshift({
      id: 'timestamp-decode',
      label: 'Unix 时间戳解析',
      badge: '时间',
      category: 'decode',
      value: ts.value,
      ok: true,
    });
  }

  // Put valid & changed items first so useful decodings appear right at the top
  return items.sort((a, b) => {
    const score = (x: CodecResultItem) => {
      if (!x.ok) return 0;
      if (x.id === 'jwt-decode' || x.id === 'timestamp-decode') return 4;
      if (x.value !== input) return 3;
      return 2;
    };
    return score(b) - score(a);
  });
}
