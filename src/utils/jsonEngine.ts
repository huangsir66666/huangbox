export interface JsonDiagnostic {
  start: number;
  end: number;
  line: number;
  column: number;
  token: string;
  message: string;
}

export interface JsonParseOutcome {
  ok: boolean;
  value?: unknown;
  strictValid: boolean;
  relaxedApplied: boolean;
  errors: JsonDiagnostic[];
}

export interface JsonStats {
  bytes: number;
  nodes: number;
  keys: number;
  maxDepth: number;
  rootType: string;
}

type TokenKind =
  | 'lbrace'
  | 'rbrace'
  | 'lbracket'
  | 'rbracket'
  | 'colon'
  | 'comma'
  | 'string'
  | 'number'
  | 'ident'
  | 'invalid'
  | 'eof';

interface Token {
  kind: TokenKind;
  raw: string;
  value?: string | number;
  start: number;
  end: number;
  line: number;
  column: number;
  error?: string;
}

function buildLineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') starts.push(i + 1);
  }
  return starts;
}

function offsetToLineCol(lineStarts: number[], offset: number): { line: number; column: number } {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  const lineIdx = Math.max(0, hi);
  return {
    line: lineIdx + 1,
    column: offset - lineStarts[lineIdx] + 1,
  };
}

function isIdentStart(ch: string): boolean {
  return /[A-Za-z_$]/.test(ch);
}

function isIdentPart(ch: string): boolean {
  return /[A-Za-z0-9_$-]/.test(ch);
}

function isDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9';
}

function decodeEscape(text: string, i: number): { char: string; nextIndex: number } {
  const esc = text[i];
  switch (esc) {
    case '"':
    case "'":
    case '\\':
    case '/':
      return { char: esc, nextIndex: i + 1 };
    case 'b':
      return { char: '\b', nextIndex: i + 1 };
    case 'f':
      return { char: '\f', nextIndex: i + 1 };
    case 'n':
      return { char: '\n', nextIndex: i + 1 };
    case 'r':
      return { char: '\r', nextIndex: i + 1 };
    case 't':
      return { char: '\t', nextIndex: i + 1 };
    case 'u': {
      const hex = text.slice(i + 1, i + 5);
      if (/^[0-9a-fA-F]{4}$/.test(hex)) {
        return { char: String.fromCharCode(parseInt(hex, 16)), nextIndex: i + 5 };
      }
      return { char: 'u', nextIndex: i + 1 };
    }
    default:
      return { char: esc ?? '', nextIndex: i + 1 };
  }
}

