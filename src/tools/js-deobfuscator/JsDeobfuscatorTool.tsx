import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Wand2,
  Upload,
  Sparkles,
  Trash2,
  Copy,
  Download,
  Play,
  AlertCircle,
  KeyRound,
  ShieldAlert,
  Loader2,
  RotateCcw,
  Crosshair,
  X,
  CheckCircle2,
  AlertTriangle,
  Puzzle,
  FoldVertical,
} from 'lucide-react';
import type { ToolComponentProps } from '../../types/tool';
import {
  DEFAULT_DEOBFUSCATE_OPTIONS,
  DEMO_OBFUSCATED_JS,
  deobfuscateJavaScript,
  type CryptoHint,
  type DeobfuscateOptions,
  type DeobfuscateResult,
} from '../../utils/jsDeobfuscator';
import { BUILTIN_AST_PLUGINS, type AstPlugin } from '../../utils/jsDeobPlugins';
import { JsCodeBlock } from '../../components/JsCodeBlock';
import { AstPluginManagerModal } from './AstPluginManagerModal';
import { useLocalStorageState } from '../../hooks/useLocalStorageState';

const AUTO_RUN_LIMIT = 150_000;

interface OptionItem {
  key: Exclude<keyof DeobfuscateOptions, 'targetDecoders' | 'plugins'>;
  label: string;
  title: string;
}

const OPTION_ITEMS: OptionItem[] = [
  { key: 'decodeLiterals', label: '字面量解码', title: '还原 \\xNN / \\uNNNN / 0xNN 与静态模板字符串' },
  { key: 'restoreStringArray', label: '字符串数组', title: '还原 OB / SoJSON 字符串数组、位移 IIFE 与解码函数' },
  { key: 'foldConstants', label: '常量折叠', title: '折叠静态运算、!![] / !0 与 atob / fromCharCode' },
  { key: 'inlineProxyObjects', label: '代理对象', title: '内联花指令代理对象与包装调用函数' },
  { key: 'unflattenControlFlow', label: '控制流还原', title: '还原 while-switch 状态机平坦化控制流' },
  { key: 'removeDeadCode', label: '死代码清理', title: '清理恒真/恒假分支与空语句' },
  { key: 'bracketToDot', label: '属性简化', title: "obj['prop'] 转为 obj.prop" },
  { key: 'splitSequenceExpr', label: '逗号拆分', title: '将压缩逗号表达式拆分为独立语句' },
  { key: 'renameHexVars', label: '重命名 _0x', title: '将 _0x 十六进制标识符重命名为 fn_N / v_N / arg_N' },
];

const HINT_STYLE: Record<CryptoHint['category'], string> = {
  crypto:
    'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20',
  sign:
    'border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300 dark:hover:bg-amber-500/20',
  auth:
    'border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-300 dark:hover:bg-sky-500/20',
  'anti-debug':
    'border-purple-200 bg-purple-50 text-purple-700 hover:bg-purple-100 dark:border-purple-500/30 dark:bg-purple-500/10 dark:text-purple-300 dark:hover:bg-purple-500/20',
};

