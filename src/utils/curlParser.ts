import { jsonrepair } from 'jsonrepair';
import { jsonToPythonLiteral } from './jsonEngine';

export type PythonTarget = 'requests' | 'httpx' | 'httpx_async' | 'aiohttp' | 'urllib';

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

/**
 * Normalizes Windows CMD (`^` continuations / `^"` escapes) and Bash (`\` continuations)
 * then tokenizes shell arguments cleanly.
 */
function tokenizeCurlCommand(raw: string): string[] {
  let input = raw.trim();

  // Detect Windows CMD style (Copy as cURL (cmd) uses `^` at line end and `^"` / `^&`)
  const isCmdStyle = /\^\s*\r?\n/.test(input) || /\^"/.test(input);

  if (isCmdStyle) {
    input = input
      .replace(/\^\r?\n\s*/g, ' ')
      .replace(/\^"/g, '"')
      .replace(/\^%/g, '%')
      .replace(/\^&/g, '&')
      .replace(/\^\|/g, '|')
      .replace(/\^</g, '<')
      .replace(/\^>/g, '>')
      .replace(/\^\^/g, '^')
      .replace(/\\"/g, '"');
  } else {
    // Bash multi-line continuation
    input = input.replace(/\\\r?\n\s*/g, ' ');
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

      // ANSI-C quoting $'...'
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
      nextArg(); // skip value
    } else if (!token.startsWith('-')) {
      if (!url) {
        url = token;
      }
    } else {
      warnings.push(`已忽略未映射参数: ${token}`);
    }
  }

  if (!url) {
    return { ok: false, error: '未在命令中找到有效的请求 URL，请检查 cURL 格式' };
  }

  if (!/^https?:\/\//i.test(url)) {
    url = `https://${url}`;
    warnings.push('URL 未包含协议头，已默认补全为 https://');
  }

  // Parse query params cleanly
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
    warnings.push('URL 解析存在非标准字符，已保留原始 URL');
  }

  const bodyRaw = dataParts.length > 0 ? dataParts.join('&') : null;

  // Determine HTTP method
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

  // Try parsing body as JSON or form-urlencoded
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
          warnings.push('请求体 JSON 存在轻微语法问题，已自动修复并转为 Python dict');
        } catch {
          // keep as raw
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

export function generatePythonCode(
  parsed: ParsedCurl,
  target: PythonTarget,
  options: { useSession?: boolean; includePrint?: boolean } = {}
): string {
  const { useSession = false, includePrint = true } = options;

  if (target === 'urllib') {
    return generateUrllibCode(parsed, includePrint);
  }
  if (target === 'aiohttp') {
    return generateAiohttpCode(parsed, includePrint);
  }

  const isHttpx = target === 'httpx' || target === 'httpx_async';
  const isAsync = target === 'httpx_async';
  const lib = isHttpx ? 'httpx' : 'requests';
  const lines: string[] = [];

  if (isAsync) {
    lines.push('import asyncio');
  }
  lines.push(`import ${lib}`);
  lines.push('');

  lines.push(`url = ${JSON.stringify(parsed.baseUrl)}`);

  if (Object.keys(parsed.queryParams).length > 0) {
    lines.push('');
    lines.push(`params = ${jsonToPythonLiteral(parsed.queryParams)}`);
  }

  // Strip Content-Type if we use json= to avoid duplicate/conflicting headers? Keep it for fidelity unless multipart
  const cleanHeaders: Record<string, string> = { ...parsed.headers };
  if (parsed.multipartFields.length > 0) {
    for (const k of Object.keys(cleanHeaders)) {
      if (k.toLowerCase() === 'content-type') delete cleanHeaders[k];
    }
  }

  if (Object.keys(cleanHeaders).length > 0) {
    lines.push('');
    lines.push(`headers = ${jsonToPythonLiteral(cleanHeaders)}`);
  }

  if (Object.keys(parsed.cookies).length > 0) {
    lines.push('');
    lines.push(`cookies = ${jsonToPythonLiteral(parsed.cookies)}`);
  }

  if (parsed.bodyJson !== null) {
    lines.push('');
    lines.push(`json_data = ${jsonToPythonLiteral(parsed.bodyJson)}`);
  } else if (parsed.bodyForm !== null) {
    lines.push('');
    lines.push(`data = ${jsonToPythonLiteral(parsed.bodyForm)}`);
  } else if (parsed.bodyRaw !== null) {
    lines.push('');
    lines.push(`data = ${JSON.stringify(parsed.bodyRaw)}`);
  }

  if (parsed.multipartFields.length > 0) {
    const fileItems = parsed.multipartFields.filter((f) => f.isFile);
    const textItems = parsed.multipartFields.filter((f) => !f.isFile);
    if (textItems.length > 0) {
      lines.push('');
      const obj = Object.fromEntries(textItems.map((t) => [t.key, t.value]));
      lines.push(`data = ${jsonToPythonLiteral(obj)}`);
    }
    if (fileItems.length > 0) {
      lines.push('');
      lines.push('files = {');
      for (const f of fileItems) {
        lines.push(`    ${JSON.stringify(f.key)}: open(${JSON.stringify(f.value)}, "rb"),`);
      }
      lines.push('}');
    }
  }

  if (parsed.proxy) {
    lines.push('');
    if (isHttpx) {
      lines.push(`proxy = ${JSON.stringify(parsed.proxy)}`);
    } else {
      lines.push(`proxies = {"http": ${JSON.stringify(parsed.proxy)}, "https": ${JSON.stringify(parsed.proxy)}}`);
    }
  }

  const callArgs: string[] = ['url'];
  if (Object.keys(parsed.queryParams).length > 0) callArgs.push('params=params');
  if (Object.keys(cleanHeaders).length > 0) callArgs.push('headers=headers');
  if (Object.keys(parsed.cookies).length > 0) callArgs.push('cookies=cookies');
  if (parsed.bodyJson !== null) callArgs.push('json=json_data');
  else if (parsed.bodyForm !== null || parsed.bodyRaw !== null || parsed.multipartFields.some((f) => !f.isFile)) {
    callArgs.push('data=data');
  }
  if (parsed.multipartFields.some((f) => f.isFile)) callArgs.push('files=files');
  if (parsed.auth) {
    callArgs.push(`auth=(${JSON.stringify(parsed.auth.user)}, ${JSON.stringify(parsed.auth.password)})`);
  }
  if (parsed.timeout) callArgs.push(`timeout=${parsed.timeout}`);
  if (!isHttpx) {
    if (parsed.insecure) callArgs.push('verify=False');
    if (parsed.proxy) callArgs.push('proxies=proxies');
    if (parsed.followRedirects) callArgs.push('allow_redirects=True');
  }

  const methodLower = parsed.method.toLowerCase();
  const knownMethods = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];
  const isStandardMethod = knownMethods.includes(methodLower);

  lines.push('');

  if (isAsync) {
    const clientOpts: string[] = [];
    if (parsed.insecure) clientOpts.push('verify=False');
    if (parsed.proxy) clientOpts.push('proxy=proxy');
    if (parsed.followRedirects) clientOpts.push('follow_redirects=True');
    lines.push('async def main():');
    lines.push(`    async with httpx.AsyncClient(${clientOpts.join(', ')}) as client:`);
    const callPrefix = isStandardMethod
      ? `await client.${methodLower}(`
      : `await client.request(${JSON.stringify(parsed.method)}, `;
    lines.push(`        response = ${callPrefix}`);
    for (const arg of callArgs) {
      lines.push(`            ${arg},`);
    }
    lines.push('        )');
    if (includePrint) {
      lines.push('        print(response.status_code)');
      lines.push('        print(response.text)');
    }
    lines.push('');
    lines.push('asyncio.run(main())');
  } else if (isHttpx) {
    const clientOpts: string[] = [];
    if (parsed.insecure) clientOpts.push('verify=False');
    if (parsed.proxy) clientOpts.push('proxy=proxy');
    if (parsed.followRedirects) clientOpts.push('follow_redirects=True');

    if (useSession || clientOpts.length > 0) {
      lines.push(`with httpx.Client(${clientOpts.join(', ')}) as client:`);
      const callPrefix = isStandardMethod
        ? `client.${methodLower}(`
        : `client.request(${JSON.stringify(parsed.method)}, `;
      lines.push(`    response = ${callPrefix}`);
      for (const arg of callArgs) {
        lines.push(`        ${arg},`);
      }
      lines.push('    )');
      if (includePrint) {
        lines.push('    print(response.status_code)');
        lines.push('    print(response.text)');
      }
    } else {
      const callPrefix = isStandardMethod
        ? `httpx.${methodLower}(`
        : `httpx.request(${JSON.stringify(parsed.method)}, `;
      lines.push(`response = ${callPrefix}`);
      for (const arg of callArgs) {
        lines.push(`    ${arg},`);
      }
      lines.push(')');
      if (includePrint) {
        lines.push('');
        lines.push('print(response.status_code)');
        lines.push('print(response.text)');
      }
    }
  } else {
    // requests
    const caller = useSession ? 'session' : 'requests';
    if (useSession) {
      lines.push('session = requests.Session()');
    }
    const callPrefix = isStandardMethod
      ? `${caller}.${methodLower}(`
      : `${caller}.request(${JSON.stringify(parsed.method)}, `;
    lines.push(`response = ${callPrefix}`);
    for (const arg of callArgs) {
      lines.push(`    ${arg},`);
    }
    lines.push(')');
    if (includePrint) {
      lines.push('');
      lines.push('print(response.status_code)');
      lines.push('print(response.text)');
    }
  }

  return lines.join('\n');
}

