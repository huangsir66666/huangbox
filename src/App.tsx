import { useCallback, useEffect, useState } from 'react';
import { Menu } from 'lucide-react';
import { Sidebar } from './components/Sidebar';
import { CommandPalette } from './components/CommandPalette';
import { HomeOverview } from './components/HomeOverview';
import { ToastContainer, type ToastItem } from './components/Toast';
import { TOOLS_REGISTRY, getToolById } from './tools/registry';
import type { ToolHandoff } from './types/tool';
import { useLocalStorageState } from './hooks/useLocalStorageState';

const FAVORITES_KEY = 'huangbox:favorites';
const THEME_KEY = 'huangbox:theme';

export default function App() {
  const [activeToolId, setActiveToolId] = useLocalStorageState<string | null>('huangbox:activeToolId', null);
  const [sidebarCollapsed, setSidebarCollapsed] = useLocalStorageState<boolean>('huangbox:sidebarCollapsed', false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [serverOnline, setServerOnline] = useState(false);
  const [handoff, setHandoff] = useState<ToolHandoff | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const [favorites, setFavorites] = useLocalStorageState<string[]>(FAVORITES_KEY, ['json-formatter']);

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

  // Global Ctrl+K shortcut & prevent iOS pinch/double-tap zoom
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    const preventGesture = (e: Event) => {
      e.preventDefault();
    };
    let lastTouchEnd = 0;
    const onTouchEnd = (e: TouchEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      const now = Date.now();
      if (now - lastTouchEnd <= 300) {
        e.preventDefault();
      }
      lastTouchEnd = now;
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('gesturestart', preventGesture, { passive: false });
    document.addEventListener('touchend', onTouchEnd, { passive: false });
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('gesturestart', preventGesture);
      document.removeEventListener('touchend', onTouchEnd);
    };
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
    <div className="relative flex h-dvh overflow-hidden bg-slate-50 text-slate-900 dark:bg-[#090d16] dark:text-slate-100">
      {/* Mobile top-left floating launcher icon (shown when mobile drawer is closed) */}
      {!mobileDrawerOpen && (
        <button
          type="button"
          onClick={() => setMobileDrawerOpen(true)}
          aria-label="打开工具导航"
          title="打开工具导航"
          className="fixed top-3 left-3 z-40 flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200/90 bg-white/90 text-slate-700 shadow-md shadow-slate-900/5 backdrop-blur-md transition active:scale-95 dark:border-slate-700/90 dark:bg-slate-900/90 dark:text-slate-200 md:hidden"
        >
          <Menu className="h-4.5 w-4.5" />
        </button>
      )}

      {/* Mobile drawer backdrop */}
      {mobileDrawerOpen && (
        <div
          onClick={() => setMobileDrawerOpen(false)}
          className="fixed inset-0 z-40 bg-slate-950/45 backdrop-blur-[1px] md:hidden"
        />
      )}

      <Sidebar
        tools={TOOLS_REGISTRY}
        activeToolId={activeToolId}
        favorites={favorites}
        collapsed={sidebarCollapsed}
        mobileOpen={mobileDrawerOpen}
        darkMode={darkMode}
        serverOnline={serverOnline}
        onSelectTool={(id) => {
          setActiveToolId(id);
          setMobileDrawerOpen(false);
        }}
        onToggleFavorite={toggleFavorite}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        onCloseMobile={() => setMobileDrawerOpen(false)}
        onToggleDark={() => setDarkMode((d) => !d)}
        onOpenPalette={() => {
          setMobileDrawerOpen(false);
          setPaletteOpen(true);
        }}
      />

      <main className="studio-grid min-w-0 flex-1 overflow-y-auto pt-11 md:pt-0">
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
