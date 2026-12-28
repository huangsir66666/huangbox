import type { HttpHandoffPayload } from './curlParser';

export type ParamLocation = 'query' | 'header' | 'cookie' | 'body' | 'path';
export type SourceLocation = 'set-cookie' | 'json' | 'header' | 'html';
export type CompositeEncoding = 'base64-json' | 'json-string';

export interface CompositeParentMeta {
  parentLocation: ParamLocation;
  parentName: string;
  encoding: CompositeEncoding;
  innerPath: string;
}

export interface ExtractedParam {
  location: ParamLocation;
  name: string;
  value: string;
  matchCandidates: string[];
  composite?: CompositeParentMeta;
}

export interface ProducedField {
  location: SourceLocation;
  path: string;
  name: string;
  value: string;
}

export interface HarEntryNode {
  index: number;
  id: string;
  startedDateTime: string;
  timestampMs: number;
  timeMs: number;
  method: string;
  url: string;
  baseUrl: string;
  origin: string;
  pathname: string;
  shortLabel: string;
  status: number;
  statusText: string;
  mimeType: string;
  isStaticAsset: boolean;
  isBinaryAsset: boolean;
  requestHeaders: Array<{ name: string; value: string }>;
  requestCookies: Array<{ name: string; value: string }>;
  queryParams: Array<{ name: string; value: string }>;
  requestBodyText: string;
  requestBodyMime: string;
  responseHeaders: Array<{ name: string; value: string }>;
  responseCookies: Array<{ name: string; value: string; raw?: string }>;
  responseBodyText: string;
  inputs: ExtractedParam[];
  producedFields: ProducedField[];
}

export interface ParamTransfer {
  fromStepIndex: number;
  fromLocation: SourceLocation;
  fromPath: string;
  toLocation: ParamLocation;
  toName: string;
  matchedValue: string;
  valuePreview: string;
  confidence: 'high' | 'medium';
  composite?: CompositeParentMeta;
}

export interface UnresolvedParam {
  location: ParamLocation;
  name: string;
  rawValue: string;
  valuePreview: string;
  hint: string;
  composite?: CompositeParentMeta;
}

export interface PollingMeta {
  count: number;
  intervalSec: number;
  statusJsonPath?: string;
  doneValue?: string | number | boolean;
  pendingValues?: Array<string | number | boolean>;
}

export interface FlowStep {
  stepNumber: number;
  entry: HarEntryNode;
  isTarget: boolean;
  incoming: ParamTransfer[];
  outgoing: Array<ParamTransfer & { toStepNumber: number }>;
  unresolved: UnresolvedParam[];
  polling?: PollingMeta;
}

export interface FlowAnalysisResult {
  targetEntryIndex: number;
  steps: FlowStep[];
  edges: Array<{
    fromStepNumber: number;
    toStepNumber: number;
    transfers: ParamTransfer[];
  }>;
  totalMatchedParams: number;
  totalUnresolvedParams: number;
}

interface RawHarHeader {
  name?: string;
  value?: string;
}

interface RawHarCookie {
  name?: string;
  value?: string;
}

interface RawHarEntry {
  startedDateTime?: string;
  time?: number;
  _resourceType?: string;
  request?: {
    method?: string;
    url?: string;
    headers?: RawHarHeader[];
    cookies?: RawHarCookie[];
    queryString?: Array<{ name?: string; value?: string }>;
    postData?: {
      mimeType?: string;
      text?: string;
      params?: Array<{ name?: string; value?: string }>;
    };
  };
  response?: {
    status?: number;
    statusText?: string;
    headers?: RawHarHeader[];
    cookies?: RawHarCookie[];
    content?: {
      mimeType?: string;
      text?: string;
      encoding?: string;
    };
  };
}

const IGNORED_REQUEST_HEADERS = new Set([
  'accept',
  'accept-charset',
  'accept-encoding',
  'accept-language',
  'cache-control',
  'connection',
  'content-length',
  'content-type',
  'cookie',
  'dnt',
  'host',
  'if-modified-since',
  'if-none-match',
  'origin',
  'pragma',
  'priority',
  'referer',
  'sec-ch-ua',
  'sec-ch-ua-mobile',
  'sec-ch-ua-platform',
  'sec-fetch-dest',
  'sec-fetch-mode',
  'sec-fetch-site',
  'sec-fetch-storage-access',
  'sec-fetch-user',
  'te',
  'upgrade-insecure-requests',
  'user-agent',
  ':authority',
  ':method',
  ':path',
  ':scheme',
]);

function isIgnoredRequestHeader(lowerName: string): boolean {
  return (
    IGNORED_REQUEST_HEADERS.has(lowerName) ||
    lowerName.startsWith('sec-fetch-') ||
    lowerName.startsWith('sec-ch-') ||
    lowerName.startsWith(':')
  );
}

const TRIVIAL_VALUES = new Set([
  '',
  '0',
  '1',
  '2',
  '3',
  '4',
  '5',
  '10',
  '20',
  '50',
  '100',
  'true',
  'false',
  'null',
  'undefined',
  'none',
  'yes',
  'no',
  'ok',
  'zh',
  'en',
  'zh-cn',
  'en-us',
  'utf-8',
  'json',
  'xml',
  'html',
  'web',
  'pc',
  'h5',
  'ios',
  'android',
  'asc',
  'desc',
  'all',
  'default',
  'active',
  'inactive',
  'empty',
  'cors',
  'no-cors',
  'navigate',
  'document',
  'same-origin',
  'same-site',
  'cross-site',
  'popup',
  'success',
  'error',
]);

const IGNORED_RESPONSE_HEADERS = new Set([
  'accept-ranges',
  'access-control-allow-credentials',
  'access-control-allow-headers',
  'access-control-allow-methods',
  'access-control-allow-origin',
  'access-control-expose-headers',
  'access-control-max-age',
  'age',
  'alt-svc',
  'cache-control',
  'connection',
  'content-encoding',
  'content-language',
  'content-length',
  'content-security-policy',
  'content-type',
  'cross-origin-embedder-policy',
  'cross-origin-opener-policy',
  'cross-origin-resource-policy',
  'date',
  'expires',
  'keep-alive',
  'last-modified',
  'nel',
  'permissions-policy',
  'pragma',
  'referrer-policy',
  'report-to',
  'server',
  'strict-transport-security',
  'timing-allow-origin',
  'transfer-encoding',
  'vary',
  'via',
  'x-content-type-options',
  'x-frame-options',
  'x-powered-by',
  'x-xss-protection',
]);

const STATIC_EXT_REGEX =
  /\.(?:png|jpe?g|gif|webp|avif|svg|ico|bmp|css|woff2?|ttf|eot|otf|mp4|webm|mp3|wav|map)(?:\?|$)/i;

const STATIC_MIME_REGEX = /^(?:image\/|font\/|audio\/|video\/|text\/css)/i;

function safeDecodeBase64(b64: string): string {
  try {
    const normalized = b64.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const bin = atob(padded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return '';
  }
}

export function tryParseCompositeJson(
  raw: string
): { encoding: CompositeEncoding; parsed: Record<string, unknown> } | null {
  const trimmed = raw.trim();
  if (trimmed.length < 4 || trimmed.length > 65536) return null;

  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const obj = JSON.parse(trimmed);
      if (obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).length > 0) {
        return { encoding: 'json-string', parsed: obj as Record<string, unknown> };
      }
    } catch {
      // not valid JSON
    }
    return null;
  }

  // Base64 / Base64URL encoded JSON object (commonly starts with "ey" = base64("{\""))
  if (trimmed.length >= 16 && /^[A-Za-z0-9+/_-]{16,}={0,2}$/.test(trimmed)) {
    const decoded = safeDecodeBase64(trimmed).trim();
    if (decoded.startsWith('{') && decoded.endsWith('}')) {
      try {
        const obj = JSON.parse(decoded);
        if (obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).length > 0) {
          return { encoding: 'base64-json', parsed: obj as Record<string, unknown> };
        }
      } catch {
        // not base64-encoded JSON
      }
    }
  }

  return null;
}