function tokenizeRelaxedJson(text: string, lineStarts: number[]): {
  tokens: Token[];
  lexErrors: JsonDiagnostic[];
  usedRelaxed: boolean;
} {
  const tokens: Token[] = [];
  const lexErrors: JsonDiagnostic[] = [];
  let usedRelaxed = false;
  let i = 0;
  const len = text.length;

  const pushLoc = (offset: number) => offsetToLineCol(lineStarts, offset);

  while (i < len) {
    const ch = text[i];

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i++;
      continue;
    }

    // Single-line // comment
    if (ch === '/' && text[i + 1] === '/') {
      usedRelaxed = true;
      i += 2;
      while (i < len && text[i] !== '\n') i++;
      continue;
    }

    // Python # comment
    if (ch === '#') {
      usedRelaxed = true;
      i++;
      while (i < len && text[i] !== '\n') i++;
      continue;
    }

    // Block /* ... */ comment
    if (ch === '/' && text[i + 1] === '*') {
      usedRelaxed = true;
      const start = i;
      const loc = pushLoc(start);
      i += 2;
      let closed = false;
      while (i < len) {
        if (text[i] === '*' && text[i + 1] === '/') {
          i += 2;
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) {
        lexErrors.push({
          start,
          end: Math.min(len, start + 2),
          line: loc.line,
          column: loc.column,
          token: '/*',
          message: '块注释 /* 未闭合',
        });
      }
      continue;
    }

    const start = i;
    const loc = pushLoc(start);

    // Punctuation
    if (ch === '{') {
      tokens.push({ kind: 'lbrace', raw: '{', start, end: ++i, ...loc });
      continue;
    }
    if (ch === '}') {
      tokens.push({ kind: 'rbrace', raw: '}', start, end: ++i, ...loc });
      continue;
    }
    if (ch === '[') {
      tokens.push({ kind: 'lbracket', raw: '[', start, end: ++i, ...loc });
      continue;
    }
    if (ch === ']') {
      tokens.push({ kind: 'rbracket', raw: ']', start, end: ++i, ...loc });
      continue;
    }
    if (ch === ':') {
      tokens.push({ kind: 'colon', raw: ':', start, end: ++i, ...loc });
      continue;
    }
    if (ch === ',') {
      tokens.push({ kind: 'comma', raw: ',', start, end: ++i, ...loc });
      continue;
    }

    // Strings ("..." or '...')
    if (ch === '"' || ch === "'") {
      if (ch === "'") usedRelaxed = true;
      const quote = ch;
      i++;
      let out = '';
      let closed = false;
      while (i < len) {
        const c = text[i];
        if (c === '\\') {
          if (i + 1 < len) {
            const dec = decodeEscape(text, i + 1);
            out += dec.char;
            i = dec.nextIndex;
            continue;
          }
          i++;
          break;
        }
        if (c === quote) {
          i++;
          closed = true;
          break;
        }
        if (c === '\n' || c === '\r') {
          break;
        }
        out += c;
        i++;
      }
      if (!closed) {
        const raw = text.slice(start, i);
        lexErrors.push({
          start,
          end: Math.max(start + 1, i),
          line: loc.line,
          column: loc.column,
          token: raw,
          message: `字符串未闭合（缺少 ${quote}）`,
        });
        tokens.push({
          kind: 'string',
          raw,
          value: out,
          start,
          end: i,
          ...loc,
          error: 'unterminated',
        });
      } else {
        tokens.push({
          kind: 'string',
          raw: text.slice(start, i),
          value: out,
          start,
          end: i,
          ...loc,
        });
      }
      continue;
    }

    // Numbers (supports optional +/-, leading dot, hex 0x..., scientific notation)
    if (
      isDigit(ch) ||
      ((ch === '-' || ch === '+') &&
        i + 1 < len &&
        (isDigit(text[i + 1]) || text[i + 1] === '.' || text.slice(i + 1, i + 9) === 'Infinity')) ||
      (ch === '.' && i + 1 < len && isDigit(text[i + 1]))
    ) {
      // Handle -Infinity / +Infinity
      if ((ch === '-' || ch === '+') && text.slice(i + 1, i + 9) === 'Infinity') {
        usedRelaxed = true;
        i += 9;
        tokens.push({
          kind: 'ident',
          raw: text.slice(start, i),
          start,
          end: i,
          ...loc,
        });
        continue;
      }

      if (ch === '+' || ch === '.') usedRelaxed = true;
      if (ch === '-' || ch === '+') i++;

      if (text[i] === '0' && (text[i + 1] === 'x' || text[i + 1] === 'X')) {
        usedRelaxed = true;
        i += 2;
        while (i < len && /[0-9a-fA-F]/.test(text[i])) i++;
      } else {
        while (i < len && isDigit(text[i])) i++;
        if (text[i] === '.') {
          i++;
          while (i < len && isDigit(text[i])) i++;
        }
        if (text[i] === 'e' || text[i] === 'E') {
          i++;
          if (text[i] === '+' || text[i] === '-') i++;
          while (i < len && isDigit(text[i])) i++;
        }
      }

      // Check for trailing invalid identifier characters glued to number (e.g. 123abc)
      if (i < len && /[A-Za-z_$]/.test(text[i])) {
        while (i < len && /[A-Za-z0-9_$-]/.test(text[i])) i++;
        const raw = text.slice(start, i);
        lexErrors.push({
          start,
          end: i,
          line: loc.line,
          column: loc.column,
          token: raw,
          message: `无效数字 "${raw}"`,
        });
        tokens.push({ kind: 'invalid', raw, start, end: i, ...loc });
        continue;
      }

      const raw = text.slice(start, i);
      const num = Number(raw);
      if (Number.isNaN(num)) {
        lexErrors.push({
          start,
          end: i,
          line: loc.line,
          column: loc.column,
          token: raw,
          message: `无法解析数字 "${raw}"`,
        });
        tokens.push({ kind: 'invalid', raw, start, end: i, ...loc });
      } else {
        tokens.push({ kind: 'number', raw, value: num, start, end: i, ...loc });
      }
      continue;
    }

    // Identifiers & MongoDB helpers like ObjectId("..."), ISODate("..."), NumberLong(42)
    if (isIdentStart(ch)) {
      i++;
      while (i < len && isIdentPart(text[i])) i++;
      const word = text.slice(start, i);

      // Check for MongoDB helper function call: ObjectId("..."), ISODate("..."), NumberLong(123)
      if (
        /^(ObjectId|ISODate|UUID|NumberDecimal|NumberLong|NumberInt)$/.test(word) &&
        text[i] === '('
      ) {
        const closeParen = text.indexOf(')', i + 1);
        if (closeParen !== -1 && closeParen - i <= 80) {
          const inner = text.slice(i + 1, closeParen).trim();
          const strMatch = inner.match(/^(['"])(.*)\1$/);
          const numMatch = inner.match(/^-?\d+$/);
          if (strMatch && /^(ObjectId|ISODate|UUID|NumberDecimal)$/.test(word)) {
            usedRelaxed = true;
            i = closeParen + 1;
            tokens.push({
              kind: 'string',
              raw: text.slice(start, i),
              value: strMatch[2],
              start,
              end: i,
              ...loc,
            });
            continue;
          }
          if ((numMatch || (strMatch && /^-?\d+$/.test(strMatch[2]))) && /^Number(Long|Int)$/.test(word)) {
            usedRelaxed = true;
            i = closeParen + 1;
            const nVal = Number(numMatch ? numMatch[0] : strMatch![2]);
            tokens.push({
              kind: 'number',
              raw: text.slice(start, i),
              value: nVal,
              start,
              end: i,
              ...loc,
            });
            continue;
          }
        }
      }

      tokens.push({ kind: 'ident', raw: word, start, end: i, ...loc });
      continue;
    }

    // Unknown/invalid character
    i++;
    const raw = text.slice(start, i);
    lexErrors.push({
      start,
      end: i,
      line: loc.line,
      column: loc.column,
      token: raw,
      message: `非法字符 "${raw}"`,
    });
    tokens.push({ kind: 'invalid', raw, start, end: i, ...loc });
  }

  const eofLoc = pushLoc(len);
  tokens.push({ kind: 'eof', raw: '', start: len, end: len, ...eofLoc });

  return { tokens, lexErrors, usedRelaxed };
}

class RelaxedJsonParser {
  private tokens: Token[];
  private pos = 0;
  public errors: JsonDiagnostic[];
  public usedRelaxed: boolean;

  constructor(tokens: Token[], lexErrors: JsonDiagnostic[], usedRelaxed: boolean) {
    this.tokens = tokens;
    this.errors = [...lexErrors];
    this.usedRelaxed = usedRelaxed;
  }

  private peek(offset = 0): Token {
    const idx = this.pos + offset;
    return this.tokens[idx] ?? this.tokens[this.tokens.length - 1];
  }

  private advance(): Token {
    const tok = this.peek();
    if (this.pos < this.tokens.length - 1) this.pos++;
    return tok;
  }

  private addError(tok: Token, message: string) {
    // Avoid duplicating exact same range
    if (this.errors.some((e) => e.start === tok.start && e.end === tok.end)) return;
    this.errors.push({
      start: tok.start,
      end: Math.max(tok.end, tok.start + 1),
      line: tok.line,
      column: tok.column,
      token: tok.raw || 'EOF',
      message,
    });
  }

  public parseRoot(): unknown {
    const val = this.parseValue();

    // Check for trailing unexpected tokens
    const next = this.peek();
    if (next.kind !== 'eof') {
      this.addError(next, `JSON 结束后存在多余内容 "${next.raw}"`);
    }

    return val;
  }

  private parseValue(): unknown {
    const tok = this.peek();

    switch (tok.kind) {
      case 'lbrace':
        return this.parseObject();
      case 'lbracket':
        return this.parseArray();
      case 'string':
        this.advance();
        return tok.value ?? '';
      case 'number':
        this.advance();
        return tok.value ?? 0;
      case 'ident':
        return this.parseKeywordLiteral();
      case 'invalid':
        this.advance();
        return null;
      case 'eof':
        this.addError(tok, '内容意外结束，缺少值');
        return null;
      default:
        this.addError(tok, `此处应为值，但遇到 "${tok.raw}"`);
        return null;
    }
  }

  private parseKeywordLiteral(): unknown {
    const tok = this.advance();
    switch (tok.raw) {
      case 'true':
        return true;
      case 'false':
        return false;
      case 'null':
        return null;
      case 'True':
        this.usedRelaxed = true;
        return true;
      case 'False':
        this.usedRelaxed = true;
        return false;
      case 'None':
      case 'undefined':
      case 'NaN':
      case 'Infinity':
      case '-Infinity':
      case '+Infinity':
        this.usedRelaxed = true;
        return null;
      default:
        this.addError(tok, `无法识别的值 "${tok.raw}"（字符串需加引号）`);
        return null;
    }
  }

  private parseObject(): Record<string, unknown> {
    const open = this.advance(); // '{'
    const obj: Record<string, unknown> = {};

    while (true) {
      const tok = this.peek();

      if (tok.kind === 'rbrace') {
        this.advance();
        return obj;
      }

      if (tok.kind === 'eof') {
        this.addError(open, '对象 "{" 未闭合，缺少 "}"');
        return obj;
      }

      // Stray comma inside object (e.g. { , "a": 1 } or { "a": 1,, "b": 2 })
      if (tok.kind === 'comma') {
        this.addError(tok, '多余的逗号 ","');
        this.advance();
        continue;
      }

      // Expect key (string or valid unquoted identifier followed by ':')
      if (tok.kind === 'string' || tok.kind === 'ident') {
        const nextTok = this.peek(1);

        // CRITICAL CHECK: A bare token without ':' (like `verified: False,sefd` before `deleted_at: None`)
        // MUST be flagged as a syntax error rather than hallucinated as a key!
        if (nextTok.kind !== 'colon') {
          if (tok.kind === 'ident') {
            this.addError(tok, `无效内容 "${tok.raw}"（缺少冒号 ":" 或多余字符）`);
          } else {
            this.addError(tok, `键 ${tok.raw} 后缺少冒号 ":"`);
          }
          this.advance();
          continue;
        }

        // Valid key + colon
        if (tok.kind === 'ident') this.usedRelaxed = true;
        const keyName = tok.kind === 'string' ? String(tok.value ?? '') : tok.raw;
        this.advance(); // consume key
        this.advance(); // consume ':'

        // Check for missing value immediately before ',' or '}'
        const valTok = this.peek();
        if (valTok.kind === 'comma' || valTok.kind === 'rbrace' || valTok.kind === 'eof') {
          this.addError(valTok.kind === 'eof' ? tok : valTok, `键 "${keyName}" 的冒号后缺少值`);
          if (valTok.kind === 'comma') this.advance();
          continue;
        }

        obj[keyName] = this.parseValue();

        // After value, expect ',' or '}'
        const sep = this.peek();
        if (sep.kind === 'comma') {
          this.advance();
          // Trailing comma before '}' is allowed in relaxed mode
          if (this.peek().kind === 'rbrace') {
            this.usedRelaxed = true;
          }
        } else if (sep.kind === 'rbrace') {
          // Will close on next iteration
        } else if (sep.kind === 'eof') {
          this.addError(open, '对象 "{" 未闭合，缺少 "}"');
          return obj;
        } else {
          // Determine whether next token is another valid key (missing comma) or stray garbage
          const isNextKey =
            (sep.kind === 'string' || sep.kind === 'ident') && this.peek(1).kind === 'colon';
          if (isNextKey) {
            this.addError(sep, `此处前缺少逗号 ","`);
          } else {
            this.addError(sep, `值后出现无效内容 "${sep.raw}"（缺少逗号 "," 或多余字符）`);
            this.advance();
            // Consume optional comma right after the stray token so parsing stays aligned
            if (this.peek().kind === 'comma') this.advance();
          }
        }
        continue;
      }

      // Unexpected token in key position
      this.addError(tok, `对象键位置出现非法内容 "${tok.raw}"`);
      this.advance();
    }
  }

  private parseArray(): unknown[] {
    const open = this.advance(); // '['
    const arr: unknown[] = [];

    while (true) {
      const tok = this.peek();

      if (tok.kind === 'rbracket') {
        this.advance();
        return arr;
      }

      if (tok.kind === 'eof') {
        this.addError(open, '数组 "[" 未闭合，缺少 "]"');
        return arr;
      }

      if (tok.kind === 'comma') {
        this.addError(tok, '多余的逗号 ","');
        this.advance();
        continue;
      }

      if (tok.kind === 'rbrace' || tok.kind === 'colon') {
        this.addError(tok, `数组中出现非法符号 "${tok.raw}"`);
        this.advance();
        continue;
      }

      arr.push(this.parseValue());

      const sep = this.peek();
      if (sep.kind === 'comma') {
        this.advance();
        if (this.peek().kind === 'rbracket') {
          this.usedRelaxed = true;
        }
      } else if (sep.kind === 'rbracket') {
        // Closes next iteration
      } else if (sep.kind === 'eof') {
        this.addError(open, '数组 "[" 未闭合，缺少 "]"');
        return arr;
      } else {
        this.addError(sep, `数组元素间缺少逗号 "," 或存在无效内容 "${sep.raw}"`);
        if (sep.kind === 'invalid' || sep.kind === 'ident') {
          this.advance();
        }
      }
    }
  }
}

function tryUnescapeDoublyEscaped(raw: string): string | null {
  const trimmed = raw.trim();
  if (
    !trimmed.startsWith('"') &&
    /\\"/.test(trimmed) &&
    (trimmed.includes('{\\"') || trimmed.includes('[\\"') || trimmed.includes('\\":'))
  ) {
    return trimmed
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\')
      .replace(/\\n/g, '\n')
      .replace(/\\t/g, '\t');
  }
  return null;
}

function tryParseStrict(raw: string): { ok: true; value: unknown; unwrapped: boolean } | { ok: false } {
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed === 'string') {
      const inner = parsed.trim();
      if (
        (inner.startsWith('{') && inner.endsWith('}')) ||
        (inner.startsWith('[') && inner.endsWith(']'))
      ) {
        try {
          return { ok: true, value: JSON.parse(inner), unwrapped: true };
        } catch {
          // keep string
        }
      }
    }
    return { ok: true, value: parsed, unwrapped: false };
  } catch {
    return { ok: false };
  }
}

function tryParseNdjsonStrictOrRelaxed(raw: string): { ok: boolean; value?: unknown[] } {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return { ok: false };
  if (!lines.every((l) => (l.startsWith('{') && l.endsWith('}')) || (l.startsWith('[') && l.endsWith(']')))) {
    return { ok: false };
  }

  const items: unknown[] = [];
  for (const line of lines) {
    const ls = buildLineStarts(line);
    const { tokens, lexErrors, usedRelaxed } = tokenizeRelaxedJson(line, ls);
    const parser = new RelaxedJsonParser(tokens, lexErrors, usedRelaxed);
    const val = parser.parseRoot();
    if (parser.errors.length > 0) return { ok: false };
    items.push(val);
  }
  return { ok: true, value: items };
}

/**
 * Parses standard & relaxed JSON (comments, single quotes, unquoted keys, trailing commas,
 * Python True/False/None, NaN, MongoDB helpers, escaped strings, NDJSON) while STRICTLY
 * reporting exact error ranges for genuinely malformed / unparseable syntax.
 */
export function smartParseJson(rawInput: string): JsonParseOutcome {
  if (!rawInput.trim()) {
    return {
      ok: false,
      strictValid: false,
      relaxedApplied: false,
      errors: [],
    };
  }

  // 1. Fast path: strict JSON
  const strict = tryParseStrict(rawInput);
  if (strict.ok) {
    return {
      ok: true,
      value: strict.value,
      strictValid: !strict.unwrapped,
      relaxedApplied: strict.unwrapped,
      errors: [],
    };
  }

  // 2. Doubly-escaped raw JSON like {\"a\":1}
  const unescaped = tryUnescapeDoublyEscaped(rawInput);
  if (unescaped) {
    const ls = buildLineStarts(unescaped);
    const { tokens, lexErrors, usedRelaxed } = tokenizeRelaxedJson(unescaped, ls);
    const parser = new RelaxedJsonParser(tokens, lexErrors, usedRelaxed);
    const val = parser.parseRoot();
    if (parser.errors.length === 0) {
      return {
        ok: true,
        value: val,
        strictValid: false,
        relaxedApplied: true,
        errors: [],
      };
    }
  }

  // 3. NDJSON lines (each line is a complete valid JSON object/array)
  const ndjson = tryParseNdjsonStrictOrRelaxed(rawInput);
  if (ndjson.ok && ndjson.value) {
    return {
      ok: true,
      value: ndjson.value,
      strictValid: false,
      relaxedApplied: true,
      errors: [],
    };
  }

  // 4. Primary relaxed parser directly on original text (preserves exact source offsets!)
  const lineStarts = buildLineStarts(rawInput);
  const { tokens, lexErrors, usedRelaxed } = tokenizeRelaxedJson(rawInput, lineStarts);
  const parser = new RelaxedJsonParser(tokens, lexErrors, usedRelaxed);
  const parsedValue = parser.parseRoot();

  if (parser.errors.length === 0) {
    return {
      ok: true,
      value: parsedValue,
      strictValid: !parser.usedRelaxed,
      relaxedApplied: parser.usedRelaxed,
      errors: [],
    };
  }

  return {
    ok: false,
    strictValid: false,
    relaxedApplied: false,
    errors: parser.errors,
  };
}

export function sortObjectKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortObjectKeysDeep);
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a.localeCompare(b)
    );
    const sorted: Record<string, unknown> = {};
    for (const [k, v] of entries) {
      sorted[k] = sortObjectKeysDeep(v);
    }
    return sorted;
  }
  return value;
}