function generateAiohttpCode(parsed: ParsedCurl, includePrint: boolean): string {
  const lines: string[] = ['import asyncio', 'import aiohttp', ''];
  lines.push(`url = ${JSON.stringify(parsed.baseUrl)}`);
  if (Object.keys(parsed.queryParams).length > 0) {
    lines.push(`params = ${jsonToPythonLiteral(parsed.queryParams)}`);
  }
  if (Object.keys(parsed.headers).length > 0) {
    lines.push(`headers = ${jsonToPythonLiteral(parsed.headers)}`);
  }
  if (Object.keys(parsed.cookies).length > 0) {
    lines.push(`cookies = ${jsonToPythonLiteral(parsed.cookies)}`);
  }
  if (parsed.bodyJson !== null) {
    lines.push(`json_data = ${jsonToPythonLiteral(parsed.bodyJson)}`);
  } else if (parsed.bodyForm !== null) {
    lines.push(`data = ${jsonToPythonLiteral(parsed.bodyForm)}`);
  } else if (parsed.bodyRaw !== null) {
    lines.push(`data = ${JSON.stringify(parsed.bodyRaw)}`);
  }

  const args: string[] = [JSON.stringify(parsed.method), 'url'];
  if (Object.keys(parsed.queryParams).length > 0) args.push('params=params');
  if (Object.keys(parsed.headers).length > 0) args.push('headers=headers');
  if (Object.keys(parsed.cookies).length > 0) args.push('cookies=cookies');
  if (parsed.bodyJson !== null) args.push('json=json_data');
  else if (parsed.bodyForm !== null || parsed.bodyRaw !== null) args.push('data=data');
  if (parsed.insecure) args.push('ssl=False');
  if (parsed.proxy) args.push(`proxy=${JSON.stringify(parsed.proxy)}`);

  lines.push('');
  lines.push('async def main():');
  lines.push('    async with aiohttp.ClientSession() as session:');
  lines.push('        async with session.request(');
  for (const arg of args) {
    lines.push(`            ${arg},`);
  }
  lines.push('        ) as response:');
  if (includePrint) {
    lines.push('            print(response.status)');
    lines.push('            print(await response.text())');
  } else {
    lines.push('            return await response.text()');
  }
  lines.push('');
  lines.push('asyncio.run(main())');
  return lines.join('\n');
}

