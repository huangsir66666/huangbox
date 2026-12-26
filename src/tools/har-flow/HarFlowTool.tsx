import { useMemo, useRef, useState } from 'react';
import {
  Workflow,
  Upload,
  Search,
  Flag,
  Trash2,
  Sparkles,
  FileJson,
  Globe,
  GitBranch,
  RotateCcw,
  X,
  ChevronDown,
  ChevronRight,
  Send,
  Terminal,
  Copy,
} from 'lucide-react';
import type { ToolComponentProps } from '../../types/tool';
import {
  DEMO_HAR_JSON,
  harEntryToCurl,
  harEntryToHttpPayload,
  matchHarEntryDetailed,
  parseHarContent,
  type HarEntryNode,
  type HarMatchArea,
  type HarSearchMatch,
} from '../../utils/harFlowEngine';
import { harFlowStore, useHarFlowStore } from '../../utils/harFlowStore';
import { useLocalStorageState } from '../../hooks/useLocalStorageState';

type StatusFilter = 'all' | '2xx' | '3xx' | '4xx+';
type TypeFilter = 'api' | 'json' | 'set-cookie' | 'all';
type DetailTab = 'req-headers' | 'req-body' | 'resp-headers' | 'resp-body';

function prettyIfJson(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      return JSON.stringify(JSON.parse(trimmed), null, 2);
    } catch {
      return text;
    }
  }
  return text;
}

function methodBadgeStyle(method: string): string {
  switch (method.toUpperCase()) {
    case 'GET':
      return 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300';
    case 'POST':
      return 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300';
    case 'PUT':
    case 'PATCH':
      return 'bg-amber-500/12 text-amber-700 dark:text-amber-300';
    case 'DELETE':
      return 'bg-rose-500/12 text-rose-700 dark:text-rose-300';
    default:
      return 'bg-slate-500/12 text-slate-600 dark:text-slate-300';
  }
}

