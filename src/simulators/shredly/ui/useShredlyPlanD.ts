import {
  type ChangeEvent,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  attemptAudioUnlock,
  type AudioUnlockStatus,
} from '../../../shared/audio/audioUnlock';
import {
  beginDragFeed,
  createIdleDragFeedState,
  type DragFeedState,
  finishDragFeed,
  updateDragFeed,
} from '../../../shared/input/dragFeedGesture';
import {
  getDprCapForQuality,
  QUALITY_PRESETS,
} from '../../../shared/quality/qualityPreset';
import { detectDeviceCapabilities } from '../../../studio/capabilities';
import type { Lifecycle, PauseReason, QualityTier } from '../../../studio/types';
import { DEFAULT_PAPER_SCALE_PERCENT } from '../domain/paperSize';
import { ShredderController } from '../domain/shredderController';
import type { CutMode, Language, MaterialPreference, PaperSizePreset, StripWidthMm } from '../domain/types';
import type { BinCapacityEvaluation } from '../engine/physics/binCapacity';
import type { PhysicsWorldStats } from '../engine/physics/physicsWorld';
import type { AudioTelemetry, FrameMetrics, TimelineSnapshot } from '../engine/types';
import { BrowserSimulationBridge } from '../platform/browserSimulationBridge';
import { useJobStore } from '../stores/jobStore';
import { useSettingsStore } from '../stores/settingsStore';
import { useStatsStore } from '../stores/statsStore';

export interface TactileStudioTestBridge {
  simulatorId: 'shredly';
  plan: 'plan-d';
  mountTimeMs: number;
  getSnapshot: () => TimelineSnapshot;
  getFrameMetrics: () => FrameMetrics;
  getPhysicsStats: () => PhysicsWorldStats;
  getTextureStats: () => { entryCount: number; totalEstimatedBytes: number };
  getAudioTelemetry: () => AudioTelemetry | undefined;
  getAudioUnlockStatus: () => AudioUnlockStatus;
  getJobState: () => string | null;
  getPendingQueueCount: () => number;
  getBinCapacity: () => BinCapacityEvaluation;
  getQualityTier: () => QualityTier;
  getAudioCaptureStream: () => MediaStream | null;
  isDisposed: () => boolean;
}

declare global {
  interface Window {
    __tactileStudioTest?: TactileStudioTestBridge;
  }
}

