import { jsonrepair } from 'jsonrepair';
import { jsonToPythonLiteral } from './jsonEngine';

export type PythonTarget = 'requests' | 'curl_cffi';
export type PythonLogStyle = 'print' | 'loguru';

export interface ParsedCurl {
  url: string;
  baseUrl: string;
  method: string;
  queryParams: Record<string, string | string[]>;
  headers: Record<string, string>;
  cookies: Record<string, string>;
  bodyRaw: string | null;
  bodyJson: unknown | null;
  bodyForm: Record<string, string> | null;
  multipartFields: Array<{ key: string; value: string; isFile: boolean }>;
  auth: { user: string; password: string } | null;
  insecure: boolean;
  followRedirects: boolean;
  proxy: string | null;
  timeout: number | null;
  warnings: string[];
}

export interface HttpHandoffPayload {
  method: string;
  url: string;
  params: Array<{ key: string; value: string; enabled: boolean }>;
  headers: Array<{ key: string; value: string; enabled: boolean }>;
  bodyType: 'none' | 'json' | 'form' | 'raw';
  bodyText: string;
  formFields: Array<{ key: string; value: string; enabled: boolean }>;
}

/**
 * Extracts a concise, valid Python identifier suffix from a URL
 * so generated function names look like `req_user_profile`, `req_post`, `req_search`, etc.
 */
export function buildRequestFuncName(urlStr: string): string {
  const sanitize = (seg: string) =>
    seg
      .toLowerCase()
      .replace(/\.(json|php|jsp|asp|aspx|html|htm|do|action)$/i, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');

  const skipWords = new Set(['api', 'apis', 'rest', 'open', 'public', 'web', 'www', 'v1', 'v2', 'v3', 'v4']);
  const isIdLike = (s: string) =>
    /^\d+$/.test(s) ||
    /^[0-9a-f]{16,}$/i.test(s) ||
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

  try {
    const u = new URL(urlStr);
    const rawSegments = u.pathname
      .split('/')
      .map((s) => decodeURIComponent(s).trim())
      .filter(Boolean);

    const meaningful = rawSegments
      .filter((seg) => !isIdLike(seg))
      .map(sanitize)
      .filter((seg) => seg && !skipWords.has(seg));

    let slug = '';
    if (meaningful.length >= 2) {
      slug = `${meaningful[meaningful.length - 2]}_${meaningful[meaningful.length - 1]}`;
    } else if (meaningful.length === 1) {
      slug = meaningful[0];
    } else {
      // Fallback to primary hostname label (e.g. api.github.com -> github)
      const hostParts = u.hostname
        .split('.')
        .map(sanitize)
        .filter((p) => p && !skipWords.has(p) && p !== 'com' && p !== 'cn' && p !== 'org' && p !== 'net' && p !== 'io');
      slug = hostParts[hostParts.length - 1] || 'api';
    }

    slug = slug.replace(/_+/g, '_').replace(/^_+|_+$/g, '').slice(0, 28);
    if (!slug) return 'req_api';
    return `req_${slug}`;
  } catch {
    return 'req_api';
  }
}

export function parsedCurlToHttpPayload(parsed: ParsedCurl): HttpHandoffPayload {
  const params: Array<{ key: string; value: string; enabled: boolean }> = [];
  for (const [k, v] of Object.entries(parsed.queryParams)) {
    if (Array.isArray(v)) {
      for (const item of v) params.push({ key: k, value: item, enabled: true });
    } else {
      params.push({ key: k, value: v, enabled: true });
    }
  }

  const headers: Array<{ key: string; value: string; enabled: boolean }> = Object.entries(
    parsed.headers
  ).map(([key, value]) => ({ key, value, enabled: true }));

  if (Object.keys(parsed.cookies).length > 0) {
    headers.push({
      key: 'Cookie',
      value: Object.entries(parsed.cookies)
        .map(([k, v]) => `${k}=${v}`)
        .join('; '),
      enabled: true,
    });
  }

  if (parsed.auth) {
    headers.push({
      key: 'Authorization',
      value: `Basic ${btoa(`${parsed.auth.user}:${parsed.auth.password}`)}`,
      enabled: true,
    });
  }

  let bodyType: HttpHandoffPayload['bodyType'] = 'none';
  let bodyText = '';
  let formFields: Array<{ key: string; value: string; enabled: boolean }> = [];

  if (parsed.bodyJson !== null) {
    bodyType = 'json';
    bodyText = JSON.stringify(parsed.bodyJson, null, 2);
  } else if (parsed.bodyForm !== null) {
    bodyType = 'form';
    formFields = Object.entries(parsed.bodyForm).map(([key, value]) => ({
      key,
      value,
      enabled: true,
    }));
  } else if (parsed.bodyRaw !== null) {
    bodyType = 'raw';
    bodyText = parsed.bodyRaw;
  }

  return {
    method: parsed.method,
    url: parsed.baseUrl,
    params,
    headers,
    bodyType,
    bodyText,
    formFields,
  };
}

function unescapeChromeCmd(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    // CMD line continuation: ^\r\n or ^\n (and literal newline encoded as ^\n\n)
    if (ch === '^' && (input[i + 1] === '\n' || (input[i + 1] === '\r' && input[i + 2] === '\n'))) {
      i += input[i + 1] === '\r' ? 2 : 1;
      if (input[i + 1] === '\n' || (input[i + 1] === '\r' && input[i + 2] === '\n')) {
        out += '\n';
        i += input[i + 1] === '\r' ? 2 : 1;
      }
      continue;
    }

    // Chrome Copy as cURL (cmd) encodes literal % as ^%^
    if (ch === '^' && input[i + 1] === '%' && input[i + 2] === '^') {
      out += '%';
      i += 2;
      continue;
    }

    // Standard CMD caret escape: ^X -> X (handles ^", ^\, ^(, ^), ^&, ^|, ^<, ^>, ^^, ^!, ^%, etc.)
    if (ch === '^' && i + 1 < input.length) {
      out += input[i + 1];
      i += 1;
      continue;
    }

    out += ch;
  }
  return out;
}