function isScriptAssetEntry(entry: HarEntryNode): boolean {
  return (
    /\.(?:m?js)(?:\?|$)/i.test(entry.pathname) ||
    /(?:javascript|ecmascript)/i.test(entry.mimeType)
  );
}

function getRegistrableDomain(origin: string): string {
  try {
    const host = new URL(origin).hostname.toLowerCase();
    const parts = host.split('.').filter(Boolean);
    if (parts.length <= 2) return host;
    const lastTwo = parts.slice(-2).join('.');
    if (['com.cn', 'net.cn', 'org.cn', 'gov.cn', 'co.uk', 'co.jp'].includes(lastTwo) && parts.length >= 3) {
      return parts.slice(-3).join('.');
    }
    return lastTwo;
  } catch {
    return origin.toLowerCase();
  }
}

function safeUrlDecode(val: string): string {
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}

function truncateValue(val: string, max = 42): string {
  if (val.length <= max) return val;
  return `${val.slice(0, max)}…`;
}

function buildCandidates(raw: string): string[] {
  const trimmed = raw.trim();
  const set = new Set<string>();
  if (!trimmed) return [];
  set.add(trimmed);

  // Strip "Bearer xxx" / "Token xxx" / "JWT xxx"
  const authPrefix = trimmed.match(/^(?:Bearer|Token|JWT|Basic)\s+(.+)$/i);
  const core = authPrefix?.[1]?.trim() || trimmed;
  if (core !== trimmed) {
    set.add(core);
  }

  const decoded = safeUrlDecode(core);
  if (decoded && decoded !== core) {
    set.add(decoded);
  }

  // Also include URL-encoded and JSON slash-escaped variants for real-world HTML/JS/Redirect matching
  try {
    const encoded = encodeURIComponent(decoded);
    if (encoded && encoded !== decoded) set.add(encoded);
  } catch {
    // ignore
  }
  if (decoded.includes('/')) {
    set.add(decoded.replace(/\//g, '\\/'));
  }

  return Array.from(set).filter((v) => v.length > 0);
}

function normalizeKeyName(raw: string): string {
  return raw
    .replace(/^\$\.?/, '')
    .replace(/\[\d+\]/g, '')
    .split('.')
    .pop()!
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function isTrivialValue(val: string, location: ParamLocation): boolean {
  const lower = val.trim().toLowerCase();
  if (TRIVIAL_VALUES.has(lower)) return true;
  if (location === 'cookie') {
    return val.trim().length < 2;
  }
  if (location === 'path') {
    return val.trim().length < 5;
  }
  if (/^\d{1,3}$/.test(lower)) return true;
  return val.trim().length < 4;
}

function flattenJsonFields(
  value: unknown,
  prefix = '$',
  out: Array<{ path: string; key: string; value: string }> = [],
  depth = 0,
  expandEmbeddedJson = true,
  maxValLen = 4000
): Array<{ path: string; key: string; value: string }> {
  if (depth > 8 || out.length > 1500 || value === null || value === undefined) return out;

  if (typeof value === 'string' || typeof value === 'number') {
    const str = String(value).trim();
    if (str.length >= 2 && str.length <= maxValLen) {
      const keyMatch = prefix.match(/\.([^.[\]]+)$/);
      out.push({ path: prefix, key: keyMatch ? keyMatch[1] : prefix, value: str });

      // Handle double-encoded JSON strings inside JSON responses
      if (
        expandEmbeddedJson &&
        typeof value === 'string' &&
        depth < 6 &&
        ((str.startsWith('{') && str.endsWith('}')) || (str.startsWith('[') && str.endsWith(']')))
      ) {
        try {
          const inner = JSON.parse(str);
          if (inner && typeof inner === 'object') {
            flattenJsonFields(inner, prefix, out, depth + 1, expandEmbeddedJson, maxValLen);
          }
        } catch {
          // not embedded json
        }
      }
    }
    return out;
  }

  if (Array.isArray(value)) {
    const limit = Math.min(value.length, 100);
    for (let i = 0; i < limit; i++) {
      flattenJsonFields(value[i], `${prefix}[${i}]`, out, depth + 1, expandEmbeddedJson, maxValLen);
    }
    return out;
  }

  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const nextPath = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k)
        ? `${prefix}.${k}`
        : `${prefix}[${JSON.stringify(k)}]`;
      flattenJsonFields(v, nextPath, out, depth + 1, expandEmbeddedJson, maxValLen);
    }
  }

  return out;
}

function parseSetCookieHeader(raw: string): { name: string; value: string } | null {
  const firstPart = raw.split(';')[0]?.trim();
  if (!firstPart) return null;
  const eqIdx = firstPart.indexOf('=');
  if (eqIdx <= 0) return null;
  const name = firstPart.slice(0, eqIdx).trim();
  const value = firstPart.slice(eqIdx + 1).trim().replace(/^"(.*)"$/, '$1');
  if (!name || !value || value.toLowerCase() === 'deleted') return null;
  return { name, value };
}

function parseCookieString(raw: string): Array<{ name: string; value: string }> {
  const result: Array<{ name: string; value: string }> = [];
  for (const part of raw.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = part.slice(0, eqIdx).trim();
    const value = part.slice(eqIdx + 1).trim().replace(/^"(.*)"$/, '$1');
    if (name && value) result.push({ name, value });
  }
  return result;
}

function extractHtmlProducedFields(html: string): ProducedField[] {
  const fields: ProducedField[] = [];
  if (!html || html.length > 3_000_000) return fields;

  // <meta name="..." content="...">
  const metaRegex = /<meta\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = metaRegex.exec(html)) !== null) {
    const tag = m[0];
    const nameMatch = tag.match(/\bname=["']([^"']+)["']/i);
    const contentMatch = tag.match(/\bcontent=["']([^"']+)["']/i);
    if (nameMatch?.[1] && contentMatch?.[1] && contentMatch[1].length >= 4) {
      fields.push({
        location: 'html',
        path: `meta[name="${nameMatch[1]}"]`,
        name: nameMatch[1],
        value: contentMatch[1],
      });
    }
  }

  // <input ... name="..." value="...">
  const inputRegex = /<input\b[^>]*>/gi;
  while ((m = inputRegex.exec(html)) !== null) {
    const tag = m[0];
    const nameMatch = tag.match(/\bname=["']([^"']+)["']/i);
    const valMatch = tag.match(/\bvalue=["']([^"']+)["']/i);
    if (nameMatch?.[1] && valMatch?.[1] && valMatch[1].length >= 4) {
      fields.push({
        location: 'html',
        path: `input[name="${nameMatch[1]}"]`,
        name: nameMatch[1],
        value: valMatch[1],
      });
    }
  }

  return fields;
}

