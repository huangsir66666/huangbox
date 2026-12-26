import { ArrowRight, Star, Search } from 'lucide-react';
import { CATEGORY_META, type ToolDefinition } from '../types/tool';

interface HomeOverviewProps {
  tools: ToolDefinition[];
  favorites: string[];
  serverOnline: boolean;
  onSelectTool: (id: string) => void;
  onToggleFavorite: (id: string) => void;
  onOpenPalette: () => void;
}

export function HomeOverview({
  tools,
  favorites,
  serverOnline,
  onSelectTool,
  onToggleFavorite,
  onOpenPalette,
}: HomeOverviewProps) {
  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-8">
      {/* Compact Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            HuangBox
          </h1>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                serverOnline ? 'bg-emerald-500' : 'bg-amber-400'
              }`}
            />
            {serverOnline ? 'API 在线' : 'API 离线'}
          </span>
        </div>

        <button
          type="button"
          onClick={onOpenPalette}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-500 shadow-2xs transition hover:border-indigo-300 hover:text-indigo-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400"
        >
          <Search className="h-3.5 w-3.5" />
          搜索工具
          <kbd className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-400 dark:bg-slate-800">
            Ctrl K
          </kbd>
        </button>
      </div>

      {/* Clean Tool Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {tools
          .filter((tool) => !tool.parentId)
          .map((tool) => {
          const Icon = tool.icon;
          const isFav = favorites.includes(tool.id);
          return (
            <div
              key={tool.id}
              onClick={() => onSelectTool(tool.id)}
              className="group relative flex cursor-pointer flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs transition-all duration-150 hover:-translate-y-0.5 hover:border-indigo-300 hover:shadow-md hover:shadow-indigo-500/10 dark:border-slate-800 dark:bg-slate-900/90 dark:hover:border-indigo-500/50"
            >
              <div>
                <div className="mb-3.5 flex items-center justify-between">
                  <div
                    className={`flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br ${tool.accentFrom} ${tool.accentTo} text-white shadow-sm`}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleFavorite(tool.id);
                    }}
                    className={`rounded-lg p-1.5 transition ${
                      isFav
                        ? 'text-amber-400'
                        : 'text-slate-300 opacity-0 group-hover:opacity-100 hover:text-amber-400 dark:text-slate-600'
                    }`}
                    title={isFav ? '取消收藏' : '收藏'}
                  >
                    <Star className={`h-4 w-4 ${isFav ? 'fill-amber-400' : ''}`} />
                  </button>
                </div>

                <h2 className="text-base font-bold text-slate-900 group-hover:text-indigo-600 dark:text-white dark:group-hover:text-indigo-300">
                  {tool.name}
                </h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {tool.description}
                </p>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-xs dark:border-slate-800">
                <span className="text-slate-400">{CATEGORY_META[tool.category].label}</span>
                <ArrowRight className="h-3.5 w-3.5 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-indigo-500" />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
