import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Server, CornerDownLeft, Home } from 'lucide-react';
import { CATEGORY_META, type ToolDefinition } from '../types/tool';

interface CommandPaletteProps {
  open: boolean;
  tools: ToolDefinition[];
  onClose: () => void;
  onSelect: (toolId: string | null) => void;
}

export function CommandPalette({ open, tools, onClose, onSelect }: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list: Array<{ id: string | null; title: string; subtitle: string; badge?: string; tool?: ToolDefinition }> = [
      { id: null, title: '返回工作台首页', subtitle: '查看所有已安装工具与服务状态' },
      ...tools.map((t) => ({
        id: t.id,
        title: t.name,
        subtitle: t.description,
        badge: CATEGORY_META[t.category].label,
        tool: t,
      })),
    ];

    if (!q) return list;
    return list.filter((item) => {
      const hay = [
        item.title,
        item.subtitle,
        item.badge ?? '',
        ...(item.tool?.keywords ?? []),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [query, tools]);

  useEffect(() => {
    if (activeIndex >= items.length) setActiveIndex(0);
  }, [items.length, activeIndex]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/45 px-4 pt-[14vh] backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700/80 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <Search className="h-4 w-4 text-slate-400" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIndex((prev) => (prev + 1) % Math.max(items.length, 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIndex((prev) => (prev - 1 + Math.max(items.length, 1)) % Math.max(items.length, 1));
              } else if (e.key === 'Enter' && items[activeIndex]) {
                onSelect(items[activeIndex].id);
                onClose();
              }
            }}
            placeholder="搜索工具名称、关键字（如 json、curl、二维码）..."
            className="w-full bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400 dark:text-slate-100"
          />
          <kbd className="rounded-md border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-2">
          {items.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-400">未找到匹配的工具</div>
          ) : (
            items.map((item, idx) => {
              const Icon = item.tool?.icon ?? Home;
              const active = idx === activeIndex;
              return (
                <button
                  key={item.id ?? '__home'}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => {
                    onSelect(item.id);
                    onClose();
                  }}
                  className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition ${
                    active
                      ? 'bg-indigo-50 text-indigo-950 dark:bg-indigo-500/15 dark:text-indigo-100'
                      : 'text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                      item.tool
                        ? `bg-gradient-to-br ${item.tool.accentFrom} ${item.tool.accentTo} text-white shadow-xs`
                        : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-semibold">{item.title}</span>
                      {item.tool?.hasServerFeature && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-medium text-cyan-700 dark:text-cyan-300">
                          <Server className="h-2.5 w-2.5" />
                          服务端增强
                        </span>
                      )}
                    </div>
                    <p className="truncate text-xs text-slate-500 dark:text-slate-400">{item.subtitle}</p>
                  </div>
                  {active && <CornerDownLeft className="h-4 w-4 shrink-0 text-indigo-500" />}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