export function parseHarContent(rawJsonText: string): {
  ok: true;
  entries: HarEntryNode[];
} | {
  ok: false;
  error: string;
} {
  let parsed: { log?: { entries?: RawHarEntry[] } };
  try {
    parsed = JSON.parse(rawJsonText) as { log?: { entries?: RawHarEntry[] } };
  } catch {
    return { ok: false, error: '无法解析 HAR 文件，请确认是合法的 JSON 格式 .har 文件' };
  }

  const rawEntries = parsed?.log?.entries;
  if (!Array.isArray(rawEntries) || rawEntries.length === 0) {
    return { ok: false, error: 'HAR 文件中未找到有效的请求记录 (log.entries)' };
  }

  const normalized = rawEntries
    .map((entry, originalIdx) => {
      const req = entry.request || {};
      const resp = entry.response || {};
      const url = req.url || '';
      const method = (req.method || 'GET').toUpperCase();

      let baseUrl = url;
      let origin = '';
      let pathname = url;
      const queryParams: Array<{ name: string; value: string }> = [];

      try {
        const u = new URL(url);
        origin = u.origin;
        pathname = u.pathname || '/';
        baseUrl = `${u.origin}${u.pathname}`;
        u.searchParams.forEach((v, k) => {
          queryParams.push({ name: k, value: v });
        });
      } catch {
        // fallback to HAR queryString
        for (const q of req.queryString || []) {
          if (q.name) queryParams.push({ name: q.name, value: q.value || '' });
        }
      }

      const requestHeaders = (req.headers || [])
        .filter((h): h is { name: string; value: string } => Boolean(h.name))
        .map((h) => ({ name: h.name!, value: h.value || '' }));

      // Merge cookies from req.cookies and Cookie header
      const cookieMap = new Map<string, string>();
      for (const c of req.cookies || []) {
        if (c.name) cookieMap.set(c.name, c.value || '');
      }
      for (const h of requestHeaders) {
        if (h.name.toLowerCase() === 'cookie') {
          for (const c of parseCookieString(h.value)) {
            if (!cookieMap.has(c.name)) cookieMap.set(c.name, c.value);
          }
        }
      }
      const requestCookies = Array.from(cookieMap.entries()).map(([name, value]) => ({ name, value }));

      const requestBodyText = req.postData?.text || '';
      const requestBodyMime = req.postData?.mimeType || '';

      const responseHeaders = (resp.headers || [])
        .filter((h): h is { name: string; value: string } => Boolean(h.name))
        .map((h) => ({ name: h.name!, value: h.value || '' }));

      const mimeType = resp.content?.mimeType || '';
      let responseBodyText = resp.content?.text || '';
      if (responseBodyText && resp.content?.encoding === 'base64') {
        responseBodyText = safeDecodeBase64(responseBodyText);
      }

      const resourceType = (entry._resourceType || '').toLowerCase();
      const isBinaryAsset =
        ['image', 'font', 'media'].includes(resourceType) ||
        /\.(?:png|jpe?g|gif|webp|avif|ico|bmp|woff2?|ttf|eot|otf|mp4|webm|mp3|wav)(?:\?|$)/i.test(pathname) ||
        /^(?:image\/|font\/|audio\/|video\/)/i.test(mimeType);
      const isStaticAsset =
        isBinaryAsset ||
        ['stylesheet', 'manifest'].includes(resourceType) ||
        STATIC_EXT_REGEX.test(pathname) ||
        STATIC_MIME_REGEX.test(mimeType);

      // Extract request inputs
      const inputs: ExtractedParam[] = [];
      const seenInput = new Set<string>();
      const pushInput = (
        location: ParamLocation,
        name: string,
        value: string,
        composite?: CompositeParentMeta
      ) => {
        const trimmed = value.trim();
        if (!trimmed) return;
        const key = `${location}::${name}::${trimmed}`;
        if (seenInput.has(key)) return;
        seenInput.add(key);
        inputs.push({
          location,
          name,
          value: trimmed,
          matchCandidates: buildCandidates(trimmed),
          composite,
        });

        // Unpack composite Base64-JSON or JSON-string parameters (1 level deep) so inner tokens
        // like `aliRid = base64({"certifyId": ..., "securityToken": ...})` or `CaptchaVerifyParam = "{...}"`
        // can be traced individually to their true upstream producers!
        if (!composite && location !== 'path') {
          const unpacked = tryParseCompositeJson(trimmed);
          if (unpacked) {
            const tag = unpacked.encoding === 'base64-json' ? 'b64' : 'json';
            const innerFields = flattenJsonFields(unpacked.parsed, '$', [], 0, false, 32000);
            for (const f of innerFields) {
              const innerKeySuffix = f.path.replace(/^\$\.?/, '');
              if (!innerKeySuffix) continue;
              pushInput(location, `${name}(${tag}).${innerKeySuffix}`, f.value, {
                parentLocation: location,
                parentName: name,
                encoding: unpacked.encoding,
                innerPath: f.path,
              });
            }
          }
        }
      };

      for (const q of queryParams) {
        pushInput('query', q.name, q.value);
      }
      for (const c of requestCookies) {
        pushInput('cookie', c.name, c.value);
      }
      for (const h of requestHeaders) {
        const lower = h.name.toLowerCase();
        if (isIgnoredRequestHeader(lower)) continue;
        pushInput('header', h.name, h.value);
      }

      // Extract body inputs (JSON, form-urlencoded, or postData.params regardless of mimeType)
      if (requestBodyText.trim() || (req.postData?.params && req.postData.params.length > 0)) {
        const trimmedBody = requestBodyText.trim();
        let bodyParsed = false;

        if (
          trimmedBody &&
          (requestBodyMime.toLowerCase().includes('json') ||
            (trimmedBody.startsWith('{') && trimmedBody.endsWith('}')) ||
            (trimmedBody.startsWith('[') && trimmedBody.endsWith(']')))
        ) {
          try {
            const parsedBody = JSON.parse(trimmedBody);
            for (const f of flattenJsonFields(parsedBody, '$', [], 0, false, 32000)) {
              pushInput('body', f.path, f.value);
            }
            bodyParsed = true;
          } catch {
            // fallback to form parsing below
          }
        }

        if (!bodyParsed && req.postData?.params && req.postData.params.length > 0) {
          for (const p of req.postData.params) {
            if (p.name) pushInput('body', p.name, p.value || '');
          }
          bodyParsed = true;
        }

        if (
          !bodyParsed &&
          trimmedBody &&
          (requestBodyMime.toLowerCase().includes('application/x-www-form-urlencoded') ||
            (/^[^=\s&]+=[^&]*(&[^=\s&]+=[^&]*)*$/.test(trimmedBody) && !trimmedBody.includes('\n')))
        ) {
          const sp = new URLSearchParams(trimmedBody);
          sp.forEach((v, k) => pushInput('body', k, v));
        }
      }

      // Extract dynamic-looking URL path segments (IDs / hashes / tokens / prefixed IDs like mch_90887766)
      const pathSegs = pathname.split('/').filter(Boolean);
      pathSegs.forEach((seg, segIdx) => {
        const isDynamic =
          /^\d{5,}$/.test(seg) ||
          /^[0-9a-f]{12,}$/i.test(seg) ||
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg) ||
          /^[a-z]{1,8}[-_][0-9a-z]{5,}$/i.test(seg);
        if (isDynamic) {
          pushInput('path', `path[${segIdx}]`, seg);
        }
      });

      // Extract produced outputs from response (ALL non-boilerplate headers + Set-Cookie + Location query/hash)
      const producedFields: ProducedField[] = [];
      const seenProduced = new Set<string>();
      const pushProduced = (location: SourceLocation, path: string, name: string, value: string) => {
        const trimmed = value.trim();
        if (!trimmed || trimmed.length > 4000) return;
        const k = `${location}::${path}::${trimmed}`;
        if (seenProduced.has(k)) return;
        seenProduced.add(k);
        producedFields.push({ location, path, name, value: trimmed });
      };

      const responseCookies: Array<{ name: string; value: string; raw?: string }> = [];
      const seenRespCookie = new Set<string>();

      for (const c of resp.cookies || []) {
        if (c.name && c.value) {
          pushProduced('set-cookie', c.name, c.name, c.value);
          const key = `${c.name}=${c.value}`;
          if (!seenRespCookie.has(key)) {
            seenRespCookie.add(key);
            responseCookies.push({ name: c.name, value: c.value });
          }
        }
      }

      for (const h of responseHeaders) {
        const lower = h.name.toLowerCase();
        if (lower === 'set-cookie') {
          const parsedCookie = parseSetCookieHeader(h.value);
          if (parsedCookie) {
            pushProduced('set-cookie', parsedCookie.name, parsedCookie.name, parsedCookie.value);
            const key = `${parsedCookie.name}=${parsedCookie.value}`;
            if (!seenRespCookie.has(key)) {
              seenRespCookie.add(key);
              responseCookies.push({ name: parsedCookie.name, value: parsedCookie.value, raw: h.value });
            }
          }
          continue;
        }

        if (IGNORED_RESPONSE_HEADERS.has(lower) || lower.startsWith(':')) continue;

        pushProduced('header', h.name, h.name, h.value);

        // Extract query & #hash fragment parameters from Location / Refresh / Link URLs
        if (lower === 'location' || lower === 'refresh' || lower === 'link') {
          const urlCandidates =
            lower === 'location'
              ? [h.value]
              : Array.from(h.value.matchAll(/(?:https?:\/\/[^\s"'<> ;]+|\/[^\s"'<> ;]+)/gi), (m) => m[0]);

          for (const rawUrl of urlCandidates) {
            try {
              const locUrl = new URL(rawUrl, origin || 'https://placeholder.local');
              locUrl.searchParams.forEach((v, k) => {
                if (v.length >= 2) {
                  pushProduced('header', `${h.name}?${k}`, k, v);
                }
              });
              if (locUrl.hash && locUrl.hash.includes('=')) {
                const hashParams = new URLSearchParams(locUrl.hash.replace(/^#\/?/, ''));
                hashParams.forEach((v, k) => {
                  if (v.length >= 2) {
                    pushProduced('header', `${h.name}#${k}`, k, v);
                  }
                });
              }
            } catch {
              // ignore non-url header value
            }
          }
        }
      }

      // Response JSON / HTML fields (search ALL non-binary responses, never filter out JS/HTML/text!)
      if (responseBodyText.trim() && !isBinaryAsset) {
        const trimmedResp = responseBodyText.trim();
        if (
          mimeType.toLowerCase().includes('json') ||
          (trimmedResp.startsWith('{') && trimmedResp.endsWith('}')) ||
          (trimmedResp.startsWith('[') && trimmedResp.endsWith(']'))
        ) {
          try {
            const parsedResp = JSON.parse(trimmedResp);
            for (const f of flattenJsonFields(parsedResp)) {
              pushProduced('json', f.path, f.key, f.value);
            }
          } catch {
            // ignore non-json
          }
        } else if (mimeType.toLowerCase().includes('html') || trimmedResp.startsWith('<')) {
          for (const hf of extractHtmlProducedFields(trimmedResp)) {
            pushProduced(hf.location, hf.path, hf.name, hf.value);
          }
        }
      }

      const timestampMs = entry.startedDateTime ? Date.parse(entry.startedDateTime) || originalIdx : originalIdx;
      const shortLabel = pathname.length > 42 ? `…${pathname.slice(-40)}` : pathname;

      return {
        index: originalIdx,
        id: `req_${originalIdx}`,
        startedDateTime: entry.startedDateTime || '',
        timestampMs,
        timeMs: Math.round(entry.time || 0),
        method,
        url,
        baseUrl,
        origin,
        pathname,
        shortLabel,
        status: resp.status || 0,
        statusText: resp.statusText || '',
        mimeType,
        isStaticAsset,
        isBinaryAsset,
        requestHeaders,
        requestCookies,
        queryParams,
        requestBodyText,
        requestBodyMime,
        responseHeaders,
        responseCookies,
        responseBodyText,
        inputs,
        producedFields,
      };
    })
    .filter((e) => Boolean(e.url) && /^https?:\/\//i.test(e.url));

  // Keep chronological order and re-index cleanly
  normalized.sort((a, b) => a.timestampMs - b.timestampMs || a.index - b.index);
  normalized.forEach((item, idx) => {
    item.index = idx;
    item.id = `req_${idx}`;
  });

  if (normalized.length === 0) {
    return { ok: false, error: 'HAR 文件中未找到有效的 HTTP/HTTPS 请求' };
  }

  return { ok: true, entries: normalized };
}

function guessUnresolvedHint(param: ExtractedParam): string {
  const lowerName = param.name.toLowerCase();
  if (/(?:sign|sig|signature|hmac|digest|hash|md5|sha|checksum|encrypt|cipher|fp|fingerprint)/.test(lowerName)) {
    return '疑似前端签名 / 加密计算';
  }
  if (param.value.length >= 120 && /^[A-Za-z0-9+/=_-]+$/.test(param.value)) {
    return '疑似前端加密 / 设备指纹数据';
  }
  if (/(?:^_?t$|timestamp|time|ts$|nonce|rand|random|uuid|trace|req_?id|request_?id)/.test(lowerName)) {
    return '疑似时间戳 / 随机值';
  }
  if (param.location === 'cookie') {
    if (/^(?:_ga|_gid|_clck|_clsk|hm_lvt|hm_lpvt|hmaccount|_fbp)/i.test(param.name)) {
      return '第三方统计 Cookie';
    }
    return '已有会话 Cookie（早于本次抓包或由 JS 写入）';
  }
  if (/(?:auth|token|csrf|xsrf|jwt|session|ticket|key|secret)/.test(lowerName)) {
    return '未在抓包中找到上游来源（可能早于抓包登录或前端生成）';
  }
  return '未找到上游来源（固定参数或用户输入）';
}

function entryInputsContainValue(entry: HarEntryNode, value: string): boolean {
  if (!value || value.length < 4) return false;
  const lowerVal = value.toLowerCase();
  for (const inp of entry.inputs) {
    if (inp.value === value || (value.length >= 12 && inp.value.toLowerCase() === lowerVal)) {
      return true;
    }
    if (value.length >= 16 && inp.value.length > value.length && inp.value.includes(value)) {
      return true;
    }
    if (inp.matchCandidates.some((c) => c === value || (value.length >= 12 && c.toLowerCase() === lowerVal))) {
      return true;
    }
  }
  return false;
}

function findProducerForParam(
  entries: HarEntryNode[],
  currentIndex: number,
  param: ExtractedParam,
  requireKeyNameMatch = false
): {
  producerIndex: number;
  fromLocation: SourceLocation;
  fromPath: string;
  matchedValue: string;
  confidence: 'high' | 'medium';
} | null {
  const candidates = param.matchCandidates;
  if (candidates.length === 0) return null;

  const currEntry = entries[currentIndex];
  const currDomain = currEntry ? getRegistrableDomain(currEntry.origin) : '';
  const normParamName = normalizeKeyName(param.name);

  let bestMatch: {
    score: number;
    producerIndex: number;
    fromLocation: SourceLocation;
    fromPath: string;
    matchedValue: string;
    confidence: 'high' | 'medium';
  } | null = null;

  // Scan ALL earlier entries (never restricted by UI filters; skip preflight/tunnel/binary/error entries)
  for (let i = currentIndex - 1; i >= 0; i--) {
    const earlier = entries[i];
    if (earlier.status === 0 || earlier.status >= 500) continue;
    if (earlier.method === 'OPTIONS' || earlier.method === 'CONNECT') continue;

    // 1. Check structured producedFields (Set-Cookie, JSON, Response Headers, HTML meta/input)
    for (const field of earlier.producedFields) {
      const normFieldName = normalizeKeyName(field.name);
      if (requireKeyNameMatch && (!normParamName || normFieldName !== normParamName)) {
        continue;
      }

      const fieldDecoded = safeUrlDecode(field.value);
      let isAffixMatch = false;
      const hitCand = candidates.find((cand) => {
        if (cand === field.value || cand === fieldDecoded) return true;
        // Case-insensitive exact match for long hex/token strings (e.g., EA2679... vs ea2679...)
        if (cand.length >= 12 && (cand.toLowerCase() === field.value.toLowerCase() || cand.toLowerCase() === fieldDecoded.toLowerCase())) {
          return true;
        }
        return false;
      });

      // Also support prefix/suffix wrapped structured values (e.g. "B" + deviceId, "prefix_" + token)
      const affixHit =
        !hitCand && !requireKeyNameMatch && field.value.length >= 12
          ? candidates.find(
              (cand) =>
                cand.length > field.value.length &&
                cand.length <= field.value.length + 32 &&
                (cand.includes(field.value) || (fieldDecoded.length >= 12 && cand.includes(fieldDecoded)))
            )
          : undefined;
      if (affixHit) isAffixMatch = true;

      if (!hitCand && !affixHit) continue;

      let score = 0;
      if (param.location === 'cookie' && field.location === 'set-cookie') {
        const sameDomain = currDomain && getRegistrableDomain(earlier.origin) === currDomain;
        score = field.name === param.name ? (sameDomain ? 120 : 85) : 75;
      } else if (field.location === 'set-cookie') {
        score = normFieldName === normParamName ? 115 : 95;
      } else if (field.location === 'json') {
        score = isAffixMatch ? 90 : 95;
        if (normFieldName === normParamName) score += 20;
      } else if (field.location === 'header') {
        score = isAffixMatch ? 85 : 90;
        if (normFieldName === normParamName) score += 15;
      } else if (field.location === 'html') {
        score = isAffixMatch ? 80 : 85;
        if (normFieldName === normParamName) score += 15;
      } else {
        score = 70;
      }

      // If `earlier` received this exact value in its own request inputs, its response is merely echoing it
      // (e.g. polling `GET /status/{id}` returning `{data:{id}}`). Strongly prefer the true original producer!
      const isEcho = field.location !== 'set-cookie' && entryInputsContainValue(earlier, field.value);
      if (isEcho) {
        score -= 55;
      }

      // Prefer nearer true producer when scores tie
      if (!bestMatch || score > bestMatch.score) {
        bestMatch = {
          score,
          producerIndex: i,
          fromLocation: field.location,
          fromPath: field.path,
          matchedValue: field.value,
          confidence: 'high',
        };
      }
      if (!isEcho && score >= 115) break;
    }

    if (bestMatch && bestMatch.score >= 115) break;
    if (requireKeyNameMatch) continue;

    // 1.5. Check substring inside compound Set-Cookie values (e.g. Set-Cookie: auth=sid=EA2679...&uid=1)
    if (!bestMatch) {
      for (const rc of earlier.responseCookies) {
        for (const cand of candidates) {
          if (cand.length < 6) continue;
          const exactPos = rc.value.indexOf(cand);
          const ciPos = exactPos === -1 && cand.length >= 12
            ? rc.value.toLowerCase().indexOf(cand.toLowerCase())
            : exactPos;
          if (ciPos !== -1) {
            bestMatch = {
              score: 88,
              producerIndex: i,
              fromLocation: 'set-cookie',
              fromPath: rc.name,
              matchedValue: rc.value.slice(ciPos, ciPos + cand.length),
              confidence: 'high',
            };
            break;
          }
        }
        if (bestMatch) break;
      }
    }

    // 2. Substring search across ALL response headers (catches tokens embedded in Location, Link, ETag, custom headers, etc.)
    if (!bestMatch) {
      for (const h of earlier.responseHeaders) {
        const lower = h.name.toLowerCase();
        if (lower === 'set-cookie' || IGNORED_RESPONSE_HEADERS.has(lower) || lower.startsWith(':')) continue;
        for (const cand of candidates) {
          if (cand.length < 6) continue;
          if (h.value.includes(cand)) {
            const isEcho = entryInputsContainValue(earlier, cand);
            const score = isEcho ? 25 : 75;
            if (!bestMatch || score > bestMatch.score) {
              bestMatch = {
                score,
                producerIndex: i,
                fromLocation: 'header',
                fromPath: h.name,
                matchedValue: cand,
                confidence: 'high',
              };
            }
            break;
          }
        }
      }
    }

    // 3. Full-body text search across dynamic non-binary, non-static-JS responses (HTML, JSON, plain text up to 5MB)
    // Skip static `.js` bundles so hardcoded SDK config constants inside JS files don't pollute API replay flows.
    if (
      (!bestMatch || bestMatch.score < 55) &&
      !earlier.isBinaryAsset &&
      !earlier.isStaticAsset &&
      !isScriptAssetEntry(earlier) &&
      earlier.responseBodyText &&
      earlier.responseBodyText.length <= 5_000_000
    ) {
      for (const cand of candidates) {
        if (cand.length < 6) continue;
        const pos = earlier.responseBodyText.indexOf(cand);
        if (pos !== -1) {
          const isEcho = entryInputsContainValue(earlier, cand);
          const score = isEcho ? 15 : 55;
          if (!bestMatch || score > bestMatch.score) {
            const before = earlier.responseBodyText.slice(Math.max(0, pos - 40), pos);
            const keyHint = before.match(/([A-Za-z0-9_$-]{2,28})\s*[:=]\s*["']?$/);
            const pathLabel = keyHint ? `response.text (${keyHint[1]})` : 'response.text';
            bestMatch = {
              score,
              producerIndex: i,
              fromLocation: 'html',
              fromPath: pathLabel,
              matchedValue: cand,
              confidence: 'medium',
            };
          }
          break;
        }
      }
    }
  }

  if (!bestMatch) return null;
  return {
    producerIndex: bestMatch.producerIndex,
    fromLocation: bestMatch.fromLocation,
    fromPath: bestMatch.fromPath,
    matchedValue: bestMatch.matchedValue,
    confidence: bestMatch.confidence,
  };
}

function flattenJsonPrimitives(
  obj: unknown,
  prefix = '$',
  out: Map<string, string | number | boolean | null> = new Map(),
  depth = 0
): Map<string, string | number | boolean | null> {
  if (depth > 5 || obj === undefined) return out;
  if (obj === null || typeof obj === 'string' || typeof obj === 'number' || typeof obj === 'boolean') {
    out.set(prefix, obj);
    return out;
  }
  if (Array.isArray(obj)) {
    return out;
  }
  if (typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      const nextKey = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k) ? `${prefix}.${k}` : `${prefix}["${k}"]`;
      flattenJsonPrimitives(v, nextKey, out, depth + 1);
    }
  }
  return out;
}

function detectPollingTransition(groupEntries: HarEntryNode[]): PollingMeta {
  const first = groupEntries[0];
  const prev = groupEntries[groupEntries.length - 2];
  const last = groupEntries[groupEntries.length - 1];

  let intervalSec = 2;
  if (last.timestampMs > first.timestampMs && groupEntries.length > 1) {
    const avg = (last.timestampMs - first.timestampMs) / (groupEntries.length - 1) / 1000;
    if (Number.isFinite(avg) && avg > 0) {
      intervalSec = Math.max(1, Math.min(5, Math.round(avg)));
    }
  }

  const meta: PollingMeta = {
    count: groupEntries.length,
    intervalSec,
  };

  try {
    const prevJson = JSON.parse(prev.responseBodyText);
    const lastJson = JSON.parse(last.responseBodyText);
    const prevFlat = flattenJsonPrimitives(prevJson);
    const lastFlat = flattenJsonPrimitives(lastJson);

    const STATUS_NAME_RE = /(?:status|state|done|finished|completed|ready|phase|stage|progress|is_done|is_ready|task_status)$/i;
    const IGNORE_TIME_RE = /(?:time|timestamp|date|_at$|duration|elapsed|cost|latency|seq|nonce|trace)/i;

    let bestField: { path: string; doneVal: string | number | boolean; pendingVal?: string | number | boolean; score: number } | null = null;

    for (const [path, lastVal] of lastFlat.entries()) {
      if (lastVal === null) continue;
      const prevVal = prevFlat.get(path);
      if (prevVal === lastVal) continue;
      const leaf = path.replace(/^\$\.?/, '').split('.').pop() || '';
      if (IGNORE_TIME_RE.test(leaf)) continue;

      let score = 10;
      if (STATUS_NAME_RE.test(leaf)) score += 100;
      if (typeof lastVal === 'string' && /^(?:completed|done|success|finished|ok|ready|succeeded)$/i.test(lastVal)) {
        score += 50;
      }
      if (typeof lastVal === 'boolean' && lastVal === true && prevVal === false) {
        score += 40;
      }
      if (!bestField || score > bestField.score) {
        bestField = {
          path,
          doneVal: lastVal,
          pendingVal: prevVal !== undefined && prevVal !== null ? prevVal : undefined,
          score,
        };
      }
    }

    if (bestField) {
      meta.statusJsonPath = bestField.path;
      meta.doneValue = bestField.doneVal;
      if (bestField.pendingVal !== undefined) {
        meta.pendingValues = [bestField.pendingVal];
      }
    }
  } catch {
    // Non-JSON polling response — still emit generic polling loop
  }

  return meta;
}

export function analyzeHarFlow(
  entries: HarEntryNode[],
  targetIndex: number,
  options: { maxDepth?: number; maxNodes?: number; includeCookies?: boolean } = {}
): FlowAnalysisResult {
  const { maxDepth = 12, maxNodes = 40, includeCookies = true } = options;

  const visited = new Set<number>([targetIndex]);
  const depthMap = new Map<number, number>([[targetIndex, 0]]);
  const queue: number[] = [targetIndex];

  const incomingMap = new Map<number, ParamTransfer[]>();
  const unresolvedMap = new Map<number, UnresolvedParam[]>();

  const analyzeEntryParams = (currIdx: number, currDepth: number, expandProducers: boolean) => {
    const currEntry = entries[currIdx];
    if (!currEntry) return;

    const incoming: ParamTransfer[] = [];
    const unresolved: UnresolvedParam[] = [];
    const resolvedParentKeys = new Set<string>();
    const compositeParentHasMatchedChild = new Set<string>();

    const topLevelInputs = currEntry.inputs.filter((p) => !p.composite);
    const compositeChildInputs = currEntry.inputs.filter((p) => Boolean(p.composite));

    const resolveSingleParam = (param: ExtractedParam) => {
      if (!includeCookies && param.location === 'cookie') return { matched: false as const };
      const trivial = isTrivialValue(param.value, param.location);
      const found = trivial
        ? param.location === 'header' || param.location === 'query' || param.location === 'body'
          ? findProducerForParam(entries, currIdx, param, true)
          : null
        : findProducerForParam(entries, currIdx, param, false);
      return { matched: Boolean(found), found, trivial };
    };

    // Pass 1: resolve top-level parameters first
    const pendingTopUnresolved: Array<{ param: ExtractedParam; hint: string }> = [];
    for (const param of topLevelInputs) {
      const { found, trivial } = resolveSingleParam(param);
      if (found) {
        let producerIncluded = visited.has(found.producerIndex);
        if (!producerIncluded && expandProducers && currDepth < maxDepth && visited.size < maxNodes) {
          visited.add(found.producerIndex);
          depthMap.set(found.producerIndex, currDepth + 1);
          queue.push(found.producerIndex);
          producerIncluded = true;
        }

        if (producerIncluded) {
          resolvedParentKeys.add(`${param.location}::${param.name}`);
          incoming.push({
            fromStepIndex: found.producerIndex,
            fromLocation: found.fromLocation,
            fromPath: found.fromPath,
            toLocation: param.location,
            toName: param.name,
            matchedValue: found.matchedValue,
            valuePreview: truncateValue(param.value),
            confidence: found.confidence,
          });
        } else if (!trivial) {
          pendingTopUnresolved.push({
            param,
            hint: `来源超出最大链路限制 (原请求 #${found.producerIndex + 1})`,
          });
        }
      } else if (!trivial) {
        pendingTopUnresolved.push({
          param,
          hint: guessUnresolvedHint(param),
        });
      }
    }

    // Pass 2: resolve unpacked composite children ONLY when their parent parameter was NOT directly resolved
    const childUnresolvedByParent = new Map<string, UnresolvedParam[]>();
    for (const param of compositeChildInputs) {
      const comp = param.composite!;
      const parentKey = `${comp.parentLocation}::${comp.parentName}`;
      if (resolvedParentKeys.has(parentKey)) continue;

      const { found, trivial } = resolveSingleParam(param);
      if (found) {
        let producerIncluded = visited.has(found.producerIndex);
        if (!producerIncluded && expandProducers && currDepth < maxDepth && visited.size < maxNodes) {
          visited.add(found.producerIndex);
          depthMap.set(found.producerIndex, currDepth + 1);
          queue.push(found.producerIndex);
          producerIncluded = true;
        }

        if (producerIncluded) {
          compositeParentHasMatchedChild.add(parentKey);
          incoming.push({
            fromStepIndex: found.producerIndex,
            fromLocation: found.fromLocation,
            fromPath: found.fromPath,
            toLocation: param.location,
            toName: param.name,
            matchedValue: found.matchedValue,
            valuePreview: truncateValue(param.value),
            confidence: found.confidence,
            composite: comp,
          });
        } else if (!trivial) {
          const list = childUnresolvedByParent.get(parentKey) || [];
          list.push({
            location: param.location,
            name: param.name,
            rawValue: param.value,
            valuePreview: truncateValue(param.value),
            hint: `来源超出最大链路限制 (原请求 #${found.producerIndex + 1})`,
            composite: comp,
          });
          childUnresolvedByParent.set(parentKey, list);
        }
      } else if (!trivial) {
        const list = childUnresolvedByParent.get(parentKey) || [];
        list.push({
          location: param.location,
          name: param.name,
          rawValue: param.value,
          valuePreview: truncateValue(param.value),
          hint: guessUnresolvedHint(param),
          composite: comp,
        });
        childUnresolvedByParent.set(parentKey, list);
      }
    }

    // Finalize unresolved: if a composite parent had >=1 matched child, drop the opaque parent TODO
    // and report only its genuinely unresolved inner fields; otherwise keep only the parent TODO.
    for (const item of pendingTopUnresolved) {
      const parentKey = `${item.param.location}::${item.param.name}`;
      if (compositeParentHasMatchedChild.has(parentKey)) {
        const childUn = childUnresolvedByParent.get(parentKey);
        if (childUn) unresolved.push(...childUn);
      } else {
        unresolved.push({
          location: item.param.location,
          name: item.param.name,
          rawValue: item.param.value,
          valuePreview: truncateValue(item.param.value),
          hint: item.hint,
        });
      }
    }

    incomingMap.set(currIdx, incoming);
    unresolvedMap.set(currIdx, unresolved);
  };

  while (queue.length > 0) {
    const currIdx = queue.shift()!;
    const currDepth = depthMap.get(currIdx) ?? 0;
    analyzeEntryParams(currIdx, currDepth, true);
  }

  // Detect & fold async polling loops occurring between the earliest visited step and `targetIndex`
  // (e.g. `POST /query` -> 9x `GET /status/{id}` polling until `status == "completed"` -> `GET /data/{id}`)
  const pollingMetaByEntryIndex = new Map<number, PollingMeta>();
  const initialOrdered = Array.from(visited).sort((a, b) => a - b);
  if (initialOrdered.length >= 2) {
    const minIdx = initialOrdered[0];
    const groupsBySignature = new Map<string, HarEntryNode[]>();

    for (let i = minIdx + 1; i < targetIndex; i++) {
      const e = entries[i];
      if (!e || e.isStaticAsset || e.status === 0 || e.status >= 500) continue;
      const sig = `${e.method}::${e.url}::${e.requestBodyText}`;
      const list = groupsBySignature.get(sig) || [];
      list.push(e);
      groupsBySignature.set(sig, list);
    }

    for (const group of groupsBySignature.values()) {
      if (group.length < 2) continue;
      const firstInGroup = group[0];
      const lastInGroup = group[group.length - 1];

      // Must show a response state transition (e.g. processing -> completed) OR already have a member in `visited`
      const hasResponseChanged = firstInGroup.responseBodyText !== lastInGroup.responseBodyText;
      const anyVisited = group.some((g) => visited.has(g.index));
      if (!hasResponseChanged && !anyVisited) continue;

      // Verify this polling group consumes a parameter produced by an already-selected step
      let linksToFlow = false;
      for (const param of lastInGroup.inputs) {
        if (!includeCookies && param.location === 'cookie') continue;
        if (isTrivialValue(param.value, param.location)) continue;
        const found = findProducerForParam(entries, firstInGroup.index, param, false);
        if (found && visited.has(found.producerIndex)) {
          linksToFlow = true;
          break;
        }
      }
      if (!linksToFlow) continue;

      // Collapse all repeated members of this polling group into the single final representative entry
      const repIndex = lastInGroup.index;
      for (const g of group) {
        if (g.index !== repIndex && visited.has(g.index)) {
          visited.delete(g.index);
          incomingMap.delete(g.index);
          unresolvedMap.delete(g.index);
        }
      }

      if (!visited.has(repIndex) && visited.size < maxNodes) {
        visited.add(repIndex);
      }
      if (visited.has(repIndex)) {
        // Resolve the representative polling step's inputs against entries BEFORE the polling group started
        const repIncoming: ParamTransfer[] = [];
        const repUnresolved: UnresolvedParam[] = [];
        for (const param of lastInGroup.inputs) {
          if (param.composite) continue;
          if (!includeCookies && param.location === 'cookie') continue;
          const trivial = isTrivialValue(param.value, param.location);
          const found = trivial
            ? param.location === 'header' || param.location === 'query' || param.location === 'body'
              ? findProducerForParam(entries, firstInGroup.index, param, true)
              : null
            : findProducerForParam(entries, firstInGroup.index, param, false);

          if (found && visited.has(found.producerIndex)) {
            repIncoming.push({
              fromStepIndex: found.producerIndex,
              fromLocation: found.fromLocation,
              fromPath: found.fromPath,
              toLocation: param.location,
              toName: param.name,
              matchedValue: found.matchedValue,
              valuePreview: truncateValue(param.value),
              confidence: found.confidence,
            });
          } else if (!trivial) {
            repUnresolved.push({
              location: param.location,
              name: param.name,
              rawValue: param.value,
              valuePreview: truncateValue(param.value),
              hint: guessUnresolvedHint(param),
            });
          }
        }
        incomingMap.set(repIndex, repIncoming);
        unresolvedMap.set(repIndex, repUnresolved);
        pollingMetaByEntryIndex.set(repIndex, detectPollingTransition(group));
      }
    }
  }

  // Chronological order guarantees valid topological DAG order (every edge goes earlier -> later)
  const orderedIndices = Array.from(visited).sort((a, b) => a - b);
  const indexToStepNum = new Map<number, number>();
  orderedIndices.forEach((entryIdx, idx) => {
    indexToStepNum.set(entryIdx, idx + 1);
  });

  // Build edges and outgoing summaries
  const edgeMap = new Map<string, { fromStepNumber: number; toStepNumber: number; transfers: ParamTransfer[] }>();
  const outgoingMap = new Map<number, Array<ParamTransfer & { toStepNumber: number }>>();

  let totalMatchedParams = 0;
  let totalUnresolvedParams = 0;

  // Deduplicate unresolved params across the chronological flow:
  // If an unresolved key=value already appeared on an earlier step, treat subsequent identical key=value as known!
  const seenUnresolvedKeyVal = new Set<string>();

  for (const entryIdx of orderedIndices) {
    const toStepNum = indexToStepNum.get(entryIdx)!;
    const inc = (incomingMap.get(entryIdx) || []).filter((t) => indexToStepNum.has(t.fromStepIndex));
    incomingMap.set(entryIdx, inc);
    totalMatchedParams += inc.length;

    const rawUnresolved = unresolvedMap.get(entryIdx) || [];
    const dedupedUnresolved: UnresolvedParam[] = [];
    for (const u of rawUnresolved) {
      const leafName = u.name.replace(/^\$\.?/, '').split('.').pop()?.toLowerCase() || u.name.toLowerCase();
      const dedupKey = `${leafName}::${u.rawValue}`;
      if (seenUnresolvedKeyVal.has(dedupKey)) {
        continue;
      }
      seenUnresolvedKeyVal.add(dedupKey);
      dedupedUnresolved.push(u);
    }
    unresolvedMap.set(entryIdx, dedupedUnresolved);
    totalUnresolvedParams += dedupedUnresolved.length;

    for (const t of inc) {
      const fromStepNum = indexToStepNum.get(t.fromStepIndex)!;
      const edgeKey = `${fromStepNum}->${toStepNum}`;
      const existing = edgeMap.get(edgeKey);
      if (existing) {
        existing.transfers.push(t);
      } else {
        edgeMap.set(edgeKey, { fromStepNumber: fromStepNum, toStepNumber: toStepNum, transfers: [t] });
      }

      const outs = outgoingMap.get(t.fromStepIndex) || [];
      outs.push({ ...t, toStepNumber: toStepNum });
      outgoingMap.set(t.fromStepIndex, outs);
    }
  }

  const steps: FlowStep[] = orderedIndices.map((entryIdx) => ({
    stepNumber: indexToStepNum.get(entryIdx)!,
    entry: entries[entryIdx],
    isTarget: entryIdx === targetIndex,
    incoming: incomingMap.get(entryIdx) || [],
    outgoing: outgoingMap.get(entryIdx) || [],
    unresolved: unresolvedMap.get(entryIdx) || [],
    polling: pollingMetaByEntryIndex.get(entryIdx),
  }));

  const edges = Array.from(edgeMap.values()).sort(
    (a, b) => a.fromStepNumber - b.fromStepNumber || a.toStepNumber - b.toStepNumber
  );

  return {
    targetEntryIndex: targetIndex,
    steps,
    edges,
    totalMatchedParams,
    totalUnresolvedParams,
  };
}

export type HarMatchArea = 'URL' | '请求头' | 'Cookie' | '请求体' | '响应头' | '响应体';

export interface HarSearchMatch {
  areas: HarMatchArea[];
  snippet?: { area: HarMatchArea; text: string };
}

function extractMatchSnippet(source: string, query: string): string {
  const lower = source.toLowerCase();
  const q = query.toLowerCase();
  let idx = lower.indexOf(q);
  if (idx === -1) {
    const decoded = safeUrlDecode(q);
    idx = lower.indexOf(decoded);
  }
  if (idx === -1) return '';
  const start = Math.max(0, idx - 28);
  const end = Math.min(source.length, idx + q.length + 36);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < source.length ? '…' : '';
  return `${prefix}${source.slice(start, end).replace(/\s+/g, ' ')}${suffix}`;
}

export function matchHarEntryDetailed(entry: HarEntryNode, rawQuery: string): HarSearchMatch {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return { areas: [] };
  const qDecoded = safeUrlDecode(q).toLowerCase();

  const contains = (text: string) => {
    if (!text) return false;
    const lower = text.toLowerCase();
    return lower.includes(q) || (qDecoded !== q && lower.includes(qDecoded));
  };

  const areas: HarMatchArea[] = [];
  let snippet: { area: HarMatchArea; text: string } | undefined;

  if (contains(entry.url) || contains(entry.method) || String(entry.status).includes(q)) {
    areas.push('URL');
  }

  const matchedReqHeader = entry.requestHeaders.find((h) => contains(h.name) || contains(h.value));
  if (matchedReqHeader) {
    areas.push('请求头');
    if (!snippet) {
      snippet = {
        area: '请求头',
        text: extractMatchSnippet(`${matchedReqHeader.name}: ${matchedReqHeader.value}`, q),
      };
    }
  }

  const matchedCookie = entry.requestCookies.find((c) => contains(c.name) || contains(c.value));
  if (matchedCookie) {
    areas.push('Cookie');
    if (!snippet) {
      snippet = {
        area: 'Cookie',
        text: extractMatchSnippet(`${matchedCookie.name}=${matchedCookie.value}`, q),
      };
    }
  }

  if (contains(entry.requestBodyText)) {
    areas.push('请求体');
    if (!snippet) {
      snippet = { area: '请求体', text: extractMatchSnippet(entry.requestBodyText, q) };
    }
  }

  const matchedRespHeader = entry.responseHeaders.find((h) => contains(h.name) || contains(h.value));
  if (matchedRespHeader) {
    areas.push('响应头');
    if (!snippet) {
      snippet = {
        area: '响应头',
        text: extractMatchSnippet(`${matchedRespHeader.name}: ${matchedRespHeader.value}`, q),
      };
    }
  }

  if (!entry.isBinaryAsset && contains(entry.responseBodyText)) {
    areas.push('响应体');
    if (!snippet) {
      snippet = { area: '响应体', text: extractMatchSnippet(entry.responseBodyText, q) };
    }
  }

  return { areas, snippet };
}

export function matchHarEntry(entry: HarEntryNode, rawQuery: string): string[] {
  return matchHarEntryDetailed(entry, rawQuery).areas;
}

export function harEntryToHttpPayload(entry: HarEntryNode): HttpHandoffPayload {
  const headers = entry.requestHeaders
    .filter((h) => !h.name.startsWith(':') && h.name.toLowerCase() !== 'content-length')
    .map((h) => ({ key: h.name, value: h.value, enabled: true }));

  const params = entry.queryParams.map((q) => ({ key: q.name, value: q.value, enabled: true }));

  let bodyType: HttpHandoffPayload['bodyType'] = 'none';
  let bodyText = '';
  let formFields: HttpHandoffPayload['formFields'] = [];

  if (entry.requestBodyText.trim()) {
    const trimmed = entry.requestBodyText.trim();
    if (
      entry.requestBodyMime.toLowerCase().includes('json') ||
      (trimmed.startsWith('{') && trimmed.endsWith('}'))
    ) {
      bodyType = 'json';
      try {
        bodyText = JSON.stringify(JSON.parse(trimmed), null, 2);
      } catch {
        bodyText = trimmed;
      }
    } else if (entry.requestBodyMime.toLowerCase().includes('application/x-www-form-urlencoded')) {
      bodyType = 'form';
      const sp = new URLSearchParams(trimmed);
      sp.forEach((value, key) => formFields.push({ key, value, enabled: true }));
    } else {
      bodyType = 'raw';
      bodyText = trimmed;
    }
  }

  return {
    method: entry.method,
    url: entry.baseUrl,
    params,
    headers,
    bodyType,
    bodyText,
    formFields,
  };
}

export function harEntryToCurl(entry: HarEntryNode): string {
  const lines = [`curl -X ${entry.method} '${entry.url}'`];
  for (const h of entry.requestHeaders) {
    if (h.name.startsWith(':') || h.name.toLowerCase() === 'content-length') continue;
    lines.push(`  -H '${h.name}: ${h.value.replace(/'/g, "'\\''")}'`);
  }
  if (entry.requestBodyText.trim()) {
    lines.push(`  --data-raw '${entry.requestBodyText.replace(/'/g, "'\\''")}'`);
  }
  return lines.join(' \\\n');
}

/**
 * Built-in realistic demo HAR (4-step chain + noise + 1 unresolved frontend signature)
 * so users can test HAR-to-Flow immediately in 1 click.
 */
export const DEMO_HAR_JSON = JSON.stringify({
  log: {
    version: '1.2',
    entries: [
      {
        startedDateTime: '2026-12-26T08:00:01.000Z',
        time: 65,
        _resourceType: 'document',
        request: {
          method: 'GET',
          url: 'https://shop.demo.cn/portal',
          headers: [{ name: 'Accept', value: 'text/html' }],
          cookies: [],
          queryString: [],
        },
        response: {
          status: 200,
          statusText: 'OK',
          headers: [
            { name: 'Set-Cookie', value: 'portal_sid=sid_9f8e7d6c5b4a; Path=/; HttpOnly' },
            { name: 'Content-Type', value: 'text/html' },
          ],
          content: {
            mimeType: 'text/html',
            text: '<html><head><meta name="csrf-token" content="csrf_k9x2m7p4q1"></head><body>Portal</body></html>',
          },
        },
      },
      {
        startedDateTime: '2026-12-26T08:00:01.400Z',
        time: 22,
        _resourceType: 'image',
        request: {
          method: 'GET',
          url: 'https://shop.demo.cn/assets/logo.png',
          headers: [],
          cookies: [],
          queryString: [],
        },
        response: {
          status: 200,
          statusText: 'OK',
          headers: [{ name: 'Content-Type', value: 'image/png' }],
          content: { mimeType: 'image/png', text: '' },
        },
      },
      {
        startedDateTime: '2026-12-26T08:00:02.100Z',
        time: 118,
        _resourceType: 'xhr',
        request: {
          method: 'POST',
          url: 'https://shop.demo.cn/api/v1/auth/ticket',
          headers: [
            { name: 'Content-Type', value: 'application/json' },
            { name: 'X-Csrf-Token', value: 'csrf_k9x2m7p4q1' },
            { name: 'Cookie', value: 'portal_sid=sid_9f8e7d6c5b4a' },
          ],
          cookies: [{ name: 'portal_sid', value: 'sid_9f8e7d6c5b4a' }],
          postData: {
            mimeType: 'application/json',
            text: JSON.stringify({ client: 'web', device_fp: 'fp_local_88a1c3' }),
          },
        },
        response: {
          status: 200,
          statusText: 'OK',
          headers: [
            { name: 'Content-Type', value: 'application/json' },
            { name: 'Set-Cookie', value: 'auth_state=st_77441122; Path=/' },
          ],
          content: {
            mimeType: 'application/json',
            text: JSON.stringify({
              code: 0,
              data: {
                access_token: 'eyJhbGciOiJIUzI1NiJ9.huangbox_demo_jwt_token',
                merchant_id: 'mch_90887766',
              },
            }),
          },
        },
      },
      {
        startedDateTime: '2026-12-26T08:00:03.200Z',
        time: 94,
        _resourceType: 'xhr',
        request: {
          method: 'GET',
          url: 'https://shop.demo.cn/api/v1/merchant/mch_90887766/config',
          headers: [
            { name: 'Authorization', value: 'Bearer eyJhbGciOiJIUzI1NiJ9.huangbox_demo_jwt_token' },
            { name: 'Cookie', value: 'portal_sid=sid_9f8e7d6c5b4a; auth_state=st_77441122' },
          ],
          cookies: [
            { name: 'portal_sid', value: 'sid_9f8e7d6c5b4a' },
            { name: 'auth_state', value: 'st_77441122' },
          ],
        },
        response: {
          status: 200,
          statusText: 'OK',
          headers: [{ name: 'Content-Type', value: 'application/json' }],
          content: {
            mimeType: 'application/json',
            text: JSON.stringify({
              code: 0,
              result: {
                query_cursor: 'cur_20261226_xyz99',
                region_code: 'cn-east-1',
              },
            }),
          },
        },
      },
      {
        startedDateTime: '2026-12-26T08:00:04.500Z',
        time: 142,
        _resourceType: 'xhr',
        request: {
          method: 'POST',
          url: 'https://shop.demo.cn/api/v1/orders/export?region=cn-east-1&ts=1798272004',
          headers: [
            { name: 'Content-Type', value: 'application/json' },
            { name: 'Authorization', value: 'Bearer eyJhbGciOiJIUzI1NiJ9.huangbox_demo_jwt_token' },
            { name: 'X-Sign', value: '9f4c2a8b7e1d603f5a9c' },
            { name: 'Cookie', value: 'portal_sid=sid_9f8e7d6c5b4a; auth_state=st_77441122' },
          ],
          cookies: [
            { name: 'portal_sid', value: 'sid_9f8e7d6c5b4a' },
            { name: 'auth_state', value: 'st_77441122' },
          ],
          postData: {
            mimeType: 'application/json',
            text: JSON.stringify({
              merchantId: 'mch_90887766',
              cursor: 'cur_20261226_xyz99',
              pageSize: 50,
            }),
          },
        },
        response: {
          status: 200,
          statusText: 'OK',
          headers: [{ name: 'Content-Type', value: 'application/json' }],
          content: {
            mimeType: 'application/json',
            text: JSON.stringify({
              code: 0,
              orders: [{ orderId: 'ORD-2026-001', amount: 199.0 }],
            }),
          },
        },
      },
    ],
  },
});
