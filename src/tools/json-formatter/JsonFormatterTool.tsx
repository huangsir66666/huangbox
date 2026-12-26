import { useEffect, useMemo, useState } from 'react';
import {
  Braces,
  CheckCircle2,
  Sparkles,
  AlertTriangle,
  Copy,
  Download,
  Trash2,
  ArrowDownUp,
  Minimize2,
  Maximize2,
  Search,
  Wand2,
  TreePine,
  Code2,
  FileCode2,
  Compass,
  Quote,
} from 'lucide-react';
import type { ToolComponentProps } from '../../types/tool';
import {
  BROKEN_JSON_SAMPLES,
  computeJsonStats,
  formatJsonOutput,
  jsonToPythonLiteral,
  jsonToTypeScript,
  jsonToYaml,
  querySimplePath,
  smartParseJson,
} from '../../utils/jsonEngine';
import { JsonTreeView } from '../../components/JsonTreeView';

type OutputView = 'formatted' | 'tree' | 'query' | 'typescript' | 'python' | 'yaml';

export function JsonFormatterTool({
  handoff,
  onConsumeHandoff,
  onNotify,
}: ToolComponentProps) {
  const [input, setInput] = useState<string>(BROKEN_JSON_SAMPLES[0].content);
  const [indent, setIndent] = useState<2 | 4 | '\t'>(2);
  const [sortKeys, setSortKeys] = useState(false);
  const [minified, setMinified] = useState(false);
  const [view, setView] = useState<OutputView>('formatted');
  const [treeSearch, setTreeSearch] = useState('');
  const [pathQuery, setPathQuery] = useState('$');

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
    if (minified) return JSON.stringify(sortKeys ? JSON.parse(formatJsonOutput(parsed.value, 2, true)) : parsed.value);
    return formatJsonOutput(parsed.value, indent, sortKeys);
  }, [parsed, view, indent, sortKeys, minified]);

  const pathResult = useMemo(() => {
    if (!parsed.ok) return null;
    return querySimplePath(parsed.value, pathQuery);
  }, [parsed, pathQuery]);

  const handleCopy = async (text: string, label = '已复制到剪贴板') => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      onNotify(label, 'success');
    } catch {
      onNotify('复制失败，请手动选中复制', 'error');
    }
  };

  const handleApplyRepaired = () => {
    if (!parsed.ok) return;
    setInput(formatJsonOutput(parsed.value, indent, sortKeys));
    onNotify('已用修复后的标准 JSON 替换左侧内容', 'success');
  };

  const handleEscapeInput = () => {
    if (!parsed.ok) return;
    const compact = JSON.stringify(parsed.value);
    const escaped = JSON.stringify(compact);
    handleCopy(escaped, '已复制转义后的 JSON 字符串');
  };

  const handleDownload = () => {
    if (!outputText) return;
    const ext =
      view === 'typescript' ? 'ts' : view === 'python' ? 'py' : view === 'yaml' ? 'yaml' : 'json';
    const blob = new Blob([outputText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `huangbox-output.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify(`已下载 huangbox-output.${ext}`, 'success');
  };

  return (
    <div className="flex h-full flex-col gap-4 p-5">
      {/* Header & Presets */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-md shadow-indigo-500/20">
            <Braces className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold text-slate-900 dark:text-white">
                超级 JSON 格式化 & 智能修复
              </h1>
              <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
                容错增强引擎
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              自动修复单引号、注释、尾随逗号、Python 字典、双重转义、截断 JSON、NDJSON 与日志前缀
            </p>
          </div>
        </div>

        {/* Sample quick chips */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs font-medium text-slate-400">测试样例：</span>
          {BROKEN_JSON_SAMPLES.map((sample) => (
            <button
              key={sample.label}
              type="button"
              onClick={() => {
                setInput(sample.content);
                setMinified(false);
              }}
              title={sample.description}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300 dark:hover:border-indigo-500/50 dark:hover:text-indigo-300"
            >
              {sample.label}
            </button>
          ))}
        </div>
      </div>

      {/* Diagnostic Status Bar */}
      {input.trim() && (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-2.5 text-xs ${
            parsed.ok && parsed.strictValid && !parsed.repaired
              ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300'
              : parsed.ok && parsed.repaired
                ? 'border-amber-200 bg-amber-50/80 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200'
                : 'border-rose-200 bg-rose-50/80 text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2">
            {parsed.ok && !parsed.repaired && (
              <>
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                <span className="font-semibold">标准 JSON 校验通过</span>
              </>
            )}

            {parsed.ok && parsed.repaired && (
              <>
                <Sparkles className="h-4 w-4 shrink-0 text-amber-500" />
                <span className="font-semibold">已智能修复非标准内容：</span>
                <span className="opacity-90">{parsed.repairsApplied.join(' · ')}</span>
                {parsed.strictError?.line && (
                  <span className="rounded bg-black/5 px-1.5 py-0.5 font-mono text-[11px] dark:bg-white/10">
                    原报错位置: 行 {parsed.strictError.line}, 列 {parsed.strictError.column}
                  </span>
                )}
              </>
            )}

            {!parsed.ok && (
              <>
                <AlertTriangle className="h-4 w-4 shrink-0 text-rose-500" />
                <span className="font-semibold">无法解析为 JSON：</span>
                <span className="font-mono">{parsed.fatalError}</span>
                {parsed.strictError?.line && (
                  <span className="rounded bg-rose-500/15 px-1.5 py-0.5 font-mono">
                    行 {parsed.strictError.line}, 列 {parsed.strictError.column}
                  </span>
                )}
              </>
            )}
          </div>

          <div className="flex items-center gap-3">
            {stats && (
              <div className="hidden items-center gap-2 font-mono text-[11px] opacity-80 xl:flex">
                <span>{stats.rootType}</span>
                <span>·</span>
                <span>深度 {stats.maxDepth}</span>
                <span>·</span>
                <span>{stats.keys} 键</span>
                <span>·</span>
                <span>{(stats.bytes / 1024).toFixed(2)} KB</span>
              </div>
            )}
            {parsed.ok && parsed.repaired && (
              <button
                type="button"
                onClick={handleApplyRepaired}
                className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1 text-xs font-semibold text-white shadow-2xs transition hover:bg-amber-600"
              >
                <Wand2 className="h-3.5 w-3.5" />
                应用修复到输入
              </button>
            )}
          </div>
        </div>
      )}

      {/* Split Workspace */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Left: Input Editor */}
        <div className="flex min-h-[420px] flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900/90">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5 dark:border-slate-800">
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              原始输入（支持粘贴任意“半残/带注释/转义”JSON）
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleEscapeInput}
                disabled={!parsed.ok}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-slate-800"
                title="复制为转义字符串"
              >
                <Quote className="h-3.5 w-3.5" />
                转义复制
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

          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            spellCheck={false}
            placeholder='粘贴 JSON、Python 字典、带注释配置、残缺日志或双重转义字符串...'
            className="font-mono min-h-0 flex-1 resize-none bg-transparent p-4 text-[13px] leading-6 text-slate-800 outline-none placeholder:text-slate-400 dark:text-slate-100"
          />
        </div>

        {/* Right: Multi-Mode Output */}
        <div className="flex min-h-[420px] flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900/90">
          {/* Output Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-2 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  { id: 'formatted', label: '格式化', icon: Code2 },
                  { id: 'tree', label: '树形视图', icon: TreePine },
                  { id: 'query', label: '路径查询', icon: Compass },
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
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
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
                    title="按键名 A-Z 排序"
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
                    title={minified ? '展开格式化' : '压缩为一行'}
                  >
                    {minified ? <Maximize2 className="h-3.5 w-3.5" /> : <Minimize2 className="h-3.5 w-3.5" />}
                  </button>
                </>
              )}

              <button
                type="button"
                disabled={!parsed.ok}
                onClick={() => handleCopy(outputText)}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-indigo-600 hover:text-white disabled:opacity-40 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-indigo-600"
              >
                <Copy className="h-3.5 w-3.5" />
                复制
              </button>
              <button
                type="button"
                disabled={!parsed.ok}
                onClick={handleDownload}
                className="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-slate-800"
                title="下载文件"
              >
                <Download className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Output Body */}
          <div className="min-h-0 flex-1 overflow-auto p-4">
            {!parsed.ok ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-slate-400">
                <Braces className="h-10 w-10 opacity-30" />
                <p className="text-sm font-medium">等待可解析的 JSON 内容</p>
                <p className="max-w-xs text-xs">
                  你可以点击右上角的「测试样例」快速体验容错修复能力
                </p>
              </div>
            ) : view === 'tree' ? (
              <div className="space-y-3">
                <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 dark:border-slate-700 dark:bg-slate-800/70">
                  <Search className="h-3.5 w-3.5 text-slate-400" />
                  <input
                    value={treeSearch}
                    onChange={(e) => setTreeSearch(e.target.value)}
                    placeholder="高亮筛选 Key 或 Value..."
                    className="w-full bg-transparent text-xs outline-none placeholder:text-slate-400"
                  />
                </div>
                <JsonTreeView
                  data={sortKeys ? JSON.parse(formatJsonOutput(parsed.value, 2, true)) : parsed.value}
                  searchQuery={treeSearch}
                  onCopyPath={(path) => handleCopy(path, `已复制路径: ${path}`)}
                />
              </div>
            ) : view === 'query' ? (
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <input
                    value={pathQuery}
                    onChange={(e) => setPathQuery(e.target.value)}
                    placeholder="输入路径，例如 $.tags[0] 或 $.meta.version"
                    className="font-mono flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none focus:border-indigo-400 dark:border-slate-700 dark:bg-slate-800"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      pathResult?.found &&
                      handleCopy(JSON.stringify(pathResult.result, null, 2), '已复制查询结果')
                    }
                    className="rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    复制结果
                  </button>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                  {pathResult?.found ? (
                    <pre className="font-mono overflow-auto text-[13px] leading-6 text-slate-800 dark:text-slate-100">
                      {JSON.stringify(pathResult.result, null, 2)}
                    </pre>
                  ) : (
                    <p className="text-xs text-rose-500">未匹配到节点，请检查路径拼写（支持 $.a.b[0] 格式）</p>
                  )}
                </div>
              </div>
            ) : (
              <pre className="font-mono whitespace-pre-wrap break-words text-[13px] leading-6 text-slate-800 dark:text-slate-100">
                {outputText}
              </pre>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