export function formatJsonOutput(
  value: unknown,
  indent: number | '\t' = 2,
  sortKeys = false
): string {
  const target = sortKeys ? sortObjectKeysDeep(value) : value;
  return JSON.stringify(target, null, indent);
}

export function computeJsonStats(value: unknown): JsonStats {
  let nodes = 0;
  let keys = 0;
  let maxDepth = 0;

  const walk = (node: unknown, depth: number) => {
    nodes++;
    if (depth > maxDepth) maxDepth = depth;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
    } else if (node !== null && typeof node === 'object') {
      for (const [, v] of Object.entries(node as Record<string, unknown>)) {
        keys++;
        walk(v, depth + 1);
      }
    }
  };

  walk(value, 1);
  const serialized = JSON.stringify(value) ?? '';
  const rootType = Array.isArray(value)
    ? `Array(${value.length})`
    : value === null
      ? 'null'
      : typeof value === 'object'
        ? `Object(${Object.keys(value as Record<string, unknown>).length})`
        : typeof value;

  return {
    bytes: new Blob([serialized]).size,
    nodes,
    keys,
    maxDepth,
    rootType,
  };
}

export function querySimplePath(root: unknown, rawPath: string): { found: boolean; result?: unknown } {
  const cleaned = rawPath.trim().replace(/^\$\.?/, '');
  if (!cleaned) return { found: true, result: root };

  const tokens: string[] = [];
  const regex = /([^.[\]]+)|\[(\d+|'[^']*'|"[^"]*")\]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(cleaned)) !== null) {
    const token = match[1] ?? match[2];
    tokens.push(token.replace(/^['"]|['"]$/g, ''));
  }

  let current: unknown = root;
  for (const token of tokens) {
    if (current === null || current === undefined) {
      return { found: false };
    }
    if (Array.isArray(current)) {
      const idx = Number(token);
      if (Number.isNaN(idx) || idx < 0 || idx >= current.length) return { found: false };
      current = current[idx];
    } else if (typeof current === 'object') {
      const obj = current as Record<string, unknown>;
      if (!(token in obj)) return { found: false };
      current = obj[token];
    } else {
      return { found: false };
    }
  }
  return { found: true, result: current };
}

export function jsonToPythonLiteral(value: unknown, indentLevel = 0): string {
  const pad = '    '.repeat(indentLevel);
  const nextPad = '    '.repeat(indentLevel + 1);

  if (value === null) return 'None';
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return JSON.stringify(value);

  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const items = value.map((v) => `${nextPad}${jsonToPythonLiteral(v, indentLevel + 1)}`);
    return `[\n${items.join(',\n')},\n${pad}]`;
  }

  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return '{}';
    const lines = entries.map(
      ([k, v]) => `${nextPad}${JSON.stringify(k)}: ${jsonToPythonLiteral(v, indentLevel + 1)}`
    );
    return `{\n${lines.join(',\n')},\n${pad}}`;
  }

  return 'None';
}

export function jsonToTypeScript(value: unknown, rootName = 'RootObject'): string {
  const interfaces: string[] = [];

  const capitalize = (s: string) =>
    s
      .replace(/[^a-zA-Z0-9]+(.)/g, (_, c: string) => c.toUpperCase())
      .replace(/^[a-z]/, (c) => c.toUpperCase())
      .replace(/[^a-zA-Z0-9]/g, '') || 'Item';

  const inferType = (val: unknown, nameHint: string): string => {
    if (val === null) return 'null';
    if (Array.isArray(val)) {
      if (val.length === 0) return 'unknown[]';
      const elemTypes = Array.from(new Set(val.map((item) => inferType(item, `${nameHint}Item`))));
      return elemTypes.length === 1 ? `${elemTypes[0]}[]` : `(${elemTypes.join(' | ')})[]`;
    }
    if (typeof val === 'object') {
      const ifaceName = capitalize(nameHint);
      const props = Object.entries(val as Record<string, unknown>).map(([k, v]) => {
        const safeKey = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(k) ? k : JSON.stringify(k);
        return `  ${safeKey}: ${inferType(v, k)};`;
      });
      interfaces.push(`export interface ${ifaceName} {\n${props.join('\n')}\n}`);
      return ifaceName;
    }
    return typeof val;
  };

  const rootType = inferType(value, rootName);
  if (interfaces.length === 0) {
    return `export type ${rootName} = ${rootType};`;
  }
  return interfaces.reverse().join('\n\n');
}

export function jsonToYaml(value: unknown, indentLevel = 0): string {
  const pad = '  '.repeat(indentLevel);

  if (value === null) return 'null';
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  if (typeof value === 'string') {
    if (
      value === '' ||
      /[:#\n\r\t{}[\],&*?|<>=!%@`-]/.test(value) ||
      /^(true|false|null|yes|no|\d+(\.\d+)?)$/i.test(value)
    ) {
      return JSON.stringify(value);
    }
    return value;
  }

  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    return value
      .map((item) => {
        if (item !== null && typeof item === 'object') {
          const rendered = jsonToYaml(item, indentLevel + 1);
          return `${pad}-\n${rendered}`;
        }
        return `${pad}- ${jsonToYaml(item, indentLevel + 1)}`;
      })
      .join('\n');
  }

  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return '{}';
    return entries
      .map(([k, v]) => {
        if (v !== null && typeof v === 'object' && Object.keys(v).length > 0) {
          return `${pad}${k}:\n${jsonToYaml(v, indentLevel + 1)}`;
        }
        return `${pad}${k}: ${jsonToYaml(v, indentLevel + 1)}`;
      })
      .join('\n');
  }

  return String(value);
}

export const DEFAULT_JSON_SAMPLE = `// 接口返回日志快照
{
  user_id: 10086,
  'name': 'HuangBox',
  active: True,
  verified: False,
  deleted_at: None,
  /* 标签列表 */
  tags: ['json', 'repair', 'toolbox',],
  meta: {
    version: '1.0',
    score: NaN,
  },
}`;