export function useShredlyPlanD() {
  const [mountTimeMs] = useState<number>(() =>
    typeof performance !== 'undefined' ? performance.now() : 0,
  );
  const [controller] = useState<ShredderController>(
    () => new ShredderController({ bridge: new BrowserSimulationBridge() }),
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const feedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const feedContainerRef = useRef<HTMLDivElement | null>(null);
  const binCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const binContainerRef = useRef<HTMLDivElement | null>(null);
  const headRef = useRef<HTMLDivElement | null>(null);
  const rollerRef = useRef<HTMLDivElement | null>(null);
  const disposedRef = useRef(false);

  const [isDragOver, setIsDragOver] = useState(false);
  const [qualityTier, setQualityTier] = useState<QualityTier>(
    () => detectDeviceCapabilities().recommendedQuality,
  );
  const [audioUnlockStatus, setAudioUnlockStatus] = useState<AudioUnlockStatus>('idle');
  const [dragFeed, setDragFeed] = useState<DragFeedState>(createIdleDragFeedState);
  const dragFeedRef = useRef<DragFeedState>(dragFeed);
  useEffect(() => {
    dragFeedRef.current = dragFeed;
  }, [dragFeed]);

  const settings = useSettingsStore();
  const currentJob = useJobStore((s) => s.currentJob);
  const pendingQueue = useJobStore((s) => s.pendingQueue);
  const batchStatus = useJobStore((s) => s.batchStatus);
  const batchProgress = useJobStore((s) => s.batchProgress);
  const visualPhase = useJobStore((s) => s.visualPhase);
  const lastErrorCode = useJobStore((s) => s.lastErrorCode);
  const lastErrorFile = useJobStore((s) => s.lastErrorFile);
  const isLoadingPreview = useJobStore((s) => s.isLoadingPreview);
  const isPaused = useJobStore((s) => s.isPaused);
  const binFragmentCount = useJobStore((s) => s.binFragmentCount);
  const binVisualCount = useJobStore((s) => s.binVisualCount);
  const binActionState = useJobStore((s) => s.binActionState);
  const binCapacity = useJobStore((s) => s.binCapacity);
  const setError = useJobStore((s) => s.setError);
  const stats = useStatsStore();

  const qualityTierRef = useRef<QualityTier>(qualityTier);
  useEffect(() => {
    qualityTierRef.current = qualityTier;
  }, [qualityTier]);

  const audioUnlockStatusRef = useRef<AudioUnlockStatus>(audioUnlockStatus);
  useEffect(() => {
    audioUnlockStatusRef.current = audioUnlockStatus;
  }, [audioUnlockStatus]);

  // StrictMode-safe lifecycle & optional dev/test telemetry bridge (never in public prod build)
  useEffect(() => {
    disposedRef.current = false;
    void controller.init();

    const lifecycle: Lifecycle = {
      pause: (reason: PauseReason) => {
        if (reason === 'hidden' || reason === 'route') {
          controller.handleVisibilityChange(true);
        } else if (!useJobStore.getState().isPaused) {
          controller.togglePause();
        }
      },
      resume: () => {
        controller.handleVisibilityChange(false);
      },
      resize: (width: number, height: number, dpr: number) => {
        const capped = Math.min(getDprCapForQuality(qualityTierRef.current), dpr);
        controller.renderer.resize(width, height, capped);
      },
      dispose: () => {
        if (disposedRef.current) return;
        disposedRef.current = true;
        controller.dispose();
      },
    };

    if (typeof __TACTILE_TEST_HOOKS__ !== 'undefined' && __TACTILE_TEST_HOOKS__) {
      window.__tactileStudioTest = {
        simulatorId: 'shredly',
        plan: 'plan-d',
        mountTimeMs,
        getSnapshot: () => controller.getTimelineSnapshot(),
        getFrameMetrics: () => controller.getFrameMetrics(),
        getPhysicsStats: () => controller.getPhysicsStats(),
        getTextureStats: () =>
          controller.renderer.getTextureStats?.() ?? {
            entryCount: 0,
            totalEstimatedBytes: 0,
          },
        getAudioTelemetry: () => controller.getAudioTelemetry(),
        getAudioUnlockStatus: () => audioUnlockStatusRef.current,
        getJobState: () => useJobStore.getState().currentJob?.state ?? null,
        getPendingQueueCount: () => useJobStore.getState().pendingQueue.length,
        getBinCapacity: () => controller.getBinCapacity(),
        getQualityTier: () => qualityTierRef.current,
        getAudioCaptureStream: () => controller.audio.getCaptureMediaStream?.() ?? null,
        isDisposed: () => disposedRef.current,
      };
    }

    return () => {
      if (typeof __TACTILE_TEST_HOOKS__ !== 'undefined' && __TACTILE_TEST_HOOKS__) {
        delete window.__tactileStudioTest;
      }
      lifecycle.dispose();
    };
  }, [controller, mountTimeMs]);

  // Sync audio & reduced motion settings
  useEffect(() => {
    controller.syncAudioSettings(settings.volume, settings.muted);
  }, [controller, settings.volume, settings.muted]);

  useEffect(() => {
    const preset = QUALITY_PRESETS[qualityTier];
    controller.syncReducedMotion(settings.reducedMotion || preset.reduceChassisShake);
    controller.syncFlexSegments(preset.flexSegments);
  }, [controller, settings.reducedMotion, qualityTier]);

  useEffect(() => {
    controller.syncPaperSize(settings.paperSize ?? 'auto');
  }, [controller, settings.paperSize]);

  useEffect(() => {
    controller.syncPaperScalePercent(
      settings.paperScalePercent ?? DEFAULT_PAPER_SCALE_PERCENT,
    );
  }, [controller, settings.paperScalePercent]);

  // Attach renderer canvases & responsive ResizeObservers (resize never resets jobs or pile)
  useEffect(() => {
    const feedCanvas = feedCanvasRef.current;
    const feedContainer = feedContainerRef.current;
    const binCanvas = binCanvasRef.current;
    const binContainer = binContainerRef.current;
    const headEl = headRef.current;
    const rollerEl = rollerRef.current;

    if (feedCanvas) controller.renderer.attachFeedCanvas?.(feedCanvas);
    if (binCanvas) controller.renderer.attach(binCanvas);
    controller.renderer.attachRollerElement?.(rollerEl);
    controller.renderer.attachChassisElement?.(headEl);

    const syncSizes = () => {
      const dprCap = getDprCapForQuality(qualityTierRef.current);
      const effectiveDpr = Math.min(dprCap, window.devicePixelRatio || 1);

      if (feedContainer) {
        const rect = feedContainer.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          controller.renderer.resizeFeed?.(rect.width, rect.height, effectiveDpr);
          controller.setStageDimensions(rect.width, rect.height);
        }
      }
      if (binContainer) {
        const rect = binContainer.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          controller.renderer.resize(rect.width, rect.height, effectiveDpr);
        }
      }
      if (headEl) {
        const rect = headEl.getBoundingClientRect();
        if (rect.height > 0) {
          controller.renderer.setThroatGapPx?.(rect.height * 0.45);
        }
      }
    };

    syncSizes();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(syncSizes);
      if (feedContainer) ro.observe(feedContainer);
      if (binContainer) ro.observe(binContainer);
      if (headEl) ro.observe(headEl);
    }
    window.addEventListener('resize', syncSizes);

    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', syncSizes);
      controller.renderer.attachRollerElement?.(null);
      controller.renderer.attachChassisElement?.(null);
    };
  }, [controller, qualityTier]);

  // Pause simulation & audio cleanly on tab hide or pagehide; reset drag on blur
  useEffect(() => {
    const onVisibility = () => {
      controller.handleVisibilityChange(document.hidden);
      if (document.hidden) {
        setDragFeed(createIdleDragFeedState());
      }
    };
    const onPageHide = () => {
      controller.handleVisibilityChange(true);
      setDragFeed(createIdleDragFeedState());
    };
    const onBlur = () => {
      setDragFeed(createIdleDragFeedState());
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('blur', onBlur);
    };
  }, [controller]);

  // Prevent browser navigating away on file drop
  useEffect(() => {
    const prevent = (e: globalThis.DragEvent) => {
      e.preventDefault();
    };
    window.addEventListener('dragover', prevent);
    window.addEventListener('drop', prevent);
    return () => {
      window.removeEventListener('dragover', prevent);
      window.removeEventListener('drop', prevent);
    };
  }, []);

  const isShredding =
    visualPhase === 'extracting' ||
    visualPhase === 'aligned' ||
    currentJob?.state === 'feeding' ||
    currentJob?.state === 'shredding';

  const hasQueued = currentJob?.state === 'queued' || pendingQueue.length > 0;
  const hasAnyPaper =
    binCapacity.visualFragmentCount > 0 ||
    binFragmentCount > 0 ||
    binCapacity.archivedJobCount > 0;

  const unlockAudio = useCallback(() => {
    void attemptAudioUnlock(controller.audio).then((status) => {
      if (!disposedRef.current) {
        setAudioUnlockStatus(status);
      }
    });
  }, [controller]);

  const handleOpenPicker = useCallback(() => {
    unlockAudio();
    fileInputRef.current?.click();
  }, [unlockAudio]);

  const handleLoadSample = useCallback(() => {
    unlockAudio();
    void controller.loadNextSample(settings.language);
  }, [controller, settings.language, unlockAudio]);

  const handleStartOrToggleShred = useCallback(() => {
    unlockAudio();
    const st = useJobStore.getState();
    const active =
      st.visualPhase === 'extracting' ||
      st.visualPhase === 'aligned' ||
      st.currentJob?.state === 'feeding' ||
      st.currentJob?.state === 'shredding';

    if (active) {
      controller.togglePause();
      return;
    }
    if (st.currentJob?.state === 'queued') {
      void controller.startShred();
    } else if (st.pendingQueue.length > 0) {
      void controller.startBatch();
    } else {
      void controller.loadNextSample(settings.language);
    }
  }, [controller, settings.language, unlockAudio]);

  const handleStartShredOnly = useCallback(() => {
    unlockAudio();
    const st = useJobStore.getState();
    if (st.currentJob?.state === 'queued') {
      void controller.startShred();
    } else if (st.pendingQueue.length > 0) {
      void controller.startBatch();
    }
  }, [controller, unlockAudio]);

  const handleTogglePause = useCallback(() => {
    unlockAudio();
    controller.togglePause();
  }, [controller, unlockAudio]);

  const handleCancelOrClear = useCallback(() => {
    unlockAudio();
    const st = useJobStore.getState();
    if (
      st.currentJob?.state === 'feeding' ||
      st.currentJob?.state === 'shredding' ||
      st.visualPhase === 'extracting'
    ) {
      void controller.cancelCurrentJob();
    } else if (st.pendingQueue.length > 0 && !st.currentJob) {
      void controller.clearPendingQueue();
    } else {
      void controller.clearCurrentPreview();
    }
  }, [controller, unlockAudio]);

  const handleRemovePendingCard = useCallback(
    (jobId: string) => {
      unlockAudio();
      void controller.removePendingCard(jobId);
    },
    [controller, unlockAudio],
  );

  const handleClearQueue = useCallback(() => {
    unlockAudio();
    void controller.clearPendingQueue();
  }, [controller, unlockAudio]);

  const handleShakeBin = useCallback(() => {
    unlockAudio();
    controller.shakeBin();
  }, [controller, unlockAudio]);

  const handleCompactBin = useCallback(() => {
    unlockAudio();
    controller.compactBin();
  }, [controller, unlockAudio]);

  const handleEmptyBin = useCallback(() => {
    unlockAudio();
    controller.emptyBin();
  }, [controller, unlockAudio]);

  const handleToggleMute = useCallback(() => {
    unlockAudio();
    settings.toggleMute();
  }, [settings, unlockAudio]);

  const handleVolumeChange = useCallback(
    (v: number) => {
      unlockAudio();
      settings.setVolume(v);
    },
    [settings, unlockAudio],
  );

  const handleCutModeChange = useCallback(
    (mode: CutMode) => {
      unlockAudio();
      settings.setCutMode(mode);
    },
    [settings, unlockAudio],
  );

  const handleMaterialChange = useCallback(
    (material: MaterialPreference) => {
      unlockAudio();
      settings.setMaterial(material);
    },
    [settings, unlockAudio],
  );

  const handleSpeedChange = useCallback(
    (speed: number) => {
      settings.setSpeed(speed);
    },
    [settings],
  );

  const handlePaperSizeChange = useCallback(
    (paperSize: PaperSizePreset) => {
      settings.setPaperSize(paperSize);
    },
    [settings],
  );

  const handlePaperScaleChange = useCallback(
    (percent: number) => {
      settings.setPaperScalePercent(percent);
    },
    [settings],
  );

  const handleStripWidthChange = useCallback(
    (stripWidthMm: StripWidthMm) => {
      unlockAudio();
      settings.setStripWidthMm(stripWidthMm);
    },
    [settings, unlockAudio],
  );

  const handleReducedMotionChange = useCallback(
    (enabled: boolean) => {
      settings.setReducedMotion(enabled);
    },
    [settings],
  );

  const handleLanguageChange = useCallback(
    (lang: Language) => {
      settings.setLanguage(lang);
    },
    [settings],
  );

  const handleDragOver = useCallback((e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    setIsDragOver(true);
  }, []);

  const handleDragLeave = useCallback((e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setIsDragOver(false);
  }, []);

  const handleDrop = useCallback(
    (e: DragEvent<HTMLElement>) => {
      e.preventDefault();
      setIsDragOver(false);
      unlockAudio();
      const files = Array.from(e.dataTransfer.files);
      if (files.length > 0) {
        void controller.loadFiles(files);
      }
    },
    [controller, unlockAudio],
  );

  const handleFileInputChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files ? Array.from(e.target.files) : [];
      e.target.value = '';
      unlockAudio();
      if (files.length > 0) {
        void controller.loadFiles(files);
      }
    },
    [controller, unlockAudio],
  );

  // Hysteresis-aware downward drag-to-feed gesture with cancel/lostcapture safety
  const handleFeedPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      if (!hasQueued || isShredding) return;
      // Do not hijack clicks on buttons inside the feed overlay
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, input, select, a')) return;
      unlockAudio();
      const next = beginDragFeed(e.pointerId, e.clientX, e.clientY);
      dragFeedRef.current = next;
      setDragFeed(next);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore in synthetic environments without pointer capture
      }
    },
    [hasQueued, isShredding, unlockAudio],
  );

  const handleFeedPointerMove = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    if (dragFeedRef.current.activePointerId !== e.pointerId) return;
    const next = updateDragFeed(dragFeedRef.current, e.pointerId, e.clientX, e.clientY);
    dragFeedRef.current = next;
    setDragFeed(next);
  }, []);

  const handleFeedPointerUp = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      if (dragFeedRef.current.activePointerId !== e.pointerId) return;
      const { nextState, shouldTriggerFeed } = finishDragFeed(
        dragFeedRef.current,
        e.pointerId,
      );
      dragFeedRef.current = nextState;
      setDragFeed(nextState);
      if (shouldTriggerFeed) {
        handleStartShredOnly();
      }
    },
    [handleStartShredOnly],
  );

  const handleFeedPointerCancel = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    if (dragFeedRef.current.activePointerId !== e.pointerId) return;
    const idle = createIdleDragFeedState();
    dragFeedRef.current = idle;
    setDragFeed(idle);
  }, []);

  const ledStatus: 'ready' | 'loaded' | 'active' | 'error' = lastErrorCode
    ? 'error'
    : isShredding
      ? 'active'
      : hasQueued
        ? 'loaded'
        : 'ready';

  return {
    controller,
    fileInputRef,
    feedCanvasRef,
    feedContainerRef,
    binCanvasRef,
    binContainerRef,
    headRef,
    rollerRef,
    state: {
      settings,
      currentJob,
      pendingQueue,
      batchStatus,
      batchProgress,
      visualPhase,
      lastErrorCode,
      lastErrorFile,
      isLoadingPreview,
      isPaused,
      isShredding,
      hasQueued,
      hasAnyPaper,
      binFragmentCount,
      binVisualCount,
      binActionState,
      binCapacity,
      stats,
      isDragOver,
      qualityTier,
      audioUnlockStatus,
      dragFeed,
      ledStatus,
    },
    actions: {
      setError,
      setQualityTier,
      unlockAudio,
      handleOpenPicker,
      handleLoadSample,
      handleStartOrToggleShred,
      handleStartShredOnly,
      handleTogglePause,
      handleCancelOrClear,
      handleRemovePendingCard,
      handleClearQueue,
      handleShakeBin,
      handleCompactBin,
      handleEmptyBin,
      handleToggleMute,
      handleVolumeChange,
      handleCutModeChange,
      handleMaterialChange,
      handleSpeedChange,
      handlePaperSizeChange,
      handlePaperScaleChange,
      handleStripWidthChange,
      handleReducedMotionChange,
      handleLanguageChange,
      handleDragOver,
      handleDragLeave,
      handleDrop,
      handleFileInputChange,
      handleFeedPointerDown,
      handleFeedPointerMove,
      handleFeedPointerUp,
      handleFeedPointerCancel,
    },
  };
}
