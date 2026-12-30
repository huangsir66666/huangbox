import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Star,
  Folder,
  FolderOpen,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  X,
  Download,
  Upload,
  Terminal,
  Cookie,
  SlidersHorizontal,
  Shield,
  Split,
  Edit3,
  Check,
  AlignLeft,
  Table2,
} from 'lucide-react';
import type { ToolComponentProps } from '../../types/tool';
import {
  parseCurl,
  parsedCurlToHttpPayload,
  type HttpHandoffPayload,
} from '../../utils/curlParser';
import { formatJsonOutput, smartParseJson } from '../../utils/jsonEngine';
import { useLocalStorageState } from '../../hooks/useLocalStorageState';
import { JsonTreeView } from '../../components/JsonTreeView';
import { injectBaseTag } from '../html-preview/HtmlPreviewTool';
import { copyTextSafe } from '../../utils/clipboard';
import {
  buildCurlFromRequest,
  DEFAULT_AUTH,
  DEFAULT_SETTINGS,
  formatBytes,
  getMethodBgColor,
  getMethodColor,
  kvRowsToBulkText,
  parseBulkTextToKv,
  parseSetCookieList,
  suggestRequestName,
  type AuthType,
  type BodyType,
  type FavoriteEntry,
  type HistoryEntry,
  type HttpAuthConfig,
  type HttpRequestSettings,
  type HttpRequestSnapshot,
  type HttpResponseState,
  type KvRow,
} from '../../utils/httpClientHelpers';

