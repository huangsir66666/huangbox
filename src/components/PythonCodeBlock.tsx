import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

export interface PythonCodeBlockHandle {
  foldAllMethods: () => void;
  unfoldAll: () => void;
}

interface PythonCodeBlockProps {
  code: string;
  placeholder?: string;
  compact?: boolean;
  foldable?: boolean;
  enableInFileJump?: boolean;
  onCtrlClickVar?: (varName: string) => void;
  onExpandEllipsis?: () => void;
  knownSourceVars?: Record<string, number>;
  flashVarName?: string | null;
  flashNonce?: number;
  onJumpNotice?: (msg: string) => void;
}

const PY_KEYWORDS = new Set([
  'import',
  'from',
  'as',
  'def',
  'async',
  'await',
  'with',
  'return',
  'if',
  'else',
  'elif',
  'for',
  'in',
  'try',
  'except',
  'class',
  'pass',
  'and',
  'or',
  'not',
]);

const PY_LITERALS = new Set(['True', 'False', 'None']);
const PY_BUILTINS = new Set(['print', 'logger', 'open', 'dict', 'list', 'str', 'int', 'len', 'self']);

interface FoldRange {
  startLine: number;
  endLine: number;
  isMethod: boolean;
}

function getIndent(line: string): number {
  const m = line.match(/^(\s*)/);
  return m ? m[1].length : 0;
}

