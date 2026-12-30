import { useEffect, useRef, useState } from 'react';
import {
  Video,
  Search,
  Trash2,
  Play,
  Square,
  Download,
  ExternalLink,
  Copy,
  ClipboardPaste,
  Loader2,
  AlertCircle,
  Heart,
  MessageCircle,
  Bookmark,
  Share2,
  Image as ImageIcon,
  FileText,
  Type,
  X,
} from 'lucide-react';
import type { ToolComponentProps } from '../../types/tool';
import { useLocalStorageState } from '../../hooks/useLocalStorageState';
import { copyTextSafe, readClipboardTextSafe } from '../../utils/clipboard';

interface DouyinQuality {
  id: string;
  label: string;
  badge: string;
  width: number;
  height: number;
  url: string;
  bytes: number;
  sizeText: string;
}

interface DouyinImage {
  id: string;
  label: string;
  url: string;
  width: number;
  height: number;
}

interface DouyinParseResult {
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

// Keep last parsed result across tab switches during the same session
let cachedResult: DouyinParseResult | null = null;
let cachedPlayingId: string | null = null;

function formatCount(n: number): string {
  if (!n) return '0';
  if (n >= 10000) return `${(n / 10000).toFixed(1)}w`;
  return String(n);
}

function buildStreamUrl(resultId: string, itemId: string, download = false): string {
  const params = new URLSearchParams({ resultId, itemId });
  if (download) params.set('download', '1');
  return `/api/douyin/stream?${params.toString()}`;
}

interface PreviewModalItem {
  src: string;
  itemId: string;
  rawUrl: string;
  title: string;
}

export function DouyinDownloaderTool({
  handoff,
  onConsumeHandoff,
  onNotify,
  serverOnline,
}: ToolComponentProps) {
  const [text, setText] = useLocalStorageState<string>('huangbox:douyin:input', '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<DouyinParseResult | null>(cachedResult);
  const [playingId, setPlayingId] = useState<string | null>(cachedPlayingId);
  const [playError, setPlayError] = useState('');
  const [downloadingIds, setDownloadingIds] = useState<Record<string, boolean>>({});
  const [previewItem, setPreviewItem] = useState<PreviewModalItem | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    cachedResult = result;
  }, [result]);

  useEffect(() => {
    cachedPlayingId = playingId;
  }, [playingId]);

  useEffect(() => {
    if (handoff?.content) {
      setText(handoff.content);
      onConsumeHandoff?.();
    }
  }, [handoff, onConsumeHandoff, setText]);

