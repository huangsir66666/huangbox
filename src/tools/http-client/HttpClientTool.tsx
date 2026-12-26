import { useEffect, useMemo, useState } from 'react';
import {
  Send,
  Plus,
  Trash2,
  Loader2,
  Copy,
  AlertCircle,
  Clock,
  Wand2,
  Eye,
  Code2,
  TreePine,
  FileText,
  ExternalLink,
} from 'lucide-react';
import type { ToolComponentProps } from '../../types/tool';
import type { HttpHandoffPayload } from '../../utils/curlParser';
import { formatJsonOutput, smartParseJson } from '../../utils/jsonEngine';
import { useLocalStorageState } from '../../hooks/useLocalStorageState';
import { JsonTreeView } from '../../components/JsonTreeView';
import { injectBaseTag } from '../html-preview/HtmlPreviewTool';

interface KvRow {
  id: number;
  key: string;
  value: string;
  enabled: boolean;
}

type BodyType = 'none' | 'json' | 'form' | 'raw';
type RespViewMode = 'pretty' | 'tree' | 'raw' | 'html';

interface HttpResponseState {
  ok: boolean;
  requestUrl?: string;
  status?: number;
  statusText?: string;
  elapsedMs?: number;
  contentType?: string;
  sizeBytes?: number;
  headers?: Record<string, string>;
  body?: string;
  error?: string;
}

interface HistoryEntry {
  id: number;
  method: string;
  url: string;
  status?: number;
  time: string;
  snapshot: HttpHandoffPayload;
  response?: HttpResponseState;
}

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const LAST_RESPONSE_KEY = 'huangbox:http:lastResponse';

// Module-level cache ensures switching tools keeps even large responses with zero loss
let cachedLastResponse: HttpResponseState | null = null;

function loadInitialResponse(): HttpResponseState | null {
  if (cachedLastResponse) return cachedLastResponse;
  try {
    const raw = localStorage.getItem(LAST_RESPONSE_KEY);
    if (raw) {
      cachedLastResponse = JSON.parse(raw) as HttpResponseState;
      return cachedLastResponse;
    }
  } catch {
    // ignore
  }
  return null;
}

function saveLastResponse(resp: HttpResponseState | null) {
  cachedLastResponse = resp;
  try {
    if (!resp) {
      localStorage.removeItem(LAST_RESPONSE_KEY);
      return;
    }
    // Persist to localStorage if reasonably sized (<= 300KB) so refresh also keeps it
    const serialized = JSON.stringify(resp);
    if (serialized.length <= 300_000) {
      localStorage.setItem(LAST_RESPONSE_KEY, serialized);
    } else {
      localStorage.setItem(
        LAST_RESPONSE_KEY,
        JSON.stringify({
          ...resp,
          body: resp.body?.slice(0, 200_000),
        })
      );
    }
  } catch {
    // ignore quota errors; module cache still retains full response
  }
}

function isLikelyHtml(contentType?: string, body?: string): boolean {
  if (contentType && /html/i.test(contentType)) return true;
  if (!body) return false;
  const head = body.trim().slice(0, 160);
  return /^<(?:!doctype|html|head|body|div|section|article|main|table|p|h[1-6]|ul|ol|form|svg|style)\b/i.test(head);
}

let rowIdSeq = Date.now();
const makeRow = (key = '', value = '', enabled = true): KvRow => ({
  id: ++rowIdSeq,
  key,
  value,
  enabled,
});

