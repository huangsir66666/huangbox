import { jsonrepair } from 'jsonrepair';

export interface JsonErrorLocation {
  message: string;
  position?: number;
  line?: number;
  column?: number;
}

export interface JsonParseOutcome {
  ok: boolean;
  value?: unknown;
  strictValid: boolean;
  repaired: boolean;
  repairedJson?: string;
  repairsApplied: string[];
  strictError?: JsonErrorLocation;
  fatalError?: string;
}

export interface JsonStats {
  bytes: number;
  nodes: number;
  keys: number;
  maxDepth: number;
  rootType: string;
}

function getLineColFromIndex(text: string, index: number): { line: number; column: number } {
  const safeIdx = Math.max(0, Math.min(index, text.length));
  const slice = text.slice(0, safeIdx);
  const lines = slice.split('\n');
  return {
    line: lines.length,
    column: lines[lines.length - 1].length + 1,
  };
}

function extractStrictError(raw: string, err: unknown): JsonErrorLocation {
  const message = err instanceof Error ? err.message : String(err);
  const posMatch = message.match(/position\s+(\d+)/i);
  if (posMatch) {
    const position = Number(posMatch[1]);
    const { line, column } = getLineColFromIndex(raw, position);
    return { message, position, line, column };
  }
  const lineColMatch = message.match(/line\s+(\d+)\s+column\s+(\d+)/i);
  if (lineColMatch) {
    return {
      message,
      line: Number(lineColMatch[1]),
      column: Number(lineColMatch[2]),
    };
  }
  return { message };
}

function stripMarkdownFences(text: string): { text: string; changed: boolean } {
  const trimmed = text.trim();
  const match = trimmed.match(/^```(?:json|json5|jsonc|javascript|js|python|py)?\s*\r?\n([\s\S]*?)\r?\n?```$/i);
  if (match) {
    return { text: match[1].trim(), changed: true };
  }
  return { text, changed: false };
}

function stripPythonHashComments(text: string): { text: string; changed: boolean } {
  // Remove `# comment` lines/suffixes outside quotes
  let out = '';
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  let changed = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (escaped) {
      out += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\' && (inSingle || inDouble)) {
      out += ch;
      escaped = true;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      out += ch;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      out += ch;
      continue;
    }
    if (ch === '#' && !inSingle && !inDouble) {
      changed = true;
      while (i < text.length && text[i] !== '\n') {
        i++;
      }
      if (i < text.length && text[i] === '\n') {
        out += '\n';
      }
      continue;
    }
    out += ch;
  }
  return { text: out, changed };
}

