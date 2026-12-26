import { useMemo, useState } from 'react';
import {
  FileCode,
  Monitor,
  Tablet,
  Smartphone,
  RefreshCw,
  Trash2,
  Copy,
  ExternalLink,
  Sparkles,
} from 'lucide-react';
import type { ToolComponentProps } from '../../types/tool';
import { useLocalStorageState } from '../../hooks/useLocalStorageState';

type ViewportSize = 'desktop' | 'tablet' | 'mobile';

const DEFAULT_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      margin: 0;
      padding: 32px;
      background: #f8fafc;
      color: #0f172a;
    }
    .card {
      max-width: 480px;
      margin: 0 auto;
      padding: 24px;
      border-radius: 16px;
      background: #ffffff;
      box-shadow: 0 10px 30px rgba(15, 23, 42, 0.08);
    }
    h2 { margin: 0 0 8px; color: #4f46e5; }
    p { margin: 0; color: #475569; line-height: 1.6; }
  </style>
</head>
<body>
  <div class="card">
    <h2>HuangBox HTML 渲染</h2>
    <p>粘贴任意 HTML 源码，右侧实时渲染预览。</p>
  </div>
</body>
</html>`;

export function injectBaseTag(html: string, baseUrl: string): string {
  const trimmedBase = baseUrl.trim();
  if (!trimmedBase || /<base\b/i.test(html)) return html;
  const safeHref = trimmedBase.replace(/"/g, '&quot;');
  const baseTag = `<base href="${safeHref}" target="_blank">`;
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head[^>]*>/i, (m) => `${m}\n${baseTag}`);
  }
  return `${baseTag}\n${html}`;
}

export function HtmlPreviewTool({ onNotify }: ToolComponentProps) {
  const [html, setHtml] = useLocalStorageState<string>('huangbox:html:input', DEFAULT_HTML);
  const [baseUrl, setBaseUrl] = useLocalStorageState<string>('huangbox:html:baseUrl', '');
  const [allowScripts, setAllowScripts] = useLocalStorageState<boolean>('huangbox:html:allowScripts', false);
  const [viewport, setViewport] = useLocalStorageState<ViewportSize>('huangbox:html:viewport', 'desktop');
  const [refreshKey, setRefreshKey] = useState(0);

  const renderedDoc = useMemo(() => injectBaseTag(html, baseUrl), [html, baseUrl]);

  const handleOpenNewTab = () => {
    if (!renderedDoc.trim()) return;
    const blob = new Blob([renderedDoc], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };

  const handleCopy = async () => {
    if (!html) return;
    try {
      await navigator.clipboard.writeText(html);
      onNotify('已复制', 'success');
    } catch {
      onNotify('复制失败', 'error');
    }
  };

  const iframeWidthClass =
    viewport === 'mobile' ? 'w-[390px]' : viewport === 'tablet' ? 'w-[768px]' : 'w-full';

  return (
    <div className="flex h-full flex-col gap-3.5 p-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-orange-500 to-rose-500 text-white shadow-sm">
            <FileCode className="h-4 w-4" />
          </div>
          <h1 className="text-base font-bold text-slate-900 dark:text-white">HTML 渲染</h1>
        </div>

        <div className="flex items-center gap-2">
          <input
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="Base URL（可选，用于加载相对路径资源）"
            className="font-mono w-64 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700 outline-none focus:border-indigo-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          />
        </div>
      </div>

      {/* Split Workspace */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Left: HTML Source */}
        <div className="flex min-h-[440px] flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900/90">
          <div className="flex items-center justify-between border-b border-slate-100 px-3.5 py-2 dark:border-slate-800">
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">HTML</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setHtml(DEFAULT_HTML)}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800"
              >
                <Sparkles className="h-3.5 w-3.5" />
                示例
              </button>
              <button
                type="button"
                onClick={handleCopy}
                disabled={!html}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-slate-800"
              >
                <Copy className="h-3.5 w-3.5" />
                复制
              </button>
              <button
                type="button"
                onClick={() => setHtml('')}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-slate-500 hover:bg-rose-50 hover:text-rose-600 dark:text-slate-400 dark:hover:bg-rose-500/10"
              >
                <Trash2 className="h-3.5 w-3.5" />
                清空
              </button>
            </div>
          </div>

          <textarea
            value={html}
            onChange={(e) => setHtml(e.target.value)}
            spellCheck={false}
            placeholder="粘贴 HTML 源码..."
            className="font-mono min-h-0 flex-1 resize-none bg-transparent p-4 text-[13px] leading-6 text-slate-800 outline-none placeholder:text-slate-400 dark:text-slate-100"
          />
        </div>

        {/* Right: Live Render Preview */}
        <div className="flex min-h-[440px] flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900/90">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3.5 py-2 dark:border-slate-800">
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
              {(
                [
                  { id: 'desktop', icon: Monitor, title: '桌面视图' },
                  { id: 'tablet', icon: Tablet, title: '平板视图 (768px)' },
                  { id: 'mobile', icon: Smartphone, title: '手机视图 (390px)' },
                ] as const
              ).map((v) => {
                const Icon = v.icon;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setViewport(v.id)}
                    title={v.title}
                    className={`rounded-md p-1 transition ${
                      viewport === v.id
                        ? 'bg-white text-indigo-600 shadow-2xs dark:bg-slate-700 dark:text-indigo-300'
                        : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              <label className="flex cursor-pointer items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                <input
                  type="checkbox"
                  checked={allowScripts}
                  onChange={(e) => setAllowScripts(e.target.checked)}
                  className="rounded border-slate-300 accent-indigo-600"
                />
                允许脚本
              </label>

              <button
                type="button"
                onClick={() => setRefreshKey((k) => k + 1)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                title="重新渲染"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                onClick={handleOpenNewTab}
                disabled={!html.trim()}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-slate-800"
                title="新标签打开"
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="flex min-h-0 flex-1 justify-center overflow-auto bg-slate-100/70 p-2 dark:bg-slate-950/60">
            {html.trim() ? (
              <iframe
                key={`${refreshKey}-${allowScripts}`}
                title="HTML Preview"
                srcDoc={renderedDoc}
                sandbox={allowScripts ? 'allow-scripts allow-forms allow-popups' : 'allow-popups'}
                className={`h-full rounded-xl border border-slate-200/80 bg-white shadow-xs transition-all dark:border-slate-800 ${iframeWidthClass}`}
              />
            ) : (
              <div className="flex h-full items-center justify-center text-xs text-slate-400">
                在左侧输入 HTML
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
