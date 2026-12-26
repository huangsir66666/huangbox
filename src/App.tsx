import { useCallback, useEffect, useState } from 'react';
import { Sidebar } from './components/Sidebar';
import { CommandPalette } from './components/CommandPalette';
import { HomeOverview } from './components/HomeOverview';
import { ToastContainer, type ToastItem } from './components/Toast';
import { TOOLS_REGISTRY, getToolById } from './tools/registry';
import type { ToolHandoff } from './types/tool';

const FAVORITES_KEY = 'huangbox:favorites';
const THEME_KEY = 'huangbox:theme';

export default function App() {
  const [activeToolId, setActiveToolId] = useState<string | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [serverOnline, setServerOnline] = useState(false);
  const [handoff, setHandoff] = useState<ToolHandoff | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const [favorites, setFavorites] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(FAVORITES_KEY);
      return saved ? (JSON.parse(saved) as string[]) : ['json-formatter'];
    } catch {
      return ['json-formatter'];
    }
  });

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved) return saved === 'dark';
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch {
      return false;
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem(THEME_KEY, darkMode ? 'dark' : 'light');
    } catch {
      // ignore
    }
  }, [darkMode]);

  useEffect(() => {
    try {
      localStorage.setItem(FAVORITES_KEY, JSON.stringify(favorites));
    } catch {
      // ignore
    }
  }, [favorites]);

  // Poll backend health lightly
  useEffect(() => {
    let active = true;
    const checkHealth = async () => {
      try {
        const resp = await fetch('/api/health', { cache: 'no-store' });
        if (active) setServerOnline(resp.ok);
      } catch {
        if (active) setServerOnline(false);
      }
    };
    void checkHealth();
    const timer = setInterval(checkHealth, 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  // Global Ctrl+K shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const notify = useCallback((message: string, type: 'success' | 'error' | 'info' = 'info') => {
    setToasts((prev) => [...prev.slice(-3), { id: Date.now() + Math.random(), message, type }]);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toggleFavorite = useCallback((id: string) => {
    setFavorites((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }, []);

  const handleNavigateTool = useCallback(
    (toolId: string, content?: string) => {
      if (content !== undefined) {
        setHandoff({ content, timestamp: Date.now() });
      }
      setActiveToolId(toolId);
    },
    []
  );

  const activeTool = getToolById(activeToolId);
  const ActiveComponent = activeTool?.component;

  return (
    <div className="flex h-screen overflow-hidden bg-slate-50 text-slate-900 dark:bg-[#090d16] dark:text-slate-100">
      <Sidebar
        tools={TOOLS_REGISTRY}
        activeToolId={activeToolId}
        favorites={favorites}
        collapsed={sidebarCollapsed}
        darkMode={darkMode}
        serverOnline={serverOnline}
        onSelectTool={(id) => setActiveToolId(id)}
        onToggleFavorite={toggleFavorite}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        onToggleDark={() => setDarkMode((d) => !d)}
        onOpenPalette={() => setPaletteOpen(true)}
      />

      <main className="studio-grid min-w-0 flex-1 overflow-y-auto">
        {ActiveComponent ? (
          <ActiveComponent
            handoff={handoff}
            onConsumeHandoff={() => setHandoff(null)}
            onNavigateTool={handleNavigateTool}
            onNotify={notify}
            serverOnline={serverOnline}
          />
        ) : (
          <HomeOverview
            tools={TOOLS_REGISTRY}
            favorites={favorites}
            serverOnline={serverOnline}
            onSelectTool={(id) => setActiveToolId(id)}
            onToggleFavorite={toggleFavorite}
            onOpenPalette={() => setPaletteOpen(true)}
          />
        )}
      </main>

      <CommandPalette
        open={paletteOpen}
        tools={TOOLS_REGISTRY}
        onClose={() => setPaletteOpen(false)}
        onSelect={(id) => setActiveToolId(id)}
      />

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
