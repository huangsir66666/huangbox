import {
  Search,
  Star,
  Home,
  Sun,
  Moon,
  Server,
  Sparkles,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import { CATEGORY_META, type ToolCategory, type ToolDefinition } from '../types/tool';

interface SidebarProps {
  tools: ToolDefinition[];
  activeToolId: string | null;
  favorites: string[];
  collapsed: boolean;
  mobileOpen: boolean;
  darkMode: boolean;
  serverOnline: boolean;
  onSelectTool: (id: string | null) => void;
  onToggleFavorite: (id: string) => void;
  onToggleCollapse: () => void;
  onCloseMobile: () => void;
  onToggleDark: () => void;
  onOpenPalette: () => void;
}

export function Sidebar({
  tools,
  activeToolId,
  favorites,
  collapsed,
  mobileOpen,
  darkMode,
  serverOnline,
  onSelectTool,
  onToggleFavorite,
  onToggleCollapse,
  onCloseMobile,
  onToggleDark,
  onOpenPalette,
}: SidebarProps) {
  const topLevelTools = tools.filter((t) => !t.parentId);
  const childrenByParent = tools.reduce<Record<string, ToolDefinition[]>>((acc, tool) => {
    if (tool.parentId) {
      acc[tool.parentId] = acc[tool.parentId] ?? [];
      acc[tool.parentId].push(tool);
    }
    return acc;
  }, {});

  const favoriteTools = topLevelTools.filter((t) => favorites.includes(t.id));

  const grouped = topLevelTools.reduce<Partial<Record<ToolCategory, ToolDefinition[]>>>((acc, tool) => {
    const arr = acc[tool.category] ?? [];
    arr.push(tool);
    acc[tool.category] = arr;
    return acc;
  }, {});

  // On mobile drawer mode, always render full labels inside the 256px slide-over drawer
  const effectiveCollapsed = mobileOpen ? false : collapsed;

  return (
    <aside
      className={`fixed inset-y-0 left-0 z-50 flex h-dvh shrink-0 flex-col border-r border-slate-200/90 bg-white/95 backdrop-blur-md transition-all duration-200 dark:border-slate-800/90 dark:bg-[#0d1320]/95 md:static md:z-auto md:translate-x-0 md:shadow-none ${
        mobileOpen ? 'w-64 translate-x-0 shadow-2xl' : 'w-64 -translate-x-full pointer-events-none md:pointer-events-auto'
      } ${collapsed ? 'md:w-[72px]' : 'md:w-64'}`}
    >
      {/* Brand header */}
      <div className="flex h-16 items-center justify-between border-b border-slate-200/70 px-3.5 dark:border-slate-800/80">
        <button
          type="button"
          onClick={() => onSelectTool(null)}
          className="flex min-w-0 items-center gap-2.5 text-left"
          title="HuangBox 首页"
        >
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 via-violet-600 to-cyan-500 text-white shadow-md shadow-indigo-500/25">
            <Sparkles className="h-4.5 w-4.5" />
          </div>
          {!effectiveCollapsed && (
            <span className="truncate text-base font-bold tracking-tight text-slate-900 dark:text-white">
              HuangBox
            </span>
          )}
        </button>

        {!effectiveCollapsed && (
          <button
            type="button"
            onClick={() => {
              if (mobileOpen) onCloseMobile();
              else onToggleCollapse();
            }}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            title="收起侧边栏"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Quick search button */}
      <div className="p-3">
        {effectiveCollapsed ? (
          <button
            type="button"
            onClick={onOpenPalette}
            className="flex h-10 w-full items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-500 transition hover:border-indigo-300 hover:text-indigo-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400"
            title="快捷搜索 (Ctrl+K)"
          >
            <Search className="h-4 w-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenPalette}
            className="flex w-full items-center justify-between rounded-xl border border-slate-200/90 bg-slate-50/90 px-3 py-2 text-xs text-slate-500 transition hover:border-indigo-300 hover:bg-white dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400 dark:hover:border-indigo-500/50"
          >
            <span className="flex items-center gap-2">
              <Search className="h-3.5 w-3.5" />
              搜索工具...
            </span>
            <kbd className="rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-400 shadow-2xs ring-1 ring-slate-200 dark:bg-slate-800 dark:ring-slate-700">
              Ctrl K
            </kbd>
          </button>
        )}
      </div>

      {/* Nav list */}
      <nav className="flex-1 space-y-4 overflow-y-auto px-2.5 pb-4">
        <button
          type="button"
          onClick={() => onSelectTool(null)}
          className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition ${
            activeToolId === null
              ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-500/30'
              : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800/70'
          } ${effectiveCollapsed ? 'justify-center px-0' : ''}`}
          title="工作台首页"
        >
          <Home className="h-4 w-4 shrink-0" />
          {!effectiveCollapsed && <span>工作台总览</span>}
        </button>

        {favoriteTools.length > 0 && (
          <div>
            {!effectiveCollapsed && (
              <div className="mb-1.5 flex items-center gap-1.5 px-3 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                <Star className="h-3 w-3 text-amber-400" />
                常用收藏
              </div>
            )}
            <div className="space-y-1">
              {favoriteTools.map((tool) => (
                <NavToolItem
                  key={`fav-${tool.id}`}
                  tool={tool}
                  active={activeToolId === tool.id}
                  collapsed={effectiveCollapsed}
                  isFav
                  onSelect={() => onSelectTool(tool.id)}
                  onToggleFav={() => onToggleFavorite(tool.id)}
                />
              ))}
            </div>
          </div>
        )}

        {(Object.entries(grouped) as Array<[ToolCategory, ToolDefinition[]]>).map(([cat, list]) => (
          <div key={cat}>
            {!effectiveCollapsed && (
              <div className="mb-1.5 px-3 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                {CATEGORY_META[cat].label}
              </div>
            )}
            <div className="space-y-1">
              {list.map((tool) => {
                const subTools = childrenByParent[tool.id] || [];
                return (
                  <div key={tool.id} className="space-y-0.5">
                    <NavToolItem
                      tool={tool}
                      active={activeToolId === tool.id}
                      collapsed={effectiveCollapsed}
                      isFav={favorites.includes(tool.id)}
                      onSelect={() => onSelectTool(tool.id)}
                      onToggleFav={() => onToggleFavorite(tool.id)}
                    />
                    {subTools.length > 0 && !effectiveCollapsed && (
                      <div className="ml-5 space-y-0.5 border-l border-slate-200/90 pl-2.5 dark:border-slate-800">
                        {subTools.map((sub) => {
                          const SubIcon = sub.icon;
                          const subActive = activeToolId === sub.id;
                          return (
                            <button
                              key={sub.id}
                              type="button"
                              onClick={() => onSelectTool(sub.id)}
                              className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition ${
                                subActive
                                  ? 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200/80 dark:bg-indigo-500/15 dark:text-indigo-200 dark:ring-indigo-500/30'
                                  : 'text-slate-500 hover:bg-slate-100/90 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-200'
                              }`}
                            >
                              <SubIcon className="h-3.5 w-3.5 shrink-0" />
                              <span className="truncate">{sub.shortName}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Footer status & theme */}
      <div className="border-t border-slate-200/80 p-3 dark:border-slate-800/80">
        {effectiveCollapsed ? (
          <div className="flex flex-col items-center gap-2">
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                serverOnline ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.7)]' : 'bg-amber-400'
              }`}
              title={serverOnline ? '后端服务在线' : '后端服务离线（纯前端模式）'}
            />
            <button
              type="button"
              onClick={onToggleDark}
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
              title="切换明暗主题"
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={onToggleCollapse}
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
              title="展开侧边栏"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 rounded-lg bg-slate-100/80 px-2.5 py-1.5 text-xs dark:bg-slate-800/70">
              <span
                className={`h-2 w-2 rounded-full ${
                  serverOnline ? 'bg-emerald-500 animate-pulse' : 'bg-amber-400'
                }`}
              />
              <Server className="h-3.5 w-3.5 text-slate-400" />
              <span className="font-medium text-slate-600 dark:text-slate-300">
                {serverOnline ? 'API 在线' : 'API 离线'}
              </span>
            </div>

            <button
              type="button"
              onClick={onToggleDark}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:border-indigo-300 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              title={darkMode ? '切换浅色模式' : '切换深色模式'}
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}

function NavToolItem({
  tool,
  active,
  collapsed,
  isFav,
  onSelect,
  onToggleFav,
}: {
  tool: ToolDefinition;
  active: boolean;
  collapsed: boolean;
  isFav: boolean;
  onSelect: () => void;
  onToggleFav: () => void;
}) {
  const Icon = tool.icon;
  return (
    <div
      className={`group flex items-center rounded-xl transition ${
        active
          ? 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200/80 dark:bg-indigo-500/15 dark:text-indigo-200 dark:ring-indigo-500/30'
          : 'text-slate-600 hover:bg-slate-100/90 dark:text-slate-300 dark:hover:bg-slate-800/60'
      }`}
    >
      <button
        type="button"
        onClick={onSelect}
        className={`flex min-w-0 flex-1 items-center gap-2.5 py-2 text-left text-sm font-medium ${
          collapsed ? 'justify-center px-0' : 'px-3'
        }`}
        title={tool.name}
      >
        <div
          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg ${
            active
              ? `bg-gradient-to-br ${tool.accentFrom} ${tool.accentTo} text-white shadow-xs`
              : 'bg-slate-100 text-slate-500 group-hover:bg-white dark:bg-slate-800 dark:text-slate-400'
          }`}
        >
          <Icon className="h-3.5 w-3.5" />
        </div>
        {!collapsed && <span className="truncate">{tool.shortName}</span>}
      </button>

      {!collapsed && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleFav();
          }}
          className={`mr-2 rounded p-1 transition ${
            isFav
              ? 'text-amber-400 opacity-100'
              : 'text-slate-300 opacity-0 group-hover:opacity-100 hover:text-amber-400 dark:text-slate-600'
          }`}
          title={isFav ? '取消收藏' : '收藏到顶部'}
        >
          <Star className={`h-3.5 w-3.5 ${isFav ? 'fill-amber-400' : ''}`} />
        </button>
      )}
    </div>
  );
}