  const handleParse = async (overrideText?: string) => {
    const targetText = (overrideText ?? text).trim();
    if (loading || !targetText) return;
    if (!serverOnline) {
      setError('后端解析服务未连接，请确认服务已启动。');
      return;
    }
    setLoading(true);
    setError('');
    setPlayingId(null);
    setPlayError('');
    try {
      const resp = await fetch('/api/douyin/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: targetText }),
      });
      const data = (await resp.json().catch(() => null)) as
        | { ok: true; result: DouyinParseResult }
        | { ok: false; error?: string }
        | null;
      if (!resp.ok || !data || !data.ok) {
        setError((data && !data.ok && data.error) || `解析失败（HTTP ${resp.status}）`);
        setResult(null);
      } else {
        setResult(data.result);
        onNotify('解析成功', 'success');
      }
    } catch {
      setError('请求解析服务失败，请检查网络或后端状态。');
    } finally {
      setLoading(false);
    }
  };

  const handleQuickPaste = async () => {
    const res = await readClipboardTextSafe();
    if (!res.ok) {
      inputRef.current?.focus();
      inputRef.current?.select();
      onNotify(
        res.reason === 'unsupported'
          ? '当前 HTTP 环境浏览器限制读取剪贴板，请直接粘贴（粘贴后自动解析）'
          : '未获得剪贴板读取权限，请直接粘贴（粘贴后自动解析）',
        'info'
      );
      return;
    }
    const pasted = res.text.trim();
    if (!pasted) {
      onNotify('剪贴板为空', 'info');
      return;
    }
    setText(pasted);
    setError('');
    if (/https?:\/\/|douyin\.com|iesdouyin\.com/i.test(pasted)) {
      void handleParse(pasted);
    } else {
      onNotify('已粘贴剪贴板内容', 'success');
    }
  };

  const handleClear = () => {
    setText('');
    setResult(null);
    setError('');
    setPlayingId(null);
    setPlayError('');
  };

  const triggerDownload = (itemId: string) => {
    if (!result) return;
    const url = buildStreamUrl(result.resultId, itemId, true);
    const a = document.createElement('a');
    a.href = url;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleDownloadOne = (itemId: string) => {
    if (!result) return;
    setDownloadingIds((prev) => ({ ...prev, [itemId]: true }));
    triggerDownload(itemId);
    window.setTimeout(() => {
      setDownloadingIds((prev) => ({ ...prev, [itemId]: false }));
    }, 1200);
  };

  const handleDownloadAllImages = async () => {
    if (!result || result.kind !== 'images' || !result.images.length) return;
    onNotify(`开始下载 ${result.images.length} 张图片`, 'info');
    for (const img of result.images) {
      triggerDownload(img.id);
      await new Promise((r) => window.setTimeout(r, 320));
    }
  };

  const handleCopyText = async (value: string, label: string) => {
    if (!value) return;
    const ok = await copyTextSafe(value);
    onNotify(ok ? `已复制${label}` : '复制失败', ok ? 'success' : 'error');
  };

  const playingItem =
    result && result.kind === 'video' && playingId
      ? result.qualities.find((q) => q.id === playingId) || null
      : null;

  const descRest = (() => {
    if (!result) return '';
    const raw = result.description || '';
    if (result.title && raw.startsWith(result.title)) {
      return raw.slice(result.title.length).trim();
    }
    return raw && raw !== result.title ? raw : '';
  })();

  return (
    <div className="code-scrollbar flex h-full flex-col gap-4 overflow-y-auto p-5">
      {/* Minimal Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-rose-500 to-pink-600 text-white shadow-sm">
            <Video className="h-4 w-4" />
          </div>
          <h1 className="text-base font-bold text-slate-900 dark:text-white">抖音无水印解析</h1>
        </div>

        <button
          type="button"
          onClick={handleClear}
          disabled={!text && !result}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          <Trash2 className="h-3.5 w-3.5" />
          清空
        </button>
      </div>

      {/* Main Centered Container */}
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
        {/* Input Bar */}
        <div className="flex flex-col gap-2.5 rounded-2xl border border-slate-200/90 bg-white p-3 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:flex-row sm:items-stretch">
          <textarea
            ref={inputRef}
            rows={2}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (error) setError('');
            }}
            onPaste={(e) => {
              const pasted = e.clipboardData.getData('text').trim();
              if (pasted && /https?:\/\/|douyin\.com|iesdouyin\.com/i.test(pasted)) {
                e.preventDefault();
                setText(pasted);
                setError('');
                void handleParse(pasted);
              }
            }}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                void handleParse();
              }
            }}
            spellCheck={false}
            placeholder="粘贴抖音分享文案或链接，例如：https://v.douyin.com/...（粘贴自动解析）"
            className="code-scrollbar min-h-[52px] flex-1 resize-y rounded-xl bg-slate-50/70 px-3 py-2 text-sm leading-6 text-slate-800 outline-none transition placeholder:text-slate-400 focus:bg-white focus:ring-2 focus:ring-rose-500/25 dark:bg-slate-950/50 dark:text-slate-100 dark:placeholder:text-slate-600 dark:focus:bg-slate-950"
          />
          <div className="flex shrink-0 gap-2 sm:flex-col sm:justify-center">
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleQuickPaste()}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-700 transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-rose-500/50 dark:hover:bg-rose-500/10 dark:hover:text-rose-300 sm:flex-none"
            >
              <ClipboardPaste className="h-3.5 w-3.5" />
              快速粘贴
            </button>
            <button
              type="button"
              disabled={loading || !text.trim()}
              onClick={() => void handleParse()}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-rose-500 to-pink-600 px-5 py-2 text-xs font-semibold text-white shadow-sm transition hover:opacity-95 disabled:opacity-45 sm:flex-none sm:text-sm"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
              {loading ? '解析中...' : '解析链接'}
            </button>
          </div>
        </div>

        {/* Error Notice */}
        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Parsed Result Card */}
        {result && (
          <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
            {/* Author & Title Header */}
            <div className="flex flex-wrap items-start gap-3.5 p-4 sm:p-5">
              {result.avatar ? (
                <img
                  src={buildStreamUrl(result.resultId, '__avatar__')}
                  alt={result.author}
                  className="h-14 w-14 shrink-0 rounded-xl bg-slate-100 object-cover dark:bg-slate-800"
                />
              ) : (
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-lg font-bold text-rose-600 dark:text-rose-300">
                  {(result.author || '抖').slice(0, 1)}
                </div>
              )}

              <div className="min-w-0 flex-1">
                <h2 className="break-words text-base font-bold leading-snug text-slate-900 dark:text-white">
                  {result.title || '无标题'}
                </h2>
                <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                  <span className="rounded bg-rose-500/10 px-1.5 py-0.5 font-medium text-rose-600 dark:text-rose-300">
                    {result.kind === 'video' ? '视频' : `图文 · ${result.images.length} 张`}
                  </span>
                  {result.author && <span>@{result.author}</span>}
                  {result.kind === 'video' && result.durationText && <span>{result.durationText}</span>}
                  {result.stats.likes > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <Heart className="h-3 w-3" />
                      {formatCount(result.stats.likes)}
                    </span>
                  )}
                  {result.stats.comments > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <MessageCircle className="h-3 w-3" />
                      {formatCount(result.stats.comments)}
                    </span>
                  )}
                  {result.stats.collects > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <Bookmark className="h-3 w-3" />
                      {formatCount(result.stats.collects)}
                    </span>
                  )}
                  {result.stats.shares > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <Share2 className="h-3 w-3" />
                      {formatCount(result.stats.shares)}
                    </span>
                  )}
                </div>
              </div>

              {result.sourceUrl && (
                <a
                  href={result.sourceUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:border-rose-400 hover:text-rose-600 dark:border-slate-700 dark:text-slate-300 dark:hover:border-rose-400 dark:hover:text-rose-300"
                >
                  原作品
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
            </div>

            {descRest && (
              <p className="px-4 pb-3 text-xs leading-relaxed whitespace-pre-wrap break-words text-slate-500 dark:text-slate-400 sm:px-5">
                {descRest}
              </p>
            )}

            {/* Quick Copy Title / Description & Cover Actions */}
            <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 bg-slate-50/60 px-4 py-2.5 dark:border-slate-800/80 dark:bg-slate-950/30 sm:px-5">
              <button
                type="button"
                onClick={() => void handleCopyText(result.title || '', '标题')}
                disabled={!result.title}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:border-rose-300 hover:text-rose-600 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-rose-500/50 dark:hover:text-rose-300"
              >
                <Type className="h-3.5 w-3.5 text-rose-500" />
                复制标题
              </button>
              <button
                type="button"
                onClick={() => void handleCopyText(result.description || result.title || '', '说明')}
                disabled={!result.description && !result.title}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:border-rose-300 hover:text-rose-600 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-rose-500/50 dark:hover:text-rose-300"
              >
                <FileText className="h-3.5 w-3.5 text-indigo-500" />
                复制说明
              </button>
              {result.cover && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewItem({
                        src: buildStreamUrl(result.resultId, '__cover__', false),
                        itemId: '__cover__',
                        rawUrl: result.cover!,
                        title: '作品封面',
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:border-rose-300 hover:text-rose-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-rose-500/50 dark:hover:text-rose-300"
                  >
                    <ImageIcon className="h-3.5 w-3.5 text-emerald-500" />
                    查看封面
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(downloadingIds['__cover__'])}
                    onClick={() => handleDownloadOne('__cover__')}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:border-rose-300 hover:text-rose-600 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-rose-500/50 dark:hover:text-rose-300"
                  >
                    <Download className="h-3.5 w-3.5 text-amber-500" />
                    {downloadingIds['__cover__'] ? '已触发' : '下载封面'}
                  </button>
                </>
              )}
            </div>

            {/* Embedded Video Player */}
            {playingItem && (
              <div className="mx-4 mb-4 overflow-hidden rounded-xl border border-slate-200 bg-black dark:border-slate-800 sm:mx-5">
                <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-300">
                  <span>
                    正在播放：<strong className="text-white">{playingItem.label}</strong>
                    {playingItem.badge ? ` · ${playingItem.badge}` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setPlayingId(null);
                      setPlayError('');
                    }}
                    className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
                  >
                    <Square className="h-3 w-3" />
                    收起播放
                  </button>
                </div>
                <video
                  key={playingItem.id}
                  src={buildStreamUrl(result.resultId, playingItem.id, false)}
                  poster={result.cover ? buildStreamUrl(result.resultId, '__cover__') : undefined}
                  controls
                  autoPlay
                  playsInline
                  preload="metadata"
                  onError={() => setPlayError('视频流加载失败，可切换清晰度或直接点击下载。')}
                  className="mx-auto max-h-[62vh] w-full bg-black"
                />
                {playError && (
                  <div className="bg-rose-950/80 px-3 py-2 text-xs text-rose-300">{playError}</div>
                )}
              </div>
            )}

            {/* Video Qualities List */}
            {result.kind === 'video' ? (
              <div className="divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
                {result.qualities.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400">未获取到可下载的视频流</div>
                ) : (
                  result.qualities.map((q) => {
                    const isPlaying = playingId === q.id;
                    return (
                      <div
                        key={q.id}
                        className="flex flex-wrap items-center gap-2.5 px-4 py-3.5 sm:px-5"
                      >
                        <span className="min-w-[60px] text-base font-bold text-slate-900 dark:text-white">
                          {q.label}
                        </span>
                        {q.badge && (
                          <span className="rounded-md bg-rose-500/10 px-2 py-0.5 text-[11px] font-medium text-rose-600 dark:text-rose-300">
                            {q.badge}
                          </span>
                        )}
                        {q.width > 0 && q.height > 0 && (
                          <span className="text-xs text-slate-400">
                            {q.width} × {q.height}
                          </span>
                        )}
                        <span className="mr-auto text-xs text-slate-500 dark:text-slate-400">
                          {q.sizeText}
                        </span>

                        <button
                          type="button"
                          onClick={() => {
                            setPlayError('');
                            setPlayingId(isPlaying ? null : q.id);
                          }}
                          className={`inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                            isPlaying
                              ? 'border-rose-500 bg-rose-50 text-rose-600 dark:border-rose-400 dark:bg-rose-500/15 dark:text-rose-300'
                              : 'border-slate-200 bg-white text-slate-700 hover:border-rose-400 hover:text-rose-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {isPlaying ? <Square className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                          {isPlaying ? '收起' : '播放'}
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleCopyText(q.url, '直链')}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          直链
                        </button>

                        <button
                          type="button"
                          disabled={Boolean(downloadingIds[q.id])}
                          onClick={() => handleDownloadOne(q.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50 dark:bg-rose-600 dark:hover:bg-rose-500"
                        >
                          <Download className="h-3.5 w-3.5" />
                          {downloadingIds[q.id] ? '已触发' : '下载'}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            ) : (
              /* Images Post Grid */
              <div className="border-t border-slate-100 p-4 dark:border-slate-800 sm:p-5">
                <div className="mb-3 flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                    <ImageIcon className="h-3.5 w-3.5 text-rose-500" />
                    共 {result.images.length} 张无水印图片
                  </span>
                  {result.images.length > 1 && (
                    <button
                      type="button"
                      onClick={() => void handleDownloadAllImages()}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800 dark:bg-rose-600 dark:hover:bg-rose-500"
                    >
                      <Download className="h-3.5 w-3.5" />
                      下载全部
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                  {result.images.map((img) => {
                    const proxySrc = buildStreamUrl(result.resultId, img.id, false);
                    return (
                      <div
                        key={img.id}
                        className="group overflow-hidden rounded-xl border border-slate-200/80 bg-slate-50 dark:border-slate-800 dark:bg-slate-950"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewItem({
                              src: proxySrc,
                              itemId: img.id,
                              rawUrl: img.url,
                              title: img.label,
                            })
                          }
                          className="block aspect-square w-full overflow-hidden bg-slate-100 dark:bg-slate-900"
                        >
                          <img
                            src={proxySrc}
                            alt={img.label}
                            loading="lazy"
                            className="h-full w-full object-cover transition duration-200 group-hover:scale-105"
                          />
                        </button>
                        <div className="flex items-center justify-between gap-1 px-2.5 py-2">
                          <span className="truncate text-[11px] font-medium text-slate-600 dark:text-slate-300">
                            {img.label}
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              title="复制图片直链"
                              onClick={() => void handleCopyText(img.url, '图片直链')}
                              className="rounded p-1 text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                            >
                              <Copy className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              title="下载图片"
                              onClick={() => handleDownloadOne(img.id)}
                              className="rounded p-1 text-rose-500 transition hover:bg-rose-500/10"
                            >
                              <Download className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Lightbox Image / Cover Preview */}
      {previewItem && (
        <div
          onClick={() => setPreviewItem(null)}
          className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-slate-950/85 p-5 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[92dvh] max-w-[94vw] flex-col items-center gap-3"
          >
            <img
              src={previewItem.src}
              alt={previewItem.title}
              className="max-h-[76dvh] max-w-[92vw] rounded-xl object-contain shadow-2xl"
            />
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => handleDownloadOne(previewItem.itemId)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-rose-500"
              >
                <Download className="h-3.5 w-3.5" />
                下载{previewItem.title}
              </button>
              <button
                type="button"
                onClick={() => void handleCopyText(previewItem.rawUrl, '封面直链')}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
              >
                <Copy className="h-3.5 w-3.5" />
                复制直链
              </button>
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800"
              >
                <X className="h-3.5 w-3.5" />
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
