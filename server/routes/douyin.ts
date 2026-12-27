import { Router, type Request, type Response } from 'express';
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const douyinRouter = Router();

const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1';

const DOUYIN_URL_RE =
  /(?:https?:\/\/)?(?:[a-z0-9-]+\.)*(?:douyin\.com|iesdouyin\.com)\/[^\s<>"'，。！？；、]+/i;

const RESULT_TTL_MS = 30 * 60 * 1000;

class ShareLinkError extends Error {
  code: string;
  constructor(message: string, code = 'DOUYIN_ERROR') {
    super(message);
    this.name = 'ShareLinkError';
    this.code = code;
  }
}

export interface DouyinQuality {
  id: string;
  label: string;
  badge: string;
  width: number;
  height: number;
  url: string;
  bytes: number;
  sizeText: string;
}

export interface DouyinImage {
  id: string;
  label: string;
  url: string;
  width: number;
  height: number;
}

export interface DouyinParseResult {
  resultId: string;
  id: string;
  platform: 'douyin';
  platformName: string;
  kind: 'video' | 'images';
  title: string;
  description: string;
  author: string;
  authorId: string;
  avatar: string | null;
  cover: string | null;
  durationSeconds: number;
  durationText: string;
  sourceUrl: string;
  originalUrl: string;
  width: number;
  height: number;
  stats: {
    likes: number;
    comments: number;
    collects: number;
    shares: number;
  };
  images: DouyinImage[];
  qualities: DouyinQuality[];
}

interface StoredEntry extends DouyinParseResult {
  createdAt: number;
}

const STORE = new Map<string, StoredEntry>();

function pruneStore() {
  const cutoff = Date.now() - RESULT_TTL_MS;
  for (const [key, value] of STORE) {
    if (value.createdAt < cutoff) STORE.delete(key);
  }
}

function fetchHeaders(referer?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'user-agent': MOBILE_UA,
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'accept-language': 'zh-CN,zh;q=0.9,en;q=0.6',
  };
  if (referer) headers.referer = referer;
  return headers;
}

function extractDouyinShareUrl(input: string): string | null {
  const match = String(input ?? '').match(DOUYIN_URL_RE);
  if (!match) return null;
  let raw = match[0].replace(/[)\]}>.,;!?]+$/g, '');
  if (!/^https?:\/\//i.test(raw)) raw = 'https://' + raw;
  return raw;
}

function isDouyinHost(input: string): boolean {
  try {
    const host = new URL(input).hostname.toLowerCase();
    return (
      host === 'douyin.com' ||
      host.endsWith('.douyin.com') ||
      host === 'iesdouyin.com' ||
      host.endsWith('.iesdouyin.com')
    );
  } catch {
    return false;
  }
}

