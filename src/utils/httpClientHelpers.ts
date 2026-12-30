import type { HttpHandoffPayload } from './curlParser';

export interface KvRow {
  id: number;
  key: string;
  value: string;
  enabled: boolean;
}

export type BodyType = 'none' | 'json' | 'form' | 'raw';
export type AuthType = 'none' | 'bearer' | 'basic';

export interface HttpAuthConfig {
  type: AuthType;
  token: string;
  username: string;
  password: string;
}

export interface HttpRequestSettings {
  timeoutMs: number;
  followRedirects: boolean;
}

export interface HttpRequestSnapshot extends HttpHandoffPayload {
  auth?: HttpAuthConfig;
  settings?: HttpRequestSettings;
}

export interface HttpResponseState {
  ok: boolean;
  requestUrl?: string;
  finalUrl?: string;
  status?: number;
  statusText?: string;
  elapsedMs?: number;
  contentType?: string;
  sizeBytes?: number;
  headers?: Record<string, string>;
  setCookies?: string[];
  body?: string;
  truncated?: boolean;
  error?: string;
}

export interface HistoryEntry {
  id: number;
  method: string;
  url: string;
  status?: number;
  elapsedMs?: number;
  time: string;
  timestamp: number;
  snapshot: HttpRequestSnapshot;
  response?: HttpResponseState;
}

export interface FavoriteEntry {
  id: string;
  name: string;
  folder: string;
  method: string;
  url: string;
  updatedAt: number;
  snapshot: HttpRequestSnapshot;
}

export interface ParsedSetCookie {
  name: string;
  value: string;
  attributes: string;
  raw: string;
}

export const DEFAULT_AUTH: HttpAuthConfig = {
  type: 'none',
  token: '',
  username: '',
  password: '',
};

export const DEFAULT_SETTINGS: HttpRequestSettings = {
  timeoutMs: 15000,
  followRedirects: true,
};

export function parseSetCookieList(rawList?: string[]): ParsedSetCookie[] {
  if (!rawList || rawList.length === 0) return [];
  const result: ParsedSetCookie[] = [];
  for (const raw of rawList) {
    const parts = raw.split(';').map((p) => p.trim()).filter(Boolean);
    if (parts.length === 0) continue;
    const eqIdx = parts[0].indexOf('=');
    if (eqIdx <= 0) continue;
    result.push({
      name: parts[0].slice(0, eqIdx).trim(),
      value: parts[0].slice(eqIdx + 1).trim(),
      attributes: parts.slice(1).join('; '),
      raw,
    });
  }
  return result;
}

export function suggestRequestName(rawUrl: string, method: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return `${method} 请求`;
  try {
    const u = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    const segs = u.pathname.split('/').filter(Boolean);
    if (segs.length >= 2) {
      return `${segs[segs.length - 2]}/${segs[segs.length - 1]}`;
    }
    if (segs.length === 1) {
      return `/${segs[0]}`;
    }
    return u.hostname;
  } catch {
    return trimmed.slice(0, 32);
  }
}

function escapeSingleQuote(str: string): string {
  return str.replace(/'/g, "'\\''");
}

export function buildCurlFromRequest(options: {
  method: string;
  finalUrl: string;
  headers: Record<string, string>;
  body: string | null;
  followRedirects: boolean;
}): string {
  const { method, finalUrl, headers, body, followRedirects } = options;
  const normalizedUrl = /^https?:\/\//i.test(finalUrl) ? finalUrl : `https://${finalUrl}`;
  const lines: string[] = [];
  const flags: string[] = [];
  if (followRedirects) flags.push('-L');
  if (method !== 'GET' || body) flags.push(`-X ${method}`);
  lines.push(`curl ${flags.length ? `${flags.join(' ')} ` : ''}'${escapeSingleQuote(normalizedUrl)}'`);

  for (const [k, v] of Object.entries(headers)) {
    lines.push(`  -H '${escapeSingleQuote(`${k}: ${v}`)}'`);
  }
  if (body !== null && body !== '' && method !== 'GET' && method !== 'HEAD') {
    lines.push(`  --data-raw '${escapeSingleQuote(body)}'`);
  }
  return lines.join(' \\\n');
}

export function kvRowsToBulkText(rows: KvRow[], separator: ':' | '='): string {
  return rows
    .filter((r) => r.key.trim() || r.value.trim())
    .map((r) => {
      const prefix = r.enabled ? '' : '# ';
      return separator === ':' ? `${prefix}${r.key}: ${r.value}` : `${prefix}${r.key}=${r.value}`;
    })
    .join('\n');
}

export function parseBulkTextToKv(
  text: string,
  separator: ':' | '=',
  makeRow: (k: string, v: string, enabled: boolean) => KvRow
): KvRow[] {
  const lines = text.split(/\r?\n/);
  const rows: KvRow[] = [];
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    let enabled = true;
    let line = trimmed;
    if (line.startsWith('#') || line.startsWith('//')) {
      enabled = false;
      line = line.replace(/^(?:#|\/\/)\s*/, '');
    }
    const sepIdx =
      separator === ':'
        ? line.indexOf(':')
        : line.indexOf('=') !== -1
          ? line.indexOf('=')
          : line.indexOf(':');
    if (sepIdx <= 0) {
      if (line) rows.push(makeRow(line, '', enabled));
      continue;
    }
    const key = line.slice(0, sepIdx).trim();
    const value = line.slice(sepIdx + 1).trim();
    if (key) rows.push(makeRow(key, value, enabled));
  }
  return rows.length > 0 ? rows : [makeRow('', '', true)];
}

export function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getMethodColor(m: string): string {
  switch (m.toUpperCase()) {
    case 'GET':
      return 'text-emerald-600 dark:text-emerald-400';
    case 'POST':
      return 'text-indigo-600 dark:text-indigo-400';
    case 'PUT':
    case 'PATCH':
      return 'text-amber-600 dark:text-amber-400';
    case 'DELETE':
      return 'text-rose-600 dark:text-rose-400';
    default:
      return 'text-slate-600 dark:text-slate-300';
  }
}

export function getMethodBgColor(m: string): string {
  switch (m.toUpperCase()) {
    case 'GET':
      return 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300';
    case 'POST':
      return 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300';
    case 'PUT':
    case 'PATCH':
      return 'bg-amber-500/12 text-amber-700 dark:text-amber-300';
    case 'DELETE':
      return 'bg-rose-500/12 text-rose-700 dark:text-rose-300';
    default:
      return 'bg-slate-500/12 text-slate-700 dark:text-slate-300';
  }
}
