import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  GitBranch,
  ArrowLeft,
  Copy,
  Download,
  Flag,
  Send,
  Code2,
  Workflow,
  ChevronDown,
  ChevronUp,
  ChevronsDownUp,
  ChevronsUpDown,
  Cookie,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Loader2,
} from 'lucide-react';
import type { ToolComponentProps } from '../../types/tool';
import type { PythonLogStyle, PythonTarget } from '../../utils/curlParser';
import { harEntryToHttpPayload } from '../../utils/harFlowEngine';
import { harFlowStore, useHarFlowStore } from '../../utils/harFlowStore';
import { useLocalStorageState } from '../../hooks/useLocalStorageState';
import { PythonCodeBlock, type PythonCodeBlockHandle } from '../../components/PythonCodeBlock';

type DiagramView = 'flow' | 'class';

interface StepColorTheme {
  hex: string;
  badge: string;
  softBg: string;
  softText: string;
  border: string;
  dot: string;
}

const STEP_COLORS: StepColorTheme[] = [
  {
    hex: '#4f46e5',
    badge: 'bg-indigo-600 text-white',
    softBg: 'bg-indigo-50 dark:bg-indigo-500/15',
    softText: 'text-indigo-700 dark:text-indigo-200',
    border: 'border-indigo-200 dark:border-indigo-500/40',
    dot: 'bg-indigo-500',
  },
  {
    hex: '#0891b2',
    badge: 'bg-cyan-600 text-white',
    softBg: 'bg-cyan-50 dark:bg-cyan-500/15',
    softText: 'text-cyan-700 dark:text-cyan-200',
    border: 'border-cyan-200 dark:border-cyan-500/40',
    dot: 'bg-cyan-500',
  },
  {
    hex: '#059669',
    badge: 'bg-emerald-600 text-white',
    softBg: 'bg-emerald-50 dark:bg-emerald-500/15',
    softText: 'text-emerald-700 dark:text-emerald-200',
    border: 'border-emerald-200 dark:border-emerald-500/40',
    dot: 'bg-emerald-500',
  },
  {
    hex: '#7c3aed',
    badge: 'bg-violet-600 text-white',
    softBg: 'bg-violet-50 dark:bg-violet-500/15',
    softText: 'text-violet-700 dark:text-violet-200',
    border: 'border-violet-200 dark:border-violet-500/40',
    dot: 'bg-violet-500',
  },
  {
    hex: '#e11d48',
    badge: 'bg-rose-600 text-white',
    softBg: 'bg-rose-50 dark:bg-rose-500/15',
    softText: 'text-rose-700 dark:text-rose-200',
    border: 'border-rose-200 dark:border-rose-500/40',
    dot: 'bg-rose-500',
  },
  {
    hex: '#d97706',
    badge: 'bg-amber-600 text-white',
    softBg: 'bg-amber-50 dark:bg-amber-500/15',
    softText: 'text-amber-700 dark:text-amber-200',
    border: 'border-amber-200 dark:border-amber-500/40',
    dot: 'bg-amber-500',
  },
];

function getStepTheme(stepNumber: number): StepColorTheme {
  return STEP_COLORS[(stepNumber - 1) % STEP_COLORS.length];
}

function methodColor(method: string): string {
  switch (method.toUpperCase()) {
    case 'GET':
      return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
    case 'POST':
      return 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300';
    case 'PUT':
    case 'PATCH':
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-300';
    case 'DELETE':
      return 'bg-rose-500/15 text-rose-700 dark:text-rose-300';
    default:
      return 'bg-slate-500/15 text-slate-700 dark:text-slate-300';
  }
}

interface ConnectionSpec {
  id: string;
  fromStep: number;
  toStep: number;
  fromPortKey: string;
  toPortKey: string;
  label: string;
  isCookie: boolean;
  color: string;
}

interface MeasuredLine {
  spec: ConnectionSpec;
  path: string;
  labelX: number;
  labelY: number;
}

