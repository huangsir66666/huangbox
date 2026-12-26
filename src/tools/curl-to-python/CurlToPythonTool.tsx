import { useEffect, useMemo } from 'react';
import {
  Terminal,
  Copy,
  Download,
  Send,
  AlertCircle,
  Trash2,
} from 'lucide-react';
import type { ToolComponentProps } from '../../types/tool';
import {
  CURL_SAMPLES,
  buildRequestFuncName,
  generatePythonCode,
  parseCurl,
  parsedCurlToHttpPayload,
  type PythonLogStyle,
  type PythonTarget,
} from '../../utils/curlParser';
import { PythonCodeBlock } from '../../components/PythonCodeBlock';
import { useLocalStorageState } from '../../hooks/useLocalStorageState';

const TARGET_OPTIONS: Array<{ id: PythonTarget; label: string }> = [
  { id: 'requests', label: 'requests' },
  { id: 'curl_cffi', label: 'curl_cffi' },
];

export function CurlToPythonTool({
  handoff,
  onConsumeHandoff,
  onNavigateTool,
  onNotify,
}: ToolComponentProps) {
  const [curlInput, setCurlInput] = useLocalStorageState<string>('huangbox:curl:input', CURL_SAMPLES[0].command);
  const [target, setTarget] = useLocalStorageState<PythonTarget>('huangbox:curl:target', 'curl_cffi');
  const [isAsync, setIsAsync] = useLocalStorageState<boolean>('huangbox:curl:isAsync', false);
  const [useSession, setUseSession] = useLocalStorageState<boolean>('huangbox:curl:useSession', true);
  const [includePrint, setIncludePrint] = useLocalStorageState<boolean>('huangbox:curl:includePrint', true);
  const [logStyle, setLogStyle] = useLocalStorageState<PythonLogStyle>('huangbox:curl:logStyle', 'loguru');

  useEffect(() => {
    if (handoff?.content) {
      setCurlInput(handoff.content);
      onConsumeHandoff?.();
    }
  }, [handoff, onConsumeHandoff, setCurlInput]);

  const parsedResult = useMemo(() => parseCurl(curlInput), [curlInput]);

  const funcName = useMemo(() => {
    if (!parsedResult.ok) return 'req_api';
    return buildRequestFuncName(parsedResult.data.baseUrl);
  }, [parsedResult]);

  const pythonCode = useMemo(() => {
    if (!parsedResult.ok) return '';
    return generatePythonCode(parsedResult.data, target, {
      isAsync,
      useSession,
      includePrint,
      logStyle,
    });
  }, [parsedResult, target, isAsync, useSession, includePrint, logStyle]);

  const handleCopy = async () => {
    if (!pythonCode) return;
    try {
      await navigator.clipboard.writeText(pythonCode);
      onNotify('已复制', 'success');
    } catch {
      onNotify('复制失败', 'error');
    }
  };

  const handleDownload = () => {
    if (!pythonCode) return;
    const blob = new Blob([pythonCode], { type: 'text/x-python;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${funcName}.py`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSendToHttpClient = () => {
    if (!parsedResult.ok) return;
    const payload = parsedCurlToHttpPayload(parsedResult.data);
    onNavigateTool('http-client', JSON.stringify(payload));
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
    <div className="flex h-full flex-col gap-3.5 p-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500 to-blue-600 text-white shadow-sm">
            <Terminal className="h-4 w-4" />
          </div>
          <h1 className="text-base font-bold text-slate-900 dark:text-white">cURL 转 Python</h1>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {CURL_SAMPLES.map((s) => (
            <button
              key={s.label}
              type="button"
              onClick={() => setCurlInput(s.command)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:border-cyan-400 hover:text-cyan-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300"
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {/* Parsed Summary Bar */}
      {parsedResult.ok ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/90 bg-white px-4 py-2 text-xs shadow-2xs dark:border-slate-800 dark:bg-slate-900/80">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className={`rounded-md px-2 py-0.5 font-mono font-bold ${methodColor(parsedResult.data.method)}`}>
              {parsedResult.data.method}
            </span>
            <span className="font-mono max-w-md truncate text-slate-700 dark:text-slate-200">
              {parsedResult.data.baseUrl}
            </span>
            <div className="hidden items-center gap-1.5 text-[11px] text-slate-400 md:flex">
              <span className="rounded bg-slate-100 px-1.5 py-0.5 dark:bg-slate-800">
                Params {Object.keys(parsedResult.data.queryParams).length}
              </span>
              <span className="rounded bg-slate-100 px-1.5 py-0.5 dark:bg-slate-800">
                Headers {Object.keys(parsedResult.data.headers).length}
              </span>
              <span className="rounded bg-slate-100 px-1.5 py-0.5 dark:bg-slate-800">
                Cookies {Object.keys(parsedResult.data.cookies).length}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSendToHttpClient}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-600 to-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:opacity-95"
          >
            <Send className="h-3.5 w-3.5" />
            网络请求
          </button>
        </div>
      ) : (
        curlInput.trim() && (
          <div className="flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{parsedResult.error}</span>
          </div>
        )
      )}

      {/* Main Split Editor */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Left: cURL input */}
        <div className="flex min-h-[420px] flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900/90">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2 dark:border-slate-800">
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">cURL</span>
            <button
              type="button"
              onClick={() => setCurlInput('')}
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
            <div className="border-t border-amber-200/70 bg-amber-50/70 px-4 py-1.5 text-[11px] text-amber-800 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-300">
              {parsedResult.data.warnings.join('；')}
            </div>
          )}
        </div>

        {/* Right: Formatted & Highlighted Python */}
        <div className="flex min-h-[420px] flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900/90">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-2 dark:border-slate-800">
            <div className="flex items-center gap-1">
              {TARGET_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTarget(opt.id)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                    target === opt.id
                      ? 'bg-indigo-600 text-white shadow-2xs'
                      : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <label className="flex cursor-pointer items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={isAsync}
                  onChange={(e) => setIsAsync(e.target.checked)}
                  className="rounded border-slate-300 accent-indigo-600"
                />
                协程
              </label>

              {!(target === 'curl_cffi' && isAsync) && (
                <label className="flex cursor-pointer items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                  <input
                    type="checkbox"
                    checked={useSession}
                    onChange={(e) => setUseSession(e.target.checked)}
                    className="rounded border-slate-300 accent-indigo-600"
                  />
                  Session
                </label>
              )}

              <div className="flex items-center gap-1.5">
                <label className="flex cursor-pointer items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                  <input
                    type="checkbox"
                    checked={includePrint}
                    onChange={(e) => setIncludePrint(e.target.checked)}
                    className="rounded border-slate-300 accent-indigo-600"
                  />
                  输出
                </label>
                {includePrint && (
                  <div className="flex rounded-lg bg-slate-100 p-0.5 text-[11px] dark:bg-slate-800">
                    <button
                      type="button"
                      onClick={() => setLogStyle('print')}
                      className={`rounded-md px-1.5 py-0.5 font-mono font-medium transition ${
                        logStyle === 'print'
                          ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-700 dark:text-white'
                          : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
                      }`}
                    >
                      print
                    </button>
                    <button
                      type="button"
                      onClick={() => setLogStyle('loguru')}
                      className={`rounded-md px-1.5 py-0.5 font-mono font-medium transition ${
                        logStyle === 'loguru'
                          ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-700 dark:text-white'
                          : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
                      }`}
                    >
                      loguru
                    </button>
                  </div>
                )}
              </div>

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
                title={`下载 ${funcName}.py`}
              >
                <Download className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-auto bg-slate-950/[0.015] dark:bg-slate-950/50">
            <PythonCodeBlock code={pythonCode} />
          </div>
        </div>
      </div>
    </div>
  );
}
