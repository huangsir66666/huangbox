import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

interface JsCodeBlockProps {
  code: string;
  placeholder?: string;
  flashLine?: number | null;
  flashNonce?: number;
  foldLongStrings?: boolean;
}

const JS_KEYWORDS = new Set([
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do',
  'switch', 'case', 'default', 'break', 'continue', 'try', 'catch', 'finally', 'throw',
  'new', 'typeof', 'instanceof', 'void', 'delete', 'in', 'of', 'async', 'await',
  'class', 'extends', 'super', 'import', 'export', 'from', 'as', 'this', 'debugger',
]);

const JS_LITERALS = new Set(['true', 'false', 'null', 'undefined', 'NaN', 'Infinity']);
const JS_HOTSPOTS = new Set([
  'CryptoJS', 'JSEncrypt', 'SubtleCrypto', 'WebAssembly', 'AES', 'DES', 'RSA', 'MD5', 'SHA256', 'HMAC',
  'encrypt', 'decrypt', 'sign', 'signature', 'eval', 'debugger',
]);

const LONG_STRING_THRESHOLD = 400;

function formatByteSize(len: number): string {
  if (len >= 1024) return `${(len / 1024).toFixed(1)} KB`;
  return `${len} chars`;
}

function highlightJsLine(
  line: string,
  lineNum: number,
  foldLongStrings: boolean,
  expandedTokens: Set<string>,
  onToggleToken: (tokenId: string) => void
): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRegex =
    /(\/\/.*$|\/\*.*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(\b0x[0-9a-fA-F]+\b|\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_$][A-Za-z0-9_$]*\b)/g;

  let lastIndex = 0;
  let prevKeyword = '';
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = tokenRegex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(<span key={`p-${keyIdx++}`}>{line.slice(lastIndex, match.index)}</span>);
    }

    const [full, comment, str, num, ident] = match;

    if (comment) {
      nodes.push(
        <span key={`c-${keyIdx++}`} className="italic text-slate-400 dark:text-slate-500">
          {comment}
        </span>
      );
      prevKeyword = '';
    } else if (str) {
      if (foldLongStrings && str.length > LONG_STRING_THRESHOLD) {
        const tokenId = `${lineNum}:${match.index}`;
        const isExpanded = expandedTokens.has(tokenId);
        if (!isExpanded) {
          const quote = str[0];
          const preview = str.slice(1, 33);
          nodes.push(
            <button
              key={`sf-${keyIdx++}`}
              type="button"
              onClick={() => onToggleToken(tokenId)}
              title={`点击展开完整长字符串（${formatByteSize(str.length)}）`}
              className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0 text-emerald-700 transition hover:bg-emerald-500/20 dark:text-emerald-300"
            >
              <span>
                {quote}
                {preview}...{quote}
              </span>
              <span className="text-[10px] font-sans opacity-75">[{formatByteSize(str.length)} · 展开]</span>
            </button>
          );
          prevKeyword = '';
          lastIndex = match.index + full.length;
          continue;
        } else {
          nodes.push(
            <span key={`se-${keyIdx++}`} className="text-emerald-700 dark:text-emerald-400">
              {str}
              <button
                type="button"
                onClick={() => onToggleToken(tokenId)}
                className="ml-1.5 rounded border border-slate-300 bg-slate-100 px-1 py-0 font-sans text-[10px] text-slate-600 hover:bg-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              >
                收起
              </button>
            </span>
          );
          prevKeyword = '';
          lastIndex = match.index + full.length;
          continue;
        }
      }

      nodes.push(
        <span key={`s-${keyIdx++}`} className="text-emerald-700 dark:text-emerald-400">
          {str}
        </span>
      );
      prevKeyword = '';
    } else if (num) {
      nodes.push(
        <span key={`n-${keyIdx++}`} className="text-amber-600 dark:text-amber-400">
          {num}
        </span>
      );
      prevKeyword = '';
    } else if (ident) {
      if (JS_KEYWORDS.has(ident)) {
        nodes.push(
          <span key={`kw-${keyIdx++}`} className="font-semibold text-violet-600 dark:text-violet-400">
            {ident}
          </span>
        );
        prevKeyword = ident;
      } else if (JS_LITERALS.has(ident)) {
        nodes.push(
          <span key={`lit-${keyIdx++}`} className="font-semibold text-amber-600 dark:text-amber-300">
            {ident}
          </span>
        );
        prevKeyword = '';
      } else if (JS_HOTSPOTS.has(ident)) {
        nodes.push(
          <span key={`hot-${keyIdx++}`} className="rounded-xs bg-rose-500/15 px-0.5 font-semibold text-rose-600 dark:text-rose-300">
            {ident}
          </span>
        );
        prevKeyword = '';
      } else if (prevKeyword === 'function' || prevKeyword === 'class') {
        nodes.push(
          <span key={`fn-${keyIdx++}`} className="font-semibold text-blue-600 dark:text-sky-300">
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
}

export function JsCodeBlock({
  code,
  placeholder,
  flashLine,
  flashNonce = 0,
  foldLongStrings = true,
}: JsCodeBlockProps) {
  const lines = useMemo(() => (code ? code.split('\n') : []), [code]);
  const rootRef = useRef<HTMLDivElement>(null);
  const [expandedTokens, setExpandedTokens] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    setExpandedTokens(new Set());
  }, [code, foldLongStrings]);

  useEffect(() => {
    if (!flashLine || !flashNonce) return;
    const el = rootRef.current?.querySelector(`[data-js-line="${flashLine}"]`) as HTMLElement | null;
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [flashLine, flashNonce]);

  const handleToggleToken = (tokenId: string) => {
    setExpandedTokens((prev) => {
      const next = new Set(prev);
      if (next.has(tokenId)) next.delete(tokenId);
      else next.add(tokenId);
      return next;
    });
  };

  if (!code) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-xs text-slate-400">
        {placeholder || '在左侧粘贴混淆后的 JS 代码'}
      </div>
    );
  }

  return (
    <div ref={rootRef} className="font-mono flex min-h-full min-w-max text-[13px] leading-6 select-text">
      <div
        aria-hidden="true"
        className="w-12 shrink-0 border-r border-slate-100 bg-slate-50/70 py-4 pr-2.5 text-right text-[11px] text-slate-400 select-none dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-600"
      >
        {lines.map((_, i) => (
          <div key={i}>{i + 1}</div>
        ))}
      </div>
      <pre className="flex-1 py-4 text-slate-800 dark:text-slate-100">
        {lines.map((line, i) => {
          const lineNum = i + 1;
          const shouldFlash = Boolean(flashLine === lineNum && flashNonce > 0);
          return (
            <div
              key={shouldFlash ? `${i}-f-${flashNonce}` : i}
              data-js-line={lineNum}
              className={`px-3 ${shouldFlash ? 'animate-blink-twice' : ''}`}
            >
              {highlightJsLine(line, lineNum, foldLongStrings, expandedTokens, handleToggleToken)}
            </div>
          );
        })}
      </pre>
    </div>
  );
}