function tokenizeCurlCommand(raw: string): string[] {
  let input = raw.trim();
  const isChromeCmdStyle = /\^"/.test(input);
  const isPlainCmdContinuation = !isChromeCmdStyle && /\^\s*\r?\n/.test(input);

  if (isChromeCmdStyle) {
    input = unescapeChromeCmd(input);
  } else if (isPlainCmdContinuation) {
    input = input.replace(/\^\r?\n[ \t]*/g, ' ');
  } else {
    input = input.replace(/\\\r?\n[ \t]*/g, ' ');
  }

  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let inAnsiQuote = false;
  let hasToken = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (quote === null) {
      if (/\s/.test(ch)) {
        if (hasToken) {
          tokens.push(current);
          current = '';
          hasToken = false;
        }
        continue;
      }

      if (ch === '$' && input[i + 1] === "'") {
        quote = "'";
        inAnsiQuote = true;
        hasToken = true;
        i++;
        continue;
      }

      if (ch === '"' || ch === "'") {
        quote = ch;
        hasToken = true;
        continue;
      }

      if (ch === '\\' && i + 1 < input.length) {
        current += input[i + 1];
        hasToken = true;
        i++;
        continue;
      }

      current += ch;
      hasToken = true;
    } else if (quote === "'") {
      if (inAnsiQuote && ch === '\\' && i + 1 < input.length) {
        const next = input[i + 1];
        if (next === 'n') current += '\n';
        else if (next === 'r') current += '\r';
        else if (next === 't') current += '\t';
        else current += next;
        i++;
        continue;
      }
      if (ch === "'") {
        quote = null;
        inAnsiQuote = false;
        continue;
      }
      current += ch;
    } else if (quote === '"') {
      if (ch === '\\' && i + 1 < input.length) {
        const next = input[i + 1];
        if (next === '"' || next === '\\' || next === '$' || next === '`') {
          current += next;
          i++;
          continue;
        }
      }
      if (ch === '"') {
        quote = null;
        continue;
      }
      current += ch;
    }
  }

  if (hasToken) {
    tokens.push(current);
  }

  return tokens;
}