function getHost(entry: HarEntryNode): string {
  return entry.origin.replace(/^https?:\/\//i, '') || 'unknown';
}

function areaBadgeStyle(area: HarMatchArea): string {
  switch (area) {
    case 'URL':
      return 'bg-indigo-100 text-indigo-700 dark:bg-indigo-500/25 dark:text-indigo-200';
    case '请求头':
      return 'bg-cyan-100 text-cyan-800 dark:bg-cyan-500/25 dark:text-cyan-200';
    case 'Cookie':
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/25 dark:text-emerald-200';
    case '请求体':
      return 'bg-violet-100 text-violet-800 dark:bg-violet-500/25 dark:text-violet-200';
    case '响应头':
      return 'bg-amber-100 text-amber-800 dark:bg-amber-500/25 dark:text-amber-200';
    case '响应体':
      return 'bg-rose-100 text-rose-800 dark:bg-rose-500/25 dark:text-rose-200';
  }
}

function HighlightText({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q || !text) return <>{text}</>;

  let qDecoded = q;
  try {
    qDecoded = decodeURIComponent(q);
  } catch {
    // ignore
  }

  const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const terms = qDecoded !== q ? [escapeRegex(q), escapeRegex(qDecoded)] : [escapeRegex(q)];
  const regex = new RegExp(`(${terms.join('|')})`, 'gi');
  const parts = text.split(regex);
  if (parts.length <= 1) return <>{text}</>;

  return (
    <>
      {parts.map((part, idx) =>
        idx % 2 === 1 ? (
          <mark
            key={idx}
            className="rounded-xs bg-amber-300/85 px-0.5 font-semibold text-slate-950 dark:bg-amber-400/35 dark:text-amber-100"
          >
            {part}
          </mark>
        ) : (
          <span key={idx}>{part}</span>
        )
      )}
    </>
  );
}

export function HarFlowTool({ onNavigateTool, onNotify }: ToolComponentProps) {
  const { entries, fileName, targetIndex } = useHarFlowStore();

  const [search, setSearch] = useLocalStorageState<string>('huangbox:har:search', '');
  const [selectedDomain, setSelectedDomain] = useLocalStorageState<string>('huangbox:har:domain', 'all');
  const [selectedMethod, setSelectedMethod] = useLocalStorageState<string>('huangbox:har:method', 'ALL');
  const [statusFilter, setStatusFilter] = useLocalStorageState<StatusFilter>('huangbox:har:status', 'all');
  const [typeFilter, setTypeFilter] = useLocalStorageState<TypeFilter>('huangbox:har:type', 'api');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>('req-headers');
  const [dragging, setDragging] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadHarText = (raw: string, name: string) => {
    const parsed = parseHarContent(raw);
    if (!parsed.ok) {
      onNotify(parsed.error, 'error');
      return;
    }
    const lastApi = [...parsed.entries].reverse().find((e) => !e.isStaticAsset);
    harFlowStore.setHarData(
      parsed.entries,
      name,
      lastApi ? lastApi.index : parsed.entries[parsed.entries.length - 1].index
    );
    setSelectedDomain('all');
    setSelectedMethod('ALL');
    setStatusFilter('all');
    setExpandedId(null);
    onNotify(`已解析 ${parsed.entries.length} 条请求`, 'success');
  };

  const handleFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        loadHarText(reader.result, file.name);
      }
    };
    reader.readAsText(file, 'utf-8');
  };

  const domainStats = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of entries) {
      if (typeFilter === 'api' && e.isStaticAsset) continue;
      const host = getHost(e);
      map.set(host, (map.get(host) || 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [entries, typeFilter]);

  const availableMethods = useMemo(() => {
    const set = new Set<string>();
    for (const e of entries) set.add(e.method);
    return ['ALL', ...Array.from(set)];
  }, [entries]);

  // Full-content search (URL + Headers + Cookies + ReqBody + RespHeaders + RespBody)
  const filteredRows = useMemo(() => {
    const hasSearch = Boolean(search.trim());
    const result: Array<{ entry: HarEntryNode; match: HarSearchMatch }> = [];

    for (const e of entries) {
      if (!hasSearch && typeFilter === 'api' && e.isStaticAsset) continue;
      if (hasSearch && typeFilter === 'api' && e.isBinaryAsset) continue;
      if (typeFilter === 'json' && !e.mimeType.toLowerCase().includes('json')) continue;
      if (
        typeFilter === 'set-cookie' &&
        !e.producedFields.some((f) => f.location === 'set-cookie')
      ) {
        continue;
      }

      if (selectedDomain !== 'all' && getHost(e) !== selectedDomain) continue;
      if (selectedMethod !== 'ALL' && e.method !== selectedMethod) continue;

      if (statusFilter === '2xx' && (e.status < 200 || e.status >= 300)) continue;
      if (statusFilter === '3xx' && (e.status < 300 || e.status >= 400)) continue;
      if (statusFilter === '4xx+' && e.status < 400) continue;

      if (!hasSearch) {
        result.push({ entry: e, match: { areas: [] } });
      } else {
        const match = matchHarEntryDetailed(e, search);
        if (match.areas.length > 0) {
          result.push({ entry: e, match });
        }
      }
    }

    return result;
  }, [entries, typeFilter, selectedDomain, selectedMethod, statusFilter, search]);

  const handleSetTargetAndOpenFlow = (entryIndex: number) => {
    harFlowStore.setTargetIndex(entryIndex);
    onNavigateTool('har-flow-diagram');
  };

  const resetFilters = () => {
    setSearch('');
    setSelectedDomain('all');
    setSelectedMethod('ALL');
    setStatusFilter('all');
    setTypeFilter('api');
  };

  const handleCopy = async (text: string, label = '已复制') => {
    try {
      await navigator.clipboard.writeText(text);
      onNotify(label, 'success');
    } catch {
      onNotify('复制失败', 'error');
    }
  };

  return (
    <div
      className="flex h-full flex-col gap-3.5 p-5"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const file = e.dataTransfer.files?.[0];
        if (file) handleFile(file);
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".har,.json,application/json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleFile(file);
          e.target.value = '';
        }}
      />

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 to-indigo-600 text-white shadow-sm">
            <Workflow className="h-4 w-4" />
          </div>
          <h1 className="text-base font-bold text-slate-900 dark:text-white">HAR 转流程</h1>
          {fileName && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              <FileJson className="h-3 w-3 text-indigo-500" />
              {fileName}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {targetIndex !== null && entries[targetIndex] && (
            <button
              type="button"
              onClick={() => onNavigateTool('har-flow-diagram')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-600 hover:text-white dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300"
            >
              <GitBranch className="h-3.5 w-3.5" />
              查看流程图
            </button>
          )}
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-indigo-700"
          >
            <Upload className="h-3.5 w-3.5" />
            导入 HAR
          </button>
          <button
            type="button"
            onClick={() => loadHarText(DEMO_HAR_JSON, 'demo-shop-checkout.har')}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:border-indigo-300 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
          >
            <Sparkles className="h-3.5 w-3.5" />
            示例
          </button>
          {entries.length > 0 && (
            <button
              type="button"
              onClick={() => {
                harFlowStore.clear();
                setExpandedId(null);
              }}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-slate-500 hover:bg-rose-50 hover:text-rose-600 dark:text-slate-400 dark:hover:bg-rose-500/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              清空
            </button>
          )}
        </div>
      </div>

      {/* Empty Dropzone OR Filter Sidebar + Request Explorer */}
      {entries.length === 0 ? (
        <div
          onClick={() => fileInputRef.current?.click()}
          className={`flex min-h-[440px] flex-1 cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed bg-white p-8 text-center transition dark:bg-slate-900/90 ${
            dragging
              ? 'border-indigo-500 bg-indigo-50/40 dark:bg-indigo-500/10'
              : 'border-slate-300 hover:border-indigo-400 dark:border-slate-700'
          }`}
        >
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400">
            <Upload className="h-7 w-7" />
          </div>
          <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
            拖拽 .har 文件到这里，或点击导入
          </p>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              loadHarText(DEMO_HAR_JSON, 'demo-shop-checkout.har');
            }}
            className="mt-1 inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-xs font-medium text-slate-600 hover:border-indigo-300 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
          >
            <Sparkles className="h-3.5 w-3.5" />
            加载示例 HAR
          </button>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-4 lg:flex-row">
          {/* Left Filter Sidebar */}
          <aside className="flex w-full shrink-0 flex-col gap-4 overflow-y-auto rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs lg:w-60 dark:border-slate-800 dark:bg-slate-900/90">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-200">筛选条件</span>
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-indigo-600"
              >
                <RotateCcw className="h-3 w-3" />
                重置
              </button>
            </div>

            {/* Type filter */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-400 uppercase">类型</div>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: 'api', label: '接口/页面' },
                    { id: 'json', label: '仅 JSON' },
                    { id: 'set-cookie', label: 'Set-Cookie' },
                    { id: 'all', label: '全部请求' },
                  ] as Array<{ id: TypeFilter; label: string }>
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTypeFilter(item.id)}
                    className={`rounded-lg px-2 py-1.5 text-xs font-medium transition ${
                      typeFilter === item.id
                        ? 'bg-indigo-600 text-white shadow-2xs'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Method filter */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-400 uppercase">请求方法</div>
              <div className="flex flex-wrap gap-1.5">
                {availableMethods.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setSelectedMethod(m)}
                    className={`rounded-lg px-2 py-1 font-mono text-[11px] font-semibold transition ${
                      selectedMethod === m
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            {/* Status filter */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-400 uppercase">状态码</div>
              <div className="grid grid-cols-4 gap-1">
                {(['all', '2xx', '3xx', '4xx+'] as StatusFilter[]).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`rounded-lg py-1 font-mono text-[11px] font-medium transition ${
                      statusFilter === st
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {st === 'all' ? '全部' : st}
                  </button>
                ))}
              </div>
            </div>

            {/* Domain filter */}
            <div className="flex min-h-0 flex-1 flex-col space-y-1.5">
              <div className="flex items-center gap-1 text-[11px] font-semibold text-slate-400 uppercase">
                <Globe className="h-3 w-3" />
                域名 ({domainStats.length})
              </div>
              <div className="space-y-1 overflow-y-auto pr-1">
                <button
                  type="button"
                  onClick={() => setSelectedDomain('all')}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition ${
                    selectedDomain === 'all'
                      ? 'bg-indigo-50 font-semibold text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300'
                      : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  <span>全部域名</span>
                  <span className="font-mono text-[11px] opacity-70">{entries.length}</span>
                </button>

                {domainStats.map(([host, count]) => (
                  <button
                    key={host}
                    type="button"
                    onClick={() => setSelectedDomain(host)}
                    title={host}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                      selectedDomain === host
                        ? 'bg-indigo-50 font-semibold text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300'
                        : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="font-mono truncate">{host}</span>
                    <span className="shrink-0 font-mono text-[11px] opacity-70">{count}</span>
                  </button>
                ))}
              </div>
            </div>
          </aside>

          {/* Main Request Table */}
          <div className="flex min-h-[420px] min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900/90">
            {/* Full-content Search Toolbar with Clear X Button */}
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-2.5 dark:border-slate-800">
              <div className="flex flex-1 items-center gap-2 rounded-xl bg-slate-100/80 px-3 py-1.5 dark:bg-slate-800/80">
                <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="全文搜索 URL / Header / Cookie / 请求体 / 响应体..."
                  className="w-full bg-transparent text-xs outline-none placeholder:text-slate-400"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="rounded-full p-0.5 text-slate-400 transition hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                    title="清空搜索"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <span className="shrink-0 font-mono text-xs text-slate-400">
                {filteredRows.length} / {entries.length}
              </span>
            </div>

            {/* Table Rows (Click = Expand Detail, Explicit Button = Set Target & Open Flow) */}
            <div className="min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800/70">
              {filteredRows.length === 0 ? (
                <div className="flex h-full items-center justify-center text-xs text-slate-400">
                  没有符合筛选条件的请求
                </div>
              ) : (
                filteredRows.map(({ entry, match }) => {
                  const isTarget = entry.index === targetIndex;
                  const isExpanded = expandedId === entry.id;

                  const pickBestTab = (): DetailTab => {
                    if (match.areas.includes('响应体')) return 'resp-body';
                    if (match.areas.includes('响应头')) return 'resp-headers';
                    if (match.areas.includes('请求体')) return 'req-body';
                    return 'req-headers';
                  };

                  const hasReqHeaderMatch = match.areas.includes('请求头') || match.areas.includes('Cookie') || match.areas.includes('URL');
                  const hasReqBodyMatch = match.areas.includes('请求体');
                  const hasRespHeaderMatch = match.areas.includes('响应头');
                  const hasRespBodyMatch = match.areas.includes('响应体');

                  return (
                    <div key={entry.id}>
                      <div
                        onClick={() => {
                          const nextExpanded = expandedId === entry.id ? null : entry.id;
                          setExpandedId(nextExpanded);
                          if (nextExpanded) {
                            setDetailTab(search.trim() ? pickBestTab() : 'req-headers');
                          }
                        }}
                        className={`group flex cursor-pointer items-center gap-2.5 px-4 py-2.5 text-xs transition ${
                          isTarget
                            ? 'bg-indigo-50/70 dark:bg-indigo-500/12'
                            : isExpanded
                              ? 'bg-slate-50 dark:bg-slate-800/50'
                              : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <span className="shrink-0 text-slate-400">
                          {isExpanded ? (
                            <ChevronDown className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5" />
                          )}
                        </span>

                        <span className="font-mono w-7 shrink-0 text-[11px] text-slate-400">
                          #{entry.index + 1}
                        </span>

                        <span
                          className={`w-14 shrink-0 rounded-md py-0.5 text-center font-mono text-[11px] font-bold ${methodBadgeStyle(entry.method)}`}
                        >
                          {entry.method}
                        </span>

                        <div className="min-w-0 flex-1">
                          <div className="font-mono truncate font-semibold text-slate-800 dark:text-slate-100">
                            <HighlightText text={entry.pathname} query={search} />
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                            <span className="truncate">
                              <HighlightText text={getHost(entry)} query={search} />
                            </span>
                            {match.areas.map((area) => (
                              <span
                                key={area}
                                className={`rounded px-1.5 py-0 text-[10px] font-semibold ${areaBadgeStyle(area)}`}
                              >
                                {area}
                              </span>
                            ))}
                            {entry.producedFields.some((f) => f.location === 'set-cookie') && (
                              <span className="shrink-0 rounded bg-emerald-50 px-1 text-[10px] text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                                Set-Cookie
                              </span>
                            )}
                          </div>
                          {match.snippet && (
                            <div className="mt-1 truncate rounded-md bg-amber-50/80 px-2 py-0.5 font-mono text-[11px] text-slate-600 dark:bg-amber-500/10 dark:text-slate-300">
                              <span className="mr-1.5 font-sans text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                                [{match.snippet.area}]
                              </span>
                              <HighlightText text={match.snippet.text} query={search} />
                            </div>
                          )}
                        </div>

                        <span
                          className={`w-10 shrink-0 text-right font-mono text-xs font-semibold ${
                            entry.status >= 200 && entry.status < 300
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : entry.status >= 300 && entry.status < 400
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {entry.status || '-'}
                        </span>

                        <span className="hidden w-14 shrink-0 text-right font-mono text-[11px] text-slate-400 sm:inline">
                          {entry.timeMs}ms
                        </span>

                        {/* Explicit Target Endpoint Button (ONLY this jumps to Flowchart!) */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSetTargetAndOpenFlow(entry.index);
                          }}
                          className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                            isTarget
                              ? 'bg-indigo-600 text-white hover:bg-indigo-700'
                              : 'border border-slate-200 bg-white text-slate-600 hover:border-indigo-500 hover:bg-indigo-600 hover:text-white dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-indigo-500 dark:hover:bg-indigo-600'
                          }`}
                        >
                          <Flag className="h-3 w-3" />
                          {isTarget ? '终点' : '设为终点'}
                        </button>
                      </div>

                      {/* Inline Expanded Detail Drawer (Symmetric Request & Response with Highlighting) */}
                      {isExpanded && (
                        <div className="border-t border-slate-100 bg-slate-50/80 px-5 py-3 text-xs dark:border-slate-800 dark:bg-slate-950/60">
                          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-white p-0.5 shadow-2xs ring-1 ring-slate-200/80 dark:bg-slate-900 dark:ring-slate-800">
                              {(
                                [
                                  { id: 'req-headers', label: `请求头 / CK (${entry.requestHeaders.length})`, hit: hasReqHeaderMatch },
                                  { id: 'req-body', label: '请求体', hit: hasReqBodyMatch },
                                  { id: 'resp-headers', label: `响应头 / CK (${entry.responseHeaders.length})`, hit: hasRespHeaderMatch },
                                  { id: 'resp-body', label: '响应体', hit: hasRespBodyMatch },
                                ] as Array<{ id: DetailTab; label: string; hit: boolean }>
                              ).map((t) => (
                                <button
                                  key={t.id}
                                  type="button"
                                  onClick={() => setDetailTab(t.id)}
                                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                                    detailTab === t.id
                                      ? 'bg-indigo-600 text-white'
                                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                                  }`}
                                >
                                  {t.label}
                                  {t.hit && (
                                    <span
                                      className={`h-1.5 w-1.5 rounded-full ${
                                        detailTab === t.id ? 'bg-amber-300' : 'bg-amber-500'
                                      }`}
                                    />
                                  )}
                                </button>
                              ))}
                            </div>

                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleCopy(entry.url, '已复制 URL')}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600 hover:border-indigo-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                              >
                                <Copy className="h-3 w-3" />
                                URL
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  onNavigateTool('http-client', JSON.stringify(harEntryToHttpPayload(entry)))
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-indigo-600 hover:border-indigo-400 dark:border-slate-700 dark:bg-slate-900 dark:text-indigo-400"
                              >
                                <Send className="h-3 w-3" />
                                调试
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  onNavigateTool('curl-to-python', harEntryToCurl(entry))
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-cyan-700 hover:border-cyan-400 dark:border-slate-700 dark:bg-slate-900 dark:text-cyan-400"
                              >
                                <Terminal className="h-3 w-3" />
                                转 Python
                              </button>
                            </div>
                          </div>

                          <div className="mb-2 font-mono text-[11px] break-all text-slate-500 dark:text-slate-400">
                            <HighlightText text={entry.url} query={search} />
                          </div>

                          {detailTab === 'req-headers' && (
                            <div className="grid gap-3 lg:grid-cols-2">
                              <div className="max-h-56 overflow-auto rounded-xl border border-slate-200/80 bg-white p-2.5 font-mono text-[11px] dark:border-slate-800 dark:bg-slate-900">
                                <div className="mb-1 font-sans text-[10px] font-bold text-slate-400 uppercase">
                                  Request Headers ({entry.requestHeaders.length})
                                </div>
                                {entry.requestHeaders.length > 0 ? (
                                  entry.requestHeaders.map((h, i) => (
                                    <div key={i} className="flex gap-2 border-b border-slate-100 py-1 last:border-0 dark:border-slate-800/60">
                                      <span className="shrink-0 font-semibold text-indigo-600 dark:text-indigo-400">
                                        <HighlightText text={h.name} query={search} />:
                                      </span>
                                      <span className="break-all text-slate-700 dark:text-slate-300">
                                        <HighlightText text={h.value} query={search} />
                                      </span>
                                    </div>
                                  ))
                                ) : (
                                  <span className="text-slate-400">无请求头</span>
                                )}
                              </div>
                              <div className="max-h-56 overflow-auto rounded-xl border border-slate-200/80 bg-white p-2.5 font-mono text-[11px] dark:border-slate-800 dark:bg-slate-900">
                                {entry.queryParams.length > 0 && (
                                  <div className="mb-2.5">
                                    <div className="mb-1 font-sans text-[10px] font-bold text-slate-400 uppercase">
                                      Query ({entry.queryParams.length})
                                    </div>
                                    {entry.queryParams.map((q, i) => (
                                      <div key={i} className="flex gap-2 border-b border-slate-100 py-0.5 last:border-0 dark:border-slate-800/60">
                                        <span className="shrink-0 font-semibold text-cyan-700 dark:text-cyan-300">
                                          <HighlightText text={q.name} query={search} />=
                                        </span>
                                        <span className="break-all text-slate-700 dark:text-slate-300">
                                          <HighlightText text={q.value} query={search} />
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                                <div>
                                  <div className="mb-1 font-sans text-[10px] font-bold text-slate-400 uppercase">
                                    Request Cookies ({entry.requestCookies.length})
                                  </div>
                                  {entry.requestCookies.length > 0 ? (
                                    entry.requestCookies.map((c, i) => (
                                      <div key={i} className="flex gap-2 border-b border-slate-100 py-0.5 last:border-0 dark:border-slate-800/60">
                                        <span className="shrink-0 font-semibold text-emerald-700 dark:text-emerald-300">
                                          <HighlightText text={c.name} query={search} />=
                                        </span>
                                        <span className="break-all text-slate-700 dark:text-slate-300">
                                          <HighlightText text={c.value} query={search} />
                                        </span>
                                      </div>
                                    ))
                                  ) : (
                                    <span className="text-slate-400">无 Cookie</span>
                                  )}
                                </div>
                              </div>
                            </div>
                          )}

                          {detailTab === 'req-body' && (
                            <pre className="font-mono max-h-60 overflow-auto rounded-xl border border-slate-200/80 bg-white p-3 text-[11px] whitespace-pre-wrap break-all text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
                              {entry.requestBodyText ? (
                                <HighlightText text={prettyIfJson(entry.requestBodyText)} query={search} />
                              ) : (
                                '(无请求体)'
                              )}
                            </pre>
                          )}

                          {detailTab === 'resp-headers' && (
                            <div className="grid gap-3 lg:grid-cols-2">
                              <div className="max-h-56 overflow-auto rounded-xl border border-slate-200/80 bg-white p-2.5 font-mono text-[11px] dark:border-slate-800 dark:bg-slate-900">
                                <div className="mb-1 font-sans text-[10px] font-bold text-slate-400 uppercase">
                                  Response Headers ({entry.responseHeaders.length})
                                </div>
                                {entry.responseHeaders.length > 0 ? (
                                  entry.responseHeaders.map((h, i) => (
                                    <div key={i} className="flex gap-2 border-b border-slate-100 py-1 last:border-0 dark:border-slate-800/60">
                                      <span className="shrink-0 font-semibold text-indigo-600 dark:text-indigo-400">
                                        <HighlightText text={h.name} query={search} />:
                                      </span>
                                      <span className="break-all text-slate-700 dark:text-slate-300">
                                        <HighlightText text={h.value} query={search} />
                                      </span>
                                    </div>
                                  ))
                                ) : (
                                  <span className="text-slate-400">无响应头</span>
                                )}
                              </div>
                              <div className="max-h-56 overflow-auto rounded-xl border border-slate-200/80 bg-white p-2.5 font-mono text-[11px] dark:border-slate-800 dark:bg-slate-900">
                                <div className="mb-1 font-sans text-[10px] font-bold text-slate-400 uppercase">
                                  Set-Cookie / Response Cookies ({entry.responseCookies.length})
                                </div>
                                {entry.responseCookies.length > 0 ? (
                                  entry.responseCookies.map((c, i) => (
                                    <div key={i} className="border-b border-slate-100 py-1 last:border-0 dark:border-slate-800/60">
                                      <div className="flex gap-2">
                                        <span className="shrink-0 font-semibold text-emerald-700 dark:text-emerald-300">
                                          <HighlightText text={c.name} query={search} />=
                                        </span>
                                        <span className="break-all text-slate-700 dark:text-slate-300">
                                          <HighlightText text={c.value} query={search} />
                                        </span>
                                      </div>
                                      {c.raw && (
                                        <div className="mt-0.5 break-all text-[10px] text-slate-400">
                                          <HighlightText text={c.raw} query={search} />
                                        </div>
                                      )}
                                    </div>
                                  ))
                                ) : (
                                  <span className="text-slate-400">无 Set-Cookie</span>
                                )}
                              </div>
                            </div>
                          )}

                          {detailTab === 'resp-body' && (
                            <pre className="font-mono max-h-64 overflow-auto rounded-xl border border-slate-200/80 bg-white p-3 text-[11px] whitespace-pre-wrap break-all text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
                              {entry.responseBodyText ? (
                                <>
                                  <HighlightText
                                    text={prettyIfJson(entry.responseBodyText.slice(0, 12000))}
                                    query={search}
                                  />
                                  {entry.responseBodyText.length > 12000 ? '\n…(已截断)' : ''}
                                </>
                              ) : (
                                '(无响应体)'
                              )}
                            </pre>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
