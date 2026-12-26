import { useMemo, useState } from 'react';
import {
  Terminal,
  Copy,
  Download,
  Play,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Braces,
  Server,
  Trash2,
} from 'lucide-react';
import type { ToolComponentProps } from '../../types/tool';
import {
  CURL_SAMPLES,
  generatePythonCode,
  parseCurl,
  type PythonTarget,
} from '../../utils/curlParser';

interface ProxyResponse {
  ok: boolean;
  status?: number;
  statusText?: string;
  elapsedMs?: number;
  contentType?: string;
  sizeBytes?: number;
  headers?: Record<string, string>;
  body?: string;
  error?: string;
}

const TARGET_OPTIONS: Array<{ id: PythonTarget; label: string; desc: string }> = [
  { id: 'requests', label: 'requests', desc: '最常用同步库' },
  { id: 'httpx', label: 'httpx', desc: '现代同步 HTTP/2' },
  { id: 'httpx_async', label: 'httpx (async)', desc: '现代异步客户端' },
  { id: 'aiohttp', label: 'aiohttp', desc: '高并发异步请求' },
  { id: 'urllib', label: 'urllib', desc: '标准库零依赖' },
];

export function CurlToPythonTool({
  onNavigateTool,
  onNotify,
  serverOnline,
}: ToolComponentProps) {
  const [curlInput, setCurlInput] = useState(CURL_SAMPLES[0].command);
  const [target, setTarget] = useState<PythonTarget>('requests');
  const [useSession, setUseSession] = useState(false);
  const [includePrint, setIncludePrint] = useState(true);
  const [testing, setTesting] = useState(false);
  const [proxyResp, setProxyResp] = useState<ProxyResponse | null>(null);
  const [respTab, setRespTab] = useState<'body' | 'headers'>('body');

  const parsedResult = useMemo(() => parseCurl(curlInput), [curlInput]);

  const pythonCode = useMemo(() => {
    if (!parsedResult.ok) return '';
    return generatePythonCode(parsedResult.data, target, { useSession, includePrint });
  }, [parsedResult, target, useSession, includePrint]);

  const handleCopy = async () => {
    if (!pythonCode) return;
    try {
      await navigator.clipboard.writeText(pythonCode);
      onNotify('Python 代码已复制到剪贴板', 'success');
    } catch {
      onNotify('复制失败，请手动选中复制', 'error');
    }
  };

  const handleDownload = () => {
    if (!pythonCode) return;
    const blob = new Blob([pythonCode], { type: 'text/x-python;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `request_${target}.py`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify(`已下载 request_${target}.py`, 'success');
  };

  const handleLiveTest = async () => {
    if (!parsedResult.ok) return;
    if (!serverOnline) {
      onNotify('后端服务未启动，请使用 npm run dev 启动完整服务后再试', 'error');
      return;
    }

    const req = parsedResult.data;
    const headers: Record<string, string> = { ...req.headers };
    if (Object.keys(req.cookies).length > 0) {
      headers['Cookie'] = Object.entries(req.cookies)
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
    }
    if (req.auth) {
      headers['Authorization'] = `Basic ${btoa(`${req.auth.user}:${req.auth.password}`)}`;
    }

    setTesting(true);
    setProxyResp(null);
    try {
      const resp = await fetch('/api/curl/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: req.url,
          method: req.method,
          headers,
          body: req.bodyRaw,
          timeoutMs: req.timeout ? req.timeout * 1000 : 15000,
        }),
      });
      const json = (await resp.json()) as ProxyResponse;
      setProxyResp(json);
      if (json.ok) {
        onNotify(`请求完成：HTTP ${json.status} (${json.elapsedMs}ms)`, 'success');
      } else {
        onNotify(json.error || '请求失败', 'error');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '无法连接后端代理接口';
      setProxyResp({ ok: false, error: msg });
      onNotify(msg, 'error');
    } finally {
      setTesting(false);
    }
  };

  const methodColor = (method: string) => {
    switch (method.toUpperCase()) {
      case 'GET':
        return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
      case 'POST':
        return 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300';
      case 'PUT':
      case 'PATCH':
        return 'bg-amber-500/15 text-amber-700 dark:text-amber-300';
      case 'DELETE':
        return 'bg-rose-500/15 text-rose-700 dark:text-rose-300';
      default:
        return 'bg-slate-500/15 text-slate-700 dark:text-slate-300';
    }
  };

  return (
    <div className="flex h-full flex-col gap-4 p-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500 to-blue-600 text-white shadow-md shadow-cyan-500/20">
            <Terminal className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold text-slate-900 dark:text-white">
                cURL 转 Python & 接口实测
              </h1>
              <span className="inline-flex items-center gap-1 rounded-full bg-cyan-50 px-2 py-0.5 text-[11px] font-semibold text-cyan-700 dark:bg-cyan-500/15 dark:text-cyan-300">
                <Server className="h-3 w-3" />
                支持后端无跨域实测
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              兼容 Chrome DevTools 复制的 Bash / Windows CMD 格式，自动拆解 Query、Cookie、Headers 与 JSON Body
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs font-medium text-slate-400">示例：</span>
          {CURL_SAMPLES.map((s) => (
            <button
              key={s.label}
              type="button"
              onClick={() => {
                setCurlInput(s.command);
                setProxyResp(null);
              }}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:border-cyan-400 hover:bg-cyan-50 hover:text-cyan-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300 dark:hover:border-cyan-500/50"
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {/* Parsed Summary Bar */}
      {parsedResult.ok ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/90 bg-white px-4 py-2.5 text-xs shadow-2xs dark:border-slate-800 dark:bg-slate-900/80">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className={`rounded-md px-2 py-0.5 font-mono font-bold ${methodColor(parsedResult.data.method)}`}>
              {parsedResult.data.method}
            </span>
            <span className="font-mono max-w-md truncate text-slate-700 dark:text-slate-200">
              {parsedResult.data.baseUrl}
            </span>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
              <span className="rounded bg-slate-100 px-1.5 py-0.5 dark:bg-slate-800">
                Params: {Object.keys(parsedResult.data.queryParams).length}
              </span>
              <span className="rounded bg-slate-100 px-1.5 py-0.5 dark:bg-slate-800">
                Headers: {Object.keys(parsedResult.data.headers).length}
              </span>
              <span className="rounded bg-slate-100 px-1.5 py-0.5 dark:bg-slate-800">
                Cookies: {Object.keys(parsedResult.data.cookies).length}
              </span>
              {parsedResult.data.bodyJson !== null && (
                <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-medium text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
                  JSON Body
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={testing}
            onClick={handleLiveTest}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-600 to-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:opacity-95 disabled:opacity-60"
          >
            {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            {testing ? '后端请求中...' : '后端实测请求'}
          </button>
        </div>
      ) : (
        curlInput.trim() && (
          <div className="flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{parsedResult.error}</span>
          </div>
        )
      )}

      {/* Main Split Editor */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Left: cURL input */}
        <div className="flex min-h-[340px] flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900/90">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5 dark:border-slate-800">
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              粘贴 cURL 命令（Bash / CMD）
            </span>
            <button
              type="button"
              onClick={() => {
                setCurlInput('');
                setProxyResp(null);
              }}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-slate-500 transition hover:bg-rose-50 hover:text-rose-600 dark:text-slate-400"
            >
              <Trash2 className="h-3.5 w-3.5" />
              清空
            </button>
          </div>
          <textarea
            value={curlInput}
            onChange={(e) => setCurlInput(e.target.value)}
            spellCheck={false}
            placeholder="curl 'https://api.example.com/v1/items' -H 'Authorization: Bearer ...'"
            className="font-mono min-h-0 flex-1 resize-none bg-transparent p-4 text-[13px] leading-6 text-slate-800 outline-none placeholder:text-slate-400 dark:text-slate-100"
          />
          {parsedResult.ok && parsedResult.data.warnings.length > 0 && (
            <div className="border-t border-amber-200/70 bg-amber-50/70 px-4 py-2 text-[11px] text-amber-800 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-300">
              提示：{parsedResult.data.warnings.join('；')}
            </div>
          )}
        </div>

        {/* Right: Generated Python */}
        <div className="flex min-h-[340px] flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900/90">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-2 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-1">
              {TARGET_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTarget(opt.id)}
                  title={opt.desc}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                    target === opt.id
                      ? 'bg-indigo-600 text-white shadow-2xs'
                      : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              {(target === 'requests' || target === 'httpx') && (
                <label className="flex cursor-pointer items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                  <input
                    type="checkbox"
                    checked={useSession}
                    onChange={(e) => setUseSession(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  Session
                </label>
              )}
              <label className="flex cursor-pointer items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                <input
                  type="checkbox"
                  checked={includePrint}
                  onChange={(e) => setIncludePrint(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600"
                />
                Print
              </label>
              <button
                type="button"
                disabled={!pythonCode}
                onClick={handleCopy}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-indigo-600 hover:text-white disabled:opacity-40 dark:bg-slate-800 dark:text-slate-200"
              >
                <Copy className="h-3.5 w-3.5" />
                复制
              </button>
              <button
                type="button"
                disabled={!pythonCode}
                onClick={handleDownload}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                title="下载 .py 文件"
              >
                <Download className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <pre className="font-mono min-h-0 flex-1 overflow-auto bg-slate-950/[0.02] p-4 text-[13px] leading-6 text-slate-800 dark:bg-slate-950/50 dark:text-emerald-200/95">
            {pythonCode || '# 在左侧粘贴 cURL 命令，将实时生成可运行的 Python 代码'}
          </pre>
        </div>
      </div>

      {/* Live Proxy Response Panel */}
      {proxyResp && (
        <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900/90">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-2.5 dark:border-slate-800">
            <div className="flex items-center gap-2.5 text-xs">
              {proxyResp.ok ? (
                <>
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                  <span
                    className={`rounded-md px-2 py-0.5 font-mono font-bold ${
                      (proxyResp.status ?? 0) < 300
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : (proxyResp.status ?? 0) < 400
                          ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    HTTP {proxyResp.status} {proxyResp.statusText}
                  </span>
                  <span className="font-mono text-slate-500">{proxyResp.elapsedMs} ms</span>
                  <span className="font-mono text-slate-500">
                    {((proxyResp.sizeBytes ?? 0) / 1024).toFixed(2)} KB
                  </span>
                </>
              ) : (
                <>
                  <AlertCircle className="h-4 w-4 text-rose-500" />
                  <span className="font-semibold text-rose-600 dark:text-rose-400">
                    请求失败：{proxyResp.error}
                  </span>
                </>
              )}
            </div>

            {proxyResp.ok && (
              <div className="flex items-center gap-2">
                <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => setRespTab('body')}
                    className={`rounded-md px-2.5 py-1 font-medium ${
                      respTab === 'body'
                        ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-700 dark:text-white'
                        : 'text-slate-500'
                    }`}
                  >
                    Body
                  </button>
                  <button
                    type="button"
                    onClick={() => setRespTab('headers')}
                    className={`rounded-md px-2.5 py-1 font-medium ${
                      respTab === 'headers'
                        ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-700 dark:text-white'
                        : 'text-slate-500'
                    }`}
                  >
                    Headers ({Object.keys(proxyResp.headers || {}).length})
                  </button>
                </div>

                {proxyResp.body && (
                  <button
                    type="button"
                    onClick={() => onNavigateTool('json-formatter', proxyResp.body)}
                    className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-600 hover:text-white dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300"
                  >
                    <Braces className="h-3.5 w-3.5" />
                    发送到 JSON 工具
                  </button>
                )}
              </div>
            )}
          </div>

          {proxyResp.ok && (
            <pre className="font-mono max-h-60 overflow-auto p-4 text-xs leading-6 text-slate-700 dark:text-slate-200">
              {respTab === 'body'
                ? proxyResp.body || '(空响应体)'
                : JSON.stringify(proxyResp.headers, null, 2)}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