export function HarFlowDiagramPage({ onNavigateTool, onNotify }: ToolComponentProps) {
  const { entries, targetIndex, revision, viewport } = useHarFlowStore();

  const [view, setView] = useLocalStorageState<DiagramView>('huangbox:harFlow:view', 'flow');
  const [targetLib, setTargetLib] = useLocalStorageState<PythonTarget>('huangbox:harFlow:targetLib', 'curl_cffi');
  const [logStyle, setLogStyle] = useLocalStorageState<PythonLogStyle>('huangbox:harFlow:logStyle', 'loguru');
  const [compactHeaders, setCompactHeaders] = useLocalStorageState<boolean>('huangbox:harFlow:compactHeaders', true);

  // Restore exact viewport & card collapse state from store so switching tabs is instant with zero reset!
  const [collapsedMap, setCollapsedMap] = useState<Record<number, boolean>>(() => viewport.collapsedMap);
  const [expandedDetailsMap, setExpandedDetailsMap] = useState<Record<number, boolean>>(
    () => viewport.expandedDetailsMap
  );
  const [highlightedStep, setHighlightedStep] = useState<number | null>(null);
  const [flashTarget, setFlashTarget] = useState<{
    stepNumber: number;
    varName: string | null;
    isCookie?: boolean;
    nonce: number;
  } | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [hoveredStep, setHoveredStep] = useState<number | null>(null);

  const [zoom, setZoom] = useState(() => viewport.zoom);
  const [pan, setPan] = useState(() => viewport.pan);
  const [isPanning, setIsPanning] = useState(false);
  const [loadingStage, setLoadingStage] = useState<string | null>(null);
  const panStartRef = useRef<{ mouseX: number; mouseY: number; panX: number; panY: number } | null>(null);

  const viewportRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const classCodeRef = useRef<PythonCodeBlockHandle>(null);
  const portRefs = useRef<Map<string, HTMLElement>>(new Map());
  const cardRefs = useRef<Map<number, HTMLElement>>(new Map());
  const [lines, setLines] = useState<MeasuredLine[]>([]);
  const [stageSize, setStageSize] = useState({ width: 1200, height: 600 });

  // Sync viewport changes silently to harFlowStore so returning from another tab restores exact zoom/pan instantly
  useEffect(() => {
    harFlowStore.updateViewport({ zoom, pan, collapsedMap, expandedDetailsMap });
  }, [zoom, pan, collapsedMap, expandedDetailsMap]);

  // Use store-level memoized analysis & class artifact so switching pages never recomputes!
  const analysis = useMemo(
    () => harFlowStore.getCachedAnalysis(),
    [revision, targetIndex, entries.length]
  );

  const classArtifact = useMemo(
    () =>
      harFlowStore.getCachedClassArtifact({
        target: targetLib,
        logStyle,
        compactHeaders,
      }),
    [revision, targetIndex, entries.length, targetLib, logStyle, compactHeaders]
  );

  // Build port-to-port connections ONLY on the FIRST step that consumes each assigned parameter/cookie
  const connections = useMemo<ConnectionSpec[]>(() => {
    if (!analysis || !classArtifact) return [];
    const list: ConnectionSpec[] = [];
    const entryIdxToStep = new Map<number, number>();
    for (const s of analysis.steps) entryIdxToStep.set(s.entry.index, s.stepNumber);

    const seenVarAssigned = new Set<string>();
    const seenCookieAssigned = new Set<string>();

    for (let i = 0; i < analysis.steps.length; i++) {
      const step = analysis.steps[i];
      const art = classArtifact.steps[i];
      const toStep = step.stepNumber;

      // 1. Data parameter arrows: only draw on FIRST consumer of `${fromStep}::${varName}`
      const seenInThisStep = new Set<string>();
      for (const b of art.inputBindings) {
        const assignKey = `${b.fromStepNumber}::var::${b.varName}`;
        if (seenInThisStep.has(assignKey) || seenVarAssigned.has(assignKey)) continue;
        seenInThisStep.add(assignKey);
        seenVarAssigned.add(assignKey);

        list.push({
          id: `${b.fromStepNumber}->${toStep}::${b.varName}`,
          fromStep: b.fromStepNumber,
          toStep,
          fromPortKey: `out-${b.fromStepNumber}-var-${b.varName}`,
          toPortKey: `in-${toStep}-var-${b.varName}`,
          label: `self.${b.varName}`,
          isCookie: false,
          color: getStepTheme(b.fromStepNumber).hex,
        });
      }

      // 2. Cookie arrows: only draw on FIRST consumer of each `${fromStep}::cookie::${cookieName}`
      const cookiesBySource = new Map<number, string[]>();
      for (const inc of step.incoming) {
        if (inc.fromLocation === 'set-cookie' && inc.toLocation === 'cookie') {
          const fromStep = entryIdxToStep.get(inc.fromStepIndex);
          if (!fromStep) continue;
          const ckAssignKey = `${fromStep}::cookie::${inc.toName}`;
          if (seenCookieAssigned.has(ckAssignKey)) continue;
          seenCookieAssigned.add(ckAssignKey);

          const arr = cookiesBySource.get(fromStep) || [];
          arr.push(inc.toName);
          cookiesBySource.set(fromStep, arr);
        }
      }

      cookiesBySource.forEach((cookieNames, fromStep) => {
        list.push({
          id: `${fromStep}->${toStep}::cookies`,
          fromStep,
          toStep,
          fromPortKey: `out-${fromStep}-cookies`,
          toPortKey: `in-${toStep}-cookies-${fromStep}`,
          label: `CK: ${cookieNames.join(', ')}`,
          isCookie: true,
          color: getStepTheme(fromStep).hex,
        });
      });
    }

    return list;
  }, [analysis, classArtifact]);

  const skipEdgeCount = useMemo(
    () => connections.filter((c) => c.toStep - c.fromStep > 1).length,
    [connections]
  );

  // Compute smooth curved SVG Bezier paths in unscaled stage coordinates
  const recomputeLines = useCallback(() => {
    const stage = stageRef.current;
    if (!stage || view !== 'flow') return;

    const sRect = stage.getBoundingClientRect();
    const scale = zoom || 1;
    setStageSize({ width: stage.scrollWidth, height: stage.scrollHeight });

    let skipIdx = 0;
    const measured: MeasuredLine[] = [];

    for (const conn of connections) {
      const fromEl = portRefs.current.get(conn.fromPortKey) ?? cardRefs.current.get(conn.fromStep);
      const toEl = portRefs.current.get(conn.toPortKey) ?? cardRefs.current.get(conn.toStep);
      if (!fromEl || !toEl) continue;

      const fRect = fromEl.getBoundingClientRect();
      const tRect = toEl.getBoundingClientRect();

      const x1 = (fRect.right - sRect.left) / scale;
      const y1 = (fRect.top + fRect.height / 2 - sRect.top) / scale;
      const x2 = (tRect.left - sRect.left) / scale;
      const y2 = (tRect.top + tRect.height / 2 - sRect.top) / scale;

      const span = conn.toStep - conn.fromStep;

      if (span === 1) {
        // Adjacent nodes: smooth horizontal cubic S-curve
        const dx = Math.max(42, (x2 - x1) * 0.5);
        const path = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2 - 4} ${y2}`;
        measured.push({
          spec: conn,
          path,
          labelX: (x1 + x2) / 2,
          labelY: (y1 + y2) / 2 - 10,
        });
      } else {
        // Non-adjacent nodes: graceful overhead Cubic Bezier arc (NO sharp 90-degree vertical lines!)
        const fromCard = cardRefs.current.get(conn.fromStep);
        const toCard = cardRefs.current.get(conn.toStep);
        const fCardRect = fromCard?.getBoundingClientRect();
        const tCardRect = toCard?.getBoundingClientRect();

        const startX = fCardRect
          ? (fCardRect.right - sRect.left) / scale - 48 - (skipIdx % 3) * 18
          : x1;
        const startY = fCardRect ? (fCardRect.top - sRect.top) / scale : y1;
        const endX = tCardRect
          ? (tCardRect.left - sRect.left) / scale + 48 + (skipIdx % 3) * 18
          : x2;
        const endY = tCardRect ? (tCardRect.top - sRect.top) / scale : y2;

        // Higher smooth curve for each skip lane
        const archHeight = 56 + skipIdx * 34 + Math.min(span, 4) * 14;
        const cy = Math.min(startY, endY) - archHeight;
        const cx1 = startX + (endX - startX) * 0.14;
        const cx2 = endX - (endX - startX) * 0.14;

        const path = `M ${startX} ${startY} C ${cx1} ${cy}, ${cx2} ${cy}, ${endX} ${endY - 4}`;
        // Exact Bezier midpoint at t = 0.5
        const midX = 0.125 * startX + 0.375 * cx1 + 0.375 * cx2 + 0.125 * endX;
        const midY = 0.125 * startY + 0.375 * cy + 0.375 * cy + 0.125 * (endY - 4);

        skipIdx++;
        measured.push({
          spec: conn,
          path,
          labelX: midX,
          labelY: midY - 6,
        });
      }
    }

    setLines(measured);
  }, [connections, view, zoom]);

  useLayoutEffect(() => {
    recomputeLines();
    const stage = stageRef.current;
    if (!stage) return;

    const ro = new ResizeObserver(() => {
      requestAnimationFrame(recomputeLines);
    });
    ro.observe(stage);
    cardRefs.current.forEach((el) => ro.observe(el));

    const timer = setTimeout(recomputeLines, 60);
    return () => {
      clearTimeout(timer);
      ro.disconnect();
    };
  }, [recomputeLines, collapsedMap, expandedDetailsMap, compactHeaders, targetLib, logStyle, view]);

  // Global mouse listeners while panning
  useEffect(() => {
    if (!isPanning) return;
    const onMove = (e: MouseEvent) => {
      const start = panStartRef.current;
      if (!start) return;
      setPan({
        x: start.panX + (e.clientX - start.mouseX),
        y: start.panY + (e.clientY - start.mouseY),
      });
    };
    const onUp = () => {
      setIsPanning(false);
      panStartRef.current = null;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [isPanning]);

  // Non-passive wheel listener for smooth cursor-centered zoom
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp || view !== 'flow') return;

    const onWheel = (e: WheelEvent) => {
      // Shift + Wheel: NEVER zoom!
      // Inside a method code block -> scroll THAT method horizontally; outside -> pan the entire canvas horizontally.
      if (e.shiftKey) {
        e.preventDefault();
        const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        const codeScrollEl = (e.target as HTMLElement | null)?.closest(
          '[data-code-scroll="true"]'
        ) as HTMLElement | null;
        if (codeScrollEl) {
          codeScrollEl.scrollLeft += delta;
        } else {
          setPan((prev) => ({ x: prev.x - delta, y: prev.y }));
        }
        return;
      }

      // Allow normal vertical scroll inside a card's code block when not holding Ctrl
      if (!e.ctrlKey && !e.metaKey) {
        const codeScrollEl = (e.target as HTMLElement | null)?.closest('[data-code-scroll="true"]') as HTMLElement | null;
        if (codeScrollEl && codeScrollEl.scrollHeight > codeScrollEl.clientHeight + 2) {
          const atTop = codeScrollEl.scrollTop <= 0 && e.deltaY < 0;
          const atBottom =
            codeScrollEl.scrollTop + codeScrollEl.clientHeight >= codeScrollEl.scrollHeight - 1 && e.deltaY > 0;
          if (!atTop && !atBottom) return;
        }
      }

      e.preventDefault();
      const rect = vp.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;

      setZoom((prevZoom) => {
        const factor = e.deltaY < 0 ? 1.09 : 0.92;
        const nextZoom = Math.min(1.6, Math.max(0.35, Number((prevZoom * factor).toFixed(3))));
        const ratio = nextZoom / prevZoom;
        setPan((prevPan) => ({
          x: mouseX - (mouseX - prevPan.x) * ratio,
          y: mouseY - (mouseY - prevPan.y) * ratio,
        }));
        return nextZoom;
      });
    };

    vp.addEventListener('wheel', onWheel, { passive: false });
    return () => vp.removeEventListener('wheel', onWheel);
  }, [view]);

  const handleCanvasMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.button !== 1) return;
    const target = e.target as HTMLElement;
    // Allow drag from empty canvas background, card headers, or middle mouse anywhere
    const isInteractive = Boolean(target.closest('button, input, a, [data-code-scroll="true"]'));
    if (e.button === 0 && isInteractive) return;

    e.preventDefault();
    setIsPanning(true);
    panStartRef.current = {
      mouseX: e.clientX,
      mouseY: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
  };

  const handleFitView = useCallback(() => {
    const vp = viewportRef.current;
    const stage = stageRef.current;
    if (!vp || !stage) {
      setZoom(1);
      setPan({ x: 24, y: 20 });
      return;
    }
    const vpW = vp.clientWidth;
    const vpH = vp.clientHeight;
    const sW = stage.scrollWidth;
    const sH = stage.scrollHeight;
    if (sW <= 0 || sH <= 0 || vpW <= 0 || vpH <= 0) return;

    const fitScale = Math.min(1, Math.max(0.28, Math.min((vpW - 48) / sW, (vpH - 48) / sH)));
    const rounded = Number(fitScale.toFixed(2));
    setZoom(rounded);
    setPan({
      x: Math.max(20, Math.round((vpW - sW * rounded) / 2)),
      y: Math.max(12, Math.round((vpH - sH * rounded) / 2)),
    });
  }, []);

  const recomputeLinesRef = useRef(recomputeLines);
  recomputeLinesRef.current = recomputeLines;

  const flowKey = analysis ? `${revision}:${targetIndex}:${analysis.steps.length}` : '';

  // Only show loading popup & auto-fit ONCE per unique (HAR revision + targetIndex).
  // Switching back from Request List or another tool skips loading completely and opens instantaneously!
  useEffect(() => {
    if (!flowKey || view !== 'flow') {
      setLoadingStage(null);
      return;
    }
    if (harFlowStore.getState().viewport.fittedFlowKey === flowKey) {
      setLoadingStage(null);
      requestAnimationFrame(() => recomputeLinesRef.current());
      return;
    }

    let finished = false;
    setLoadingStage('正在布局流程图并适配视野...');

    const t1 = setTimeout(() => {
      handleFitView();
    }, 80);

    const t2 = setTimeout(() => {
      finished = true;
      handleFitView();
      harFlowStore.updateViewport({ fittedFlowKey: flowKey });
      requestAnimationFrame(() => recomputeLinesRef.current());
      setLoadingStage(null);
    }, 240);

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      if (!finished) {
        setLoadingStage(null);
      }
    };
  }, [flowKey, view, handleFitView]);

  const jumpToSourceStep = useCallback(
    (sourceStepNumber: number, varName?: string, isCookie = false) => {
      const vp = viewportRef.current;
      const stage = stageRef.current;
      const cardEl = cardRefs.current.get(sourceStepNumber);
      if (!vp || !stage || !cardEl) return;

      // Ensure source step is expanded so the user sees the definition line immediately
      setCollapsedMap((prev) => (prev[sourceStepNumber] ? { ...prev, [sourceStepNumber]: false } : prev));

      const sRect = stage.getBoundingClientRect();
      const cRect = cardEl.getBoundingClientRect();
      const currScale = zoom || 1;
      const cardLocalCenterX = (cRect.left + cRect.width / 2 - sRect.left) / currScale;
      const cardLocalTop = (cRect.top - sRect.top) / currScale;

      const targetZoom = Math.max(currScale, 0.9);
      const vpW = vp.clientWidth;

      setZoom(Number(targetZoom.toFixed(2)));
      setPan({
        x: Math.round(vpW / 2 - cardLocalCenterX * targetZoom),
        y: Math.round(64 - cardLocalTop * targetZoom),
      });

      setHighlightedStep(sourceStepNumber);
      setFlashTarget({
        stepNumber: sourceStepNumber,
        varName: varName || null,
        isCookie,
        nonce: Date.now(),
      });

      setTimeout(() => {
        setHighlightedStep((curr) => (curr === sourceStepNumber ? null : curr));
      }, 1600);

      const targetArt = classArtifact?.steps.find((s) => s.stepNumber === sourceStepNumber);
      onNotify(
        `已定位来源: Step ${sourceStepNumber}${targetArt ? ` · ${targetArt.funcName}()` : ''}${varName ? ` (${isCookie ? `Cookie: ${varName}` : `self.${varName}`})` : ''}`,
        'info'
      );
    },
    [zoom, classArtifact, onNotify]
  );

  const registerPort = (key: string) => (el: HTMLElement | null) => {
    if (el) portRefs.current.set(key, el);
    else portRefs.current.delete(key);
  };

  const registerCard = (stepNum: number) => (el: HTMLElement | null) => {
    if (el) cardRefs.current.set(stepNum, el);
    else cardRefs.current.delete(stepNum);
  };

  const handleCopy = async (text: string, label = '已复制') => {
    try {
      await navigator.clipboard.writeText(text);
      onNotify(label, 'success');
    } catch {
      onNotify('复制失败', 'error');
    }
  };

  const handleDownloadClass = () => {
    if (!classArtifact) return;
    const blob = new Blob([classArtifact.fullClassCode], { type: 'text/x-python;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${classArtifact.className.toLowerCase()}.py`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const toggleCollapseAll = (collapse: boolean) => {
    if (!analysis) return;
    const next: Record<number, boolean> = {};
    for (const s of analysis.steps) next[s.stepNumber] = collapse;
    setCollapsedMap(next);
  };

  if (!analysis || !classArtifact) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400">
          <GitBranch className="h-6 w-6" />
        </div>
        <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
          尚未选择终点接口
        </p>
        <button
          type="button"
          onClick={() => onNavigateTool('har-flow')}
          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          前往 HAR 请求列表选择终点
        </button>
      </div>
    );
  }

  const allCollapsed = analysis.steps.every((s) => collapsedMap[s.stepNumber]);
  const topArchPadding = Math.max(60, 48 + skipEdgeCount * 32);

  const entryIdxToStep = new Map<number, number>();
  for (const s of analysis.steps) entryIdxToStep.set(s.entry.index, s.stepNumber);

  return (
    <div className="flex h-full flex-col gap-3 p-5">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigateTool('har-flow')}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:border-indigo-300 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            请求列表
          </button>

          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-500 text-white shadow-sm">
              <GitBranch className="h-4 w-4" />
            </div>
            <h1 className="text-base font-bold text-slate-900 dark:text-white">流程图</h1>
          </div>

          <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
            {analysis.steps.length} 步
          </span>
          <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
            关联 {analysis.totalMatchedParams} 参
          </span>
          {analysis.totalUnresolvedParams > 0 && (
            <span className="rounded-md bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
              未溯源 {analysis.totalUnresolvedParams} 参
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* View Toggle */}
          <div className="flex rounded-xl border border-slate-200 bg-slate-100 p-0.5 text-xs dark:border-slate-700 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setView('flow')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold transition ${
                view === 'flow'
                  ? 'bg-white text-indigo-600 shadow-2xs dark:bg-slate-900 dark:text-indigo-300'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
              }`}
            >
              <Workflow className="h-3.5 w-3.5" />
              流程图
            </button>
            <button
              type="button"
              onClick={() => setView('class')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold transition ${
                view === 'class'
                  ? 'bg-white text-indigo-600 shadow-2xs dark:bg-slate-900 dark:text-indigo-300'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
              }`}
            >
              <Code2 className="h-3.5 w-3.5" />
              完整 Class
            </button>
          </div>

          {view === 'flow' && (
            <button
              type="button"
              onClick={() => toggleCollapseAll(!allCollapsed)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:border-indigo-300 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            >
              {allCollapsed ? (
                <>
                  <ChevronsUpDown className="h-3.5 w-3.5" />
                  全部展开
                </>
              ) : (
                <>
                  <ChevronsDownUp className="h-3.5 w-3.5" />
                  全部折叠
                </>
              )}
            </button>
          )}

          {/* Library & Logger Controls */}
          <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs dark:bg-slate-800">
            {(['curl_cffi', 'requests'] as PythonTarget[]).map((lib) => (
              <button
                key={lib}
                type="button"
                onClick={() => setTargetLib(lib)}
                className={`rounded-md px-2 py-1 font-mono text-[11px] font-semibold transition ${
                  targetLib === lib
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
                }`}
              >
                {lib}
              </button>
            ))}
          </div>

          <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs dark:bg-slate-800">
            {(['loguru', 'print'] as PythonLogStyle[]).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setLogStyle(st)}
                className={`rounded-md px-2 py-1 font-mono text-[11px] font-semibold transition ${
                  logStyle === st
                    ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-700 dark:text-white'
                    : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <label className="flex cursor-pointer items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
            <input
              type="checkbox"
              checked={compactHeaders}
              onChange={(e) => setCompactHeaders(e.target.checked)}
              className="rounded border-slate-300 accent-indigo-600"
            />
            精简 Headers
          </label>

          <button
            type="button"
            onClick={() => handleCopy(classArtifact.fullClassCode, '已复制完整 Class')}
            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-2xs hover:bg-indigo-700"
          >
            <Copy className="h-3.5 w-3.5" />
            复制 Class
          </button>

          <button
            type="button"
            onClick={handleDownloadClass}
            className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:border-indigo-300 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            title={`下载 ${classArtifact.className.toLowerCase()}.py`}
          >
            <Download className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Main Content */}
      {view === 'class' ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900/90">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-2 text-xs dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <span className="font-mono font-semibold text-indigo-600 dark:text-indigo-400">
                class {classArtifact.className}
              </span>
              <span className="text-slate-400">
                {targetLib} · {logStyle} · {classArtifact.steps.length} 步
              </span>
              <span className="hidden text-[11px] text-slate-400 md:inline">
                Ctrl + 左键点击参数可在定义与使用处互跳
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => classCodeRef.current?.foldAllMethods()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:border-indigo-300 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              >
                <ChevronsDownUp className="h-3 w-3" />
                折叠方法
              </button>
              <button
                type="button"
                onClick={() => classCodeRef.current?.unfoldAll()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:border-indigo-300 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              >
                <ChevronsUpDown className="h-3 w-3" />
                全部展开
              </button>
            </div>
          </div>
          <div className="code-scrollbar min-h-0 flex-1 overflow-auto bg-slate-950/[0.015] dark:bg-slate-950/50">
            <PythonCodeBlock
              ref={classCodeRef}
              code={classArtifact.fullClassCode}
              foldable
              enableInFileJump
              onJumpNotice={(msg) => onNotify(msg, 'info')}
            />
          </div>
        </div>
      ) : (
        /* Interactive Pan & Zoom Flowchart Viewport */
        <div
          ref={viewportRef}
          onMouseDown={handleCanvasMouseDown}
          className={`relative min-h-0 flex-1 overflow-hidden rounded-2xl border border-slate-200/90 bg-slate-50/80 shadow-inner select-none dark:border-slate-800 dark:bg-[#0b111e] ${
            isPanning ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          {/* Animated Loading Overlay Modal */}
          {loadingStage && (
            <div className="absolute inset-0 z-40 flex items-center justify-center bg-slate-950/25 backdrop-blur-xs transition-opacity">
              <div className="flex w-72 flex-col items-center gap-3 rounded-2xl border border-slate-200/90 bg-white/95 px-6 py-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900/95">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400">
                  <Loader2 className="h-6 w-6 animate-spin" />
                </div>
                <div className="text-center">
                  <div className="text-sm font-bold text-slate-800 dark:text-slate-100">
                    正在构建流程图
                  </div>
                  <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {loadingStage}
                  </div>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                  <div className="h-full w-2/3 animate-pulse rounded-full bg-gradient-to-r from-indigo-500 to-cyan-500" />
                </div>
              </div>
            </div>
          )}
          {/* Floating Zoom & Fit Controls */}
          <div className="absolute right-4 bottom-4 z-30 flex items-center gap-1 rounded-xl border border-slate-200/90 bg-white/95 p-1 text-xs shadow-lg backdrop-blur-sm dark:border-slate-700 dark:bg-slate-900/95">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.35, Number((z - 0.1).toFixed(2))))}
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              title="缩小"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setZoom(1);
                setPan({ x: 24, y: 20 });
              }}
              className="min-w-[48px] rounded-lg px-1.5 py-1 font-mono text-[11px] font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              title="重置 100%"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(1.6, Number((z + 0.1).toFixed(2))))}
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              title="放大"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <div className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" />
            <button
              type="button"
              onClick={handleFitView}
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              title="适应画布"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Transformed Infinite Stage */}
          <div
            ref={stageRef}
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: '0 0',
              paddingTop: `${topArchPadding}px`,
            }}
            className="relative inline-flex items-start gap-24 px-10 pb-16"
          >
            {/* Smooth Curved SVG Bezier Connector Layer */}
            <svg
              width={stageSize.width}
              height={stageSize.height}
              className="pointer-events-none absolute top-0 left-0 z-10 overflow-visible"
            >
              <defs>
                {STEP_COLORS.map((c, idx) => (
                  <marker
                    key={idx}
                    id={`flow-arrow-${idx}`}
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="6.5"
                    markerHeight="6.5"
                    orient="auto"
                  >
                    <path d="M 0 1.2 L 9 5 L 0 8.8 z" fill={c.hex} />
                  </marker>
                ))}
              </defs>

              {lines.map(({ spec, path, labelX, labelY }) => {
                const colorIdx = (spec.fromStep - 1) % STEP_COLORS.length;
                const isActive =
                  hoveredId === spec.id ||
                  hoveredStep === spec.fromStep ||
                  hoveredStep === spec.toStep;
                const isDimmed = (hoveredId !== null || hoveredStep !== null) && !isActive;

                return (
                  <g
                    key={spec.id}
                    style={{
                      opacity: isDimmed ? 0.16 : 1,
                      transition: 'opacity 150ms ease',
                    }}
                  >
                    <path
                      d={path}
                      fill="none"
                      stroke={spec.color}
                      strokeWidth={isActive ? 2.8 : 2}
                      strokeDasharray={spec.isCookie ? '5 3' : undefined}
                      markerEnd={`url(#flow-arrow-${colorIdx})`}
                    />
                    <g transform={`translate(${labelX}, ${labelY})`}>
                      <rect
                        x={-Math.min(92, Math.max(38, spec.label.length * 3.8 + 10))}
                        y={-9}
                        width={Math.min(184, Math.max(76, spec.label.length * 7.6 + 20))}
                        height={18}
                        rx={9}
                        fill="#ffffff"
                        stroke={spec.color}
                        strokeWidth={isActive ? 1.6 : 1.1}
                        className="dark:fill-slate-900"
                      />
                      <text
                        x={0}
                        y={3.5}
                        textAnchor="middle"
                        fontSize="10"
                        fontFamily="monospace"
                        fontWeight="700"
                        fill={spec.color}
                      >
                        {spec.label.length > 24 ? `${spec.label.slice(0, 22)}…` : spec.label}
                      </text>
                    </g>
                  </g>
                );
              })}
            </svg>

            {/* Left-to-Right Step Cards */}
            {analysis.steps.map((step, idx) => {
              const art = classArtifact.steps[idx];
              const theme = getStepTheme(step.stepNumber);
              const isCollapsed = Boolean(collapsedMap[step.stepNumber]);
              const isDetailsExpanded = Boolean(expandedDetailsMap[step.stepNumber]);
              const isHighlighted = highlightedStep === step.stepNumber;

              const knownSourceVars: Record<string, number> = {
                ...art.sharedConstSources,
              };
              for (const b of art.inputBindings) {
                knownSourceVars[b.varName] = b.fromStepNumber;
              }

              const uniqueInputPorts = Array.from(
                new Map(art.inputBindings.map((b) => [b.varName, b])).values()
              );

              const incomingCookieGroups = new Map<number, string[]>();
              for (const inc of step.incoming) {
                if (inc.fromLocation === 'set-cookie' && inc.toLocation === 'cookie') {
                  const fromStep = entryIdxToStep.get(inc.fromStepIndex);
                  if (!fromStep) continue;
                  const arr = incomingCookieGroups.get(fromStep) || [];
                  if (!arr.includes(inc.toName)) arr.push(inc.toName);
                  incomingCookieGroups.set(fromStep, arr);
                }
              }

              const outgoingCookies = Array.from(
                new Set(
                  step.outgoing
                    .filter((o) => o.fromLocation === 'set-cookie' && o.toLocation === 'cookie')
                    .map((o) => o.toName)
                )
              );

              const hasPorts =
                uniqueInputPorts.length > 0 ||
                incomingCookieGroups.size > 0 ||
                art.outputVars.length > 0 ||
                outgoingCookies.length > 0;

              return (
                <div
                  key={step.stepNumber}
                  ref={registerCard(step.stepNumber)}
                  onMouseEnter={() => setHoveredStep(step.stepNumber)}
                  onMouseLeave={() => setHoveredStep(null)}
                  className={`relative z-20 flex shrink-0 flex-col overflow-hidden rounded-2xl border bg-white shadow-md transition-all dark:bg-slate-900 ${
                    isCollapsed ? 'w-[300px]' : 'w-[470px]'
                  } ${
                    isHighlighted
                      ? 'border-cyan-400 ring-4 ring-cyan-400/50'
                      : step.isTarget
                        ? 'border-indigo-500 ring-2 ring-indigo-500/20'
                        : 'border-slate-200/90 dark:border-slate-700/90'
                  }`}
                >
                  <div className="h-1 w-full" style={{ backgroundColor: theme.hex }} />

                  {/* Card Header */}
                  <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-3.5 py-2.5 dark:border-slate-800">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-0.5 text-xs font-bold ${theme.badge}`}>
                        {step.isTarget && <Flag className="h-3 w-3" />}
                        Step {step.stepNumber}
                        {step.isTarget ? ' · 终点' : ''}
                      </span>

                      <span className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${methodColor(step.entry.method)}`}>
                        {step.entry.method}
                      </span>

                      {step.polling && (
                        <span
                          title={`自动合并 ${step.polling.count} 次轮询请求（间隔约 ${step.polling.intervalSec}s）`}
                          className="shrink-0 rounded bg-cyan-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-cyan-700 dark:text-cyan-300"
                        >
                          轮询 ×{step.polling.count}
                        </span>
                      )}

                      <span
                        title={step.entry.url}
                        className="font-mono truncate text-xs font-semibold text-slate-700 dark:text-slate-200"
                      >
                        {art.funcName}()
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-0.5">
                      {art.hasOmittedKnownParams && !isCollapsed && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedDetailsMap((prev) => ({
                              ...prev,
                              [step.stepNumber]: !prev[step.stepNumber],
                            }))
                          }
                          className={`rounded-lg px-1.5 py-0.5 text-[11px] font-medium transition ${
                            isDetailsExpanded
                              ? 'bg-indigo-50 text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-300'
                              : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800'
                          }`}
                          title={isDetailsExpanded ? '精简已知固定参数' : '展开全部已知固定参数'}
                        >
                          {isDetailsExpanded ? '精简' : '详情'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleCopy(art.methodCode, `已复制 ${art.funcName}`)}
                        className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                        title="复制此方法"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onNavigateTool('http-client', JSON.stringify(harEntryToHttpPayload(step.entry)))
                        }
                        className="rounded-lg p-1 text-indigo-500 hover:bg-indigo-50 dark:hover:bg-indigo-500/15"
                        title="转入 HTTP 请求调试"
                      >
                        <Send className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedMap((prev) => ({
                            ...prev,
                            [step.stepNumber]: !prev[step.stepNumber],
                          }))
                        }
                        className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-slate-800"
                        title={isCollapsed ? '展开代码' : '折叠代码'}
                      >
                        {isCollapsed ? (
                          <ChevronDown className="h-4 w-4" />
                        ) : (
                          <ChevronUp className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* URL Sub-bar */}
                  <div
                    title={step.entry.url}
                    className="flex items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-3.5 py-1.5 font-mono text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-400"
                  >
                    <span className="truncate">{step.entry.pathname}</span>
                    <span className="shrink-0 font-semibold text-emerald-600 dark:text-emerald-400">
                      {step.entry.status || '-'}
                    </span>
                  </div>

                  {/* Input & Output Parameter Ports */}
                  {hasPorts && (
                    <div className="grid grid-cols-2 gap-2 border-b border-slate-100 bg-white px-3 py-2 text-[11px] dark:border-slate-800 dark:bg-slate-900">
                      <div className="space-y-1">
                        {uniqueInputPorts.map((b) => {
                          const srcTheme = getStepTheme(b.fromStepNumber);
                          const connId = `${b.fromStepNumber}->${step.stepNumber}::${b.varName}`;
                          return (
                            <div
                              key={connId}
                              ref={registerPort(`in-${step.stepNumber}-var-${b.varName}`)}
                              onMouseEnter={() => setHoveredId(connId)}
                              onMouseLeave={() => setHoveredId(null)}
                              onClick={(e) => {
                                if (e.ctrlKey || e.metaKey) {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  jumpToSourceStep(b.fromStepNumber, b.varName, false);
                                }
                              }}
                              title={`Ctrl + 点击跳转到来源 Step ${b.fromStepNumber} (${b.sourceDisplay})`}
                              className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-0.5 font-mono transition ${srcTheme.softBg} ${srcTheme.softText} ${srcTheme.border}`}
                            >
                              <span className={`h-2 w-2 shrink-0 rounded-full ${srcTheme.dot}`} />
                              <span className="truncate font-semibold">self.{b.varName}</span>
                            </div>
                          );
                        })}

                        {Array.from(incomingCookieGroups.entries()).map(([fromStep, names]) => {
                          const srcTheme = getStepTheme(fromStep);
                          const connId = `${fromStep}->${step.stepNumber}::cookies`;
                          return (
                            <div
                              key={connId}
                              ref={registerPort(`in-${step.stepNumber}-cookies-${fromStep}`)}
                              onMouseEnter={() => setHoveredId(connId)}
                              onMouseLeave={() => setHoveredId(null)}
                              onClick={(e) => {
                                if (e.ctrlKey || e.metaKey) {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  jumpToSourceStep(fromStep, names.join(', '), true);
                                }
                              }}
                              title={`Ctrl + 点击跳转到来源 Step ${fromStep} (Set-Cookie: ${names.join(', ')})`}
                              className={`flex cursor-pointer items-center gap-1 rounded-lg border border-dashed px-2 py-0.5 font-mono transition ${srcTheme.softBg} ${srcTheme.softText} ${srcTheme.border}`}
                            >
                              <Cookie className="h-3 w-3 shrink-0" />
                              <span className="truncate">{names.join(', ')}</span>
                            </div>
                          );
                        })}
                      </div>

                      <div className="flex flex-col items-end space-y-1">
                        {art.outputVars.map((o) => (
                          <div
                            key={o.varName}
                            ref={registerPort(`out-${step.stepNumber}-var-${o.varName}`)}
                            title={`提取: self.${o.varName} = ${o.extractExpr}`}
                            className={`flex max-w-full items-center gap-1.5 rounded-lg border px-2 py-0.5 font-mono ${theme.softBg} ${theme.softText} ${theme.border}`}
                          >
                            <span className="truncate font-semibold">self.{o.varName}</span>
                            <span className={`h-2 w-2 shrink-0 rounded-full ${theme.dot}`} />
                          </div>
                        ))}

                        {outgoingCookies.length > 0 && (
                          <div
                            key={
                              flashTarget?.stepNumber === step.stepNumber && flashTarget.isCookie
                                ? `ck-flash-${flashTarget.nonce}`
                                : 'ck-out'
                            }
                            ref={registerPort(`out-${step.stepNumber}-cookies`)}
                            title={`Set-Cookie: ${outgoingCookies.join(', ')}`}
                            className={`flex max-w-full items-center gap-1 rounded-lg border border-dashed px-2 py-0.5 font-mono ${theme.softBg} ${theme.softText} ${theme.border} ${
                              flashTarget?.stepNumber === step.stepNumber && flashTarget.isCookie
                                ? 'animate-blink-twice'
                                : ''
                            }`}
                          >
                            <span className="truncate">{outgoingCookies.join(', ')}</span>
                            <Cookie className="h-3 w-3 shrink-0" />
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Collapsible Code Body (Compact ellipsis by default, expandable to full details) */}
                  {!isCollapsed && (
                    <div
                      data-code-scroll="true"
                      className="code-scrollbar max-h-[420px] cursor-text overflow-auto bg-slate-950/[0.015] select-text dark:bg-slate-950/40"
                    >
                      <PythonCodeBlock
                        code={isDetailsExpanded ? art.methodCode : art.compactMethodCode}
                        compact
                        knownSourceVars={knownSourceVars}
                        flashVarName={
                          flashTarget?.stepNumber === step.stepNumber && !flashTarget.isCookie
                            ? flashTarget.varName
                            : null
                        }
                        flashNonce={
                          flashTarget?.stepNumber === step.stepNumber ? flashTarget.nonce : 0
                        }
                        onCtrlClickVar={(varName) => {
                          const srcStep = knownSourceVars[varName];
                          if (srcStep) jumpToSourceStep(srcStep, varName, false);
                        }}
                        onExpandEllipsis={() =>
                          setExpandedDetailsMap((prev) => ({ ...prev, [step.stepNumber]: true }))
                        }
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