export function JsDeobfuscatorTool({ handoff, onConsumeHandoff, onNotify }: ToolComponentProps) {
  const [input, setInput] = useLocalStorageState<string>('huangbox:jsDeob:input', '');
  const [targetDecoders, setTargetDecoders] = useLocalStorageState<string>('huangbox:jsDeob:targetDecoders', '');
  const [foldLongStrings, setFoldLongStrings] = useLocalStorageState<boolean>('huangbox:jsDeob:foldLongStrings', true);
  const [savedPlugins, setSavedPlugins] = useLocalStorageState<AstPlugin[]>(
    'huangbox:jsDeob:plugins',
    BUILTIN_AST_PLUGINS
  );
  const [rawOptions, setRawOptions] = useLocalStorageState<DeobfuscateOptions>(
    'huangbox:jsDeob:options',
    DEFAULT_DEOBFUSCATE_OPTIONS
  );
  const [pluginModalOpen, setPluginModalOpen] = useState(false);

  // Merge built-in plugins cleanly so newly shipped built-ins appear automatically without losing user toggles/customs
  const plugins = useMemo<AstPlugin[]>(() => {
    const savedById = new Map((savedPlugins ?? []).map((p) => [p.id, p]));
    const mergedBuiltins = BUILTIN_AST_PLUGINS.map((b) => {
      const existing = savedById.get(b.id);
      if (!existing) return b;
      return existing.customized
        ? { ...b, ...existing, builtin: true }
        : { ...b, enabled: existing.enabled, builtin: true };
    });
    const customOnes = (savedPlugins ?? []).filter((p) => !p.builtin && !BUILTIN_AST_PLUGINS.some((b) => b.id === p.id));
    return [...mergedBuiltins, ...customOnes];
  }, [savedPlugins]);

  // Merge with defaults in case saved localStorage predates newer option keys
  const options = useMemo<DeobfuscateOptions>(
    () => ({ ...DEFAULT_DEOBFUSCATE_OPTIONS, ...rawOptions, targetDecoders, plugins }),
    [rawOptions, targetDecoders, plugins]
  );

  const [result, setResult] = useState<DeobfuscateResult | null>(null);
  const [running, setRunning] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [flashLine, setFlashLine] = useState<number | null>(null);
  const [flashNonce, setFlashNonce] = useState(0);
  const [staleManual, setStaleManual] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (handoff?.content) {
      setInput(handoff.content);
      onConsumeHandoff?.();
    }
  }, [handoff, onConsumeHandoff, setInput]);

  const runDeobfuscate = useCallback((code: string, opts: DeobfuscateOptions) => {
    if (!code.trim()) {
      setResult(null);
      setStaleManual(false);
      setRunning(false);
      return;
    }
    setRunning(true);
    setStaleManual(false);
    // Defer one frame so loading indicator paints for large bundles
    window.setTimeout(() => {
      const res = deobfuscateJavaScript(code, opts);
      setResult(res);
      setRunning(false);
    }, 0);
  }, []);

  const isLargeInput = input.length > AUTO_RUN_LIMIT;

  useEffect(() => {
    if (!input.trim()) {
      setResult(null);
      setStaleManual(false);
      setRunning(false);
      return;
    }
    if (input.length > AUTO_RUN_LIMIT) {
      setStaleManual(true);
      return;
    }
    const timer = window.setTimeout(() => {
      const res = deobfuscateJavaScript(input, options);
      setResult(res);
      setStaleManual(false);
      setRunning(false);
    }, 160);
    return () => window.clearTimeout(timer);
  }, [input, options]);

  const toggleOption = (key: Exclude<keyof DeobfuscateOptions, 'targetDecoders' | 'plugins'>) => {
    setRawOptions((prev) => ({
      ...DEFAULT_DEOBFUSCATE_OPTIONS,
      ...prev,
      [key]: !(prev?.[key] ?? DEFAULT_DEOBFUSCATE_OPTIONS[key]),
    }));
  };

  const togglePlugin = (id: string) => {
    setSavedPlugins(plugins.map((p) => (p.id === id ? { ...p, enabled: !p.enabled } : p)));
  };

  const resetOptions = () => {
    setRawOptions(DEFAULT_DEOBFUSCATE_OPTIONS);
    setTargetDecoders('');
    setSavedPlugins(plugins.map((p) => ({ ...p, enabled: false })));
  };

  const activeTargetSet = useMemo(() => {
    return new Set(
      targetDecoders
        .split(/[\s,，;；]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    );
  }, [targetDecoders]);

  const handleAddCandidateDecoder = (name: string) => {
    if (activeTargetSet.has(name)) return;
    const next = targetDecoders.trim() ? `${targetDecoders.trim()}, ${name}` : name;
    setTargetDecoders(next);
    if (isLargeInput) {
      runDeobfuscate(input, { ...options, targetDecoders: next });
    }
  };

  const handleAddAllDefinedCandidates = () => {
    const toAdd = suggestedCandidates.filter((c) => c.hasDef && c.calls >= 4).map((c) => c.name);
    if (toAdd.length === 0) return;
    const next = targetDecoders.trim()
      ? `${targetDecoders.trim()}, ${toAdd.join(', ')}`
      : toAdd.join(', ');
    setTargetDecoders(next);
    if (isLargeInput) {
      runDeobfuscate(input, { ...options, targetDecoders: next });
    }
  };

  const suggestedCandidates = useMemo(() => {
    if (!result?.ok || !result.decoderCandidates.length) return [];
    return result.decoderCandidates.filter((c) => !activeTargetSet.has(c.name));
  }, [result, activeTargetSet]);

  const handleLoadFile = (file: File) => {
    if (file.size > 5 * 1024 * 1024) {
      onNotify('文件超过 5MB，建议先截取目标函数片段', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      setInput(text);
      setFlashLine(null);
      onNotify(`已载入 ${file.name}`, 'success');
    };
    reader.onerror = () => onNotify('文件读取失败', 'error');
    reader.readAsText(file, 'utf-8');
  };

  const handleCopy = async () => {
    if (!result?.ok || !result.code) return;
    try {
      await navigator.clipboard.writeText(result.code);
      onNotify('已复制解混淆代码', 'success');
    } catch {
      onNotify('复制失败', 'error');
    }
  };

  const handleDownload = () => {
    if (!result?.ok || !result.code) return;
    const blob = new Blob([result.code], { type: 'application/javascript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'deobfuscated.js';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleJumpToHint = (line: number) => {
    setFlashLine(line);
    setFlashNonce((n) => n + 1);
  };

  const inputMeta = useMemo(() => {
    if (!input) return { lines: 0, chars: 0 };
    return {
      lines: input.split('\n').length,
      chars: input.length,
    };
  }, [input]);

  const outputLineCount = useMemo(() => {
    if (!result?.ok || !result.code) return 0;
    return result.code.split('\n').length;
  }, [result]);

  const statBadges = useMemo(() => {
    if (!result?.ok) return [];
    const s = result.stats;
    const items: Array<{ label: string; value: number }> = [
      { label: '数组还原', value: s.stringArrayCalls },
      { label: '字面量', value: s.decodedLiterals },
      { label: '常量折叠', value: s.foldedConstants },
      { label: '代理内联', value: s.inlinedProxies },
      { label: '控制流', value: s.unflattenedFlows },
      { label: '死代码', value: s.removedDeadBranches },
      { label: '属性简化', value: s.bracketToDot },
      { label: '逗号拆分', value: s.splitSequences },
      { label: '重命名', value: s.renamedVars },
    ];
    return items.filter((item) => item.value > 0);
  }, [result]);

  return (
    <div className="flex h-full flex-col gap-3 p-5">
      {/* Minimal Header */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-fuchsia-500 to-indigo-600 text-white shadow-sm">
            <Wand2 className="h-4 w-4" />
          </div>
          <h1 className="text-base font-bold text-slate-900 dark:text-white">JS 解混淆</h1>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".js,.mjs,.cjs,.ts,.txt"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleLoadFile(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => setPluginModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-fuchsia-200 bg-fuchsia-50/80 px-2.5 py-1.5 text-xs font-medium text-fuchsia-700 transition hover:bg-fuchsia-100 dark:border-fuchsia-500/30 dark:bg-fuchsia-500/10 dark:text-fuchsia-300 dark:hover:bg-fuchsia-500/20"
          >
            <Puzzle className="h-3.5 w-3.5" />
            AST 插件
            {plugins.filter((p) => p.enabled).length > 0 && (
              <span className="rounded bg-fuchsia-600 px-1 text-[10px] text-white">
                {plugins.filter((p) => p.enabled).length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Upload className="h-3.5 w-3.5" />
            导入 .js
          </button>
          <button
            type="button"
            onClick={() => {
              setInput(DEMO_OBFUSCATED_JS);
              setFlashLine(null);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Sparkles className="h-3.5 w-3.5 text-fuchsia-500" />
            示例
          </button>
          <button
            type="button"
            onClick={() => {
              setInput('');
              setResult(null);
              setFlashLine(null);
            }}
            disabled={!input}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Trash2 className="h-3.5 w-3.5" />
            清空
          </button>
          {isLargeInput && (
            <button
              type="button"
              onClick={() => runDeobfuscate(input, options)}
              disabled={running}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-50"
            >
              {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
              执行解混淆
            </button>
          )}
        </div>
      </div>

      {/* Compact Pass Toggles + Targeted Decoder Bar */}
      <div className="flex flex-col gap-2 rounded-xl border border-slate-200/80 bg-white/80 px-3 py-2 dark:border-slate-800 dark:bg-slate-900/70">
        <div className="flex flex-wrap items-center gap-1.5">
          {OPTION_ITEMS.map((item) => {
            const active = options[item.key];
            return (
              <button
                key={item.key}
                type="button"
                title={item.title}
                onClick={() => toggleOption(item.key)}
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                  active
                    ? 'border-indigo-500/40 bg-indigo-50 text-indigo-700 dark:border-indigo-400/40 dark:bg-indigo-500/15 dark:text-indigo-300'
                    : 'border-slate-200 bg-transparent text-slate-500 hover:bg-slate-50 dark:border-slate-700/80 dark:text-slate-400 dark:hover:bg-slate-800/70'
                }`}
              >
                {item.label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={resetOptions}
            title="恢复默认规则"
            className="ml-auto inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-300"
          >
            <RotateCcw className="h-3 w-3" />
            默认
          </button>
        </div>

        {/* Targeted Decoder Function Row */}
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2 dark:border-slate-800/80">
          <div className="relative flex items-center">
            <Crosshair className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-fuchsia-500" />
            <input
              type="text"
              value={targetDecoders}
              onChange={(e) => setTargetDecoders(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && isLargeInput) {
                  runDeobfuscate(input, options);
                }
              }}
              spellCheck={false}
              placeholder="指定解码函数，如 apw（多个逗号分隔）"
              className="w-64 rounded-lg border border-slate-200 bg-slate-50/70 py-1 pr-7 pl-8 font-mono text-xs text-slate-800 outline-none transition focus:border-indigo-400 focus:bg-white dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100 dark:focus:border-indigo-500"
            />
            {targetDecoders && (
              <button
                type="button"
                onClick={() => setTargetDecoders('')}
                title="清空指定函数"
                className="absolute right-1.5 rounded p-0.5 text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          {/* Per-target status feedback */}
          {result?.ok &&
            result.decoderFeedback.map((fb) => (
              <span
                key={fb.name}
                title={fb.detail || `${fb.name} 已替换 ${fb.replaced} 处调用`}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium ${
                  fb.status === 'ok'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300'
                    : 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300'
                }`}
              >
                {fb.status === 'ok' ? (
                  <CheckCircle2 className="h-3 w-3 shrink-0" />
                ) : (
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                )}
                {fb.name}
                {fb.status === 'ok'
                  ? ` 替换 ${fb.replaced}`
                  : fb.status === 'not-found'
                    ? ' 未找到定义'
                    : fb.status === 'sandbox-error'
                      ? ` 失败: ${(fb.detail || '').slice(0, 32)}`
                      : ' 无匹配调用'}
              </span>
            ))}

          {/* One-click high-frequency static-call candidates */}
          {suggestedCandidates.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-[11px] text-slate-400">疑似解码函数:</span>
              {suggestedCandidates.slice(0, 6).map((c) => (
                <button
                  key={c.name}
                  type="button"
                  onClick={() => handleAddCandidateDecoder(c.name)}
                  title={
                    c.hasDef
                      ? `点击加入指定解码函数（检测到 ${c.calls} 处静态参数调用）`
                      : `检测到 ${c.calls} 处静态调用，但当前片段未包含其定义`
                  }
                  className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[11px] transition ${
                    c.hasDef
                      ? 'border-fuchsia-200 bg-fuchsia-50 text-fuchsia-700 hover:bg-fuchsia-100 dark:border-fuchsia-500/30 dark:bg-fuchsia-500/10 dark:text-fuchsia-300 dark:hover:bg-fuchsia-500/20'
                      : 'border-slate-200 bg-slate-50 text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-400'
                  }`}
                >
                  {c.name}
                  <span className="opacity-70">({c.calls})</span>
                </button>
              ))}
              {suggestedCandidates.filter((c) => c.hasDef && c.calls >= 4).length >= 2 && (
                <button
                  type="button"
                  onClick={handleAddAllDefinedCandidates}
                  className="rounded-md bg-fuchsia-600 px-2 py-0.5 text-[11px] font-medium text-white transition hover:bg-fuchsia-700"
                >
                  全部解码
                </button>
              )}
            </div>
          )}
        </div>

        {/* AST Plugins Quick Strip */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2 dark:border-slate-800/80">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
            <Puzzle className="h-3 w-3 text-fuchsia-500" />
            插件
          </span>
          {plugins.map((p) => (
            <button
              key={p.id}
              type="button"
              title={p.description}
              onClick={() => togglePlugin(p.id)}
              className={`rounded-lg border px-2 py-0.5 text-[11px] font-medium transition ${
                p.enabled
                  ? 'border-fuchsia-500/40 bg-fuchsia-50 text-fuchsia-700 dark:border-fuchsia-400/40 dark:bg-fuchsia-500/15 dark:text-fuchsia-300'
                  : 'border-slate-200 bg-transparent text-slate-500 hover:bg-slate-50 dark:border-slate-700/80 dark:text-slate-400 dark:hover:bg-slate-800/70'
              }`}
            >
              {p.name}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setPluginModalOpen(true)}
            className="rounded-lg border border-dashed border-slate-300 px-2 py-0.5 text-[11px] text-slate-500 transition hover:border-fuchsia-400 hover:text-fuchsia-600 dark:border-slate-700 dark:text-slate-400 dark:hover:border-fuchsia-500 dark:hover:text-fuchsia-300"
          >
            + 自定义 / 编辑
          </button>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3.5 lg:grid-cols-2">
        {/* Left: Input Pane */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const file = e.dataTransfer.files?.[0];
            if (file) handleLoadFile(file);
          }}
          className={`flex min-h-0 flex-col overflow-hidden rounded-2xl border bg-white shadow-sm transition dark:bg-slate-900 ${
            dragging
              ? 'border-indigo-500 ring-2 ring-indigo-500/20'
              : 'border-slate-200/90 dark:border-slate-800'
          }`}
        >
          <div className="flex items-center justify-between border-b border-slate-100 px-3.5 py-2 dark:border-slate-800">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">混淆源码</span>
            <div className="flex items-center gap-2 text-[11px] text-slate-400">
              {inputMeta.chars > 0 && (
                <span>
                  {inputMeta.lines} 行 · {(inputMeta.chars / 1024).toFixed(1)} KB
                </span>
              )}
              {isLargeInput && staleManual && (
                <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-medium text-amber-600 dark:text-amber-300">
                  大文件请点右上角执行
                </span>
              )}
            </div>
          </div>

          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            spellCheck={false}
            placeholder="粘贴混淆后的 JS 代码，或拖拽 .js 文件到此处..."
            className="code-scrollbar min-h-0 flex-1 resize-none bg-transparent p-3.5 font-mono text-[13px] leading-6 text-slate-800 outline-none placeholder:text-slate-400 dark:text-slate-100 dark:placeholder:text-slate-600"
          />
        </div>

        {/* Right: Deobfuscated Output Pane */}
        <div className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          {/* Output Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3.5 py-2 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">还原结果</span>
              {running && <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-500" />}
              {!running && result?.ok && result.code && (
                <span className="text-[11px] text-slate-400">
                  {outputLineCount} 行 · {result.stats.rounds} 轮 · {result.stats.elapsedMs}ms
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFoldLongStrings((v) => !v)}
                title="视觉折叠超过 400 字符的超长字符串（如内嵌 WASM/Base64），不影响复制和下载"
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium transition ${
                  foldLongStrings
                    ? 'border-emerald-500/40 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300'
                    : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400'
                }`}
              >
                <FoldVertical className="h-3.5 w-3.5" />
                折叠长串
              </button>
              <button
                type="button"
                onClick={() => void handleCopy()}
                disabled={!result?.ok || !result.code}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <Copy className="h-3.5 w-3.5" />
                复制
              </button>
              <button
                type="button"
                onClick={handleDownload}
                disabled={!result?.ok || !result.code}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <Download className="h-3.5 w-3.5" />
                下载
              </button>
            </div>
          </div>

          {/* Stats & Plugin Feedback Strip */}
          {result?.ok && (statBadges.length > 0 || result.pluginFeedback.length > 0) && (
            <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-100 bg-slate-50/70 px-3.5 py-1.5 dark:border-slate-800 dark:bg-slate-950/40">
              {statBadges.map((b) => (
                <span
                  key={b.label}
                  className="rounded-md bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300"
                >
                  {b.label} {b.value}
                </span>
              ))}
              {result.pluginFeedback.map((pf) => (
                <span
                  key={pf.id}
                  title={pf.ok ? `插件 ${pf.name} 执行成功，改动 ${pf.changes} 处` : pf.error}
                  className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                    pf.ok
                      ? 'bg-fuchsia-500/10 text-fuchsia-700 dark:text-fuchsia-300'
                      : 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {pf.name} {pf.ok ? (pf.changes > 0 ? `+${pf.changes}` : '0') : '报错'}
                </span>
              ))}
            </div>
          )}

          {/* Crypto / Sensitive Hints Strip */}
          {result?.ok && result.cryptoHints.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-100 bg-slate-50/40 px-3.5 py-1.5 dark:border-slate-800 dark:bg-slate-950/20">
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <KeyRound className="h-3 w-3 text-rose-500" />
                线索
              </span>
              {result.cryptoHints.slice(0, 18).map((hint, idx) => (
                <button
                  key={`${hint.keyword}-${hint.line}-${idx}`}
                  type="button"
                  title={hint.snippet}
                  onClick={() => handleJumpToHint(hint.line)}
                  className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-medium transition ${HINT_STYLE[hint.category]}`}
                >
                  {hint.category === 'anti-debug' && <ShieldAlert className="h-3 w-3" />}
                  {hint.keyword}
                  <span className="opacity-65">:L{hint.line}</span>
                </button>
              ))}
            </div>
          )}

          {/* Error Banner or Code View */}
          {result && !result.ok ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
              <AlertCircle className="h-7 w-7 text-rose-500" />
              <div className="max-w-md rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 font-mono text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
                {result.error}
              </div>
            </div>
          ) : (
            <div className="code-scrollbar min-h-0 flex-1 overflow-auto">
              <JsCodeBlock
                code={result?.code ?? ''}
                placeholder="在左侧粘贴混淆 JS 或点击右上角「示例」"
                flashLine={flashLine}
                flashNonce={flashNonce}
                foldLongStrings={foldLongStrings}
              />
            </div>
          )}
        </div>
      </div>

      <AstPluginManagerModal
        open={pluginModalOpen}
        plugins={plugins}
        onChange={setSavedPlugins}
        onClose={() => setPluginModalOpen(false)}
      />
    </div>
  );
}