export function HttpClientTool({
  handoff,
  onConsumeHandoff,
  onNotify,
  serverOnline,
}: ToolComponentProps) {
  const [method, setMethod] = useLocalStorageState<string>('huangbox:http:method', 'GET');
  const [url, setUrl] = useLocalStorageState<string>('huangbox:http:url', '');
  const [params, setParams] = useLocalStorageState<KvRow[]>('huangbox:http:params', () => [makeRow('', '')]);
  const [headers, setHeaders] = useLocalStorageState<KvRow[]>('huangbox:http:headers', () => [makeRow('', '')]);
  const [bodyType, setBodyType] = useLocalStorageState<BodyType>('huangbox:http:bodyType', 'none');
  const [bodyText, setBodyText] = useLocalStorageState<string>('huangbox:http:bodyText', '');
  const [formFields, setFormFields] = useLocalStorageState<KvRow[]>('huangbox:http:formFields', () => [
    makeRow('', ''),
  ]);

  const [reqTab, setReqTab] = useLocalStorageState<'params' | 'headers' | 'body'>('huangbox:http:reqTab', 'params');
  const [respTab, setRespTab] = useLocalStorageState<'body' | 'headers'>('huangbox:http:respTab', 'body');
  const [respView, setRespView] = useLocalStorageState<RespViewMode>('huangbox:http:respView', 'pretty');
  const [allowHtmlScripts, setAllowHtmlScripts] = useLocalStorageState<boolean>('huangbox:http:allowHtmlScripts', false);

  const [loading, setLoading] = useState(false);
  const [response, setResponseState] = useState<HttpResponseState | null>(loadInitialResponse);
  const [history, setHistory] = useLocalStorageState<HistoryEntry[]>('huangbox:http:history', []);
  const [showHistory, setShowHistory] = useState(false);

  const setResponse = (next: HttpResponseState | null) => {
    setResponseState(next);
    saveLastResponse(next);
  };

  const applyPayload = (payload: HttpHandoffPayload, restoredResponse?: HttpResponseState) => {
    setMethod(payload.method || 'GET');
    setUrl(payload.url || '');
    setParams(
      payload.params.length > 0
        ? payload.params.map((p) => makeRow(p.key, p.value, p.enabled))
        : [makeRow('', '')]
    );
    setHeaders(
      payload.headers.length > 0
        ? payload.headers.map((h) => makeRow(h.key, h.value, h.enabled))
        : [makeRow('', '')]
    );
    setBodyType(payload.bodyType || 'none');
    setBodyText(payload.bodyText || '');
    setFormFields(
      payload.formFields.length > 0
        ? payload.formFields.map((f) => makeRow(f.key, f.value, f.enabled))
        : [makeRow('', '')]
    );
    if (restoredResponse !== undefined) {
      setResponse(restoredResponse);
    }
    if (payload.bodyType !== 'none') setReqTab('body');
    else if (payload.headers.length > 0) setReqTab('headers');
    else setReqTab('params');
  };

  // Receive handoff from cURL to Python
  useEffect(() => {
    if (!handoff?.content) return;
    try {
      const parsed = JSON.parse(handoff.content) as HttpHandoffPayload;
      if (parsed && typeof parsed.url === 'string') {
        applyPayload(parsed);
        onNotify('已从 cURL 自动填入请求', 'success');
      }
    } catch {
      // ignore invalid payload
    }
    onConsumeHandoff?.();
  }, [handoff, onConsumeHandoff, onNotify]);

  // Compose final request URL with enabled query params
  const finalUrl = useMemo(() => {
    const trimmed = url.trim();
    if (!trimmed) return '';
    const activeParams = params.filter((p) => p.enabled && p.key.trim());
    if (activeParams.length === 0) return trimmed;
    try {
      const u = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
      for (const p of activeParams) {
        u.searchParams.append(p.key.trim(), p.value);
      }
      return u.toString();
    } catch {
      const qs = activeParams
        .map((p) => `${encodeURIComponent(p.key.trim())}=${encodeURIComponent(p.value)}`)
        .join('&');
      return trimmed.includes('?') ? `${trimmed}&${qs}` : `${trimmed}?${qs}`;
    }
  }, [url, params]);

  const parsedJsonResponse = useMemo(() => {
    if (!response?.ok || !response.body) return null;
    const parsed = smartParseJson(response.body);
    return parsed.ok ? parsed.value : null;
  }, [response]);

  const responseIsHtml = useMemo(
    () => Boolean(response?.ok && isLikelyHtml(response.contentType, response.body)),
    [response]
  );

  const formattedResponseBody = useMemo(() => {
    if (!response?.body) return '';
    if (respView === 'raw') return response.body;
    if (parsedJsonResponse !== null) {
      return formatJsonOutput(parsedJsonResponse, 2);
    }
    return response.body;
  }, [response, respView, parsedJsonResponse]);

  const renderedHtmlDoc = useMemo(() => {
    if (!response?.body) return '';
    return injectBaseTag(response.body, response.requestUrl || finalUrl);
  }, [response, finalUrl]);

  const handleSend = async () => {
    const targetUrl = finalUrl.trim();
    if (!targetUrl) {
      onNotify('请输入请求地址', 'error');
      return;
    }
    if (!serverOnline) {
      onNotify('后端服务未在线，无法发起代理请求', 'error');
      return;
    }

    const normalizedUrl = /^https?:\/\//i.test(targetUrl) ? targetUrl : `https://${targetUrl}`;
    const reqHeaders: Record<string, string> = {};
    for (const h of headers) {
      if (h.enabled && h.key.trim()) {
        reqHeaders[h.key.trim()] = h.value;
      }
    }

    let reqBody: string | null = null;
    if (method !== 'GET' && method !== 'HEAD') {
      if (bodyType === 'json') {
        reqBody = bodyText;
        if (!Object.keys(reqHeaders).some((k) => k.toLowerCase() === 'content-type')) {
          reqHeaders['Content-Type'] = 'application/json';
        }
      } else if (bodyType === 'form') {
        const sp = new URLSearchParams();
        for (const f of formFields) {
          if (f.enabled && f.key.trim()) sp.append(f.key.trim(), f.value);
        }
        reqBody = sp.toString();
        if (!Object.keys(reqHeaders).some((k) => k.toLowerCase() === 'content-type')) {
          reqHeaders['Content-Type'] = 'application/x-www-form-urlencoded';
        }
      } else if (bodyType === 'raw') {
        reqBody = bodyText;
      }
    }

    const snapshot: HttpHandoffPayload = {
      method,
      url: url.trim(),
      params: params.filter((p) => p.key.trim()).map(({ key, value, enabled }) => ({ key, value, enabled })),
      headers: headers.filter((h) => h.key.trim()).map(({ key, value, enabled }) => ({ key, value, enabled })),
      bodyType,
      bodyText,
      formFields: formFields.filter((f) => f.key.trim()).map(({ key, value, enabled }) => ({ key, value, enabled })),
    };

    setLoading(true);
    try {
      const resp = await fetch('/api/curl/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: normalizedUrl,
          method,
          headers: reqHeaders,
          body: reqBody,
        }),
      });
      const json = (await resp.json()) as HttpResponseState;
      const enriched: HttpResponseState = { ...json, requestUrl: normalizedUrl };
      setResponse(enriched);
      setRespTab('body');

      // Smart default view: keep pretty for JSON/text, or switch off tree if not JSON
      if (enriched.ok && respView === 'tree' && !smartParseJson(enriched.body || '').ok) {
        setRespView('pretty');
      }

      const compactRespForHistory: HttpResponseState | undefined =
        enriched.body && enriched.body.length <= 50_000 ? enriched : undefined;

      setHistory((prev) => [
        {
          id: Date.now(),
          method,
          url: normalizedUrl,
          status: enriched.status,
          time: new Date().toLocaleTimeString(),
          snapshot,
          response: compactRespForHistory,
        },
        ...prev.slice(0, 9),
      ]);
    } catch (err) {
      setResponse({
        ok: false,
        error: err instanceof Error ? err.message : '请求失败',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleFormatJsonBody = () => {
    const parsed = smartParseJson(bodyText);
    if (parsed.ok) {
      setBodyText(formatJsonOutput(parsed.value, 2));
      onNotify('已格式化 JSON', 'success');
    } else {
      onNotify('JSON 格式有误，无法格式化', 'error');
    }
  };

  const handleClear = () => {
    setMethod('GET');
    setUrl('');
    setParams([makeRow('', '')]);
    setHeaders([makeRow('', '')]);
    setBodyType('none');
    setBodyText('');
    setFormFields([makeRow('', '')]);
    setResponse(null);
    setReqTab('params');
    onNotify('已清空', 'info');
  };

  const handleOpenHtmlNewTab = () => {
    if (!renderedHtmlDoc) return;
    const blob = new Blob([renderedHtmlDoc], { type: 'text/html;charset=utf-8' });
    const objUrl = URL.createObjectURL(blob);
    window.open(objUrl, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(objUrl), 10000);
  };

  const methodBadgeColor = (m: string) => {
    switch (m) {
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
  };

  return (
    <div className="flex h-full flex-col gap-3.5 p-5">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 text-white shadow-sm">
            <Send className="h-4 w-4" />
          </div>
          <h1 className="text-base font-bold text-slate-900 dark:text-white">HTTP 请求</h1>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleClear}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-500 transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-rose-500/40 dark:hover:bg-rose-500/10 dark:hover:text-rose-400"
          >
            <Trash2 className="h-3.5 w-3.5" />
            清空
          </button>

          {history.length > 0 && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowHistory((s) => !s)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:border-indigo-300 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              >
                <Clock className="h-3.5 w-3.5" />
                历史 ({history.length})
              </button>
              {showHistory && (
                <div className="absolute right-0 z-30 mt-1.5 w-80 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900">
                  <div className="max-h-64 overflow-y-auto p-1.5">
                    {history.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          applyPayload(item.snapshot, item.response);
                          setShowHistory(false);
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <span className={`w-11 shrink-0 font-mono font-bold ${methodBadgeColor(item.method)}`}>
                          {item.method}
                        </span>
                        <span className="font-mono min-w-0 flex-1 truncate text-slate-700 dark:text-slate-200">
                          {item.url}
                        </span>
                        {item.status && (
                          <span className="shrink-0 font-mono text-[11px] text-slate-400">
                            {item.status}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Request URL Bar */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200/90 bg-white p-2 shadow-xs dark:border-slate-800 dark:bg-slate-900/90">
        <select
          value={method}
          onChange={(e) => setMethod(e.target.value)}
          className={`rounded-xl bg-slate-100 px-3 py-2 font-mono text-xs font-bold outline-none dark:bg-slate-800 ${methodBadgeColor(method)}`}
        >
          {HTTP_METHODS.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>

        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void handleSend()}
          placeholder="https://api.example.com/v1/..."
          className="font-mono min-w-[200px] flex-1 bg-transparent px-2 py-2 text-sm text-slate-800 outline-none placeholder:text-slate-400 dark:text-slate-100"
        />

        <button
          type="button"
          disabled={loading}
          onClick={handleSend}
          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-60"
        >
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
          {loading ? '发送中' : '发送'}
        </button>
      </div>

      {/* Main Split: Request Config & Response */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Left: Request Params / Headers / Body */}
        <div className="flex min-h-[380px] flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900/90">
          <div className="flex items-center gap-1 border-b border-slate-100 px-3 py-2 dark:border-slate-800">
            {(
              [
                { id: 'params', label: 'Params', count: params.filter((p) => p.enabled && p.key.trim()).length },
                { id: 'headers', label: 'Headers', count: headers.filter((h) => h.enabled && h.key.trim()).length },
                { id: 'body', label: 'Body', count: bodyType !== 'none' ? 1 : 0 },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setReqTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold transition ${
                  reqTab === tab.id
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {tab.label}
                {tab.count > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0 text-[10px] ${
                      reqTab === tab.id
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="min-h-0 flex-1 overflow-auto p-3.5">
            {reqTab === 'params' && (
              <KvTable rows={params} onChange={setParams} keyPlaceholder="参数名" valPlaceholder="参数值" />
            )}

            {reqTab === 'headers' && (
              <KvTable rows={headers} onChange={setHeaders} keyPlaceholder="Header 名" valPlaceholder="Header 值" />
            )}

            {reqTab === 'body' && (
              <div className="flex h-full flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    {(
                      [
                        { id: 'none', label: 'none' },
                        { id: 'json', label: 'JSON' },
                        { id: 'form', label: 'Form' },
                        { id: 'raw', label: 'Raw' },
                      ] as Array<{ id: BodyType; label: string }>
                    ).map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => setBodyType(b.id)}
                        className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                          bodyType === b.id
                            ? 'bg-slate-900 text-white dark:bg-indigo-600'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {b.label}
                      </button>
                    ))}
                  </div>

                  {bodyType === 'json' && (
                    <button
                      type="button"
                      onClick={handleFormatJsonBody}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-500/10"
                    >
                      <Wand2 className="h-3.5 w-3.5" />
                      格式化
                    </button>
                  )}
                </div>

                {bodyType === 'none' ? (
                  <div className="flex flex-1 items-center justify-center text-xs text-slate-400">
                    无请求体
                  </div>
                ) : bodyType === 'form' ? (
                  <KvTable rows={formFields} onChange={setFormFields} keyPlaceholder="字段名" valPlaceholder="字段值" />
                ) : (
                  <textarea
                    value={bodyText}
                    onChange={(e) => setBodyText(e.target.value)}
                    spellCheck={false}
                    placeholder={bodyType === 'json' ? '{\n  "key": "value"\n}' : '原始请求体...'}
                    className="font-mono min-h-[240px] flex-1 resize-none rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-[13px] leading-6 outline-none focus:border-indigo-400 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
                  />
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right: Response Viewer (In-Place JSON + HTML Render, Persisted) */}
        <div className="flex min-h-[380px] flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900/90">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3.5 py-2 dark:border-slate-800">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold text-slate-600 dark:text-slate-300">响应</span>
              {response?.ok && (
                <>
                  <span
                    className={`rounded-md px-2 py-0.5 font-mono font-bold ${
                      (response.status ?? 0) < 300
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : (response.status ?? 0) < 400
                          ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {response.status} {response.statusText}
                  </span>
                  <span className="font-mono text-slate-400">{response.elapsedMs}ms</span>
                  <span className="font-mono text-slate-400">
                    {((response.sizeBytes ?? 0) / 1024).toFixed(2)}KB
                  </span>
                </>
              )}
            </div>

            {response?.ok && (
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => setRespTab('body')}
                    className={`rounded-md px-2 py-0.5 font-medium ${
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
                    className={`rounded-md px-2 py-0.5 font-medium ${
                      respTab === 'headers'
                        ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-700 dark:text-white'
                        : 'text-slate-500'
                    }`}
                  >
                    Headers ({Object.keys(response.headers || {}).length})
                  </button>
                </div>

                {respTab === 'body' && (
                  <div className="flex items-center gap-0.5 rounded-lg bg-slate-100 p-0.5 text-[11px] dark:bg-slate-800">
                    <button
                      type="button"
                      onClick={() => setRespView('pretty')}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition ${
                        respView === 'pretty'
                          ? 'bg-white text-indigo-600 shadow-2xs dark:bg-slate-700 dark:text-indigo-300'
                          : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
                      }`}
                    >
                      <Code2 className="h-3 w-3" />
                      格式化
                    </button>
                    {parsedJsonResponse !== null && (
                      <button
                        type="button"
                        onClick={() => setRespView('tree')}
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition ${
                          respView === 'tree'
                            ? 'bg-white text-indigo-600 shadow-2xs dark:bg-slate-700 dark:text-indigo-300'
                            : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
                        }`}
                      >
                        <TreePine className="h-3 w-3" />
                        树形
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setRespView('raw')}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition ${
                        respView === 'raw'
                          ? 'bg-white text-indigo-600 shadow-2xs dark:bg-slate-700 dark:text-indigo-300'
                          : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
                      }`}
                    >
                      <FileText className="h-3 w-3" />
                      Raw
                    </button>
                    {(responseIsHtml || respView === 'html') && (
                      <button
                        type="button"
                        onClick={() => setRespView('html')}
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition ${
                          respView === 'html'
                            ? 'bg-white text-orange-600 shadow-2xs dark:bg-slate-700 dark:text-orange-300'
                            : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
                        }`}
                      >
                        <Eye className="h-3 w-3" />
                        渲染 HTML
                      </button>
                    )}
                  </div>
                )}

                {respTab === 'body' && respView === 'html' && (
                  <>
                    <label className="flex cursor-pointer items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                      <input
                        type="checkbox"
                        checked={allowHtmlScripts}
                        onChange={(e) => setAllowHtmlScripts(e.target.checked)}
                        className="rounded border-slate-300 accent-indigo-600"
                      />
                      脚本
                    </label>
                    <button
                      type="button"
                      onClick={handleOpenHtmlNewTab}
                      className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                      title="新标签打开"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}

                {response.body && (
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(
                        respTab === 'body'
                          ? formattedResponseBody
                          : JSON.stringify(response.headers, null, 2)
                      );
                      onNotify('已复制', 'success');
                    }}
                    className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                    title="复制"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>

          <div className={`min-h-0 flex-1 overflow-auto ${respTab === 'body' && respView === 'html' ? 'p-2' : 'p-4'}`}>
            {!response ? (
              <div className="flex h-full items-center justify-center text-xs text-slate-400">
                点击「发送」查看响应
              </div>
            ) : !response.ok ? (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{response.error}</span>
              </div>
            ) : respTab === 'headers' ? (
              <div className="space-y-1.5 font-mono text-xs">
                {Object.entries(response.headers || {}).map(([k, v]) => (
                  <div
                    key={k}
                    className="grid grid-cols-12 gap-2 border-b border-slate-100 pb-1.5 dark:border-slate-800"
                  >
                    <span className="col-span-4 truncate font-semibold text-indigo-600 dark:text-indigo-400">
                      {k}
                    </span>
                    <span className="col-span-8 break-all text-slate-700 dark:text-slate-200">
                      {v}
                    </span>
                  </div>
                ))}
              </div>
            ) : respView === 'html' ? (
              <iframe
                key={`resp-html-${allowHtmlScripts}`}
                title="HTTP HTML Preview"
                srcDoc={renderedHtmlDoc}
                sandbox={allowHtmlScripts ? 'allow-scripts allow-forms allow-popups' : 'allow-popups'}
                className="h-full w-full rounded-xl border border-slate-200/80 bg-white dark:border-slate-800"
              />
            ) : respView === 'tree' && parsedJsonResponse !== null ? (
              <JsonTreeView
                data={parsedJsonResponse}
                onCopyPath={async (path) => {
                  await navigator.clipboard.writeText(path);
                  onNotify(`已复制 ${path}`, 'success');
                }}
              />
            ) : (
              <pre className="font-mono whitespace-pre-wrap break-all text-[13px] leading-6 text-slate-800 dark:text-slate-100">
                {formattedResponseBody || '(空响应)'}
              </pre>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function KvTable({
  rows,
  onChange,
  keyPlaceholder,
  valPlaceholder,
}: {
  rows: KvRow[];
  onChange: (next: KvRow[]) => void;
  keyPlaceholder: string;
  valPlaceholder: string;
}) {
  const updateRow = (id: number, patch: Partial<KvRow>) => {
    onChange(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const removeRow = (id: number) => {
    const next = rows.filter((r) => r.id !== id);
    onChange(next.length > 0 ? next : [makeRow('', '')]);
  };

  return (
    <div className="space-y-2">
      {rows.map((row) => (
        <div key={row.id} className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={row.enabled}
            onChange={(e) => updateRow(row.id, { enabled: e.target.checked })}
            className="rounded border-slate-300 accent-indigo-600"
          />
          <input
            value={row.key}
            onChange={(e) => updateRow(row.id, { key: e.target.value })}
            placeholder={keyPlaceholder}
            className="font-mono w-2/5 rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-xs outline-none focus:border-indigo-400 dark:border-slate-700 dark:bg-slate-950/50"
          />
          <input
            value={row.value}
            onChange={(e) => updateRow(row.id, { value: e.target.value })}
            placeholder={valPlaceholder}
            className="font-mono flex-1 rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-xs outline-none focus:border-indigo-400 dark:border-slate-700 dark:bg-slate-950/50"
          />
          <button
            type="button"
            onClick={() => removeRow(row.id)}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-500 dark:hover:bg-rose-500/10"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}

      <button
        type="button"
        onClick={() => onChange([...rows, makeRow('', '')])}
        className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-500/10"
      >
        <Plus className="h-3.5 w-3.5" />
        添加一行
      </button>
    </div>
  );
}