function computeFoldRanges(lines: string[]): Map<number, FoldRange> {
  const ranges = new Map<number, FoldRange>();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) continue;

    // 1. Python `def ...:` or `if __name__ == "__main__":` blocks
    const isMethod = /^(?:async\s+)?def\s+/.test(trimmed);
    const isBlockHead = isMethod || /^if\s+__name__\s*==/.test(trimmed);
    if (isBlockHead && trimmed.endsWith(':')) {
      const baseIndent = getIndent(line);
      let end = i;
      for (let j = i + 1; j < lines.length; j++) {
        const nextTrim = lines[j].trim();
        if (!nextTrim) continue;
        if (getIndent(lines[j]) > baseIndent) {
          end = j;
        } else {
          break;
        }
      }
      if (end > i) {
        ranges.set(i, { startLine: i, endLine: end, isMethod });
      }
      continue;
    }

    // 2. Multi-line dict/call blocks: `headers = {`, `self.session.cookies.update({`, `json_data = {`
    if (/(?:=\s*\{|\.update\(\{)\s*$/.test(trimmed)) {
      const baseIndent = getIndent(line);
      for (let j = i + 1; j < lines.length; j++) {
        const nextTrim = lines[j].trim();
        if (getIndent(lines[j]) === baseIndent && (nextTrim === '}' || nextTrim === '})')) {
          if (j > i + 1) {
            ranges.set(i, { startLine: i, endLine: j, isMethod: false });
          }
          break;
        }
      }
    }
  }

  return ranges;
}

interface SymbolIndex {
  varDefLine: Map<string, number>;
  varUsageLines: Map<string, number[]>;
  methodDefLine: Map<string, number>;
  methodCallLines: Map<string, number[]>;
}

function buildSymbolIndex(lines: string[]): SymbolIndex {
  const varDefLine = new Map<string, number>();
  const varUsageLines = new Map<string, number[]>();
  const methodDefLine = new Map<string, number>();
  const methodCallLines = new Map<string, number[]>();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Method definition: `    def req_xxx(self):`
    const mDef = line.match(/^\s*(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
    if (mDef) {
      methodDefLine.set(mDef[1], i);
    }

    // Attribute definition: `self.xxx = ...`
    const vDef = line.match(/^\s*self\.([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    const definedHere = vDef?.[1] && vDef[1] !== 'session' ? vDef[1] : null;
    if (definedHere && !varDefLine.has(definedHere)) {
      varDefLine.set(definedHere, i);
    }

    // Scan all `self.<ident>` references on this line
    const selfRegex = /\bself\.([A-Za-z_][A-Za-z0-9_]*)(\s*\()?/g;
    let m: RegExpExecArray | null;
    while ((m = selfRegex.exec(line)) !== null) {
      const name = m[1];
      const isCall = Boolean(m[2]);
      if (name === 'session') continue;

      if (isCall) {
        const arr = methodCallLines.get(name) || [];
        if (!arr.includes(i)) arr.push(i);
        methodCallLines.set(name, arr);
      } else if (definedHere !== name || m.index > line.indexOf('=')) {
        const arr = varUsageLines.get(name) || [];
        if (!arr.includes(i)) arr.push(i);
        varUsageLines.set(name, arr);
      }
    }
  }

  return { varDefLine, varUsageLines, methodDefLine, methodCallLines };
}

function getLineHighlightClass(line: string): string {
  if (line.includes('# TODO: 未找到来源')) {
    return 'bg-amber-500/18 border-l-2 border-amber-500 dark:bg-amber-500/22';
  }
  if (/^\s*self\.[a-zA-Z_][a-zA-Z0-9_]*\s*=\s*response\./.test(line)) {
    return 'bg-emerald-500/12 border-l-2 border-emerald-500/80 dark:bg-emerald-500/16';
  }
  if (/(?::\s*(?:f"[^"]*\{)?|\/\{)self\.(?!session\b)[a-zA-Z_]/.test(line)) {
    return 'bg-cyan-500/10 border-l-2 border-cyan-500/80 dark:bg-cyan-500/15';
  }
  return 'border-l-2 border-transparent';
}

export const PythonCodeBlock = forwardRef<PythonCodeBlockHandle, PythonCodeBlockProps>(
  function PythonCodeBlock(
    {
      code,
      placeholder,
      compact = false,
      foldable = false,
      enableInFileJump = false,
      onCtrlClickVar,
      onExpandEllipsis,
      knownSourceVars,
      flashVarName,
      flashNonce = 0,
      onJumpNotice,
    },
    ref
  ) {
    const lines = useMemo(() => (code ? code.split('\n') : []), [code]);
    const foldRanges = useMemo(() => (foldable ? computeFoldRanges(lines) : new Map<number, FoldRange>()), [foldable, lines]);
    const symbols = useMemo(
      () => (enableInFileJump ? buildSymbolIndex(lines) : null),
      [enableInFileJump, lines]
    );

    const [foldedStarts, setFoldedStarts] = useState<Set<number>>(new Set());
    const [inFileFlash, setInFileFlash] = useState<{ lineIdx: number; nonce: number } | null>(null);
    const usageCycleRef = useRef<Map<string, number>>(new Map());
    const rootRef = useRef<HTMLDivElement>(null);

    // Reset folds when code changes materially
    useEffect(() => {
      setFoldedStarts(new Set());
    }, [code]);

    useImperativeHandle(
      ref,
      () => ({
        foldAllMethods() {
          const next = new Set<number>();
          foldRanges.forEach((range, start) => {
            if (range.isMethod) next.add(start);
          });
          setFoldedStarts(next);
        },
        unfoldAll() {
          setFoldedStarts(new Set());
        },
      }),
      [foldRanges]
    );

    // Scroll to externally triggered flashVarName (from flowchart Ctrl+Click)
    useEffect(() => {
      if (!flashVarName || !flashNonce) return;
      const targetLine = rootRef.current?.querySelector(
        `[data-def-var="${flashVarName}"]`
      ) as HTMLElement | null;
      targetLine?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, [flashVarName, flashNonce]);

    // Scroll to in-file jumped line (inside Full Class view)
    useEffect(() => {
      if (!inFileFlash) return;
      const el = rootRef.current?.querySelector(
        `[data-line-idx="${inFileFlash.lineIdx}"]`
      ) as HTMLElement | null;
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, [inFileFlash]);

    const jumpToInFileLine = (targetLineIdx: number, label: string) => {
      // Unfold any fold range that currently hides targetLineIdx
      setFoldedStarts((prev) => {
        let changed = false;
        const next = new Set(prev);
        for (const start of prev) {
          const range = foldRanges.get(start);
          if (range && targetLineIdx > range.startLine && targetLineIdx <= range.endLine) {
            next.delete(start);
            changed = true;
          }
        }
        return changed ? next : prev;
      });

      setInFileFlash({ lineIdx: targetLineIdx, nonce: Date.now() });
      onJumpNotice?.(`第 ${targetLineIdx + 1} 行 · ${label}`);
    };

    const handleInFileSelfClick = (name: string, lineIdx: number, isMethodName = false) => {
      if (!symbols) return;

      if (isMethodName || symbols.methodDefLine.has(name)) {
        const defIdx = symbols.methodDefLine.get(name);
        const callList = symbols.methodCallLines.get(name) || [];
        if (defIdx === lineIdx && callList.length > 0) {
          const cursor = usageCycleRef.current.get(`m:${name}`) || 0;
          const target = callList[cursor % callList.length];
          usageCycleRef.current.set(`m:${name}`, cursor + 1);
          jumpToInFileLine(target, `调用 self.${name}()`);
        } else if (defIdx !== undefined && defIdx !== lineIdx) {
          jumpToInFileLine(defIdx, `定义 def ${name}`);
        }
        return;
      }

      const defIdx = symbols.varDefLine.get(name);
      const usages = symbols.varUsageLines.get(name) || [];

      if (defIdx === lineIdx) {
        // Clicked on definition -> jump to usage (cycling if multiple usages exist!)
        if (usages.length > 0) {
          const cursor = usageCycleRef.current.get(`v:${name}`) || 0;
          const target = usages[cursor % usages.length];
          usageCycleRef.current.set(`v:${name}`, cursor + 1);
          jumpToInFileLine(
            target,
            usages.length > 1
              ? `使用 self.${name} (${(cursor % usages.length) + 1}/${usages.length})`
              : `使用 self.${name}`
          );
        }
      } else if (defIdx !== undefined) {
        // Clicked on usage -> jump to definition!
        jumpToInFileLine(defIdx, `定义 self.${name}`);
      }
    };

    const hiddenLineSet = useMemo(() => {
      const hidden = new Set<number>();
      for (const start of foldedStarts) {
        const range = foldRanges.get(start);
        if (!range) continue;
        for (let k = range.startLine + 1; k <= range.endLine; k++) {
          hidden.add(k);
        }
      }
      return hidden;
    }, [foldedStarts, foldRanges]);

    const toggleFold = (startLine: number) => {
      setFoldedStarts((prev) => {
        const next = new Set(prev);
        if (next.has(startLine)) next.delete(startLine);
        else next.add(startLine);
        return next;
      });
    };

    const highlightLine = (line: string, lineIdx: number): ReactNode[] => {
      const nodes: ReactNode[] = [];
      const tokenRegex =
        /(#.*$)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(\bself\.([A-Za-z_][A-Za-z0-9_]*)\b)|(\.\.\.)|(\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_][A-Za-z0-9_]*\b)(?=\s*=[^=])|(\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

      let lastIndex = 0;
      let prevKeyword = '';
      let match: RegExpExecArray | null;
      let keyIdx = 0;

      const canJumpInFileVar = (v: string) =>
        Boolean(symbols && (symbols.varDefLine.has(v) || symbols.methodDefLine.has(v)));

      while ((match = tokenRegex.exec(line)) !== null) {
        if (match.index > lastIndex) {
          nodes.push(<span key={`p-${keyIdx++}`}>{line.slice(lastIndex, match.index)}</span>);
        }

        const [full, comment, str, selfFull, selfVar, ellipsis, num, kwarg, ident] = match;

        if (comment) {
          const commentClass = comment.includes('TODO: 未找到来源')
            ? 'font-medium text-amber-700 dark:text-amber-300'
            : 'italic text-slate-400 dark:text-slate-500';
          nodes.push(
            <span key={`c-${keyIdx++}`} className={commentClass}>
              {comment}
            </span>
          );
          prevKeyword = '';
        } else if (str) {
          const embeddedSelf = str.match(/\{self\.([A-Za-z_][A-Za-z0-9_]*)\}/);
          const vName = embeddedSelf?.[1];
          const externalStep = vName ? knownSourceVars?.[vName] : undefined;
          const inFileHit = vName ? canJumpInFileVar(vName) : false;

          if (vName && ((externalStep && onCtrlClickVar) || inFileHit)) {
            nodes.push(
              <span
                key={`s-${keyIdx++}`}
                onClick={(e) => {
                  if (e.ctrlKey || e.metaKey) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (inFileHit) handleInFileSelfClick(vName, lineIdx);
                    else if (onCtrlClickVar) onCtrlClickVar(vName);
                  }
                }}
                title={
                  inFileHit
                    ? `Ctrl + 左键跳转到 self.${vName} 的定义/使用处`
                    : `Ctrl + 左键跳转到来源 Step ${externalStep}`
                }
                className="cursor-pointer text-emerald-700 underline decoration-cyan-500/60 decoration-dotted underline-offset-2 hover:text-cyan-600 dark:text-emerald-400"
              >
                {str}
              </span>
            );
          } else {
            nodes.push(
              <span key={`s-${keyIdx++}`} className="text-emerald-700 dark:text-emerald-400">
                {str}
              </span>
            );
          }
          prevKeyword = '';
        } else if (selfFull && selfVar) {
          const externalStep = knownSourceVars?.[selfVar];
          const inFileHit = canJumpInFileVar(selfVar);
          const isDefLine = symbols?.varDefLine.get(selfVar) === lineIdx;

          if ((externalStep && onCtrlClickVar) || inFileHit) {
            nodes.push(
              <span
                key={`sv-${keyIdx++}`}
                onClick={(e) => {
                  if (e.ctrlKey || e.metaKey) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (inFileHit) handleInFileSelfClick(selfVar, lineIdx);
                    else if (onCtrlClickVar) onCtrlClickVar(selfVar);
                  }
                }}
                title={
                  inFileHit
                    ? isDefLine
                      ? `Ctrl + 左键跳转到 self.${selfVar} 的使用处`
                      : `Ctrl + 左键跳转到 self.${selfVar} 的定义处`
                    : `Ctrl + 左键跳转到来源 Step ${externalStep}`
                }
                className="cursor-pointer rounded-xs font-semibold text-cyan-700 underline decoration-cyan-500/70 decoration-dotted underline-offset-2 hover:bg-cyan-500/15 dark:text-cyan-300"
              >
                {selfFull}
              </span>
            );
          } else {
            nodes.push(
              <span key={`sf-${keyIdx++}`}>
                <span className="text-sky-600 dark:text-sky-400">self</span>.{selfVar}
              </span>
            );
          }
          prevKeyword = '';
        } else if (ellipsis) {
          if (onExpandEllipsis) {
            nodes.push(
              <button
                key={`el-${keyIdx++}`}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onExpandEllipsis();
                }}
                title="点击展开已精简的固定参数详情"
                className="inline-flex cursor-pointer items-center rounded bg-slate-200/90 px-1.5 py-0 font-mono text-[11px] font-bold text-slate-600 transition hover:bg-indigo-100 hover:text-indigo-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-indigo-500/20 dark:hover:text-indigo-300"
              >
                ...
              </button>
            );
          } else {
            nodes.push(
              <span key={`el-${keyIdx++}`} className="text-slate-400">
                ...
              </span>
            );
          }
          prevKeyword = '';
        } else if (num) {
          nodes.push(
            <span key={`n-${keyIdx++}`} className="text-amber-600 dark:text-amber-400">
              {num}
            </span>
          );
          prevKeyword = '';
        } else if (kwarg) {
          nodes.push(
            <span key={`k-${keyIdx++}`} className="text-cyan-700 dark:text-cyan-300">
              {kwarg}
            </span>
          );
          prevKeyword = '';
        } else if (ident) {
          if (PY_KEYWORDS.has(ident)) {
            nodes.push(
              <span key={`kw-${keyIdx++}`} className="font-semibold text-violet-600 dark:text-violet-400">
                {ident}
              </span>
            );
            prevKeyword = ident;
          } else if (PY_LITERALS.has(ident)) {
            nodes.push(
              <span key={`lit-${keyIdx++}`} className="font-semibold text-amber-600 dark:text-amber-300">
                {ident}
              </span>
            );
            prevKeyword = '';
          } else if (prevKeyword === 'def' || prevKeyword === 'class') {
            const clickableMethodDef = prevKeyword === 'def' && symbols?.methodCallLines.has(ident);
            nodes.push(
              <span
                key={`fn-${keyIdx++}`}
                onClick={(e) => {
                  if (clickableMethodDef && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    e.stopPropagation();
                    handleInFileSelfClick(ident, lineIdx, true);
                  }
                }}
                title={clickableMethodDef ? `Ctrl + 左键跳转到 ${ident}() 的调用处` : undefined}
                className={`font-semibold text-blue-600 dark:text-sky-300 ${
                  clickableMethodDef ? 'cursor-pointer hover:underline' : ''
                }`}
              >
                {ident}
              </span>
            );
            prevKeyword = '';
          } else if (PY_BUILTINS.has(ident)) {
            nodes.push(
              <span key={`bi-${keyIdx++}`} className="text-sky-600 dark:text-sky-400">
                {ident}
              </span>
            );
            prevKeyword = '';
          } else {
            nodes.push(<span key={`id-${keyIdx++}`}>{ident}</span>);
            prevKeyword = '';
          }
        } else {
          nodes.push(<span key={`f-${keyIdx++}`}>{full}</span>);
        }

        lastIndex = match.index + full.length;
      }

      if (lastIndex < line.length) {
        nodes.push(<span key={`tail-${keyIdx++}`}>{line.slice(lastIndex)}</span>);
      }

      return nodes.length > 0 ? nodes : [' '];
    };

    if (!code) {
      return (
        <div className="flex h-full items-center justify-center p-6 text-xs text-slate-400">
          {placeholder || '# 粘贴 cURL 生成 Python 代码'}
        </div>
      );
    }

    const textSize = compact ? 'text-[12px] leading-[22px]' : 'text-[13px] leading-6';
    const padY = compact ? 'py-2.5' : 'py-4';

    return (
      <div ref={rootRef} className={`font-mono flex min-h-full min-w-max select-text ${textSize}`}>
        {/* Line number + optional fold gutter */}
        <div
          aria-hidden="true"
          className={`shrink-0 border-r border-slate-100 bg-slate-50/70 ${padY} select-none dark:border-slate-800 dark:bg-slate-950/40 ${
            foldable ? 'w-14 pr-1.5' : 'w-9 pr-2'
          }`}
        >
          {lines.map((line, i) => {
            if (hiddenLineSet.has(i)) return null;
            const foldRange = foldRanges.get(i);
            const isFolded = foldedStarts.has(i);
            return (
              <div
                key={i}
                className={`flex items-center justify-end gap-0.5 text-[11px] ${
                  line.includes('# TODO: 未找到来源')
                    ? 'font-bold text-amber-600 dark:text-amber-400'
                    : 'text-slate-400 dark:text-slate-600'
                }`}
              >
                {foldable && (
                  <span className="flex w-4 justify-center">
                    {foldRange ? (
                      <button
                        type="button"
                        onClick={() => toggleFold(i)}
                        className="rounded text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                        title={isFolded ? '展开代码块' : '折叠代码块'}
                      >
                        {isFolded ? (
                          <ChevronRight className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>
                    ) : null}
                  </span>
                )}
                <span className="w-7 text-right">{i + 1}</span>
              </div>
            );
          })}
        </div>

        {/* Code lines (no nested overflow-x-auto so outer `.code-scrollbar` handles both X & Y cleanly!) */}
        <pre className={`flex-1 ${padY} text-slate-800 dark:text-slate-100`}>
          {lines.map((line, i) => {
            if (hiddenLineSet.has(i)) return null;
            const defMatch = line.match(/^\s*self\.([a-zA-Z_][a-zA-Z0-9_]*)\s*=/);
            const defVar = defMatch?.[1];
            const shouldExternalFlash = Boolean(defVar && flashVarName === defVar && flashNonce > 0);
            const shouldInFileFlash = Boolean(inFileFlash && inFileFlash.lineIdx === i);
            const flashKey = shouldExternalFlash
              ? `${i}-ext-${flashNonce}`
              : shouldInFileFlash
                ? `${i}-in-${inFileFlash!.nonce}`
                : i;

            const foldRange = foldRanges.get(i);
            const isFolded = foldedStarts.has(i);

            return (
              <div
                key={flashKey}
                data-line-idx={i}
                data-def-var={defVar}
                className={`px-3 ${getLineHighlightClass(line)} ${
                  shouldExternalFlash || shouldInFileFlash ? 'animate-blink-twice' : ''
                }`}
              >
                {highlightLine(line, i)}
                {isFolded && foldRange && (
                  <button
                    type="button"
                    onClick={() => toggleFold(i)}
                    className="ml-2 inline-flex items-center rounded bg-indigo-50 px-1.5 py-0 font-sans text-[10px] font-semibold text-indigo-600 hover:bg-indigo-100 dark:bg-indigo-500/20 dark:text-indigo-300"
                  >
                    ... 展开 {foldRange.endLine - foldRange.startLine} 行
                  </button>
                )}
              </div>
            );
          })}
        </pre>
      </div>
    );
  }
);
