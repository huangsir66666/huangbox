import { useState } from 'react';
import { Puzzle, Plus, Trash2, X, RotateCcw, Check } from 'lucide-react';
import {
  BUILTIN_AST_PLUGINS,
  CUSTOM_PLUGIN_TEMPLATE,
  type AstPlugin,
} from '../../utils/jsDeobPlugins';

interface AstPluginManagerModalProps {
  open: boolean;
  plugins: AstPlugin[];
  onChange: (next: AstPlugin[]) => void;
  onClose: () => void;
}

export function AstPluginManagerModal({
  open,
  plugins,
  onChange,
  onClose,
}: AstPluginManagerModalProps) {
  const [selectedId, setSelectedId] = useState<string>(plugins[0]?.id ?? '');

  if (!open) return null;

  const selected = plugins.find((p) => p.id === selectedId) ?? plugins[0] ?? null;

  const updatePlugin = (id: string, patch: Partial<AstPlugin>) => {
    onChange(plugins.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };

  const handleCreateCustom = () => {
    const id = `custom-${Date.now()}`;
    const customCount = plugins.filter((p) => !p.builtin).length + 1;
    const nextPlugin: AstPlugin = {
      id,
      name: `自定义插件 ${customCount}`,
      description: '针对特定站点的自定义 Babel AST 转换规则',
      enabled: true,
      builtin: false,
      code: CUSTOM_PLUGIN_TEMPLATE,
    };
    onChange([...plugins, nextPlugin]);
    setSelectedId(id);
  };

  const handleDelete = (id: string) => {
    const next = plugins.filter((p) => p.id !== id);
    onChange(next);
    if (selectedId === id) {
      setSelectedId(next[0]?.id ?? '');
    }
  };

  const handleResetBuiltin = (id: string) => {
    const original = BUILTIN_AST_PLUGINS.find((b) => b.id === id);
    if (!original) return;
    updatePlugin(id, {
      name: original.name,
      description: original.description,
      code: original.code,
      customized: false,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
      <div className="flex h-[82vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Puzzle className="h-4 w-4 text-fuchsia-500" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">AST 插件管理</h2>
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">
              按顺序在通用解混淆后执行
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCreateCustom}
              className="inline-flex items-center gap-1 rounded-lg bg-fuchsia-600 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-fuchsia-700"
            >
              <Plus className="h-3.5 w-3.5" />
              新建插件
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[270px_1fr]">
          {/* Left: Plugin List */}
          <div className="code-scrollbar flex flex-col gap-1.5 overflow-y-auto border-r border-slate-100 bg-slate-50/60 p-3 dark:border-slate-800 dark:bg-slate-950/40">
            {plugins.map((p) => {
              const isSelected = selected?.id === p.id;
              return (
                <div
                  key={p.id}
                  onClick={() => setSelectedId(p.id)}
                  className={`group flex cursor-pointer items-start gap-2 rounded-xl border p-2.5 transition ${
                    isSelected
                      ? 'border-fuchsia-400/60 bg-white shadow-xs dark:border-fuchsia-500/50 dark:bg-slate-900'
                      : 'border-transparent hover:bg-white/70 dark:hover:bg-slate-900/60'
                  }`}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      updatePlugin(p.id, { enabled: !p.enabled });
                    }}
                    className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                      p.enabled
                        ? 'border-fuchsia-500 bg-fuchsia-500 text-white'
                        : 'border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-800'
                    }`}
                  >
                    {p.enabled && <Check className="h-3 w-3" />}
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                        {p.name}
                      </span>
                      <span
                        className={`shrink-0 rounded px-1 py-0.2 text-[10px] ${
                          p.builtin
                            ? 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-300'
                            : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                        }`}
                      >
                        {p.builtin ? '内置' : '自定义'}
                      </span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-[11px] leading-4 text-slate-500 dark:text-slate-400">
                      {p.description}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Right: Plugin Editor */}
          {selected ? (
            <div className="flex min-h-0 flex-col p-4">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={selected.name}
                  onChange={(e) => updatePlugin(selected.id, { name: e.target.value })}
                  className="w-56 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-800 outline-none focus:border-indigo-400 focus:bg-white dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  placeholder="插件名称"
                />
                <input
                  type="text"
                  value={selected.description}
                  onChange={(e) => updatePlugin(selected.id, { description: e.target.value })}
                  className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-600 outline-none focus:border-indigo-400 focus:bg-white dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
                  placeholder="简要描述"
                />
                {selected.builtin ? (
                  <button
                    type="button"
                    onClick={() => handleResetBuiltin(selected.id)}
                    title="还原内置代码"
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-600 transition hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    还原
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleDelete(selected.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1.5 text-xs text-rose-600 transition hover:bg-rose-50 dark:border-rose-500/30 dark:text-rose-300 dark:hover:bg-rose-500/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    删除
                  </button>
                )}
              </div>

              <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-400">
                <span>
                  注入参数: <code className="text-indigo-500">ast</code>, <code className="text-indigo-500">t</code>,{' '}
                  <code className="text-indigo-500">
                    helpers.{'{'}visit, generate, extractStatic, makeLiteral, evalSafe, markChanged{'}'}
                  </code>
                </span>
                <span>自动带防死循环保护</span>
              </div>

              <textarea
                value={selected.code}
                onChange={(e) =>
                  updatePlugin(selected.id, {
                    code: e.target.value,
                    ...(selected.builtin ? { customized: true } : {}),
                  })
                }
                spellCheck={false}
                className="code-scrollbar mt-2 min-h-0 flex-1 resize-none rounded-xl border border-slate-200 bg-slate-50/70 p-3 font-mono text-xs leading-6 text-slate-800 outline-none focus:border-indigo-400 focus:bg-white dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
              />
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center text-xs text-slate-400">
              点击右上角「新建插件」添加自定义 AST 规则
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
