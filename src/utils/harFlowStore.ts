import { useSyncExternalStore } from 'react';
import {
  analyzeHarFlow,
  type FlowAnalysisResult,
  type HarEntryNode,
} from './harFlowEngine';
import {
  generateHarFlowClass,
  type FlowClassArtifact,
  type FlowCodegenOptions,
} from './harFlowCodegen';

interface HarFlowViewportState {
  zoom: number;
  pan: { x: number; y: number };
  collapsedMap: Record<number, boolean>;
  expandedDetailsMap: Record<number, boolean>;
  fittedFlowKey: string;
}

interface HarFlowStoreState {
  entries: HarEntryNode[];
  fileName: string;
  targetIndex: number | null;
  revision: number;
  viewport: HarFlowViewportState;
}

const DEFAULT_VIEWPORT: HarFlowViewportState = {
  zoom: 1,
  pan: { x: 24, y: 20 },
  collapsedMap: {},
  expandedDetailsMap: {},
  fittedFlowKey: '',
};

let state: HarFlowStoreState = {
  entries: [],
  fileName: '',
  targetIndex: null,
  revision: 0,
  viewport: { ...DEFAULT_VIEWPORT },
};

// Memoized heavy computation caches so switching tabs never recomputes unchanged flows
let cachedAnalysisKey = '';
let cachedAnalysisValue: FlowAnalysisResult | null = null;

let cachedClassKey = '';
let cachedClassValue: FlowClassArtifact | null = null;

const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export const harFlowStore = {
  getState(): HarFlowStoreState {
    return state;
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  setHarData(entries: HarEntryNode[], fileName: string, defaultTargetIndex: number | null) {
    cachedAnalysisKey = '';
    cachedAnalysisValue = null;
    cachedClassKey = '';
    cachedClassValue = null;
    state = {
      entries,
      fileName,
      targetIndex: defaultTargetIndex,
      revision: state.revision + 1,
      viewport: { ...DEFAULT_VIEWPORT },
    };
    emit();
  },
  setTargetIndex(targetIndex: number | null) {
    if (state.targetIndex === targetIndex) return;
    state = {
      ...state,
      targetIndex,
      viewport: {
        ...DEFAULT_VIEWPORT,
      },
    };
    emit();
  },
  updateViewport(patch: Partial<HarFlowViewportState>) {
    // Update viewport silently without triggering unnecessary global re-renders
    state = {
      ...state,
      viewport: {
        ...state.viewport,
        ...patch,
      },
    };
  },
  getCachedAnalysis(): FlowAnalysisResult | null {
    if (state.targetIndex === null || !state.entries[state.targetIndex]) return null;
    const key = `${state.revision}:${state.targetIndex}`;
    if (cachedAnalysisKey === key && cachedAnalysisValue) {
      return cachedAnalysisValue;
    }
    const result = analyzeHarFlow(state.entries, state.targetIndex, { includeCookies: true });
    cachedAnalysisKey = key;
    cachedAnalysisValue = result;
    return result;
  },
  getCachedClassArtifact(options: FlowCodegenOptions): FlowClassArtifact | null {
    const analysis = this.getCachedAnalysis();
    if (!analysis) return null;
    const key = `${cachedAnalysisKey}:${options.target || 'curl_cffi'}:${options.logStyle || 'loguru'}:${Boolean(options.compactHeaders)}`;
    if (cachedClassKey === key && cachedClassValue) {
      return cachedClassValue;
    }
    const artifact = generateHarFlowClass(analysis, options);
    cachedClassKey = key;
    cachedClassValue = artifact;
    return artifact;
  },
  clear() {
    cachedAnalysisKey = '';
    cachedAnalysisValue = null;
    cachedClassKey = '';
    cachedClassValue = null;
    state = {
      entries: [],
      fileName: '',
      targetIndex: null,
      revision: state.revision + 1,
      viewport: { ...DEFAULT_VIEWPORT },
    };
    emit();
  },
};

export function useHarFlowStore(): HarFlowStoreState {
  return useSyncExternalStore(harFlowStore.subscribe, harFlowStore.getState);
}