function extractDouyinId(url: string): string | null {
  try {
    const parsed = new URL(url);
    const pathname = decodeURIComponent(parsed.pathname || '');
    const pathMatch = pathname.match(/\/(?:share\/)?(?:video|note|slides)\/(\d{8,})/i);
    if (pathMatch) return pathMatch[1];
    for (const key of ['modal_id', 'aweme_id', 'item_id']) {
      const val = parsed.searchParams.get(key);
      if (val && /^\d{8,}$/.test(val)) return val;
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchPageText(url: string, timeout = 25000) {
  let response: globalThis.Response;
  try {
    response = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: fetchHeaders(),
      signal: AbortSignal.timeout(timeout),
    });
  } catch (error) {
    throw new ShareLinkError(
      `请求失败：${error instanceof Error ? error.message : String(error)}`,
      'NETWORK_ERROR'
    );
  }
  const text = await response.text();
  return { status: response.status, ok: response.ok, url: response.url || url, text };
}

function jsonMaybe(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function extractRouterData(html: string): unknown {
  const marker = 'window._ROUTER_DATA';
  const at = html.indexOf(marker);
  if (at < 0) return null;
  const eq = html.indexOf('=', at);
  if (eq < 0) return null;
  const end = html.indexOf('</script>', eq);
  if (end < 0) return null;
  let raw = html.slice(eq + 1, end).trim();
  if (raw.endsWith(';')) raw = raw.slice(0, -1).trim();
  return jsonMaybe(raw);
}

function findDouyinItem(data: unknown): Record<string, any> | null {
  let found: Record<string, any> | null = null;
  const visit = (node: unknown, depth: number) => {
    if (found || !node || typeof node !== 'object' || depth > 12) return;
    if (Array.isArray(node)) {
      const hit = node.find(
        (entry) => entry && typeof entry === 'object' && ('aweme_id' in entry || 'awemeId' in entry)
      );
      if (hit) {
        found = hit as Record<string, any>;
        return;
      }
      for (const entry of node) visit(entry, depth + 1);
      return;
    }
    const obj = node as Record<string, unknown>;
    if (Array.isArray(obj.item_list) && obj.item_list.length) {
      const hit =
        obj.item_list.find(
          (entry) => entry && typeof entry === 'object' && ('aweme_id' in entry || 'awemeId' in entry)
        ) || obj.item_list[0];
      found = hit as Record<string, any>;
      return;
    }
    for (const value of Object.values(obj)) visit(value, depth + 1);
  };
  visit(data, 0);
  return found;
}

function asNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function normalizeUrl(value: unknown): string | null {
  if (!value || typeof value !== 'string') return null;
  if (value.startsWith('//')) return 'https:' + value;
  return value;
}

function firstUrl(...lists: unknown[]): string | null {
  for (const list of lists) {
    if (Array.isArray(list) && list.length) {
      const hit = list.find((x) => typeof x === 'string' && x.length > 0);
      if (hit) return normalizeUrl(hit);
    } else if (typeof list === 'string' && list.length > 0) {
      return normalizeUrl(list);
    }
  }
  return null;
}

function douyinTitle(desc: string): string {
  const text = String(desc || '').replace(/\s+/g, ' ').trim();
  const hash = text.indexOf('#');
  const title = hash > 0 ? text.slice(0, hash).trim() : text;
  return title || text || '无标题';
}

function safeFilenamePart(value: string): string {
  return (
    String(value ?? '')
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[. ]+$/g, '')
      .slice(0, 80) || 'douyin'
  );
}

function extensionFor(url: string, contentType: string): string {
  const type = String(contentType || '').toLowerCase();
  if (type.includes('image/png')) return '.png';
  if (type.includes('image/webp')) return '.webp';
  if (type.includes('image/gif')) return '.gif';
  if (type.includes('image/jpeg')) return '.jpg';
  try {
    const p = new URL(url).pathname.toLowerCase();
    const hit = p.match(/\.(jpe?g|png|webp|gif|mp4)$/);
    if (hit) return hit[0] === '.jpeg' ? '.jpg' : hit[0];
  } catch {
    // ignore
  }
  return '.jpg';
}

async function probeDouyinQualities(uri: string): Promise<DouyinQuality[]> {
  if (!uri) return [];
  const candidates = [
    { id: '1080p', label: '1080P', badge: '原画', width: 1920, height: 1080, ratio: '1080p' },
    { id: '720p', label: '720P', badge: '高清', width: 1280, height: 720, ratio: '720p' },
    { id: '540p', label: '540P', badge: '标清', width: 1024, height: 576, ratio: '540p' },
  ];
  const probes = await Promise.all(
    candidates.map(async (candidate) => {
      const url = `https://aweme.snssdk.com/aweme/v1/play/?video_id=${encodeURIComponent(uri)}&ratio=${candidate.ratio}&line=0`;
      let ok = false;
      let bytes = 0;
      try {
        const response = await fetch(url, {
          method: 'HEAD',
          redirect: 'follow',
          headers: fetchHeaders('https://www.iesdouyin.com/'),
          signal: AbortSignal.timeout(15000),
        });
        ok = response.ok;
        bytes = asNumber(response.headers.get('content-length'));
      } catch {
        ok = false;
      }
      return { ...candidate, url, ok, bytes };
    })
  );
  return probes
    .filter((p) => p.ok)
    .map(({ ratio: _ratio, ok: _ok, ...rest }) => ({
      ...rest,
      sizeText: rest.bytes ? `${(rest.bytes / 1048576).toFixed(1)} MB` : '',
    }));
}

async function resolveDouyin(inputText: string): Promise<DouyinParseResult> {
  const url = extractDouyinShareUrl(inputText);
  if (!url) {
    throw new ShareLinkError('未检测到抖音链接，请粘贴抖音分享文案或链接。', 'NO_URL');
  }
  if (!isDouyinHost(url)) {
    throw new ShareLinkError('仅支持抖音（douyin.com / iesdouyin.com）分享链接。', 'UNSUPPORTED_PLATFORM');
  }

  const first = await fetchPageText(url);
  let router = extractRouterData(first.text);
  let item = findDouyinItem(router);
  let pageUrl = first.url;

  if (!item) {
    const id = extractDouyinId(first.url) || extractDouyinId(url);
    if (!id) {
      throw new ShareLinkError('无法从该链接识别抖音作品，请确认链接完整后重试。', 'DOUYIN_ID_MISSING');
    }
    const fallbackUrl = `https://www.iesdouyin.com/share/video/${id}/`;
    const second = await fetchPageText(fallbackUrl);
    router = extractRouterData(second.text);
    item = findDouyinItem(router);
    pageUrl = second.url;
  }

  if (!item) {
    throw new ShareLinkError('抖音页面未返回作品数据，链接可能已失效或作品已删除。', 'DOUYIN_PARSE_FAILED');
  }

  const video = item.video || {};
  const imagesRaw: any[] =
    Array.isArray(item.images) && item.images.length
      ? item.images
      : Array.isArray(item.image_infos)
        ? item.image_infos
        : [];
  const isImages = imagesRaw.length > 0;
  const desc = String(item.desc || '');
  const durationMs = asNumber(video.duration || item.duration || 0);
  const durationSeconds = Math.round(durationMs / 1000);
  const author = item.author || {};
  const avatar = firstUrl(
    author.avatar_thumb?.url_list,
    author.avatar_medium?.url_list,
    author.avatar_larger?.url_list,
    author.avatar?.url_list
  );
  const cover = firstUrl(
    video.cover?.url_list,
    video.origin_cover?.url_list,
    video.dynamic_cover?.url_list,
    imagesRaw[0]?.url_list
  );

  const images: DouyinImage[] = imagesRaw
    .map((img, i) => {
      const raw = img?.url_list || img?.download_url_list || [];
      const imgUrl = firstUrl(raw, img?.url);
      return {
        id: `image-${i}`,
        label: `图片 ${i + 1}`,
        url: imgUrl || '',
        width: asNumber(img?.width),
        height: asNumber(img?.height),
      };
    })
    .filter((x) => Boolean(x.url));

  const uri = String(video.play_addr?.uri || '');
  let qualities: DouyinQuality[] = [];
  if (!isImages) {
    qualities = await probeDouyinQualities(uri);
    if (!qualities.length && uri) {
      qualities = [
        {
          id: '1080p',
          label: '1080P',
          badge: '原画',
          width: 1920,
          height: 1080,
          url: `https://aweme.snssdk.com/aweme/v1/play/?video_id=${encodeURIComponent(uri)}&ratio=1080p&line=0`,
          bytes: 0,
          sizeText: '',
        },
      ];
    }
  }

  const statistics = item.statistics || {};
  const resultId = randomBytes(8).toString('hex');
  const result: DouyinParseResult = {
    resultId,
    id: String(item.aweme_id || item.awemeId || ''),
    platform: 'douyin',
    platformName: '抖音',
    kind: isImages ? 'images' : 'video',
    title: douyinTitle(desc),
    description: desc,
    author: String(author.nickname || author.name || ''),
    authorId: String(author.unique_id || author.short_id || ''),
    avatar,
    cover,
    durationSeconds,
    durationText: formatDuration(durationSeconds),
    sourceUrl: pageUrl || url,
    originalUrl: url,
    width: asNumber(video.width),
    height: asNumber(video.height),
    stats: {
      likes: asNumber(statistics.digg_count),
      comments: asNumber(statistics.comment_count),
      collects: asNumber(statistics.collect_count),
      shares: asNumber(statistics.share_count),
    },
    images,
    qualities,
  };

  pruneStore();
  STORE.set(resultId, { ...result, createdAt: Date.now() });
  return result;
}

// POST /api/douyin/parse
douyinRouter.post('/parse', async (req: Request, res: Response) => {
  const text = typeof req.body?.text === 'string' ? req.body.text : '';
  if (!text.trim()) {
    res.status(400).json({ ok: false, code: 'EMPTY_INPUT', error: '请先粘贴抖音分享文案或链接。' });
    return;
  }

  try {
    const result = await resolveDouyin(text);
    res.json({ ok: true, result });
  } catch (error) {
    const code = error instanceof ShareLinkError ? error.code : 'DOUYIN_ERROR';
    const message = error instanceof Error ? error.message : String(error);
    res.status(400).json({ ok: false, code, error: message });
  }
});

// GET /api/douyin/stream?resultId=...&itemId=...&download=0|1
// Proxies video/image from resolved Douyin URL with Range support (for in-page player & direct browser download)
douyinRouter.get('/stream', async (req: Request, res: Response) => {
  pruneStore();
  const resultId = typeof req.query.resultId === 'string' ? req.query.resultId : '';
  const itemId = typeof req.query.itemId === 'string' ? req.query.itemId : '';
  const asDownload = req.query.download === '1' || req.query.download === 'true';

  const entry = STORE.get(resultId);
  if (!entry) {
    res.status(404).json({ ok: false, code: 'RESULT_EXPIRED', error: '解析结果已过期，请重新解析链接。' });
    return;
  }

  let targetUrl: string | null = null;
  let itemLabel = itemId || 'media';
  let isImageItem = false;

  if (itemId === '__cover__') {
    targetUrl = entry.cover;
    isImageItem = true;
    itemLabel = 'cover';
  } else if (itemId === '__avatar__') {
    targetUrl = entry.avatar;
    isImageItem = true;
    itemLabel = 'avatar';
  } else if (entry.kind === 'images') {
    const img = entry.images.find((x) => x.id === itemId);
    if (img) {
      targetUrl = img.url;
      itemLabel = img.label;
      isImageItem = true;
    }
  } else {
    const q = entry.qualities.find((x) => x.id === itemId) || entry.qualities[0];
    if (q) {
      targetUrl = q.url;
      itemLabel = q.label;
    }
  }

  if (!targetUrl) {
    res.status(404).json({ ok: false, code: 'ITEM_NOT_FOUND', error: '未找到对应的清晰度或图片资源。' });
    return;
  }

  const upstreamHeaders: Record<string, string> = {
    'user-agent': MOBILE_UA,
    referer: entry.sourceUrl || 'https://www.iesdouyin.com/',
    accept: '*/*',
  };
  if (typeof req.headers.range === 'string' && !asDownload) {
    upstreamHeaders.range = req.headers.range;
  }

  let upstream: globalThis.Response;
  try {
    upstream = await fetch(targetUrl, {
      method: 'GET',
      redirect: 'follow',
      headers: upstreamHeaders,
      signal: AbortSignal.timeout(180000),
    });
  } catch (error) {
    res.status(502).json({
      ok: false,
      code: 'UPSTREAM_ERROR',
      error: `媒体拉取失败：${error instanceof Error ? error.message : String(error)}`,
    });
    return;
  }

  if (!upstream.ok || !upstream.body) {
    res.status(upstream.status || 502).json({
      ok: false,
      code: 'UPSTREAM_HTTP_ERROR',
      error: `媒体源返回 HTTP ${upstream.status}`,
    });
    return;
  }

  const contentType =
    upstream.headers.get('content-type') || (isImageItem ? 'image/jpeg' : 'video/mp4');
  const contentLength = upstream.headers.get('content-length');
  const contentRange = upstream.headers.get('content-range');
  const acceptRanges = upstream.headers.get('accept-ranges');

  res.status(upstream.status);
  res.setHeader('Content-Type', contentType);
  if (contentLength) res.setHeader('Content-Length', contentLength);
  if (contentRange) res.setHeader('Content-Range', contentRange);
  if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
  res.setHeader('Cache-Control', asDownload ? 'no-store' : 'private, max-age=600');

  if (asDownload) {
    const ext = isImageItem ? extensionFor(targetUrl, contentType) : '.mp4';
    const baseName = safeFilenamePart(
      `${entry.author ? `${entry.author} - ` : ''}${entry.title || '抖音作品'} - ${itemLabel}`
    );
    const filename = `${baseName}${ext}`;
    const asciiFallback = `${safeFilenamePart(entry.id || 'douyin')}-${safeFilenamePart(itemId || 'media')}${ext}`;
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`
    );
  }

  try {
    await pipeline(Readable.fromWeb(upstream.body as any), res);
  } catch {
    // Client aborted download/playback mid-stream
    if (!res.headersSent) {
      res.status(500).end();
    } else {
      res.end();
    }
  }
});
