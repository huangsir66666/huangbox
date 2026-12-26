import { forwardRef, useImperativeHandle, useMemo, useRef, type ReactNode } from 'react';
import type { JsonDiagnostic } from '../utils/jsonEngine';

export interface JsonCodeEditorHandle {
  focusRange: (start: number, end: number) => void;
}

interface JsonCodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  errors: JsonDiagnostic[];
  placeholder?: string;
}

export const JsonCodeEditor = forwardRef<JsonCodeEditorHandle, JsonCodeEditorProps>(
  function JsonCodeEditor({ value, onChange, errors, placeholder }, ref) {
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const backdropRef = useRef<HTMLPreElement>(null);
    const gutterRef = useRef<HTMLDivElement>(null);

    useImperativeHandle(ref, () => ({
      focusRange(start: number, end: number) {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        const safeStart = Math.max(0, Math.min(start, value.length));
        const safeEnd = Math.max(safeStart, Math.min(end, value.length));
        el.setSelectionRange(safeStart, safeEnd);

        // Scroll the target line into view
        const lineIndex = value.slice(0, safeStart).split('\n').length - 1;
        const lineHeight = 24;
        const targetTop = Math.max(0, lineIndex * lineHeight - el.clientHeight / 3);
        el.scrollTop = targetTop;
        if (backdropRef.current) backdropRef.current.scrollTop = targetTop;
        if (gutterRef.current) gutterRef.current.scrollTop = targetTop;
      },
    }));

    const lineCount = useMemo(() => Math.max(1, value.split('\n').length), [value]);

    const errorLines = useMemo(() => {
      const set = new Set<number>();
      for (const e of errors) set.add(e.line);
      return set;
    }, [errors]);

    const highlightedNodes = useMemo<ReactNode>(() => {
      if (!value) return null;
      if (errors.length === 0) return `${value}\n`;

      // Sort and merge overlapping diagnostic ranges
      const sorted = [...errors]
        .map((e) => ({
          start: Math.max(0, Math.min(e.start, value.length)),
          end: Math.max(0, Math.min(Math.max(e.end, e.start + 1), value.length)),
          message: e.message,
        }))
        .sort((a, b) => a.start - b.start);

      const parts: ReactNode[] = [];
      let cursor = 0;

      sorted.forEach((range, idx) => {
        const s = Math.max(range.start, cursor);
        const e = Math.max(range.end, s);
        if (s > cursor) {
          parts.push(<span key={`t-${idx}`}>{value.slice(cursor, s)}</span>);
        }
        if (e > s) {
          parts.push(
            <mark
              key={`e-${idx}`}
              className="rounded-xs bg-rose-500/25 text-rose-600 underline decoration-rose-500 decoration-wavy underline-offset-2 dark:bg-rose-500/35 dark:text-rose-300"
            >
              {value.slice(s, e)}
            </mark>
          );
          cursor = e;
        }
      });

      if (cursor < value.length) {
        parts.push(<span key="tail">{value.slice(cursor)}</span>);
      }
      parts.push('\n');
      return parts;
    }, [value, errors]);

    const syncScroll = () => {
      const el = textareaRef.current;
      if (!el) return;
      if (backdropRef.current) {
        backdropRef.current.scrollTop = el.scrollTop;
        backdropRef.current.scrollLeft = el.scrollLeft;
      }
      if (gutterRef.current) {
        gutterRef.current.scrollTop = el.scrollTop;
      }
    };

    return (
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Line number gutter */}
        <div
          ref={gutterRef}
          aria-hidden="true"
          className="font-mono w-11 shrink-0 overflow-hidden border-r border-slate-100 bg-slate-50/60 py-4 pr-2.5 text-right text-[12px] leading-6 select-none dark:border-slate-800 dark:bg-slate-950/40"
        >
          {Array.from({ length: lineCount }, (_, idx) => {
            const lineNum = idx + 1;
            const hasErr = errorLines.has(lineNum);
            return (
              <div
                key={lineNum}
                className={
                  hasErr
                    ? 'font-bold text-rose-500 dark:text-rose-400'
                    : 'text-slate-400 dark:text-slate-600'
                }
              >
                {lineNum}
              </div>
            );
          })}
        </div>

        {/* Synchronized highlight backdrop + transparent textarea */}
        <div className="relative min-w-0 flex-1 overflow-hidden">
          <pre
            ref={backdropRef}
            aria-hidden="true"
            className="font-mono pointer-events-none absolute inset-0 m-0 overflow-hidden p-4 text-[13px] leading-6 whitespace-pre text-slate-800 dark:text-slate-100"
          >
            {highlightedNodes}
          </pre>

          <textarea
            ref={textareaRef}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onScroll={syncScroll}
            wrap="off"
            spellCheck={false}
            placeholder={placeholder}
            className="font-mono relative h-full w-full resize-none overflow-auto bg-transparent p-4 text-[13px] leading-6 whitespace-pre text-transparent caret-slate-900 outline-none selection:bg-indigo-500/25 placeholder:text-slate-400 dark:caret-slate-100"
          />
        </div>
      </div>
    );
  }
);
