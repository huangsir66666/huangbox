import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Braces,
  AlertCircle,
  Copy,
  Download,
  Trash2,
  ArrowDownUp,
  Minimize2,
  Maximize2,
  Search,
  TreePine,
  Code2,
  FileCode2,
  Compass,
  Quote,
  Sparkles,
} from 'lucide-react';
import type { ToolComponentProps } from '../../types/tool';
import {
  DEFAULT_JSON_SAMPLE,
  computeJsonStats,
  formatJsonOutput,
  jsonToPythonLiteral,
  jsonToTypeScript,
  jsonToYaml,
  querySimplePath,
  smartParseJson,
} from '../../utils/jsonEngine';
import { JsonTreeView } from '../../components/JsonTreeView';
import { JsonCodeEditor, type JsonCodeEditorHandle } from '../../components/JsonCodeEditor';
import { useLocalStorageState } from '../../hooks/useLocalStorageState';

type OutputView = 'formatted' | 'tree' | 'query' | 'typescript' | 'python' | 'yaml';

export function JsonFormatterTool({
  handoff,
  onConsumeHandoff,
  onNotify,
}: ToolComponentProps) {
  const [input, setInput] = useLocalStorageState<string>('huangbox:json:input', DEFAULT_JSON_SAMPLE);
  const [indent, setIndent] = useLocalStorageState<2 | 4 | '\t'>('huangbox:json:indent', 2);
  const [sortKeys, setSortKeys] = useLocalStorageState<boolean>('huangbox:json:sortKeys', false);
  const [minified, setMinified] = useLocalStorageState<boolean>('huangbox:json:minified', false);
  const [view, setView] = useLocalStorageState<OutputView>('huangbox:json:view', 'formatted');
  const [treeSearch, setTreeSearch] = useState('');
  const [pathQuery, setPathQuery] = useLocalStorageState<string>('huangbox:json:pathQuery', '$');
  const editorRef = useRef<JsonCodeEditorHandle>(null);

  useEffect(() => {
    if (handoff?.content) {
      setInput(handoff.content);
      setView('formatted');
      onConsumeHandoff?.();
    }
  }, [handoff, onConsumeHandoff]);

  const parsed = useMemo(() => smartParseJson(input), [input]);

  const stats = useMemo(() => {
    if (!parsed.ok) return null;
    return computeJsonStats(parsed.value);
  }, [parsed]);

  const outputText = useMemo(() => {
    if (!parsed.ok) return '';
    if (view === 'typescript') return jsonToTypeScript(parsed.value, 'RootData');
    if (view === 'python') return jsonToPythonLiteral(parsed.value);
    if (view === 'yaml') return jsonToYaml(parsed.value);
    if (minified) {
      return JSON.stringify(sortKeys ? JSON.parse(formatJsonOutput(parsed.value, 2, true)) : parsed.value);
    }
    return formatJsonOutput(parsed.value, indent, sortKeys);
  }, [parsed, view, indent, sortKeys, minified]);

  const pathResult = useMemo(() => {
    if (!parsed.ok) return null;
    return querySimplePath(parsed.value, pathQuery);
  }, [parsed, pathQuery]);

  const handleCopy = async (text: string, label = '已复制') => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      onNotify(label, 'success');
    } catch {
      onNotify('复制失败', 'error');
    }
  };

  const handleEscapeCopy = () => {
    if (!parsed.ok) return;
    const escaped = JSON.stringify(JSON.stringify(parsed.value));
    void handleCopy(escaped, '已复制转义字符串');
  };

  const handleDownload = () => {
    if (!outputText) return;
    const ext =
      view === 'typescript' ? 'ts' : view === 'python' ? 'py' : view === 'yaml' ? 'yaml' : 'json';
    const blob = new Blob([outputText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `output.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex h-full flex-col gap-3.5 p-5">
      {/* Minimal Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-sm">
            <Braces className="h-4 w-4" />
          </div>
          <h1 className="text-base font-bold text-slate-900 dark:text-white">JSON 格式化</h1>
        </div>

        {stats && (
          <div className="hidden items-center gap-2 font-mono text-xs text-slate-400 sm:flex">
            <span>{stats.rootType}</span>
            <span>·</span>
            <span>{stats.keys} 键</span>
            <span>·</span>
            <span>{(stats.bytes / 1024).toFixed(2)} KB</span>
          </div>
        )}
      </div>

      {/* Split Workspace */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Left: Code Editor with Red Error Highlighting */}
        <div
          className={`flex min-h-[440px] flex-col overflow-hidden rounded-2xl border bg-white shadow-xs transition dark:bg-slate-900/90 ${
            parsed.errors.length > 0
              ? 'border-rose-300/90 dark:border-rose-500/40'
              : 'border-slate-200/90 dark:border-slate-800'
          }`}
        >
          <div className="flex items-center justify-between border-b border-slate-100 px-3.5 py-2 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">输入</span>
              {parsed.errors.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded-md bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-600 dark:bg-rose-500/15 dark:text-rose-400">
                  <AlertCircle className="h-3 w-3" />
                  {parsed.errors.length} 处错误
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setInput(DEFAULT_JSON_SAMPLE);
                  setMinified(false);
                }}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800"
              >
                <Sparkles className="h-3.5 w-3.5" />
                示例
              </button>
              <button
                type="button"
                onClick={handleEscapeCopy}
                disabled={!parsed.ok}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-slate-800"
                title="复制转义字符串"
              >
                <Quote className="h-3.5 w-3.5" />
                转义
              </button>
              <button
                type="button"
                onClick={() => setInput('')}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-slate-500 transition hover:bg-rose-50 hover:text-rose-600 dark:text-slate-400 dark:hover:bg-rose-500/10"
              >
                <Trash2 className="h-3.5 w-3.5" />
                清空
              </button>
            </div>
          </div>

          <JsonCodeEditor
            ref={editorRef}
            value={input}
            onChange={setInput}
            errors={parsed.errors}
            placeholder="粘贴 JSON 内容..."
          />
        </div>

        {/* Right: Output or Clickable Error Diagnostics */}
        <div className="flex min-h-[440px] flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900/90">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-2 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  { id: 'formatted', label: '格式化', icon: Code2 },
                  { id: 'tree', label: '树形', icon: TreePine },
                  { id: 'query', label: '查询', icon: Compass },
                  { id: 'typescript', label: 'TS', icon: FileCode2 },
                  { id: 'python', label: 'Python', icon: FileCode2 },
                  { id: 'yaml', label: 'YAML', icon: FileCode2 },
                ] as Array<{ id: OutputView; label: string; icon: typeof Code2 }>
              ).map((tab) => {
                const Icon = tab.icon;
                const active = view === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setView(tab.id)}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                      active
                        ? 'bg-indigo-600 text-white shadow-2xs'
                        : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1">
              {view === 'formatted' && (
                <>
                  <select
                    value={String(indent)}
                    onChange={(e) => {
                      const v = e.target.value;
                      setIndent(v === '\t' ? '\t' : (Number(v) as 2 | 4));
                      setMinified(false);
                    }}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-600 outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  >
                    <option value="2">2 空格</option>
                    <option value="4">4 空格</option>
                    <option value={'\t'}>Tab</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => setSortKeys((s) => !s)}
                    className={`rounded-lg p-1.5 text-xs transition ${
                      sortKeys
                        ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300'
                        : 'text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
                    }`}
                    title="键名排序"
                  >
                    <ArrowDownUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setMinified((m) => !m)}
                    className={`rounded-lg p-1.5 text-xs transition ${
                      minified
                        ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300'
                        : 'text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
                    }`}
                    title={minified ? '展开' : '压缩'}
                  >
                    {minified ? <Maximize2 className="h-3.5 w-3.5" /> : <Minimize2 className="h-3.5 w-3.5" />}
                  </button>
                </>
              )}

              <button
                type="button"
                disabled={!parsed.ok}
                onClick={() => handleCopy(outputText)}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-indigo-600 hover:text-white disabled:opacity-40 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-indigo-600"
              >
                <Copy className="h-3.5 w-3.5" />
                复制
              </button>
              <button
                type="button"
                disabled={!parsed.ok}
                onClick={handleDownload}
                className="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-slate-800"
                title="下载"
              >
                <Download className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-auto p-4">
            {!input.trim() ? (
              <div className="flex h-full items-center justify-center text-xs text-slate-400">
                在左侧输入 JSON
              </div>
            ) : !parsed.ok ? (
              <div className="space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-rose-600 dark:text-rose-400">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>解析失败，点击下方错误定位到左侧红标处：</span>
                </div>
                <div className="space-y-2">
                  {parsed.errors.map((err, idx) => (
                    <button
                      key={`${err.start}-${err.end}-${idx}`}
                      type="button"
                      onClick={() => editorRef.current?.focusRange(err.start, err.end)}
                      className="flex w-full items-start justify-between gap-3 rounded-xl border border-rose-200/80 bg-rose-50/70 px-3.5 py-2.5 text-left transition hover:border-rose-300 hover:bg-rose-100/70 dark:border-rose-500/30 dark:bg-rose-500/10 dark:hover:bg-rose-500/15"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-rose-500/15 px-1.5 py-0.5 font-mono text-[11px] font-bold text-rose-700 dark:text-rose-300">
                            第 {err.line} 行 : 第 {err.column} 列
                          </span>
                          <code className="truncate rounded bg-white/80 px-1.5 py-0.5 font-mono text-xs font-semibold text-rose-600 dark:bg-slate-900/70 dark:text-rose-300">
                            {err.token}
                          </code>
                        </div>
                        <p className="text-xs text-rose-800 dark:text-rose-200">{err.message}</p>
                      </div>
                      <span className="shrink-0 text-[11px] font-medium text-rose-500">定位 →</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : view === 'tree' ? (
              <div className="space-y-3">
                <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 dark:border-slate-700 dark:bg-slate-800/70">
                  <Search className="h-3.5 w-3.5 text-slate-400" />
                  <input
                    value={treeSearch}
                    onChange={(e) => setTreeSearch(e.target.value)}
                    placeholder="搜索 Key / Value..."
                    className="w-full bg-transparent text-xs outline-none placeholder:text-slate-400"
                  />
                </div>
                <JsonTreeView
                  data={sortKeys ? JSON.parse(formatJsonOutput(parsed.value, 2, true)) : parsed.value}
                  searchQuery={treeSearch}
                  onCopyPath={(path) => handleCopy(path, `已复制 ${path}`)}
                />
              </div>
            ) : view === 'query' ? (
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <input
                    value={pathQuery}
                    onChange={(e) => setPathQuery(e.target.value)}
                    placeholder="$.tags[0]"
                    className="font-mono flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none focus:border-indigo-400 dark:border-slate-700 dark:bg-slate-800"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      pathResult?.found &&
                      handleCopy(JSON.stringify(pathResult.result, null, 2))
                    }
                    className="rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    复制
                  </button>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                  {pathResult?.found ? (
                    <pre className="font-mono overflow-auto text-[13px] leading-6 text-slate-800 dark:text-slate-100">
                      {JSON.stringify(pathResult.result, null, 2)}
                    </pre>
                  ) : (
                    <p className="text-xs text-rose-500">未匹配到节点</p>
                  )}
                </div>
              </div>
            ) : (
              <pre className="font-mono whitespace-pre text-[13px] leading-6 text-slate-800 dark:text-slate-100">
                {outputText}
              </pre>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