function normalizeSpecialLiterals(text: string): { text: string; changed: boolean } {
  let current = text;
  let changed = false;

  // Handle MongoDB helpers like ObjectId("..."), ISODate("..."), NumberLong(123), NumberInt(123)
  const mongoReplaced = current.replace(
    /\b(?:ObjectId|ISODate|UUID|NumberDecimal)\(\s*(['"`])(.*?)\1\s*\)/g,
    (_m, _q, inner) => {
      changed = true;
      return JSON.stringify(inner);
    }
  ).replace(
    /\b(?:NumberLong|NumberInt)\(\s*['"]?(-?\d+)['"]?\s*\)/g,
    (_m, num) => {
      changed = true;
      return num;
    }
  );
  current = mongoReplaced;

  // Replace NaN / Infinity / -Infinity outside quotes (careful simple pass)
  // jsonrepair already handles Python True/False/None, undefined, JSONP, etc.
  const nanReplaced = current.replace(
    /(:|\s|,|\[)(-?Infinity|NaN)(?=\s*[,}\]])/g,
    (_m, prefix) => {
      changed = true;
      return `${prefix}null`;
    }
  );
  current = nanReplaced;

  return { text: current, changed };
}

function tryUnescapeDoublyEscaped(text: string): { text: string; changed: boolean } {
  const trimmed = text.trim();
  // Case 1: Looks like raw escaped JSON without outer quotes: {\"a\": 1, \"b\": \"hi\"}
  if (
    !trimmed.startsWith('"') &&
    /\\"/.test(trimmed) &&
    (trimmed.includes('{\\"') || trimmed.includes('[\\"') || trimmed.includes('\\":'))
  ) {
    try {
      const unwrapped = JSON.parse(`"${trimmed.replace(/(?<!\\)"/g, '\\"')}"`);
      if (typeof unwrapped === 'string') {
        return { text: unwrapped, changed: true };
      }
    } catch {
      const manual = trimmed
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, '\\')
        .replace(/\\n/g, '\n')
        .replace(/\\t/g, '\t');
      return { text: manual, changed: true };
    }
  }
  return { text, changed: false };
}

function tryParseNdjson(text: string): { ok: boolean; value?: unknown[] } {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return { ok: false };

  const items: unknown[] = [];
  for (const line of lines) {
    try {
      const repaired = jsonrepair(line);
      items.push(JSON.parse(repaired));
    } catch {
      return { ok: false };
    }
  }
  return { ok: true, value: items };
}

/**
 * Super-forgiving JSON parser & auto-repair engine.
 * First attempts strict JSON.parse, then cascades through intelligent normalization + jsonrepair.
 */
export function smartParseJson(rawInput: string): JsonParseOutcome {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      ok: false,
      strictValid: false,
      repaired: false,
      repairsApplied: [],
      fatalError: '请输入 JSON 内容',
    };
  }

  // Step 1: Strict JSON check
  try {
    const parsed = JSON.parse(trimmed);
    // Special superpower: if strict JSON is actually a JSON-encoded string containing JSON object/array
    if (typeof parsed === 'string') {
      const innerTrim = parsed.trim();
      if (
        (innerTrim.startsWith('{') && innerTrim.endsWith('}')) ||
        (innerTrim.startsWith('[') && innerTrim.endsWith(']'))
      ) {
        try {
          const innerVal = JSON.parse(jsonrepair(innerTrim));
          return {
            ok: true,
            value: innerVal,
            strictValid: true,
            repaired: true,
            repairedJson: JSON.stringify(innerVal, null, 2),
            repairsApplied: ['检测到双重转义的 JSON 字符串，已自动展开为结构化对象'],
          };
        } catch {
          // keep as normal string
        }
      }
    }

    return {
      ok: true,
      value: parsed,
      strictValid: true,
      repaired: false,
      repairsApplied: [],
    };
  } catch (strictErr) {
    const strictError = extractStrictError(trimmed, strictErr);
    const repairsApplied: string[] = [];
    let candidate = trimmed;

    // Step 2: Strip markdown fences
    const fenced = stripMarkdownFences(candidate);
    if (fenced.changed) {
      candidate = fenced.text;
      repairsApplied.push('已自动剥离 Markdown 代码块标记 (```)');
    }

    // Step 3: Unescape raw backslash-escaped JSON
    const unescaped = tryUnescapeDoublyEscaped(candidate);
    if (unescaped.changed) {
      candidate = unescaped.text;
      repairsApplied.push('已自动反转义被转义的引号 (\\")');
    }

    // Step 4: Strip Python # comments
    const noHash = stripPythonHashComments(candidate);
    if (noHash.changed) {
      candidate = noHash.text;
      repairsApplied.push('已自动移除 Python 风格 # 注释');
    }

    // Step 5: MongoDB & NaN/Infinity literals
    const normalized = normalizeSpecialLiterals(candidate);
    if (normalized.changed) {
      candidate = normalized.text;
      repairsApplied.push('已转换特殊字面量（MongoDB ObjectId/ISODate 或 NaN/Infinity）');
    }

    // Step 6: Run jsonrepair (handles single quotes, unquoted keys, trailing commas,
    // JS comments, Python True/False/None, missing brackets/commas, JSONP, truncated JSON, etc.)
    try {
      const repairedText = jsonrepair(candidate);
      const parsed = JSON.parse(repairedText);

      // Detect what kind of syntax repairs happened for clear user feedback
      if (/\/\/|\/\*/.test(trimmed)) repairsApplied.push('已移除 JS 注释（// 或 /* */）');
      if (/'[^']*'\s*:/.test(trimmed) || /:\s*'[^']*'/.test(trimmed)) {
        repairsApplied.push('已将单引号替换为标准双引号');
      }
      if (/,\s*[}\]]/.test(trimmed)) repairsApplied.push('已清除多余的尾随逗号');
      if (/\b(True|False|None)\b/.test(trimmed)) {
        repairsApplied.push('已转换 Python 布尔/空值（True/False/None）');
      }
      if (/\bundefined\b/.test(trimmed)) repairsApplied.push('已将 undefined 转为 null');
      if (repairsApplied.length === 0) {
        repairsApplied.push('已智能修复语法错误（未加引号的键名、缺失逗号/括号或截断结构）');
      }

      return {
        ok: true,
        value: parsed,
        strictValid: false,
        repaired: true,
        repairedJson: repairedText,
        repairsApplied,
        strictError,
      };
    } catch {
      // Step 7: Try NDJSON / multi-line JSON objects
      const ndjson = tryParseNdjson(candidate);
      if (ndjson.ok && ndjson.value) {
        repairsApplied.push(`检测到多行独立 JSON（NDJSON），已自动合并为含 ${ndjson.value.length} 项的数组`);
        return {
          ok: true,
          value: ndjson.value,
          strictValid: false,
          repaired: true,
          repairedJson: JSON.stringify(ndjson.value, null, 2),
          repairsApplied,
          strictError,
        };
      }

      // Step 8: Extract embedded JSON substring from noisy logs (e.g. "[INFO] 2026 payload={...}")
      const extractCandidates: Array<{ start: number; end: number }> = [];
      const lastObjEnd = candidate.lastIndexOf('}');
      const lastArrEnd = candidate.lastIndexOf(']');

      for (let i = 0; i < candidate.length; i++) {
        const ch = candidate[i];
        if (ch === '{' && lastObjEnd > i) {
          extractCandidates.push({ start: i, end: lastObjEnd + 1 });
        } else if (ch === '[' && lastArrEnd > i) {
          // Skip short log-level tags like [INFO], [WARN], [2026-12-26]
          const nextClose = candidate.indexOf(']', i);
          const tagContent = nextClose > i ? candidate.slice(i + 1, nextClose) : '';
          const looksLikeLogTag =
            nextClose > i &&
            nextClose < lastArrEnd &&
            /^[A-Z0-9_.: -]{1,32}$/i.test(tagContent) &&
            !tagContent.includes('"') &&
            !tagContent.includes(',');
          if (!looksLikeLogTag) {
            extractCandidates.push({ start: i, end: lastArrEnd + 1 });
          }
        }
        if (extractCandidates.length >= 12) break;
      }

      for (const { start, end } of extractCandidates) {
        const extracted = candidate.slice(start, end);
        try {
          const repairedSub = jsonrepair(extracted);
          const parsedSub = JSON.parse(repairedSub);
          if (parsedSub !== null && typeof parsedSub === 'object') {
            repairsApplied.push('已从日志/杂乱前缀文本中智能提取并修复核心 JSON 片段');
            return {
              ok: true,
              value: parsedSub,
              strictValid: false,
              repaired: true,
              repairedJson: repairedSub,
              repairsApplied,
              strictError,
            };
          }
        } catch {
          // try next candidate
        }
      }

      return {
        ok: false,
        strictValid: false,
        repaired: false,
        repairsApplied,
        strictError,
        fatalError: strictError.message,
      };
    }
  }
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
        ? `Object(${Object.keys(value as Record<string, unknown>).length} keys)`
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