type RespViewMode = 'pretty' | 'tree' | 'raw' | 'html';
type ReqTab = 'params' | 'headers' | 'auth' | 'body' | 'settings';
type RespTab = 'body' | 'headers' | 'cookies';
type SideTab = 'favorites' | 'history';

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const LAST_RESPONSE_KEY = 'huangbox:http:lastResponse';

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
    // ignore quota errors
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
  onNavigateTool,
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
  const [auth, setAuth] = useLocalStorageState<HttpAuthConfig>('huangbox:http:auth', DEFAULT_AUTH);
  const [settings, setSettings] = useLocalStorageState<HttpRequestSettings>(
    'huangbox:http:settings',
    DEFAULT_SETTINGS
  );

  const [reqTab, setReqTab] = useLocalStorageState<ReqTab>('huangbox:http:reqTab', 'params');
  const [respTab, setRespTab] = useLocalStorageState<RespTab>('huangbox:http:respTab', 'body');
  const [respView, setRespView] = useLocalStorageState<RespViewMode>('huangbox:http:respView', 'pretty');
  const [allowHtmlScripts, setAllowHtmlScripts] = useLocalStorageState<boolean>(
    'huangbox:http:allowHtmlScripts',
    false
  );

  const [favorites, setFavorites] = useLocalStorageState<FavoriteEntry[]>('huangbox:http:favorites', []);
  const [history, setHistory] = useLocalStorageState<HistoryEntry[]>('huangbox:http:history', []);
  const [sidebarOpen, setSidebarOpen] = useLocalStorageState<boolean>('huangbox:http:sidebarOpen', true);
  const [sideTab, setSideTab] = useLocalStorageState<SideTab>('huangbox:http:sideTab', 'favorites');
  const [collapsedFolders, setCollapsedFolders] = useLocalStorageState<Record<string, boolean>>(
    'huangbox:http:collapsedFolders',
    {}
  );

  const [activeFavoriteId, setActiveFavoriteId] = useState<string | null>(null);
  const [sideSearch, setSideSearch] = useState('');
  const [respSearch, setRespSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [response, setResponseState] = useState<HttpResponseState | null>(loadInitialResponse);

  // Bulk edit modes
  const [paramsBulk, setParamsBulk] = useState(false);
  const [headersBulk, setHeadersBulk] = useState(false);
  const [formBulk, setFormBulk] = useState(false);

  // Favorite save / edit modal
  const [favModalOpen, setFavModalOpen] = useState(false);
  const [favEditId, setFavEditId] = useState<string | null>(null);
  const [favNameInput, setFavNameInput] = useState('');
  const [favFolderInput, setFavFolderInput] = useState('默认');
  const [favPendingSnapshot, setFavPendingSnapshot] = useState<HttpRequestSnapshot | null>(null);

  // Import cURL modal
  const [curlModalOpen, setCurlModalOpen] = useState(false);
  const [curlImportText, setCurlImportText] = useState('');

  const importFileRef = useRef<HTMLInputElement>(null);

  const setResponse = useCallback((next: HttpResponseState | null) => {
    setResponseState(next);
    saveLastResponse(next);
  }, []);

  const buildCurrentSnapshot = useCallback((): HttpRequestSnapshot => {
    return {
      method,
      url: url.trim(),
      params: params.filter((p) => p.key.trim()).map(({ key, value, enabled }) => ({ key, value, enabled })),
      headers: headers.filter((h) => h.key.trim()).map(({ key, value, enabled }) => ({ key, value, enabled })),
      bodyType,
      bodyText,
      formFields: formFields.filter((f) => f.key.trim()).map(({ key, value, enabled }) => ({ key, value, enabled })),
      auth,
      settings,
    };
  }, [method, url, params, headers, bodyType, bodyText, formFields, auth, settings]);

  const applyPayload = useCallback(
    (payload: HttpRequestSnapshot | HttpHandoffPayload, restoredResponse?: HttpResponseState, favId?: string | null) => {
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
      const snap = payload as HttpRequestSnapshot;
      setAuth(snap.auth ? { ...DEFAULT_AUTH, ...snap.auth } : DEFAULT_AUTH);
      setSettings(snap.settings ? { ...DEFAULT_SETTINGS, ...snap.settings } : DEFAULT_SETTINGS);
      if (restoredResponse !== undefined) {
        setResponse(restoredResponse);
      }
      if (favId !== undefined) {
        setActiveFavoriteId(favId);
      }
      if (payload.bodyType !== 'none') setReqTab('body');
      else if (payload.headers.length > 0) setReqTab('headers');
      else setReqTab('params');
    },
    [setAuth, setBodyText, setBodyType, setFormFields, setHeaders, setMethod, setParams, setReqTab, setResponse, setSettings, setUrl]
  );

  // Receive handoff from cURL to Python / HAR Flow
  useEffect(() => {
    if (!handoff?.content) return;
    try {
      const parsed = JSON.parse(handoff.content) as HttpHandoffPayload;
      if (parsed && typeof parsed.url === 'string') {
        applyPayload(parsed, undefined, null);
        onNotify('已自动填入请求', 'success');
      }
    } catch {
      // Also accept raw curl command if handed off directly
      const trimmed = handoff.content.trim();
      if (/^curl\b/i.test(trimmed)) {
        const res = parseCurl(trimmed);
        if (res.ok) {
          applyPayload(parsedCurlToHttpPayload(res.data), undefined, null);
          onNotify('已解析 cURL 并填入请求', 'success');
        }
      }
    }
    onConsumeHandoff?.();
  }, [handoff, onConsumeHandoff, onNotify, applyPayload]);

  // Final URL composed with enabled query params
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

  // Compose effective headers + body for execution or cURL export
  const buildEffectiveRequest = useCallback(() => {
    const reqHeaders: Record<string, string> = {};
    for (const h of headers) {
      if (h.enabled && h.key.trim()) {
        reqHeaders[h.key.trim()] = h.value;
      }
    }

    const hasAuthHeader = Object.keys(reqHeaders).some((k) => k.toLowerCase() === 'authorization');
    if (!hasAuthHeader) {
      if (auth.type === 'bearer' && auth.token.trim()) {
        reqHeaders['Authorization'] = `Bearer ${auth.token.trim()}`;
      } else if (auth.type === 'basic' && (auth.username || auth.password)) {
        try {
          const bytes = new TextEncoder().encode(`${auth.username}:${auth.password}`);
          let bin = '';
          bytes.forEach((b) => {
            bin += String.fromCharCode(b);
          });
          reqHeaders['Authorization'] = `Basic ${btoa(bin)}`;
        } catch {
          // ignore
        }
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

    return { reqHeaders, reqBody };
  }, [auth, bodyText, bodyType, formFields, headers, method]);

  const parsedJsonResponse = useMemo(() => {
    if (!response?.ok || !response.body) return null;
    const parsed = smartParseJson(response.body);
    return parsed.ok ? parsed.value : null;
  }, [response]);

  const responseIsHtml = useMemo(
    () => Boolean(response?.ok && isLikelyHtml(response.contentType, response.body)),
    [response]
  );

  const parsedRespCookies = useMemo(
    () => parseSetCookieList(response?.setCookies),
    [response?.setCookies]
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
    return injectBaseTag(response.body, response.finalUrl || response.requestUrl || finalUrl);
  }, [response, finalUrl]);

  const respSearchMatchCount = useMemo(() => {
    const q = respSearch.trim();
    if (!q || !formattedResponseBody) return 0;
    const lowerBody = formattedResponseBody.toLowerCase();
    const lowerQ = q.toLowerCase();
    let count = 0;
    let idx = 0;
    while ((idx = lowerBody.indexOf(lowerQ, idx)) !== -1) {
      count++;
      idx += lowerQ.length;
      if (count >= 999) break;
    }
    return count;
  }, [formattedResponseBody, respSearch]);

  const activeFavorite = useMemo(
    () => (activeFavoriteId ? favorites.find((f) => f.id === activeFavoriteId) || null : null),
    [activeFavoriteId, favorites]
  );

  const existingFolders = useMemo(() => {
    const set = new Set<string>(['默认']);
    for (const f of favorites) {
      if (f.folder.trim()) set.add(f.folder.trim());
    }
    return Array.from(set);
  }, [favorites]);

  const filteredFavoritesByFolder = useMemo(() => {
    const q = sideSearch.trim().toLowerCase();
    const filtered = q
      ? favorites.filter(
          (f) =>
            f.name.toLowerCase().includes(q) ||
            f.url.toLowerCase().includes(q) ||
            f.folder.toLowerCase().includes(q) ||
            f.method.toLowerCase().includes(q)
        )
      : favorites;

    const groups = new Map<string, FavoriteEntry[]>();
    for (const item of filtered) {
      const folder = item.folder.trim() || '默认';
      const arr = groups.get(folder) || [];
      arr.push(item);
      groups.set(folder, arr);
    }
    return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0], 'zh-CN'));
  }, [favorites, sideSearch]);

  const filteredHistory = useMemo(() => {
    const q = sideSearch.trim().toLowerCase();
    if (!q) return history;
    return history.filter(
      (h) =>
        h.url.toLowerCase().includes(q) ||
        h.method.toLowerCase().includes(q) ||
        String(h.status || '').includes(q)
    );
  }, [history, sideSearch]);

  const handleSend = useCallback(async () => {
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
    const { reqHeaders, reqBody } = buildEffectiveRequest();
    const snapshot = buildCurrentSnapshot();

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
          timeoutMs: settings.timeoutMs,
          followRedirects: settings.followRedirects,
        }),
      });
      const json = (await resp.json()) as HttpResponseState;
      const enriched: HttpResponseState = { ...json, requestUrl: normalizedUrl };
      setResponse(enriched);
      setRespTab('body');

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
          elapsedMs: enriched.elapsedMs,
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
          timestamp: Date.now(),
          snapshot,
          response: compactRespForHistory,
        },
        ...prev.slice(0, 59),
      ]);
    } catch (err) {
      setResponse({
        ok: false,
        error: err instanceof Error ? err.message : '请求失败',
      });
    } finally {
      setLoading(false);
    }
  }, [
    buildCurrentSnapshot,
    buildEffectiveRequest,
    finalUrl,
    method,
    onNotify,
    respView,
    serverOnline,
    setHistory,
    setRespTab,
    setRespView,
    setResponse,
    settings.followRedirects,
    settings.timeoutMs,
  ]);

  const openSaveFavoriteModal = useCallback(
    (snapshotOverride?: HttpRequestSnapshot, editTarget?: FavoriteEntry | null) => {
      const snap = snapshotOverride || buildCurrentSnapshot();
      if (!snap.url.trim()) {
        onNotify('请先填写请求地址再收藏', 'error');
        return;
      }
      setFavPendingSnapshot(snap);
      if (editTarget) {
        setFavEditId(editTarget.id);
        setFavNameInput(editTarget.name);
        setFavFolderInput(editTarget.folder || '默认');
      } else {
        setFavEditId(null);
        setFavNameInput(suggestRequestName(snap.url, snap.method));
        setFavFolderInput(activeFavorite?.folder || '默认');
      }
      setFavModalOpen(true);
    },
    [activeFavorite?.folder, buildCurrentSnapshot, onNotify]
  );

  const handleConfirmSaveFavorite = () => {
    const snap = favPendingSnapshot || buildCurrentSnapshot();
    const name = favNameInput.trim() || suggestRequestName(snap.url, snap.method);
    const folder = favFolderInput.trim() || '默认';

    if (favEditId) {
      setFavorites((prev) =>
        prev.map((item) =>
          item.id === favEditId
            ? { ...item, name, folder, method: snap.method, url: snap.url, updatedAt: Date.now(), snapshot: snap }
            : item
        )
      );
      setActiveFavoriteId(favEditId);
      onNotify(`已更新收藏「${name}」`, 'success');
    } else {
      const newId = `fav_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const entry: FavoriteEntry = {
        id: newId,
        name,
        folder,
        method: snap.method,
        url: snap.url,
        updatedAt: Date.now(),
        snapshot: snap,
      };
      setFavorites((prev) => [entry, ...prev]);
      setActiveFavoriteId(newId);
      setSideTab('favorites');
      setSidebarOpen(true);
      onNotify(`已收藏「${name}」`, 'success');
    }
    setFavModalOpen(false);
    setFavPendingSnapshot(null);
  };

  const handleQuickUpdateActiveFavorite = () => {
    if (!activeFavorite) {
      openSaveFavoriteModal();
      return;
    }
    const snap = buildCurrentSnapshot();
    setFavorites((prev) =>
      prev.map((item) =>
        item.id === activeFavorite.id
          ? { ...item, method: snap.method, url: snap.url, updatedAt: Date.now(), snapshot: snap }
          : item
      )
    );
    onNotify(`已保存更改到「${activeFavorite.name}」`, 'success');
  };

  const handleDeleteFavorite = (id: string) => {
    setFavorites((prev) => prev.filter((f) => f.id !== id));
    if (activeFavoriteId === id) setActiveFavoriteId(null);
    onNotify('已移除收藏', 'info');
  };

  const handleExportFavorites = () => {
    if (favorites.length === 0) {
      onNotify('暂无收藏可导出', 'info');
      return;
    }
    const blob = new Blob([JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), favorites }, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = `huangbox-http-collections-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(objUrl);
    onNotify(`已导出 ${favorites.length} 条收藏`, 'success');
  };

  const handleImportFavoritesFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        const list: FavoriteEntry[] = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed?.favorites)
            ? parsed.favorites
            : [];
        const valid = list.filter((item) => item && typeof item.url === 'string' && item.snapshot);
        if (valid.length === 0) {
          onNotify('文件中未找到有效的收藏记录', 'error');
          return;
        }
        const existingIds = new Set(favorites.map((f) => f.id));
        const normalized = valid.map((item) => ({
          ...item,
          id: existingIds.has(item.id)
            ? `fav_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
            : item.id || `fav_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          folder: item.folder || '导入',
          updatedAt: item.updatedAt || Date.now(),
        }));
        setFavorites((prev) => [...normalized, ...prev]);
        onNotify(`已导入 ${normalized.length} 条收藏`, 'success');
      } catch {
        onNotify('JSON 解析失败，请检查导入文件', 'error');
      }
    };
    reader.readAsText(file);
  };

  // Global keyboard shortcuts: Ctrl+Enter send, Ctrl+S save favorite
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        void handleSend();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (activeFavorite) {
          const snap = buildCurrentSnapshot();
          setFavorites((prev) =>
            prev.map((item) =>
              item.id === activeFavorite.id
                ? { ...item, method: snap.method, url: snap.url, updatedAt: Date.now(), snapshot: snap }
                : item
            )
          );
          onNotify(`已保存更改到「${activeFavorite.name}」`, 'success');
        } else {
          openSaveFavoriteModal();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeFavorite, buildCurrentSnapshot, handleSend, onNotify, openSaveFavoriteModal, setFavorites]);

  const handleSplitUrlParams = () => {
    const trimmed = url.trim();
    if (!trimmed.includes('?')) return;
    try {
      const u = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
      const extracted: KvRow[] = [];
      u.searchParams.forEach((v, k) => {
        extracted.push(makeRow(k, v, true));
      });
      if (extracted.length === 0) return;
      const existing = params.filter((p) => p.key.trim() || p.value.trim());
      setParams([...existing, ...extracted]);
      setUrl(`${u.origin}${u.pathname}`);
      setReqTab('params');
      onNotify(`已拆分 ${extracted.length} 个查询参数`, 'success');
    } catch {
      onNotify('URL 格式无法拆分参数', 'error');
    }
  };

  const handleImportCurlConfirm = (rawText?: string) => {
    const input = (rawText ?? curlImportText).trim();
    if (!input) return;
    const res = parseCurl(input);
    if (!res.ok) {
      onNotify(res.error || '无法解析 cURL 命令', 'error');
      return;
    }
    applyPayload(parsedCurlToHttpPayload(res.data), undefined, null);
    setCurlModalOpen(false);
    setCurlImportText('');
    onNotify('已从 cURL 导入请求配置', 'success');
  };

  const handleCopyAsCurl = async () => {
    if (!finalUrl.trim()) {
      onNotify('请先填写请求地址', 'error');
      return;
    }
    const { reqHeaders, reqBody } = buildEffectiveRequest();
    const cmd = buildCurlFromRequest({
      method,
      finalUrl: finalUrl.trim(),
      headers: reqHeaders,
      body: reqBody,
      followRedirects: settings.followRedirects,
    });
    const ok = await copyTextSafe(cmd);
    onNotify(ok ? '已复制为 cURL 命令' : '复制失败', ok ? 'success' : 'error');
  };

  const handleSendToCurl2Py = () => {
    if (!finalUrl.trim()) {
      onNotify('请先填写请求地址', 'error');
      return;
    }
    const { reqHeaders, reqBody } = buildEffectiveRequest();
    const cmd = buildCurlFromRequest({
      method,
      finalUrl: finalUrl.trim(),
      headers: reqHeaders,
      body: reqBody,
      followRedirects: settings.followRedirects,
    });
    onNavigateTool('curl-to-python', cmd);
  };

  const handleInjectCookieToHeaders = (cookieName: string, cookieVal: string) => {
    const pair = `${cookieName}=${cookieVal}`;
    const existingIdx = headers.findIndex((h) => h.key.trim().toLowerCase() === 'cookie');
    if (existingIdx !== -1) {
      const curr = headers[existingIdx].value.trim();
      const map = new Map<string, string>();
      if (curr) {
        for (const seg of curr.split(';')) {
          const idx = seg.indexOf('=');
          if (idx > 0) map.set(seg.slice(0, idx).trim(), seg.slice(idx + 1).trim());
        }
      }
      map.set(cookieName, cookieVal);
      const nextVal = Array.from(map.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
      setHeaders(headers.map((h, i) => (i === existingIdx ? { ...h, value: nextVal, enabled: true } : h)));
    } else {
      const cleaned = headers.filter((h) => h.key.trim() || h.value.trim());
      setHeaders([...cleaned, makeRow('Cookie', pair, true)]);
    }
    setReqTab('headers');
    onNotify(`已写入 Cookie: ${cookieName}`, 'success');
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
    setAuth(DEFAULT_AUTH);
    setSettings(DEFAULT_SETTINGS);
    setResponse(null);
    setActiveFavoriteId(null);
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

  const handleDownloadResponse = () => {
    if (!response?.body) return;
    const ext = parsedJsonResponse !== null ? 'json' : responseIsHtml ? 'html' : 'txt';
    const blob = new Blob([formattedResponseBody], { type: 'text/plain;charset=utf-8' });
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = `response-${Date.now()}.${ext}`;
    a.click();
    URL.revokeObjectURL(objUrl);
  };

  const jsonBodyStatus = useMemo(() => {
    if (bodyType !== 'json' || !bodyText.trim()) return null;
    const parsed = smartParseJson(bodyText);
    return parsed.ok ? 'valid' : 'invalid';
  }, [bodyType, bodyText]);

  const highlightedResponseNodes = useMemo(() => {
    const q = respSearch.trim();
    if (!q || !formattedResponseBody) return formattedResponseBody || '(空响应)';
    // Avoid freezing DOM on huge strings with too many splits
    if (formattedResponseBody.length > 200_000) return formattedResponseBody;
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const parts = formattedResponseBody.split(new RegExp(`(${escaped})`, 'gi'));
    return parts.map((part, i) =>
      i % 2 === 1 ? (
        <mark key={i} className="rounded bg-amber-300/80 px-0.5 text-slate-950 dark:bg-amber-400/70">
          {part}
        </mark>
      ) : (
        part
      )
    );
  }, [formattedResponseBody, respSearch]);

  const isAuthActive =
    (auth.type === 'bearer' && Boolean(auth.token.trim())) ||
    (auth.type === 'basic' && Boolean(auth.username || auth.password));

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 p-4 sm:p-5">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              sidebarOpen
                ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-500/40 dark:bg-indigo-500/15 dark:text-indigo-300'
                : 'border-slate-200 bg-white text-slate-600 hover:border-indigo-300 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
            }`}
            title={sidebarOpen ? '收起收藏与历史侧栏' : '展开收藏与历史侧栏'}
          >
            {sidebarOpen ? <PanelLeftClose className="h-3.5 w-3.5" /> : <PanelLeftOpen className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">收藏/历史</span>
            <span className="rounded bg-slate-900/10 px-1 font-mono text-[10px] dark:bg-white/10">
              {favorites.length}/{history.length}
            </span>
          </button>

          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 text-white shadow-sm">
            <Send className="h-4 w-4" />
          </div>
          <h1 className="truncate text-base font-bold text-slate-900 dark:text-white">HTTP 请求</h1>

          {activeFavorite && (
            <span
              title={`当前已载入收藏：${activeFavorite.folder} / ${activeFavorite.name}`}
              className="hidden items-center gap-1 rounded-lg bg-amber-500/12 px-2 py-0.5 text-xs font-medium text-amber-700 md:inline-flex dark:text-amber-300"
            >
              <Star className="h-3 w-3 fill-current" />
              <span className="max-w-[160px] truncate">{activeFavorite.name}</span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {activeFavorite ? (
            <>
              <button
                type="button"
                onClick={handleQuickUpdateActiveFavorite}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700 transition hover:bg-amber-100 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300"
                title="保存修改到当前收藏 (Ctrl+S)"
              >
                <Check className="h-3.5 w-3.5" />
                保存
              </button>
              <button
                type="button"
                onClick={() => openSaveFavoriteModal(undefined, null)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:border-amber-300 hover:text-amber-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                title="另存为新收藏"
              >
                <Star className="h-3.5 w-3.5" />
                另存
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => openSaveFavoriteModal()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:border-amber-300 hover:bg-amber-50 hover:text-amber-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-amber-500/40 dark:hover:bg-amber-500/10 dark:hover:text-amber-300"
              title="收藏当前请求 (Ctrl+S)"
            >
              <Star className="h-3.5 w-3.5" />
              收藏
            </button>
          )}

          <button
            type="button"
            onClick={() => setCurlModalOpen(true)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:border-indigo-300 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
          >
            <Terminal className="h-3.5 w-3.5" />
            导入 cURL
          </button>

          <button
            type="button"
            onClick={() => void handleCopyAsCurl()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:border-indigo-300 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
          >
            <Copy className="h-3.5 w-3.5" />
            复制 cURL
          </button>

          <button
            type="button"
            onClick={handleSendToCurl2Py}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:border-cyan-300 hover:text-cyan-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
          >
            <Code2 className="h-3.5 w-3.5" />
            转 Python
          </button>

          <button
            type="button"
            onClick={handleClear}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-500 transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-rose-500/40 dark:hover:bg-rose-500/10 dark:hover:text-rose-400"
          >
            <Trash2 className="h-3.5 w-3.5" />
            清空
          </button>
        </div>
      </div>

      {/* Body Layout: Optional Left Sidebar + Right Workbench */}
      <div className="flex min-h-0 flex-1 gap-3.5 overflow-hidden">
        {/* Left Sidebar: Collections & History */}
        {sidebarOpen && (
          <aside className="flex w-64 shrink-0 flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900/90">
            {/* Side Tabs */}
            <div className="flex items-center border-b border-slate-100 p-1.5 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setSideTab('favorites')}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl py-1.5 text-xs font-semibold transition ${
                  sideTab === 'favorites'
                    ? 'bg-indigo-600 text-white shadow-2xs'
                    : 'text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
                }`}
              >
                <Star className="h-3.5 w-3.5" />
                收藏 ({favorites.length})
              </button>
              <button
                type="button"
                onClick={() => setSideTab('history')}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl py-1.5 text-xs font-semibold transition ${
                  sideTab === 'history'
                    ? 'bg-indigo-600 text-white shadow-2xs'
                    : 'text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
                }`}
              >
                <Clock className="h-3.5 w-3.5" />
                历史 ({history.length})
              </button>
            </div>

            {/* Search Input */}
            <div className="border-b border-slate-100 px-2.5 py-2 dark:border-slate-800">
              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  value={sideSearch}
                  onChange={(e) => setSideSearch(e.target.value)}
                  placeholder={sideTab === 'favorites' ? '筛选收藏名称 / URL...' : '筛选历史 URL / 状态码...'}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50/80 py-1.5 pr-7 pl-8 text-xs outline-none focus:border-indigo-400 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
                />
                {sideSearch && (
                  <button
                    type="button"
                    onClick={() => setSideSearch('')}
                    className="absolute right-2 rounded p-0.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>

            {/* List Content */}
            <div className="code-scrollbar min-h-0 flex-1 overflow-y-auto p-2">
              {sideTab === 'favorites' ? (
                filteredFavoritesByFolder.length === 0 ? (
                  <div className="flex h-36 flex-col items-center justify-center gap-1.5 text-center text-xs text-slate-400">
                    <Star className="h-5 w-5 opacity-40" />
                    <span>{sideSearch ? '无匹配收藏' : '暂无收藏接口'}</span>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {filteredFavoritesByFolder.map(([folderName, items]) => {
                      const isCollapsed = Boolean(collapsedFolders[folderName]);
                      return (
                        <div key={folderName}>
                          <button
                            type="button"
                            onClick={() =>
                              setCollapsedFolders((prev) => ({ ...prev, [folderName]: !prev[folderName] }))
                            }
                            className="flex w-full items-center gap-1.5 rounded-lg px-1.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                          >
                            {isCollapsed ? (
                              <Folder className="h-3.5 w-3.5 text-amber-500" />
                            ) : (
                              <FolderOpen className="h-3.5 w-3.5 text-amber-500" />
                            )}
                            <span className="truncate">{folderName}</span>
                            <span className="ml-auto font-mono text-[10px] text-slate-400">{items.length}</span>
                          </button>

                          {!isCollapsed && (
                            <div className="mt-1 space-y-1 pl-1">
                              {items.map((fav) => {
                                const isActive = activeFavoriteId === fav.id;
                                return (
                                  <div
                                    key={fav.id}
                                    onClick={() => applyPayload(fav.snapshot, undefined, fav.id)}
                                    className={`group flex cursor-pointer items-start gap-1.5 rounded-xl border px-2 py-1.5 transition ${
                                      isActive
                                        ? 'border-indigo-300 bg-indigo-50/80 dark:border-indigo-500/40 dark:bg-indigo-500/15'
                                        : 'border-transparent hover:bg-slate-100/80 dark:hover:bg-slate-800/70'
                                    }`}
                                  >
                                    <span
                                      className={`mt-0.5 shrink-0 rounded px-1 py-0.5 font-mono text-[9px] font-bold ${getMethodBgColor(fav.method)}`}
                                    >
                                      {fav.method.slice(0, 4)}
                                    </span>
                                    <div className="min-w-0 flex-1">
                                      <div className="truncate text-xs font-medium text-slate-800 dark:text-slate-100">
                                        {fav.name}
                                      </div>
                                      <div className="truncate font-mono text-[10px] text-slate-400">{fav.url}</div>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition group-hover:opacity-100">
                                      <button
                                        type="button"
                                        title="重命名 / 改分组"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          openSaveFavoriteModal(fav.snapshot, fav);
                                        }}
                                        className="rounded p-1 text-slate-400 hover:bg-white hover:text-indigo-600 dark:hover:bg-slate-700"
                                      >
                                        <Edit3 className="h-3 w-3" />
                                      </button>
                                      <button
                                        type="button"
                                        title="删除"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleDeleteFavorite(fav.id);
                                        }}
                                        className="rounded p-1 text-slate-400 hover:bg-white hover:text-rose-500 dark:hover:bg-slate-700"
                                      >
                                        <Trash2 className="h-3 w-3" />
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )
              ) : filteredHistory.length === 0 ? (
                <div className="flex h-36 flex-col items-center justify-center gap-1.5 text-center text-xs text-slate-400">
                  <Clock className="h-5 w-5 opacity-40" />
                  <span>{sideSearch ? '无匹配历史记录' : '暂无请求历史'}</span>
                </div>
              ) : (
                <div className="space-y-1">
                  {filteredHistory.map((item) => (
                    <div
                      key={item.id}
                      onClick={() => applyPayload(item.snapshot, item.response, null)}
                      className="group flex cursor-pointer items-start gap-1.5 rounded-xl px-2 py-1.5 transition hover:bg-slate-100/80 dark:hover:bg-slate-800/70"
                    >
                      <span
                        className={`mt-0.5 shrink-0 rounded px-1 py-0.5 font-mono text-[9px] font-bold ${getMethodBgColor(item.method)}`}
                      >
                        {item.method.slice(0, 4)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-mono text-[11px] text-slate-700 dark:text-slate-200">
                          {item.url.replace(/^https?:\/\//i, '')}
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 font-mono text-[10px] text-slate-400">
                          {item.status !== undefined && (
                            <span
                              className={
                                item.status < 300
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : item.status < 400
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-rose-500'
                              }
                            >
                              {item.status}
                            </span>
                          )}
                          {item.elapsedMs !== undefined && <span>{item.elapsedMs}ms</span>}
                          <span>{item.time}</span>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition group-hover:opacity-100">
                        <button
                          type="button"
                          title="转存为收藏"
                          onClick={(e) => {
                            e.stopPropagation();
                            openSaveFavoriteModal(item.snapshot, null);
                          }}
                          className="rounded p-1 text-slate-400 hover:bg-white hover:text-amber-500 dark:hover:bg-slate-700"
                        >
                          <Star className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          title="删除此条"
                          onClick={(e) => {
                            e.stopPropagation();
                            setHistory((prev) => prev.filter((h) => h.id !== item.id));
                          }}
                          className="rounded p-1 text-slate-400 hover:bg-white hover:text-rose-500 dark:hover:bg-slate-700"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Sidebar Footer Actions */}
            <div className="flex items-center justify-between gap-1.5 border-t border-slate-100 px-2.5 py-2 dark:border-slate-800">
              {sideTab === 'favorites' ? (
                <>
                  <button
                    type="button"
                    onClick={handleExportFavorites}
                    className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-200 py-1 text-[11px] font-medium text-slate-600 hover:border-indigo-300 hover:text-indigo-600 dark:border-slate-700 dark:text-slate-300"
                  >
                    <Download className="h-3 w-3" />
                    导出
                  </button>
                  <button
                    type="button"
                    onClick={() => importFileRef.current?.click()}
                    className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-200 py-1 text-[11px] font-medium text-slate-600 hover:border-indigo-300 hover:text-indigo-600 dark:border-slate-700 dark:text-slate-300"
                  >
                    <Upload className="h-3 w-3" />
                    导入
                  </button>
                  <input
                    ref={importFileRef}
                    type="file"
                    accept="application/json,.json"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleImportFavoritesFile(f);
                      e.target.value = '';
                    }}
                  />
                </>
              ) : (
                <button
                  type="button"
                  disabled={history.length === 0}
                  onClick={() => {
                    setHistory([]);
                    onNotify('已清空历史记录', 'info');
                  }}
                  className="inline-flex w-full items-center justify-center gap-1 rounded-lg border border-slate-200 py-1 text-[11px] font-medium text-slate-500 hover:border-rose-300 hover:text-rose-500 disabled:opacity-40 dark:border-slate-700 dark:text-slate-400"
                >
                  <Trash2 className="h-3 w-3" />
                  清空历史记录
                </button>
              )}
            </div>
          </aside>
        )}

        {/* Right Main Workbench */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
          {/* Request URL Bar */}
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200/90 bg-white p-2 shadow-xs dark:border-slate-800 dark:bg-slate-900/90">
            <select
              value={method}
              onChange={(e) => setMethod(e.target.value)}
              className={`rounded-xl bg-slate-100 px-3 py-2 font-mono text-xs font-bold outline-none dark:bg-slate-800 ${getMethodColor(method)}`}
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
              onPaste={(e) => {
                const pasted = e.clipboardData.getData('text').trim();
                if (/^curl\s+/i.test(pasted)) {
                  e.preventDefault();
                  handleImportCurlConfirm(pasted);
                }
              }}
              onKeyDown={(e) => e.key === 'Enter' && void handleSend()}
              placeholder="输入 URL 或直接粘贴 cURL 命令..."
              className="font-mono min-w-[180px] flex-1 bg-transparent px-2 py-2 text-sm text-slate-800 outline-none placeholder:text-slate-400 dark:text-slate-100"
            />

            {url.includes('?') && (
              <button
                type="button"
                onClick={handleSplitUrlParams}
                title="将 URL 中的查询参数拆分到 Params 表格"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] font-medium text-slate-600 transition hover:border-indigo-300 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              >
                <Split className="h-3 w-3" />
                拆参数
              </button>
            )}

            <button
              type="button"
              disabled={loading}
              onClick={() => void handleSend()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-60"
            >
              {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              {loading ? '发送中' : '发送'}
            </button>
          </div>

          {/* Split: Request Config & Response Viewer */}
          <div className="grid min-h-0 flex-1 grid-cols-1 gap-3.5 xl:grid-cols-2">
            {/* Left: Request Params / Headers / Auth / Body / Settings */}
            <div className="flex min-h-[340px] flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900/90">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-2 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-1">
                  {(
                    [
                      { id: 'params', label: 'Params', count: params.filter((p) => p.enabled && p.key.trim()).length },
                      { id: 'headers', label: 'Headers', count: headers.filter((h) => h.enabled && h.key.trim()).length },
                      { id: 'auth', label: 'Auth', count: isAuthActive ? 1 : 0 },
                      { id: 'body', label: 'Body', count: bodyType !== 'none' ? 1 : 0 },
                      { id: 'settings', label: '设置', count: 0 },
                    ] as Array<{ id: ReqTab; label: string; count: number }>
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setReqTab(tab.id)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                        reqTab === tab.id
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      {tab.id === 'auth' && <Shield className="h-3 w-3" />}
                      {tab.id === 'settings' && <SlidersHorizontal className="h-3 w-3" />}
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

                {/* Bulk Edit Toggle for Params / Headers */}
                {(reqTab === 'params' || reqTab === 'headers') && (
                  <button
                    type="button"
                    onClick={() =>
                      reqTab === 'params' ? setParamsBulk((b) => !b) : setHeadersBulk((b) => !b)
                    }
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-500 hover:bg-slate-100 hover:text-indigo-600 dark:text-slate-400 dark:hover:bg-slate-800"
                  >
                    {(reqTab === 'params' ? paramsBulk : headersBulk) ? (
                      <>
                        <Table2 className="h-3 w-3" />
                        表格编辑
                      </>
                    ) : (
                      <>
                        <AlignLeft className="h-3 w-3" />
                        批量文本
                      </>
                    )}
                  </button>
                )}
              </div>

              <div className="code-scrollbar min-h-0 flex-1 overflow-auto p-3.5">
                {reqTab === 'params' &&
                  (paramsBulk ? (
                    <BulkKvEditor
                      rows={params}
                      separator="="
                      placeholder={'page=1\nlimit=20\n# 注释行表示禁用'}
                      onApply={(next) => setParams(next)}
                    />
                  ) : (
                    <KvTable rows={params} onChange={setParams} keyPlaceholder="参数名" valPlaceholder="参数值" />
                  ))}

                {reqTab === 'headers' &&
                  (headersBulk ? (
                    <BulkKvEditor
                      rows={headers}
                      separator=":"
                      placeholder={'User-Agent: Mozilla/5.0 ...\nAuthorization: Bearer ...\n# 注释行表示禁用'}
                      onApply={(next) => setHeaders(next)}
                    />
                  ) : (
                    <KvTable rows={headers} onChange={setHeaders} keyPlaceholder="Header 名" valPlaceholder="Header 值" />
                  ))}

                {reqTab === 'auth' && (
                  <div className="space-y-3.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          { id: 'none', label: '无鉴权' },
                          { id: 'bearer', label: 'Bearer Token' },
                          { id: 'basic', label: 'Basic Auth' },
                        ] as Array<{ id: AuthType; label: string }>
                      ).map((a) => (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => setAuth({ ...auth, type: a.id })}
                          className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                            auth.type === a.id
                              ? 'bg-slate-900 text-white dark:bg-indigo-600'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                        >
                          {a.label}
                        </button>
                      ))}
                    </div>

                    {auth.type === 'bearer' && (
                      <div>
                        <label className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400">
                          Token（自动生成 Authorization: Bearer ...）
                        </label>
                        <input
                          value={auth.token}
                          onChange={(e) => setAuth({ ...auth, token: e.target.value })}
                          placeholder="输入 Bearer Token..."
                          className="font-mono w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs outline-none focus:border-indigo-400 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
                        />
                      </div>
                    )}

                    {auth.type === 'basic' && (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400">
                            Username
                          </label>
                          <input
                            value={auth.username}
                            onChange={(e) => setAuth({ ...auth, username: e.target.value })}
                            placeholder="用户名"
                            className="font-mono w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs outline-none focus:border-indigo-400 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400">
                            Password
                          </label>
                          <input
                            type="password"
                            value={auth.password}
                            onChange={(e) => setAuth({ ...auth, password: e.target.value })}
                            placeholder="密码"
                            className="font-mono w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs outline-none focus:border-indigo-400 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {reqTab === 'body' && (
                  <div className="flex h-full flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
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

                      <div className="flex items-center gap-2">
                        {bodyType === 'json' && jsonBodyStatus && (
                          <span
                            className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                              jsonBodyStatus === 'valid'
                                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {jsonBodyStatus === 'valid' ? 'JSON 有效' : '语法有误'}
                          </span>
                        )}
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
                        {bodyType === 'form' && (
                          <button
                            type="button"
                            onClick={() => setFormBulk((v) => !v)}
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-500 hover:bg-slate-100 hover:text-indigo-600 dark:text-slate-400 dark:hover:bg-slate-800"
                          >
                            {formBulk ? '表格编辑' : '批量文本'}
                          </button>
                        )}
                      </div>
                    </div>

                    {bodyType === 'none' ? (
                      <div className="flex flex-1 items-center justify-center text-xs text-slate-400">无请求体</div>
                    ) : bodyType === 'form' ? (
                      formBulk ? (
                        <BulkKvEditor
                          rows={formFields}
                          separator="="
                          placeholder={'username=admin\npassword=123456'}
                          onApply={(next) => setFormFields(next)}
                        />
                      ) : (
                        <KvTable rows={formFields} onChange={setFormFields} keyPlaceholder="字段名" valPlaceholder="字段值" />
                      )
                    ) : (
                      <textarea
                        value={bodyText}
                        onChange={(e) => setBodyText(e.target.value)}
                        spellCheck={false}
                        placeholder={bodyType === 'json' ? '{\n  "key": "value"\n}' : '原始请求体...'}
                        className="code-scrollbar font-mono min-h-[220px] flex-1 resize-none rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-[13px] leading-6 outline-none focus:border-indigo-400 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
                      />
                    )}
                  </div>
                )}

                {reqTab === 'settings' && (
                  <div className="space-y-4 text-xs">
                    <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-200/80 p-3 dark:border-slate-800">
                      <div>
                        <div className="font-semibold text-slate-700 dark:text-slate-200">请求超时时间 (ms)</div>
                        <div className="mt-0.5 text-[11px] text-slate-400">范围 1000 ~ 30000 ms</div>
                      </div>
                      <input
                        type="number"
                        min={1000}
                        max={30000}
                        step={1000}
                        value={settings.timeoutMs}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            timeoutMs: Math.min(30000, Math.max(1000, Number(e.target.value) || 15000)),
                          })
                        }
                        className="font-mono w-24 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-right outline-none focus:border-indigo-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>

                    <label className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-slate-200/80 p-3 dark:border-slate-800">
                      <div>
                        <div className="font-semibold text-slate-700 dark:text-slate-200">自动跟随重定向 (301/302)</div>
                        <div className="mt-0.5 text-[11px] text-slate-400">关闭后可直接查看跳转 Location 与 Set-Cookie</div>
                      </div>
                      <input
                        type="checkbox"
                        checked={settings.followRedirects}
                        onChange={(e) => setSettings({ ...settings, followRedirects: e.target.checked })}
                        className="h-4 w-4 rounded border-slate-300 accent-indigo-600"
                      />
                    </label>
                  </div>
                )}
              </div>
            </div>

            {/* Right: Response Viewer */}
            <div className="flex min-h-[340px] flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900/90">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3.5 py-2 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-2 text-xs">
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
                      <span className="font-mono text-slate-400">{formatBytes(response.sizeBytes)}</span>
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
                      <button
                        type="button"
                        onClick={() => setRespTab('cookies')}
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium ${
                          respTab === 'cookies'
                            ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-700 dark:text-white'
                            : 'text-slate-500'
                        }`}
                      >
                        <Cookie className="h-3 w-3" />
                        ({parsedRespCookies.length})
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
                            HTML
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
                      <>
                        <button
                          type="button"
                          onClick={handleDownloadResponse}
                          className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                          title="下载响应内容"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const textToCopy =
                              respTab === 'body'
                                ? formattedResponseBody
                                : respTab === 'headers'
                                  ? JSON.stringify(response.headers, null, 2)
                                  : parsedRespCookies.map((c) => `${c.name}=${c.value}`).join('; ');
                            const ok = await copyTextSafe(textToCopy);
                            onNotify(ok ? '已复制' : '复制失败', ok ? 'success' : 'error');
                          }}
                          className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                          title="复制"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* Redirect banner or Response search bar */}
              {response?.ok && respTab === 'body' && (respView === 'pretty' || respView === 'raw') && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/60 px-3.5 py-1.5 text-[11px] dark:border-slate-800 dark:bg-slate-950/30">
                  {response.finalUrl && response.requestUrl && response.finalUrl !== response.requestUrl ? (
                    <span className="truncate font-mono text-amber-600 dark:text-amber-400" title={response.finalUrl}>
                      已重定向至：{response.finalUrl}
                    </span>
                  ) : (
                    <span className="truncate font-mono text-slate-400">{response.contentType}</span>
                  )}
                  <div className="relative flex items-center">
                    <Search className="pointer-events-none absolute left-2 h-3 w-3 text-slate-400" />
                    <input
                      value={respSearch}
                      onChange={(e) => setRespSearch(e.target.value)}
                      placeholder="搜索响应..."
                      className="w-40 rounded-md border border-slate-200 bg-white py-0.5 pr-12 pl-6 text-[11px] outline-none focus:border-indigo-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                    {respSearch && (
                      <div className="absolute right-1.5 flex items-center gap-1">
                        <span className="font-mono text-[10px] text-slate-400">{respSearchMatchCount}</span>
                        <button
                          type="button"
                          onClick={() => setRespSearch('')}
                          className="text-slate-400 hover:text-slate-600"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div
                className={`code-scrollbar min-h-0 flex-1 overflow-auto ${respTab === 'body' && respView === 'html' ? 'p-2' : 'p-4'}`}
              >
                {!response ? (
                  <div className="flex h-full items-center justify-center text-xs text-slate-400">
                    点击「发送」或按 Ctrl + Enter 查看响应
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
                        <span className="col-span-8 break-all text-slate-700 dark:text-slate-200">{v}</span>
                      </div>
                    ))}
                  </div>
                ) : respTab === 'cookies' ? (
                  parsedRespCookies.length === 0 ? (
                    <div className="flex h-full items-center justify-center text-xs text-slate-400">
                      本次响应未返回 Set-Cookie
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {parsedRespCookies.map((ck, idx) => (
                        <div
                          key={`${ck.name}-${idx}`}
                          className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-2.5 text-xs dark:border-slate-800 dark:bg-slate-950/40"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">
                              {ck.name}
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={async () => {
                                  const ok = await copyTextSafe(ck.value);
                                  onNotify(ok ? `已复制 ${ck.name}` : '复制失败', ok ? 'success' : 'error');
                                }}
                                className="rounded px-1.5 py-0.5 text-[11px] font-medium text-slate-500 hover:bg-white hover:text-indigo-600 dark:hover:bg-slate-800"
                              >
                                复制值
                              </button>
                              <button
                                type="button"
                                onClick={() => handleInjectCookieToHeaders(ck.name, ck.value)}
                                className="rounded bg-indigo-500/12 px-2 py-0.5 text-[11px] font-medium text-indigo-600 hover:bg-indigo-500/20 dark:text-indigo-300"
                              >
                                写入请求 Cookie
                              </button>
                            </div>
                          </div>
                          <div className="mt-1 break-all font-mono text-[11px] text-slate-700 dark:text-slate-200">
                            {ck.value}
                          </div>
                          {ck.attributes && (
                            <div className="mt-1 font-mono text-[10px] text-slate-400">{ck.attributes}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  )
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
                      const ok = await copyTextSafe(path);
                      onNotify(ok ? `已复制 ${path}` : '复制失败', ok ? 'success' : 'error');
                    }}
                  />
                ) : (
                  <pre className="font-mono whitespace-pre-wrap break-all text-[13px] leading-6 text-slate-800 dark:text-slate-100">
                    {highlightedResponseNodes}
                  </pre>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Save / Edit Favorite Modal */}
      {favModalOpen && (
        <div
          onClick={() => setFavModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                <Star className="h-4 w-4 text-amber-500" />
                {favEditId ? '编辑收藏' : '收藏请求'}
              </h3>
              <button
                type="button"
                onClick={() => setFavModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">接口名称</label>
                <input
                  autoFocus
                  value={favNameInput}
                  onChange={(e) => setFavNameInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleConfirmSaveFavorite()}
                  placeholder="例如：获取用户信息"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 outline-none focus:border-indigo-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">分组名称</label>
                <input
                  list="http-fav-folders"
                  value={favFolderInput}
                  onChange={(e) => setFavFolderInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleConfirmSaveFavorite()}
                  placeholder="默认"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 outline-none focus:border-indigo-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <datalist id="http-fav-folders">
                  {existingFolders.map((f) => (
                    <option key={f} value={f} />
                  ))}
                </datalist>
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setFavModalOpen(false)}
                className="rounded-xl border border-slate-200 px-3.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleConfirmSaveFavorite}
                className="rounded-xl bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                {favEditId ? '保存修改' : '确认收藏'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Import cURL Modal */}
      {curlModalOpen && (
        <div
          onClick={() => setCurlModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                <Terminal className="h-4 w-4 text-indigo-500" />
                导入 cURL 命令
              </h3>
              <button
                type="button"
                onClick={() => setCurlModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <textarea
              autoFocus
              rows={7}
              value={curlImportText}
              onChange={(e) => setCurlImportText(e.target.value)}
              spellCheck={false}
              placeholder="粘贴 Bash 或 Windows CMD 格式的 curl 命令..."
              className="code-scrollbar font-mono w-full resize-none rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs leading-6 outline-none focus:border-indigo-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCurlModalOpen(false)}
                className="rounded-xl border border-slate-200 px-3.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                取消
              </button>
              <button
                type="button"
                disabled={!curlImportText.trim()}
                onClick={() => handleImportCurlConfirm()}
                className="rounded-xl bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-45"
              >
                解析并填入
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function BulkKvEditor({
  rows,
  separator,
  placeholder,
  onApply,
}: {
  rows: KvRow[];
  separator: ':' | '=';
  placeholder: string;
  onApply: (next: KvRow[]) => void;
}) {
  const [text, setText] = useState(() => kvRowsToBulkText(rows, separator));

  return (
    <textarea
      value={text}
      onChange={(e) => {
        const val = e.target.value;
        setText(val);
        onApply(parseBulkTextToKv(val, separator, makeRow));
      }}
      spellCheck={false}
      placeholder={placeholder}
      className="code-scrollbar font-mono h-full min-h-[240px] w-full resize-none rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs leading-6 outline-none focus:border-indigo-400 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
    />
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
