import { useState } from 'react';
import { ChevronRight, ChevronDown, Copy, Check } from 'lucide-react';

interface JsonTreeViewProps {
  data: unknown;
  searchQuery?: string;
  defaultExpandDepth?: number;
  onCopyPath?: (path: string, value: unknown) => void;
}

export function JsonTreeView({
  data,
  searchQuery = '',
  defaultExpandDepth = 3,
  onCopyPath,
}: JsonTreeViewProps) {
  return (
    <div className="font-mono text-[13px] leading-6 select-text">
      <TreeNode
        nodeKey={null}
        value={data}
        path="$"
        depth={0}
        searchQuery={searchQuery.trim().toLowerCase()}
        defaultExpandDepth={defaultExpandDepth}
        onCopyPath={onCopyPath}
      />
    </div>
  );
}

interface TreeNodeProps {
  nodeKey: string | number | null;
  value: unknown;
  path: string;
  depth: number;
  searchQuery: string;
  defaultExpandDepth: number;
  onCopyPath?: (path: string, value: unknown) => void;
}

function TreeNode({
  nodeKey,
  value,
  path,
  depth,
  searchQuery,
  defaultExpandDepth,
  onCopyPath,
}: TreeNodeProps) {
  const [expanded, setExpanded] = useState(depth < defaultExpandDepth);
  const [copied, setCopied] = useState(false);

  const isArray = Array.isArray(value);
  const isObject = value !== null && typeof value === 'object' && !isArray;
  const isContainer = isArray || isObject;

  const entries: Array<[string | number, unknown]> = isArray
    ? value.map((v, i) => [i, v])
    : isObject
      ? Object.entries(value as Record<string, unknown>)
      : [];

  const keyStr = nodeKey !== null ? String(nodeKey) : '';
  const primitiveStr = !isContainer ? String(value) : '';
  const isMatch =
    Boolean(searchQuery) &&
    (keyStr.toLowerCase().includes(searchQuery) ||
      (!isContainer && primitiveStr.toLowerCase().includes(searchQuery)));

  const handleCopy = () => {
    onCopyPath?.(path, value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  const renderPrimitive = (val: unknown) => {
    if (val === null) {
      return <span className="font-semibold text-rose-500 dark:text-rose-400">null</span>;
    }
    if (typeof val === 'boolean') {
      return (
        <span className="font-semibold text-amber-600 dark:text-amber-400">
          {String(val)}
        </span>
      );
    }
    if (typeof val === 'number') {
      return <span className="text-sky-600 dark:text-sky-400">{String(val)}</span>;
    }
    if (typeof val === 'string') {
      return (
        <span className="break-all text-emerald-700 dark:text-emerald-400">
          "{val}"
        </span>
      );
    }
    return <span>{String(val)}</span>;
  };

  return (
    <div className={depth > 0 ? 'ml-4 border-l border-slate-200/80 pl-2.5 dark:border-slate-800' : ''}>
      <div
        className={`group flex items-start gap-1 rounded-md px-1.5 py-0.5 transition hover:bg-slate-100/80 dark:hover:bg-slate-800/60 ${
          isMatch ? 'bg-amber-100/80 ring-1 ring-amber-300 dark:bg-amber-500/20 dark:ring-amber-500/40' : ''
        }`}
      >
        {isContainer ? (
          <button
            type="button"
            onClick={() => setExpanded((e) => !e)}
            className="mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded text-slate-400 hover:bg-slate-200/80 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200"
          >
            {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </button>
        ) : (
          <span className="inline-block w-4 shrink-0" />
        )}

        <div className="min-w-0 flex-1">
          {nodeKey !== null && (
            <>
              <span
                className={
                  typeof nodeKey === 'number'
                    ? 'text-slate-400 dark:text-slate-500'
                    : 'font-medium text-indigo-700 dark:text-indigo-300'
                }
              >
                {typeof nodeKey === 'number' ? `[${nodeKey}]` : `"${nodeKey}"`}
              </span>
              <span className="mx-1 text-slate-400">:</span>
            </>
          )}

          {isContainer ? (
            <button
              type="button"
              onClick={() => setExpanded((e) => !e)}
              className="inline-flex items-center gap-1.5 text-left"
            >
              <span className="text-slate-500 dark:text-slate-400">
                {isArray ? '[' : '{'}
              </span>
              {!expanded && (
                <>
                  <span className="rounded bg-slate-100 px-1.5 py-0 text-[11px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                    {entries.length} {isArray ? 'items' : 'keys'}
                  </span>
                  <span className="text-slate-500 dark:text-slate-400">
                    {isArray ? ']' : '}'}
                  </span>
                </>
              )}
              {expanded && (
                <span className="text-[11px] text-slate-400">
                  {entries.length} {isArray ? 'items' : 'keys'}
                </span>
              )}
            </button>
          ) : (
            renderPrimitive(value)
          )}
        </div>

        <button
          type="button"
          onClick={handleCopy}
          className="mt-0.5 flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-slate-400 opacity-0 transition group-hover:opacity-100 hover:bg-white hover:text-indigo-600 dark:hover:bg-slate-900 dark:hover:text-indigo-300"
          title={`复制路径 ${path}`}
        >
          {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
          <span className="hidden sm:inline">{path}</span>
        </button>
      </div>

      {isContainer && expanded && (
        <div>
          {entries.map(([k, v]) => {
            const childPath =
              typeof k === 'number'
                ? `${path}[${k}]`
                : /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(k)
                  ? `${path}.${k}`
                  : `${path}[${JSON.stringify(k)}]`;
            return (
              <TreeNode
                key={`${path}-${String(k)}`}
                nodeKey={k}
                value={v}
                path={childPath}
                depth={depth + 1}
                searchQuery={searchQuery}
                defaultExpandDepth={defaultExpandDepth}
                onCopyPath={onCopyPath}
              />
            );
          })}
          <div className="pl-6 text-slate-500 dark:text-slate-400">{isArray ? ']' : '}'}</div>
        </div>
      )}
    </div>
  );
}