function generateUrllibCode(parsed: ParsedCurl, includePrint: boolean): string {
  const lines: string[] = ['import json', 'import urllib.request', 'import urllib.parse', ''];
  lines.push(`url = ${JSON.stringify(parsed.url)}`);

  const allHeaders = { ...parsed.headers };
  if (Object.keys(parsed.cookies).length > 0) {
    allHeaders['Cookie'] = Object.entries(parsed.cookies)
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  if (Object.keys(allHeaders).length > 0) {
    lines.push(`headers = ${jsonToPythonLiteral(allHeaders)}`);
  } else {
    lines.push('headers = {}');
  }

  if (parsed.bodyJson !== null) {
    lines.push(`payload = json.dumps(${jsonToPythonLiteral(parsed.bodyJson)}).encode("utf-8")`);
  } else if (parsed.bodyForm !== null) {
    lines.push(`payload = urllib.parse.urlencode(${jsonToPythonLiteral(parsed.bodyForm)}).encode("utf-8")`);
  } else if (parsed.bodyRaw !== null) {
    lines.push(`payload = ${JSON.stringify(parsed.bodyRaw)}.encode("utf-8")`);
  } else {
    lines.push('payload = None');
  }

  lines.push('');
  lines.push(`req = urllib.request.Request(url, data=payload, headers=headers, method=${JSON.stringify(parsed.method)})`);
  lines.push('with urllib.request.urlopen(req) as resp:');
  if (includePrint) {
    lines.push('    print(resp.status)');
    lines.push('    print(resp.read().decode("utf-8"))');
  } else {
    lines.push('    body = resp.read().decode("utf-8")');
  }
  return lines.join('\n');
}

export const CURL_SAMPLES: Array<{ label: string; command: string }> = [
  {
    label: 'POST JSON (带鉴权 & Cookie)',
    command: `curl -X POST 'https://httpbin.org/post?env=prod&lang=zh' \\
  -H 'Content-Type: application/json' \\
  -H 'Authorization: Bearer hb_demo_token_2026' \\
  -H 'User-Agent: HuangBox/1.0' \\
  -b 'session_id=abc123; theme=dark' \\
  --data-raw '{"project":"huangbox","tools":["json","curl","qr"],"active":true}'`,
  },
  {
    label: 'GET 公开测试接口',
    command: `curl 'https://httpbin.org/get?tool=huangbox&mode=fast' \\
  -H 'Accept: application/json' \\
  -H 'X-Custom-Header: HelloHuangBox'`,
  },
  {
    label: 'Windows CMD 格式',
    command: `curl ^"https://httpbin.org/anything^" ^
  -H ^"accept: application/json^" ^
  -H ^"content-type: application/x-www-form-urlencoded^" ^
  --data-raw ^"username=huang&role=admin^"`,
  },
];