export const BROKEN_JSON_SAMPLES: Array<{ label: string; description: string; content: string }> = [
  {
    label: '常见报错大杂烩',
    description: '单引号 + 注释 + 尾随逗号 + 未加引号的 Key + Python 布尔值',
    content: `// 接口返回日志快照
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
}`,
  },
  {
    label: '截断的残缺 JSON',
    description: '日志被截断、缺少闭合引号和括号',
    content: `{"code": 200, "msg": "success", "data": {"items": [{"id": 1, "title": "第一条"}, {"id": 2, "title": "被截断的字`,
  },
  {
    label: '双重转义字符串',
    description: '日志或 Redis 里复制出来的带反斜杠转义 JSON',
    content: `{\\"requestId\\":\\"req_9981\\",\\"status\\":\\"ok\\",\\"payload\\":{\\"retries\\":3,\\"enabled\\":true}}`,
  },
  {
    label: '带日志前缀 + MongoDB',
    description: '带时间戳日志前缀与 ObjectId / ISODate',
    content: `[INFO] 2026-12-26 15:40:00 response= { _id: ObjectId("65a1f2b3c4d5e6f7a8b9c0d1"), createdAt: ISODate("2026-12-26T07:40:00Z"), count: NumberLong(42), }`,
  },
  {
    label: '多行 NDJSON 日志',
    description: '每行一个独立 JSON，自动合并为数组',
    content: `{"ts": 1735200001, "level": "INFO", "msg": "server started"}
{"ts": 1735200002, "level": "WARN", "msg": "high memory", "usage": 84.5}
{"ts": 1735200003, "level": "ERROR", "msg": "timeout", "retry": true}`,
  },
];
