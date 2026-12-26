import { ArrowRight, Server, Star, Sparkles, Layers, Zap, Terminal } from 'lucide-react';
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
    <div className="mx-auto max-w-6xl space-y-8 px-6 py-8">
      {/* Hero Banner */}
      <section className="relative overflow-hidden rounded-3xl border border-slate-200/80 bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 p-8 text-white shadow-xl shadow-indigo-950/15 dark:border-slate-800">
        <div className="pointer-events-none absolute -top-24 -right-24 h-72 w-72 rounded-full bg-cyan-500/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 left-1/3 h-64 w-64 rounded-full bg-indigo-500/25 blur-3xl" />

        <div className="relative flex flex-col justify-between gap-6 md:flex-row md:items-center">
          <div className="max-w-2xl space-y-3">
            <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs font-medium text-indigo-100 backdrop-blur-sm">
              <Sparkles className="h-3.5 w-3.5 text-cyan-300" />
              HuangBox Full-Stack Workbench
            </div>
            <h1 className="text-3xl font-bold tracking-tight md:text-4xl">
              把顺手的工具，都收进{' '}
              <span className="bg-gradient-to-r from-cyan-300 via-indigo-200 to-violet-300 bg-clip-text text-transparent">
                HuangBox
              </span>
            </h1>
            <p className="text-sm leading-relaxed text-slate-300 md:text-base">
              内置前后端一体化扩展架构：纯前端毫秒响应，同时保留 Node.js 服务端能力以突破浏览器跨域、图像增强、脚本执行等限制。
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={onOpenPalette}
                className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-slate-900 shadow-sm transition hover:bg-indigo-50"
              >
                快速直达工具
                <kbd className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-bold text-slate-500">
                  Ctrl+K
                </kbd>
              </button>
              <div className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-3.5 py-2.5 text-xs text-slate-200">
                <span
                  className={`h-2 w-2 rounded-full ${
                    serverOnline ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
                  }`}
                />
                {serverOnline ? 'Express 后端服务运行中 (:3001)' : '当前为纯前端模式（可启动服务端解锁代理）'}
              </div>
            </div>
          </div>

          <div className="grid shrink-0 grid-cols-2 gap-3">
            <StatPill icon={Layers} label="已接入工具" value={`${tools.length} 个`} />
            <StatPill icon={Server} label="后端接口" value={serverOnline ? '已就绪' : '待启动'} />
            <StatPill icon={Zap} label="跨工具联动" value="支持" />
            <StatPill icon={Terminal} label="插件化注册" value="1 文件扩展" />
          </div>
        </div>
      </section>

      {/* Tool Grid */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">全部工具</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              点击卡片立即使用，支持收藏置顶与工具间一键传递数据
            </p>
          </div>
        </div>

        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {tools.map((tool) => {
            const Icon = tool.icon;
            const isFav = favorites.includes(tool.id);
            return (
              <div
                key={tool.id}
                onClick={() => onSelectTool(tool.id)}
                className="group relative flex cursor-pointer flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:border-indigo-300 hover:shadow-lg hover:shadow-indigo-500/10 dark:border-slate-800 dark:bg-slate-900/90 dark:hover:border-indigo-500/50"
              >
                <div>
                  <div className="mb-4 flex items-start justify-between">
                    <div
                      className={`flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br ${tool.accentFrom} ${tool.accentTo} text-white shadow-md`}
                    >
                      <Icon className="h-6 w-6" />
                    </div>
                    <div className="flex items-center gap-1.5">
                      {tool.hasServerFeature && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-cyan-200 bg-cyan-50 px-2 py-0.5 text-[11px] font-medium text-cyan-700 dark:border-cyan-500/30 dark:bg-cyan-500/10 dark:text-cyan-300">
                          <Server className="h-3 w-3" />
                          服务端增强
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFavorite(tool.id);
                        }}
                        className={`rounded-lg p-1.5 transition ${
                          isFav
                            ? 'bg-amber-50 text-amber-500 dark:bg-amber-500/15'
                            : 'text-slate-300 hover:bg-slate-100 hover:text-amber-400 dark:text-slate-600 dark:hover:bg-slate-800'
                        }`}
                        title={isFav ? '取消收藏' : '收藏'}
                      >
                        <Star className={`h-4 w-4 ${isFav ? 'fill-amber-400' : ''}`} />
                      </button>
                    </div>
                  </div>

                  <div className="mb-1.5 flex items-center gap-2">
                    <h3 className="text-base font-bold text-slate-900 group-hover:text-indigo-600 dark:text-white dark:group-hover:text-indigo-300">
                      {tool.name}
                    </h3>
                    {tool.badge && (
                      <span className="rounded-md bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-300">
                        {tool.badge}
                      </span>
                    )}
                  </div>
                  <p className="text-sm leading-relaxed text-slate-500 dark:text-slate-400">
                    {tool.description}
                  </p>
                </div>

                <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-3.5 text-xs dark:border-slate-800">
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                    {CATEGORY_META[tool.category].label}
                  </span>
                  <span className="inline-flex items-center gap-1 font-semibold text-indigo-600 transition group-hover:translate-x-0.5 dark:text-indigo-400">
                    打开工具
                    <ArrowRight className="h-3.5 w-3.5" />
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Extensibility hint */}
      <section className="rounded-2xl border border-dashed border-slate-300 bg-white/70 p-5 dark:border-slate-700/80 dark:bg-slate-900/50">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              后续如何往 HuangBox 里添加新工具？
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              在 <code className="rounded bg-slate-100 px-1.5 py-0.5 text-indigo-600 dark:bg-slate-800 dark:text-indigo-300">src/tools/</code> 下新建组件，并在{' '}
              <code className="rounded bg-slate-100 px-1.5 py-0.5 text-indigo-600 dark:bg-slate-800 dark:text-indigo-300">src/tools/registry.ts</code> 注册一条配置即可自动接入侧边栏、首页和 Ctrl+K 搜索；若需服务端能力，在{' '}
              <code className="rounded bg-slate-100 px-1.5 py-0.5 text-cyan-700 dark:bg-slate-800 dark:text-cyan-300">server/routes/</code> 挂载一个路由即可。
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}

function StatPill({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Layers;
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/8 px-4 py-3 backdrop-blur-sm">
      <div className="flex items-center gap-1.5 text-[11px] text-slate-300">
        <Icon className="h-3.5 w-3.5 text-cyan-300" />
        {label}
      </div>
      <div className="mt-1 text-base font-bold text-white">{value}</div>
    </div>
  );
}
