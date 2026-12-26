import { useMemo, type ReactNode } from 'react';

interface PythonCodeBlockProps {
  code: string;
  placeholder?: string;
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
const PY_BUILTINS = new Set(['print', 'open', 'dict', 'list', 'str', 'int', 'len']);

function highlightPythonLine(line: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRegex =
    /(#.*$)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_][A-Za-z0-9_]*\b)(?=\s*=[^=])|(\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

  let lastIndex = 0;
  let prevKeyword = '';
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = tokenRegex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(<span key={`p-${keyIdx++}`}>{line.slice(lastIndex, match.index)}</span>);
    }

    const [full, comment, str, num, kwarg, ident] = match;

    if (comment) {
      nodes.push(
        <span key={`c-${keyIdx++}`} className="italic text-slate-400 dark:text-slate-500">
          {comment}
        </span>
      );
      prevKeyword = '';
    } else if (str) {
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
      } else if (prevKeyword === 'def') {
        nodes.push(
          <span key={`fn-${keyIdx++}`} className="font-semibold text-blue-600 dark:text-sky-300">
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
}

export function PythonCodeBlock({ code, placeholder }: PythonCodeBlockProps) {
  const lines = useMemo(() => (code ? code.split('\n') : []), [code]);

  if (!code) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-xs text-slate-400">
        {placeholder || '# 粘贴 cURL 生成 Python 代码'}
      </div>
    );
  }

  return (
    <div className="font-mono flex min-h-full text-[13px] leading-6 select-text">
      <div
        aria-hidden="true"
        className="w-10 shrink-0 border-r border-slate-100 bg-slate-50/60 py-4 pr-2.5 text-right text-[12px] text-slate-400 select-none dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-600"
      >
        {lines.map((_, i) => (
          <div key={i}>{i + 1}</div>
        ))}
      </div>
      <pre className="min-w-0 flex-1 overflow-x-auto p-4 text-slate-800 dark:text-slate-100">
        {lines.map((line, i) => (
          <div key={i}>{highlightPythonLine(line)}</div>
        ))}
      </pre>
    </div>
  );
}