function parseCookieHeader(cookieStr: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const pair of cookieStr.split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key) result[key] = val;
  }
  return result;
}

export function parseCurl(rawCurl: string): { ok: true; data: ParsedCurl } | { ok: false; error: string } {
  const tokens = tokenizeCurlCommand(rawCurl);
  if (tokens.length === 0) {
    return { ok: false, error: '请输入 cURL 命令' };
  }

  let idx = 0;
  if (/^curl(\.exe)?$/i.test(tokens[0])) {
    idx = 1;
  }

  let url = '';
  let explicitMethod: string | null = null;
  let forceGet = false;
  const headers: Record<string, string> = {};
  const cookies: Record<string, string> = {};
  const dataParts: string[] = [];
  const multipartFields: Array<{ key: string; value: string; isFile: boolean }> = [];
  let auth: { user: string; password: string } | null = null;
  let insecure = false;
  let followRedirects = false;
  let proxy: string | null = null;
  let timeout: number | null = null;
  const warnings: string[] = [];

  const nextArg = (): string | undefined => {
    if (idx + 1 < tokens.length) {
      idx++;
      return tokens[idx];
    }
    return undefined;
  };

  for (; idx < tokens.length; idx++) {
    const token = tokens[idx];

    if (token === '-X' || token === '--request') {
      const m = nextArg();
      if (m) explicitMethod = m.toUpperCase();
    } else if (token.startsWith('-X') && token.length > 2) {
      explicitMethod = token.slice(2).toUpperCase();
    } else if (token === '-H' || token === '--header') {
      const h = nextArg();
      if (h) {
        const colon = h.indexOf(':');
        if (colon > 0) {
          const k = h.slice(0, colon).trim();
          const v = h.slice(colon + 1).trim();
          if (k.toLowerCase() === 'cookie') {
            Object.assign(cookies, parseCookieHeader(v));
          } else {
            headers[k] = v;
          }
        }
      }
    } else if (token === '-b' || token === '--cookie') {
      const c = nextArg();
      if (c) Object.assign(cookies, parseCookieHeader(c));
    } else if (token === '-A' || token === '--user-agent') {
      const ua = nextArg();
      if (ua) headers['User-Agent'] = ua;
    } else if (token === '-e' || token === '--referer') {
      const ref = nextArg();
      if (ref) headers['Referer'] = ref;
    } else if (
      token === '-d' ||
      token === '--data' ||
      token === '--data-raw' ||
      token === '--data-binary' ||
      token === '--data-ascii' ||
      token === '--data-urlencode'
    ) {
      const d = nextArg();
      if (d !== undefined) dataParts.push(d);
    } else if (token === '-F' || token === '--form') {
      const f = nextArg();
      if (f) {
        const eq = f.indexOf('=');
        if (eq > 0) {
          const key = f.slice(0, eq).trim();
          const val = f.slice(eq + 1).trim();
          const isFile = val.startsWith('@');
          multipartFields.push({
            key,
            value: isFile ? val.slice(1) : val,
            isFile,
          });
        }
      }
    } else if (token === '-u' || token === '--user') {
      const u = nextArg();
      if (u) {
        const colon = u.indexOf(':');
        if (colon >= 0) {
          auth = { user: u.slice(0, colon), password: u.slice(colon + 1) };
        } else {
          auth = { user: u, password: '' };
        }
      }
    } else if (token === '-G' || token === '--get') {
      forceGet = true;
    } else if (token === '-I' || token === '--head') {
      explicitMethod = 'HEAD';
    } else if (token === '-k' || token === '--insecure') {
      insecure = true;
    } else if (token === '-L' || token === '--location') {
      followRedirects = true;
    } else if (token === '-x' || token === '--proxy') {
      const p = nextArg();
      if (p) proxy = p;
    } else if (token === '-m' || token === '--max-time' || token === '--connect-timeout') {
      const t = nextArg();
      if (t && !Number.isNaN(Number(t))) timeout = Number(t);
    } else if (token === '--url') {
      const u = nextArg();
      if (u) url = u;
    } else if (
      token === '--compressed' ||
      token === '-s' ||
      token === '--silent' ||
      token === '-S' ||
      token === '--show-error' ||
      token === '-i' ||
      token === '--include' ||
      token === '-v' ||
      token === '--verbose' ||
      token === '--http2' ||
      token === '--http1.1'
    ) {
      // recognized no-arg flags
    } else if (token === '-o' || token === '--output' || token === '--resolve') {
      nextArg();
    } else if (!token.startsWith('-')) {
      if (!url) url = token;
    } else {
      warnings.push(`已忽略参数: ${token}`);
    }
  }

  if (!url) {
    return { ok: false, error: '未识别到有效 URL' };
  }

  if (!/^https?:\/\//i.test(url)) {
    url = `https://${url}`;
  }

  let baseUrl = url;
  const queryParams: Record<string, string | string[]> = {};
  try {
    const parsedUrl = new URL(url);
    baseUrl = `${parsedUrl.origin}${parsedUrl.pathname}`;
    parsedUrl.searchParams.forEach((value, key) => {
      if (key in queryParams) {
        const existing = queryParams[key];
        queryParams[key] = Array.isArray(existing) ? [...existing, value] : [existing, value];
      } else {
        queryParams[key] = value;
      }
    });
  } catch {
    // keep raw url
  }

  const bodyRaw = dataParts.length > 0 ? dataParts.join('&') : null;

  let method = explicitMethod;
  if (forceGet) {
    method = 'GET';
    if (bodyRaw) {
      const extra = new URLSearchParams(bodyRaw);
      extra.forEach((v, k) => {
        queryParams[k] = v;
      });
    }
  } else if (!method) {
    method = bodyRaw !== null || multipartFields.length > 0 ? 'POST' : 'GET';
  }

  let bodyJson: unknown | null = null;
  let bodyForm: Record<string, string> | null = null;
  const contentType = Object.entries(headers).find(([k]) => k.toLowerCase() === 'content-type')?.[1] || '';

  if (bodyRaw && !forceGet) {
    const trimmedBody = bodyRaw.trim();
    const looksJson =
      contentType.toLowerCase().includes('json') ||
      (trimmedBody.startsWith('{') && trimmedBody.endsWith('}')) ||
      (trimmedBody.startsWith('[') && trimmedBody.endsWith(']'));

    if (looksJson) {
      try {
        bodyJson = JSON.parse(trimmedBody);
      } catch {
        try {
          bodyJson = JSON.parse(jsonrepair(trimmedBody));
        } catch {
          // keep raw
        }
      }
    } else if (
      contentType.toLowerCase().includes('application/x-www-form-urlencoded') ||
      (/^[^=\s&]+=[^&]*(&[^=\s&]+=[^&]*)*$/.test(trimmedBody) && !trimmedBody.includes('\n'))
    ) {
      const formObj: Record<string, string> = {};
      const sp = new URLSearchParams(trimmedBody);
      sp.forEach((v, k) => {
        formObj[k] = v;
      });
      if (Object.keys(formObj).length > 0) {
        bodyForm = formObj;
      }
    }
  }

  return {
    ok: true,
    data: {
      url,
      baseUrl,
      method,
      queryParams,
      headers,
      cookies,
      bodyRaw: forceGet ? null : bodyRaw,
      bodyJson,
      bodyForm,
      multipartFields,
      auth,
      insecure,
      followRedirects,
      proxy,
      timeout,
      warnings,
    },
  };
}

