import { Router } from 'express';

export const curlProxyRouter = Router();

interface CurlExecutePayload {
  url?: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string | null;
  timeoutMs?: number;
  followRedirects?: boolean;
}

curlProxyRouter.post('/execute', async (req, res) => {
  const payload = (req.body || {}) as CurlExecutePayload;
  const {
    url,
    method = 'GET',
    headers = {},
    body,
    timeoutMs = 15000,
    followRedirects = true,
  } = payload;

  if (!url || !/^https?:\/\//i.test(url)) {
    res.status(400).json({
      ok: false,
      error: '请提供有效的 http:// 或 https:// 请求地址',
    });
    return;
  }

  const clampedTimeout = Math.min(Math.max(Number(timeoutMs) || 15000, 1000), 30000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), clampedTimeout);

  // Filter out forbidden/hop-by-hop headers that fetch rejects or manages itself
  const sanitizedHeaders: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    if (lower === 'host' || lower === 'content-length' || lower === 'connection') {
      continue;
    }
    sanitizedHeaders[key] = String(value);
  }

  const upperMethod = method.toUpperCase();
  const canHaveBody = upperMethod !== 'GET' && upperMethod !== 'HEAD';

  const startedAt = performance.now();
  try {
    const response = await fetch(url, {
      method: upperMethod,
      headers: sanitizedHeaders,
      body: canHaveBody && body !== undefined && body !== null ? body : undefined,
      signal: controller.signal,
      redirect: followRedirects ? 'follow' : 'manual',
    });

    const rawText = await response.text();
    const elapsedMs = Math.round(performance.now() - startedAt);
    const responseHeaders: Record<string, string> = {};
    response.headers.forEach((v, k) => {
      responseHeaders[k] = v;
    });
    const setCookies: string[] =
      typeof response.headers.getSetCookie === 'function'
        ? response.headers.getSetCookie()
        : responseHeaders['set-cookie']
          ? [responseHeaders['set-cookie']]
          : [];

    res.json({
      ok: true,
      finalUrl: response.url || url,
      status: response.status,
      statusText: response.statusText,
      elapsedMs,
      contentType: response.headers.get('content-type') || 'text/plain',
      sizeBytes: Buffer.byteLength(rawText, 'utf8'),
      headers: responseHeaders,
      setCookies,
      body: rawText.slice(0, 500_000),
      truncated: rawText.length > 500_000,
    });
  } catch (err) {
    const elapsedMs = Math.round(performance.now() - startedAt);
    const message =
      err instanceof Error
        ? err.name === 'AbortError'
          ? `请求超时（>${clampedTimeout}ms）`
          : err.message
        : '请求执行失败';
    res.status(502).json({
      ok: false,
      elapsedMs,
      error: message,
    });
  } finally {
    clearTimeout(timer);
  }
});