function indentBlock(code: string, spaces: number): string {
  const pad = ' '.repeat(spaces);
  return code
    .split('\n')
    .map((line) => (line.length > 0 ? `${pad}${line}` : line))
    .join('\n');
}

export function generatePythonCode(
  parsed: ParsedCurl,
  target: PythonTarget,
  options: {
    isAsync?: boolean;
    useSession?: boolean;
    includePrint?: boolean;
    logStyle?: PythonLogStyle;
  } = {}
): string {
  const { isAsync = false, useSession = false, includePrint = true, logStyle = 'print' } = options;
  const funcName = buildRequestFuncName(parsed.baseUrl);
  const needsSessionParam = useSession || (target === 'curl_cffi' && isAsync);

  const lines: string[] = [];

  // Imports
  if (isAsync) {
    lines.push('import asyncio');
  }
  if (target === 'curl_cffi') {
    if (isAsync) {
      lines.push('from curl_cffi.requests import AsyncSession');
    } else {
      lines.push('from curl_cffi import requests');
    }
  } else {
    lines.push('import requests');
  }
  if (includePrint && logStyle === 'loguru') {
    lines.push('from loguru import logger');
  }

  lines.push('');
  lines.push('');
  lines.push(`${isAsync ? 'async ' : ''}def ${funcName}(${needsSessionParam ? 'session' : ''}):`);

  const bodyLines: string[] = [];
  bodyLines.push(`url = ${JSON.stringify(parsed.baseUrl)}`);

  if (Object.keys(parsed.queryParams).length > 0) {
    bodyLines.push('');
    bodyLines.push(`params = ${jsonToPythonLiteral(parsed.queryParams)}`);
  }

  const cleanHeaders: Record<string, string> = { ...parsed.headers };
  if (parsed.multipartFields.length > 0) {
    for (const k of Object.keys(cleanHeaders)) {
      if (k.toLowerCase() === 'content-type') delete cleanHeaders[k];
    }
  }

  if (Object.keys(cleanHeaders).length > 0) {
    bodyLines.push('');
    bodyLines.push(`headers = ${jsonToPythonLiteral(cleanHeaders)}`);
  }

  if (Object.keys(parsed.cookies).length > 0) {
    bodyLines.push('');
    bodyLines.push(`cookies = ${jsonToPythonLiteral(parsed.cookies)}`);
  }

  if (parsed.bodyJson !== null) {
    bodyLines.push('');
    bodyLines.push(`json_data = ${jsonToPythonLiteral(parsed.bodyJson)}`);
  } else if (parsed.bodyForm !== null) {
    bodyLines.push('');
    bodyLines.push(`data = ${jsonToPythonLiteral(parsed.bodyForm)}`);
  } else if (parsed.bodyRaw !== null) {
    bodyLines.push('');
    bodyLines.push(`data = ${JSON.stringify(parsed.bodyRaw)}`);
  }

  if (parsed.multipartFields.length > 0) {
    const fileItems = parsed.multipartFields.filter((f) => f.isFile);
    const textItems = parsed.multipartFields.filter((f) => !f.isFile);
    if (textItems.length > 0) {
      bodyLines.push('');
      bodyLines.push(`data = ${jsonToPythonLiteral(Object.fromEntries(textItems.map((t) => [t.key, t.value])))}`);
    }
    if (fileItems.length > 0) {
      bodyLines.push('');
      bodyLines.push('files = {');
      for (const f of fileItems) {
        bodyLines.push(`    ${JSON.stringify(f.key)}: open(${JSON.stringify(f.value)}, "rb"),`);
      }
      bodyLines.push('}');
    }
  }

  if (parsed.proxy) {
    bodyLines.push('');
    bodyLines.push(`proxies = {"http": ${JSON.stringify(parsed.proxy)}, "https": ${JSON.stringify(parsed.proxy)}}`);
  }

  const callArgs: string[] = ['url'];
  if (Object.keys(parsed.queryParams).length > 0) callArgs.push('params=params');
  if (Object.keys(cleanHeaders).length > 0) callArgs.push('headers=headers');
  if (Object.keys(parsed.cookies).length > 0) callArgs.push('cookies=cookies');
  if (parsed.bodyJson !== null) {
    callArgs.push('json=json_data');
  } else if (
    parsed.bodyForm !== null ||
    parsed.bodyRaw !== null ||
    parsed.multipartFields.some((f) => !f.isFile)
  ) {
    callArgs.push('data=data');
  }
  if (parsed.multipartFields.some((f) => f.isFile)) callArgs.push('files=files');
  if (parsed.auth) {
    callArgs.push(`auth=(${JSON.stringify(parsed.auth.user)}, ${JSON.stringify(parsed.auth.password)})`);
  }
  if (parsed.timeout) callArgs.push(`timeout=${parsed.timeout}`);
  if (parsed.insecure) callArgs.push('verify=False');
  if (parsed.proxy) callArgs.push('proxies=proxies');
  if (parsed.followRedirects) callArgs.push('allow_redirects=True');
  // Non-session sync curl_cffi keeps impersonate on the request call; session mode sets it in __main__
  if (target === 'curl_cffi' && !needsSessionParam) {
    callArgs.push('impersonate="chrome"');
  }

  const methodLower = parsed.method.toLowerCase();
  const knownMethods = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];
  const isStandardMethod = knownMethods.includes(methodLower);

  bodyLines.push('');

  if (target === 'curl_cffi' && isAsync) {
    const callPrefix = isStandardMethod
      ? `await session.${methodLower}(`
      : `await session.request(${JSON.stringify(parsed.method)}, `;
    bodyLines.push(`response = ${callPrefix}`);
    for (const arg of callArgs) {
      bodyLines.push(`    ${arg},`);
    }
    bodyLines.push(')');
  } else if (target === 'requests' && isAsync) {
    const fnRef = isStandardMethod
      ? useSession
        ? `session.${methodLower}`
        : `requests.${methodLower}`
      : useSession
        ? 'session.request'
        : 'requests.request';
    const innerArgs = isStandardMethod ? callArgs : [JSON.stringify(parsed.method), ...callArgs];
    bodyLines.push('response = await asyncio.to_thread(');
    bodyLines.push(`    ${fnRef},`);
    for (const arg of innerArgs) {
      bodyLines.push(`    ${arg},`);
    }
    bodyLines.push(')');
  } else {
    const caller = useSession ? 'session' : 'requests';
    const callPrefix = isStandardMethod
      ? `${caller}.${methodLower}(`
      : `${caller}.request(${JSON.stringify(parsed.method)}, `;
    bodyLines.push(`response = ${callPrefix}`);
    for (const arg of callArgs) {
      bodyLines.push(`    ${arg},`);
    }
    bodyLines.push(')');
  }

  if (includePrint) {
    const logFn = logStyle === 'loguru' ? 'logger.info' : 'print';
    bodyLines.push(`${logFn}(response.status_code)`);
    bodyLines.push(`${logFn}(response.text)`);
  }

  lines.push(indentBlock(bodyLines.join('\n'), 4));

  // Always keep __main__ entry block
  lines.push('');
  lines.push('');
  lines.push('if __name__ == "__main__":');
  if (needsSessionParam) {
    if (target === 'curl_cffi' && isAsync) {
      lines.push('    session = AsyncSession(impersonate="chrome")');
    } else if (target === 'curl_cffi') {
      lines.push('    session = requests.Session(impersonate="chrome")');
    } else {
      lines.push('    session = requests.Session()');
    }
  }
  const callExpr = `${funcName}(${needsSessionParam ? 'session' : ''})`;
  if (isAsync) {
    lines.push(`    asyncio.run(${callExpr})`);
  } else {
    lines.push(`    ${callExpr}`);
  }

  return lines.join('\n');
}

export const CURL_SAMPLES: Array<{ label: string; command: string }> = [
  {
    label: 'POST JSON',
    command: `curl -X POST 'https://httpbin.org/post?env=prod&lang=zh' \\
  -H 'Content-Type: application/json' \\
  -H 'Authorization: Bearer hb_demo_token_2026' \\
  -b 'session_id=abc123; theme=dark' \\
  --data-raw '{"project":"huangbox","active":true}'`,
  },
  {
    label: 'GET 请求',
    command: `curl 'https://api.github.com/repos/huangsir66666/huangbox' \\
  -H 'Accept: application/vnd.github+json'`,
  },
  {
    label: 'Windows CMD',
    command: `curl ^"https://httpbin.org/anything/user/profile^" ^
  -H ^"content-type: application/x-www-form-urlencoded^" ^
  --data-raw ^"username=huang&role=admin^"`,
  },
];
