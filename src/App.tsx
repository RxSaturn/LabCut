import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Loader2, Upload } from 'lucide-react';
import {
  DEFAULT_EXPORT_CONFIG,
  DEFAULT_PDI_PARAMS,
  SAMPLE_ASSETS,
  type ActiveTool,
  type BatchItem,
  type ExportConfig,
  type ExportSelectionMode,
  type PdiParams,
  type PreviewBackdrop,
  type SampleAsset,
} from './pdi/types';
import {
  applyItemSelection,
  buildExportOperationTag,
  buildSignedExportFilename,
  navigateBatchIndex,
  reconcileSelectionAfterRemoval,
  reorderById,
  resolveBatchTargets,
  type SelectionClickModifiers,
  type SelectionState,
} from './pdi/batchOperations';
import {
  loadHtmlImage,
  renderFramedExportBlob,
} from './pdi/engine';
import type { PdfImagePage } from './pdi/pdfBuilder';
import { LABCUT_SIGNATURE, LABCUT_SOFTWARE_NAME } from './pdi/exportMetadata';
import { pdiWorkerClient } from './pdi/workerClient';
import { EmptyDropzone } from './components/EmptyDropzone';
import { StudioToolRail, type CompareLayout, type DrawerTab } from './components/StudioToolRail';
import { StudioDrawer, type ColorPickFeedback } from './components/StudioDrawer';
import {
  ComparisonStage,
  type PipelineTaskState,
  type ResultRevealCue,
  type ResultRevealKind,
} from './components/ComparisonStage';
import type { LoupeMultiplier } from './components/PrecisionLoupeOverlay';
import { ShortcutsModal } from './components/ShortcutsModal';
import { ExportConfirmModal } from './components/ExportConfirmModal';
import { DonationModal } from './components/DonationModal';
import { RewardedAdModal } from './components/RewardedAdModal';
import {
  DownloadHoldModal,
  type DownloadHoldSession,
  type PreparedDownloadPayload,
} from './components/DownloadHoldModal';
import { quotaManager } from './services/quotaManager';
import { attemptGptRewardedAd } from './services/rewardedAdService';
import { useI18n } from './i18n';

const REORDER_MIME = 'application/x-labcut-item';

interface ProgressBannerState {
  label: string;
  current: number;
  total: number;
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function stampStrokeOnMask(
  mask: Uint8Array,
  width: number,
  height: number,
  points: { x: number; y: number }[],
  radius: number,
  value: 1 | 2
) {
  const rSq = radius * radius;
  const stampCircle = (cx: number, cy: number) => {
    const x0 = Math.max(0, Math.floor(cx - radius));
    const x1 = Math.min(width - 1, Math.ceil(cx + radius));
    const y0 = Math.max(0, Math.floor(cy - radius));
    const y1 = Math.min(height - 1, Math.ceil(cy + radius));
    for (let y = y0; y <= y1; y++) {
      const dy = y - cy;
      const dySq = dy * dy;
      const row = y * width;
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        if (dx * dx + dySq <= rSq) {
          mask[row + x] = value;
        }
      }
    }
  };

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    stampCircle(p.x, p.y);
    if (i > 0) {
      const prev = points[i - 1];
      const dist = Math.hypot(p.x - prev.x, p.y - prev.y);
      const steps = Math.max(1, Math.ceil(dist / Math.max(1.5, radius * 0.35)));
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        stampCircle(prev.x + (p.x - prev.x) * t, prev.y + (p.y - prev.y) * t);
      }
    }
  }
}

export default function App() {
  const { tr } = useI18n();
  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof document !== 'undefined') {
      return document.documentElement.classList.contains('dark');
    }
    return false;
  });

  const [items, setItems] = useState<BatchItem[]>([]);
  const [selection, setSelection] = useState<SelectionState>({
    activeId: null,
    anchorId: null,
    selectedIds: [],
  });
  const [activeTool, setActiveTool] = useState<ActiveTool>('pan');
  const [activeDrawer, setActiveDrawer] = useState<DrawerTab | null>('adjust');
  const [compareLayout, setCompareLayout] = useState<CompareLayout>('side-by-side');
  const lastDrawerRef = useRef<DrawerTab>('adjust');

  const [eyedropperFocusSignal, setEyedropperFocusSignal] = useState<number>(0);
  const [lastPickedColorId, setLastPickedColorId] = useState<string | null>(null);
  const [colorPickFeedback, setColorPickFeedback] = useState<ColorPickFeedback | null>(null);

  const [brushRadius, setBrushRadius] = useState<number>(28);
  const [backdrop, setBackdrop] = useState<PreviewBackdrop>('checker');
  const lastColorBackdropRef = useRef<Exclude<PreviewBackdrop, 'alpha'>>('checker');
  const [loupeEnabled, setLoupeEnabled] = useState<boolean>(false);
  const [loupeMultiplier, setLoupeMultiplier] = useState<LoupeMultiplier>(2);
  const zHeldRef = useRef<boolean>(false);
  const zUsedWithWheelRef = useRef<boolean>(false);
  const [resetViewSignal, setResetViewSignal] = useState<number>(0);
  const [showShortcuts, setShowShortcuts] = useState<boolean>(() => {
    try {
      return localStorage.getItem('labcut-show-shortcuts') !== 'false';
    } catch {
      return true;
    }
  });
  const [saveExportDefault, setSaveExportDefault] = useState<boolean>(() => {
    try {
      return localStorage.getItem('labcut-export-default-enabled') !== 'false';
    } catch {
      return true;
    }
  });
  const [exportConfig, setExportConfig] = useState<ExportConfig>(() => {
    try {
      const raw = localStorage.getItem('labcut-export-config');
      if (raw) return { ...DEFAULT_EXPORT_CONFIG, ...JSON.parse(raw) };
    } catch {
      // ignore storage errors
    }
    return DEFAULT_EXPORT_CONFIG;
  });
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [exportModalInitialSelection, setExportModalInitialSelection] = useState<
    ExportSelectionMode | undefined
  >(undefined);

  const [isLoadingSamples, setIsLoadingSamples] = useState(false);
  const [isZipping, setIsZipping] = useState(false);
  const [progressBanner, setProgressBanner] = useState<ProgressBannerState | null>(null);
  const [pipelineTask, setPipelineTask] = useState<PipelineTaskState | null>(null);
  const [resultRevealCue, setResultRevealCue] = useState<ResultRevealCue | null>(null);
  const [isDonationModalOpen, setIsDonationModalOpen] = useState(false);
  const [isRewardedAdOpen, setIsRewardedAdOpen] = useState(false);
  const [downloadHoldSession, setDownloadHoldSession] = useState<DownloadHoldSession | null>(null);
  const [preparedDownloadPayload, setPreparedDownloadPayload] =
    useState<PreparedDownloadPayload | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [isGlobalDragging, setIsGlobalDragging] = useState(false);

  const pendingDownloadActionRef = useRef<(() => void) | null>(null);
  const activeDownloadSeqRef = useRef<number>(0);

  const toggleShowShortcuts = useCallback(() => {
    setShowShortcuts((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('labcut-show-shortcuts', String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const handleBackdropChange = useCallback((next: PreviewBackdrop) => {
    if (next !== 'alpha') {
      lastColorBackdropRef.current = next;
    }
    setBackdrop(next);
  }, []);

  const itemsRef = useRef<BatchItem[]>(items);
  itemsRef.current = items;

  const selectionRef = useRef<SelectionState>(selection);
  selectionRef.current = selection;

  const backdropRef = useRef<PreviewBackdrop>(backdrop);
  backdropRef.current = backdrop;

  const debounceTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const dragWatchdogRef = useRef<number | null>(null);
  const jobVersionRef = useRef<Map<string, number>>(new Map());
  const activePipelineJobsRef = useRef<number>(0);
  const isBatchPipelineRef = useRef<boolean>(false);
  const isRangeDraggingRef = useRef<boolean>(false);
  const rangeChangedDuringDragRef = useRef<boolean>(false);
  const pendingRevealKindRef = useRef<Map<string, ResultRevealKind>>(new Map());
  const completedWhileDraggingRef = useRef<Set<string>>(new Set());

  const fireResultReveal = useCallback((itemId: string, kind: ResultRevealKind) => {
    setResultRevealCue((prev) => ({
      itemId,
      seq: (prev?.seq ?? 0) + 1,
      kind,
    }));
  }, []);

  // Track active range slider drags globally so image foil shimmer fires ONCE on release, never mid-drag
  useEffect(() => {
    const onPointerDownCapture = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.tagName === 'INPUT' && (target as HTMLInputElement).type === 'range') {
        isRangeDraggingRef.current = true;
        rangeChangedDuringDragRef.current = false;
      }
    };
    const finishRangeDrag = () => {
      if (!isRangeDraggingRef.current) return;
      isRangeDraggingRef.current = false;
      if (!rangeChangedDuringDragRef.current) return;
      rangeChangedDuringDragRef.current = false;

      const activeId = selectionRef.current.activeId;
      if (!activeId) return;

      if (completedWhileDraggingRef.current.has(activeId)) {
        completedWhileDraggingRef.current.delete(activeId);
        fireResultReveal(activeId, 'subtle');
      } else {
        pendingRevealKindRef.current.set(activeId, 'subtle');
      }
    };

    window.addEventListener('pointerdown', onPointerDownCapture, true);
    window.addEventListener('pointerup', finishRangeDrag, true);
    window.addEventListener('pointercancel', finishRangeDrag, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDownCapture, true);
      window.removeEventListener('pointerup', finishRangeDrag, true);
      window.removeEventListener('pointercancel', finishRangeDrag, true);
    };
  }, [fireResultReveal]);

  const clearGlobalDrag = useCallback(() => {
    if (dragWatchdogRef.current) {
      window.clearTimeout(dragWatchdogRef.current);
      dragWatchdogRef.current = null;
    }
    setIsGlobalDragging(false);
  }, []);

  // Bulletproof cleanup so "Drop here" overlay NEVER gets stuck if user cancels drag outside window/iframe
  useEffect(() => {
    if (!isGlobalDragging) return;

    const handleWindowDragLeave = (e: DragEvent) => {
      if (
        e.relatedTarget === null ||
        e.clientX <= 0 ||
        e.clientY <= 0 ||
        e.clientX >= window.innerWidth ||
        e.clientY >= window.innerHeight
      ) {
        clearGlobalDrag();
      }
    };
    const handleWindowEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') clearGlobalDrag();
    };

    window.addEventListener('dragleave', handleWindowDragLeave);
    window.addEventListener('dragend', clearGlobalDrag);
    window.addEventListener('drop', clearGlobalDrag);
    window.addEventListener('blur', clearGlobalDrag);
    window.addEventListener('pointermove', clearGlobalDrag);
    window.addEventListener('mousedown', clearGlobalDrag);
    window.addEventListener('keydown', handleWindowEscape);

    return () => {
      window.removeEventListener('dragleave', handleWindowDragLeave);
      window.removeEventListener('dragend', clearGlobalDrag);
      window.removeEventListener('drop', clearGlobalDrag);
      window.removeEventListener('blur', clearGlobalDrag);
      window.removeEventListener('pointermove', clearGlobalDrag);
      window.removeEventListener('mousedown', clearGlobalDrag);
      window.removeEventListener('keydown', handleWindowEscape);
    };
  }, [isGlobalDragging, clearGlobalDrag]);

  useEffect(() => {
    return () => {
      if (dragWatchdogRef.current) window.clearTimeout(dragWatchdogRef.current);
      if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      for (const it of itemsRef.current) {
        if (!it.isSample) URL.revokeObjectURL(it.originalUrl);
        if (it.resultUrl) URL.revokeObjectURL(it.resultUrl);
        if (it.alphaUrl) URL.revokeObjectURL(it.alphaUrl);
      }
      pdiWorkerClient.dispose();
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMessage(null), 3200);
  }, []);

  const handleToggleDrawer = useCallback((tab: DrawerTab) => {
    setActiveDrawer((curr) => {
      if (curr === tab) return null;
      lastDrawerRef.current = tab;
      return tab;
    });
  }, []);

  const handleToggleDrawerVisibility = useCallback(() => {
    setActiveDrawer((curr) => (curr ? null : lastDrawerRef.current));
  }, []);

  const handleToolChange = useCallback((tool: ActiveTool) => {
    setActiveTool(tool);
    if (tool === 'eyedropper') {
      setActiveDrawer('adjust');
      lastDrawerRef.current = 'adjust';
      setEyedropperFocusSignal((n) => n + 1);
    }
  }, []);

  const handleCompareLayoutChange = useCallback((layout: CompareLayout) => {
    if (layout === 'slider') setActiveTool('pan');
    setCompareLayout(layout);
  }, []);

  const toggleTheme = useCallback(() => {
    setIsDark((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle('dark', next);
      try {
        localStorage.setItem('labcut-theme', next ? 'dark' : 'light');
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const persistExportDefault = useCallback((cfg: ExportConfig) => {
    try {
      localStorage.setItem('labcut-export-config', JSON.stringify(cfg));
      localStorage.setItem('labcut-export-default-enabled', 'true');
    } catch {
      // ignore storage errors
    }
  }, []);

  const updateExportConfig = useCallback(
    (next: ExportConfig) => {
      setExportConfig(next);
      if (saveExportDefault) {
        persistExportDefault(next);
      }
    },
    [saveExportDefault, persistExportDefault]
  );

  const handleToggleSaveExportDefault = useCallback(
    (next: boolean) => {
      setSaveExportDefault(next);
      try {
        localStorage.setItem('labcut-export-default-enabled', next ? 'true' : 'false');
        if (next) {
          localStorage.setItem('labcut-export-config', JSON.stringify(exportConfig));
        }
      } catch {
        // ignore storage errors
      }
    },
    [exportConfig]
  );

  const processSingleItem = useCallback(
    async (
      itemId: string,
      originalUrl: string,
      params: PdiParams,
      overrideMask: Uint8Array | null,
      statusLabel?: string,
      revealKind?: ResultRevealKind
    ) => {
      const nextVer = (jobVersionRef.current.get(itemId) ?? 0) + 1;
      jobVersionRef.current.set(itemId, nextVer);

      activePipelineJobsRef.current += 1;
      if (!isBatchPipelineRef.current) {
        setPipelineTask({
          label: statusLabel ?? tr('Processando imagem...', 'Processing image...'),
        });
      }

      setItems((prev) =>
        prev.map((it) => (it.id === itemId ? { ...it, status: 'processing', errorMessage: undefined } : it))
      );

      try {
        const res = await pdiWorkerClient.processImage(itemId, originalUrl, params, overrideMask, {
          includeAlpha: backdropRef.current === 'alpha',
        });
        const stillInBatch = itemsRef.current.some((it) => it.id === itemId);
        if (jobVersionRef.current.get(itemId) !== nextVer || !stillInBatch) {
          URL.revokeObjectURL(res.resultUrl);
          if (res.alphaUrl) URL.revokeObjectURL(res.alphaUrl);
          if (!stillInBatch) pdiWorkerClient.evictImage(itemId);
          return;
        }

        setItems((prev) =>
          prev.map((it) => {
            if (it.id !== itemId) return it;
            if (it.resultUrl) URL.revokeObjectURL(it.resultUrl);
            if (it.alphaUrl) URL.revokeObjectURL(it.alphaUrl);
            return {
              ...it,
              status: 'done',
              resultUrl: res.resultUrl,
              alphaUrl: res.alphaUrl,
              cropBounds: res.cropBounds,
              transparencyPercent: res.transparencyPercent,
              processingMs: res.processingMs,
            };
          })
        );

        const effectiveKind = revealKind ?? pendingRevealKindRef.current.get(itemId);
        pendingRevealKindRef.current.delete(itemId);
        if (isRangeDraggingRef.current && effectiveKind !== 'major') {
          completedWhileDraggingRef.current.add(itemId);
        } else if (effectiveKind) {
          completedWhileDraggingRef.current.delete(itemId);
          fireResultReveal(itemId, effectiveKind);
        }
      } catch (err) {
        if (jobVersionRef.current.get(itemId) !== nextVer) return;
        const message =
          err instanceof Error
            ? err.message
            : tr('Erro ao processar imagem.', 'Error processing image.');
        setItems((prev) =>
          prev.map((it) => (it.id === itemId ? { ...it, status: 'error', errorMessage: message } : it))
        );
      } finally {
        activePipelineJobsRef.current = Math.max(0, activePipelineJobsRef.current - 1);
        if (activePipelineJobsRef.current === 0 && !isBatchPipelineRef.current) {
          setPipelineTask(null);
        }
      }
    },
    [tr, fireResultReveal]
  );

  const runBatchQueue = useCallback(
    async (targets: BatchItem[], label: string) => {
      if (targets.length === 0) return;
      isBatchPipelineRef.current = true;
      setPipelineTask({ label, current: 0, total: targets.length });
      let completed = 0;

      try {
        for (const target of targets) {
          await processSingleItem(
            target.id,
            target.originalUrl,
            target.params,
            target.overrideMask,
            label,
            'major'
          );
          completed++;
          setPipelineTask({ label, current: completed, total: targets.length });
        }
      } finally {
        isBatchPipelineRef.current = false;
        if (activePipelineJobsRef.current === 0) {
          setPipelineTask(null);
        }
      }
    },
    [processSingleItem]
  );

  const handleFilesAdded = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      const newItems: BatchItem[] = [];

      for (const file of files) {
        const objectUrl = URL.createObjectURL(file);
        try {
          const img = await loadHtmlImage(objectUrl);
          const id = `img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
          newItems.push({
            id,
            name: file.name,
            originalUrl: objectUrl,
            width: img.naturalWidth || img.width,
            height: img.naturalHeight || img.height,
            status: 'pending',
            processingMs: null,
            transparencyPercent: null,
            resultUrl: null,
            alphaUrl: null,
            cropBounds: null,
            params: { ...DEFAULT_PDI_PARAMS, extraColors: [] },
            overrideMask: null,
            undoStack: [],
            redoStack: [],
          });
        } catch {
          URL.revokeObjectURL(objectUrl);
        }
      }

      if (newItems.length === 0) {
        showToast(tr('Nenhuma imagem válida foi encontrada.', 'No valid images were found.'));
        return;
      }

      setItems((prev) => [...prev, ...newItems]);
      setSelection((curr) =>
        curr.activeId
          ? curr
          : {
              activeId: newItems[0].id,
              anchorId: newItems[0].id,
              selectedIds: [newItems[0].id],
            }
      );
      await runBatchQueue(
        newItems,
        tr('Removendo fundo das fotos', 'Removing background from photos')
      );
      showToast(
        newItems.length === 1
          ? tr('Foto incorporada ao lote e pronta.', 'Photo added to batch and ready.')
          : tr(
              `${newItems.length} fotos incorporadas ao lote e prontas.`,
              `${newItems.length} photos added to batch and ready.`
            )
      );
    },
    [runBatchQueue, showToast, tr]
  );

  const loadSampleList = useCallback(
    async (samples: SampleAsset[]) => {
      setIsLoadingSamples(true);
      const newItems: BatchItem[] = [];

      for (const sample of samples) {
        if (itemsRef.current.some((it) => it.isSample && it.name === sample.name)) {
          continue;
        }
        try {
          const img = await loadHtmlImage(sample.url);
          const id = `${sample.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          newItems.push({
            id,
            name: sample.name,
            originalUrl: sample.url,
            width: img.naturalWidth || img.width,
            height: img.naturalHeight || img.height,
            status: 'pending',
            processingMs: null,
            transparencyPercent: null,
            resultUrl: null,
            alphaUrl: null,
            cropBounds: null,
            params: { ...DEFAULT_PDI_PARAMS, extraColors: [] },
            overrideMask: null,
            undoStack: [],
            redoStack: [],
            isSample: true,
          });
        } catch {
          // skip failed sample
        }
      }

      setIsLoadingSamples(false);

      if (newItems.length === 0) {
        const existingSample = itemsRef.current.find((it) => it.isSample);
        if (existingSample) {
          setSelection({
            activeId: existingSample.id,
            anchorId: existingSample.id,
            selectedIds: [existingSample.id],
          });
        }
        showToast(tr('As fotos de amostra já estão na lista.', 'Sample photos are already loaded.'));
        return;
      }

      setItems((prev) => [...prev, ...newItems]);
      setSelection((curr) =>
        curr.activeId
          ? curr
          : {
              activeId: newItems[0].id,
              anchorId: newItems[0].id,
              selectedIds: [newItems[0].id],
            }
      );
      await runBatchQueue(newItems, tr('Recortando fotos de amostra', 'Cutting out sample photos'));
      showToast(
        newItems.length === 1
          ? tr('Amostra pronta para visualização.', 'Sample ready for preview.')
          : tr(
              `${newItems.length} fotos de amostra prontas.`,
              `${newItems.length} sample photos ready.`
            )
      );
    },
    [runBatchQueue, showToast, tr]
  );

  const selectedItem = useMemo(
    () => items.find((it) => it.id === selection.activeId) ?? items[0] ?? null,
    [items, selection.activeId]
  );

  // Lazily encode Silhouette alpha PNG only when Silhouette mode (S) is active
  useEffect(() => {
    if (backdrop !== 'alpha' || !selectedItem) return;
    if (selectedItem.status !== 'done' || selectedItem.alphaUrl) return;

    const targetId = selectedItem.id;
    const expectedVersion = jobVersionRef.current.get(targetId) ?? 0;
    let cancelled = false;

    void pdiWorkerClient
      .ensureAlphaUrl(
        targetId,
        selectedItem.originalUrl,
        selectedItem.params,
        selectedItem.overrideMask
      )
      .then((alphaUrl) => {
        if (
          cancelled ||
          (jobVersionRef.current.get(targetId) ?? 0) !== expectedVersion ||
          !itemsRef.current.some((it) => it.id === targetId)
        ) {
          URL.revokeObjectURL(alphaUrl);
          return;
        }
        setItems((prev) =>
          prev.map((it) => {
            if (it.id !== targetId) return it;
            if (it.alphaUrl) URL.revokeObjectURL(it.alphaUrl);
            return { ...it, alphaUrl };
          })
        );
      })
      .catch(() => {
        // ignore if cancelled or evicted
      });

    return () => {
      cancelled = true;
    };
  }, [backdrop, selectedItem]);

  const batchResolution = useMemo(
    () => resolveBatchTargets(items, selection.selectedIds),
    [items, selection.selectedIds]
  );

  const readyTargetItems = useMemo(
    () => batchResolution.targets.filter((it) => it.status === 'done' && it.resultUrl),
    [batchResolution.targets]
  );

  const handleSelectClick = useCallback((id: string, modifiers: SelectionClickModifiers) => {
    const orderedIds = itemsRef.current.map((it) => it.id);
    setSelection((prev) => applyItemSelection(orderedIds, prev, id, modifiers));
  }, []);

  const handleClearMultiSelection = useCallback(() => {
    setSelection((prev) => {
      const active = prev.activeId ?? itemsRef.current[0]?.id ?? null;
      return active
        ? { activeId: active, anchorId: active, selectedIds: [active] }
        : { activeId: null, anchorId: null, selectedIds: [] };
    });
  }, []);

  const handleNavigate = useCallback((direction: 'first' | 'last' | 'prev' | 'next') => {
    const orderedIds = itemsRef.current.map((it) => it.id);
    const nextId = navigateBatchIndex(orderedIds, selectionRef.current.activeId, direction);
    if (!nextId) return;
    setSelection({
      activeId: nextId,
      anchorId: nextId,
      selectedIds: [nextId],
    });
  }, []);

  const handleReorder = useCallback((sourceId: string, targetId: string) => {
    setItems((prev) => reorderById(prev, sourceId, targetId));
  }, []);

  const handleUpdateSelectedParams = useCallback(
    (nextParams: PdiParams, revealKind?: ResultRevealKind) => {
      if (!selectedItem) return;
      const targetId = selectedItem.id;
      const targetUrl = selectedItem.originalUrl;
      const targetMask = selectedItem.overrideMask;

      let scheduledReveal: ResultRevealKind | undefined;
      if (revealKind === 'major') {
        pendingRevealKindRef.current.set(targetId, 'major');
        completedWhileDraggingRef.current.delete(targetId);
        scheduledReveal = 'major';
      } else if (isRangeDraggingRef.current) {
        rangeChangedDuringDragRef.current = true;
        completedWhileDraggingRef.current.delete(targetId);
        scheduledReveal = undefined;
      } else {
        const nextKind: ResultRevealKind = revealKind ?? 'subtle';
        pendingRevealKindRef.current.set(targetId, nextKind);
        scheduledReveal = nextKind;
      }

      setItems((prev) =>
        prev.map((it) => (it.id === targetId ? { ...it, params: nextParams } : it))
      );

      if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = window.setTimeout(() => {
        void processSingleItem(
          targetId,
          targetUrl,
          nextParams,
          targetMask,
          tr('Atualizando recorte...', 'Updating cutout...'),
          scheduledReveal
        );
      }, 70);
    },
    [selectedItem, processSingleItem, tr]
  );

  const handleResetSelectedParams = useCallback(() => {
    if (!selectedItem) return;
    const resetParams: PdiParams = { ...DEFAULT_PDI_PARAMS, extraColors: [] };
    setItems((prev) =>
      prev.map((it) => (it.id === selectedItem.id ? { ...it, params: resetParams } : it))
    );
    void processSingleItem(
      selectedItem.id,
      selectedItem.originalUrl,
      resetParams,
      selectedItem.overrideMask,
      tr('Restaurando padrão...', 'Resetting defaults...'),
      'major'
    );
    showToast(tr('Ajustes restaurados para o padrão.', 'Adjustments reset to default.'));
  }, [selectedItem, processSingleItem, showToast, tr]);

  const handleApplyToTargets = useCallback(
    async (includeExtraColors: boolean) => {
      if (!selectedItem) return;
      const { targets, isSubset } = resolveBatchTargets(itemsRef.current, selectionRef.current.selectedIds);
      if (targets.length < 2) return;

      const srcParams = selectedItem.params;
      const targetIdSet = new Set(targets.map((t) => t.id));
      const updatedTargets: BatchItem[] = [];

      setItems((prev) =>
        prev.map((it) => {
          if (!targetIdSet.has(it.id)) return it;
          const nextItem: BatchItem = {
            ...it,
            params: {
              ...srcParams,
              extraColors: includeExtraColors
                ? srcParams.extraColors.map((c) => ({ ...c }))
                : it.params.extraColors,
            },
          };
          updatedTargets.push(nextItem);
          return nextItem;
        })
      );

      await runBatchQueue(
        updatedTargets,
        isSubset
          ? tr(
              `Aplicando ajustes às ${updatedTargets.length} selecionadas`,
              `Applying adjustments to ${updatedTargets.length} selected`
            )
          : tr('Aplicando ajustes a todas as fotos', 'Applying adjustments to all photos')
      );
      showToast(
        isSubset
          ? tr(
              `Ajustes aplicados às ${updatedTargets.length} fotos selecionadas.`,
              `Adjustments applied to ${updatedTargets.length} selected photos.`
            )
          : tr(
              `Ajustes aplicados às ${updatedTargets.length} fotos do lote.`,
              `Adjustments applied to all ${updatedTargets.length} photos.`
            )
      );
    },
    [selectedItem, runBatchQueue, showToast, tr]
  );

  const handlePickColor = useCallback(
    async (imgX: number, imgY: number) => {
      if (!selectedItem) return;
      const targetId = selectedItem.id;
      const sampled = await pdiWorkerClient
        .samplePixel(targetId, selectedItem.originalUrl, imgX, imgY, 2)
        .catch(() => null);
      if (!sampled) return;

      const latestItem = itemsRef.current.find((it) => it.id === targetId);
      if (!latestItem) return;

      // Check if an identical or perceptually indistinguishable color already exists in the stored list
      const existing = latestItem.params.extraColors.find((c) => {
        if (c.hex.toLowerCase() === sampled.hex.toLowerCase()) return true;
        const deltaE = Math.hypot(c.l - sampled.l, c.a - sampled.aLab, c.b - sampled.bLab);
        return deltaE < 3.5;
      });

      if (existing) {
        setLastPickedColorId(existing.id);
        setActiveDrawer('adjust');
        lastDrawerRef.current = 'adjust';
        setColorPickFeedback({
          colorId: existing.id,
          type: 'duplicate',
          hex: existing.hex,
          seq: Date.now(),
        });
        showToast(
          tr(
            `Cor ${existing.hex} já está na lista — ajuste o alcance no painel Recorte.`,
            `Color ${existing.hex} is already in the list — adjust its range in the Cutout panel.`
          )
        );
        return;
      }

      const newColor = {
        id: `col-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        l: sampled.l,
        a: sampled.aLab,
        b: sampled.bLab,
        hex: sampled.hex,
        tolerance: 26,
        globalMatch: true,
      };

      const nextParams: PdiParams = {
        ...latestItem.params,
        extraColors: [...latestItem.params.extraColors, newColor],
      };

      setItems((prev) =>
        prev.map((it) => (it.id === latestItem.id ? { ...it, params: nextParams } : it))
      );
      setLastPickedColorId(newColor.id);
      setActiveDrawer('adjust');
      lastDrawerRef.current = 'adjust';
      setColorPickFeedback({
        colorId: newColor.id,
        type: 'added',
        hex: sampled.hex,
        seq: Date.now(),
      });

      void processSingleItem(
        latestItem.id,
        latestItem.originalUrl,
        nextParams,
        latestItem.overrideMask,
        tr('Removendo cor selecionada...', 'Removing sampled color...'),
        'subtle'
      );
    },
    [selectedItem, processSingleItem, showToast, tr]
  );

  const handleCommitBrushStroke = useCallback(
    (points: { x: number; y: number }[], radius: number, mode: 'erase' | 'restore') => {
      if (!selectedItem) return;
      const total = selectedItem.width * selectedItem.height;
      const prevMask = selectedItem.overrideMask
        ? new Uint8Array(selectedItem.overrideMask)
        : new Uint8Array(total);
      const nextMask = new Uint8Array(prevMask);

      stampStrokeOnMask(
        nextMask,
        selectedItem.width,
        selectedItem.height,
        points,
        radius,
        mode === 'erase' ? 1 : 2
      );

      setItems((prev) =>
        prev.map((it) => {
          if (it.id !== selectedItem.id) return it;
          const nextUndo = [...it.undoStack.slice(-14), prevMask];
          return {
            ...it,
            overrideMask: nextMask,
            undoStack: nextUndo,
            redoStack: [],
          };
        })
      );

      void processSingleItem(
        selectedItem.id,
        selectedItem.originalUrl,
        selectedItem.params,
        nextMask,
        mode === 'erase'
          ? tr('Aplicando borracha...', 'Applying eraser...')
          : tr('Recuperando área...', 'Restoring area...'),
        'subtle'
      );
    },
    [selectedItem, processSingleItem, tr]
  );

  const handleUndo = useCallback(() => {
    if (!selectedItem || selectedItem.undoStack.length === 0) return;
    const prevMask = selectedItem.undoStack[selectedItem.undoStack.length - 1];
    const currentMask =
      selectedItem.overrideMask ?? new Uint8Array(selectedItem.width * selectedItem.height);

    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== selectedItem.id) return it;
        return {
          ...it,
          overrideMask: prevMask,
          undoStack: it.undoStack.slice(0, -1),
          redoStack: [...it.redoStack, currentMask],
        };
      })
    );

    void processSingleItem(
      selectedItem.id,
      selectedItem.originalUrl,
      selectedItem.params,
      prevMask,
      tr('Desfazendo traço...', 'Undoing stroke...'),
      'subtle'
    );
  }, [selectedItem, processSingleItem, tr]);

  const handleRedo = useCallback(() => {
    if (!selectedItem || selectedItem.redoStack.length === 0) return;
    const nextMask = selectedItem.redoStack[selectedItem.redoStack.length - 1];
    const currentMask =
      selectedItem.overrideMask ?? new Uint8Array(selectedItem.width * selectedItem.height);

    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== selectedItem.id) return it;
        return {
          ...it,
          overrideMask: nextMask,
          undoStack: [...it.undoStack, currentMask],
          redoStack: it.redoStack.slice(0, -1),
        };
      })
    );

    void processSingleItem(
      selectedItem.id,
      selectedItem.originalUrl,
      selectedItem.params,
      nextMask,
      tr('Refazendo traço...', 'Redoing stroke...'),
      'subtle'
    );
  }, [selectedItem, processSingleItem, tr]);

  const handleClearOverrides = useCallback(() => {
    if (!selectedItem || !selectedItem.overrideMask) return;
    const currentMask = new Uint8Array(selectedItem.overrideMask);
    const emptyMask = new Uint8Array(selectedItem.width * selectedItem.height);

    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== selectedItem.id) return it;
        return {
          ...it,
          overrideMask: null,
          undoStack: [...it.undoStack.slice(-14), currentMask],
          redoStack: [],
        };
      })
    );

    void processSingleItem(
      selectedItem.id,
      selectedItem.originalUrl,
      selectedItem.params,
      emptyMask,
      tr('Limpando retoques...', 'Clearing strokes...'),
      'subtle'
    );
    showToast(tr('Retoques do pincel limpos.', 'Brush strokes cleared.'));
  }, [selectedItem, processSingleItem, showToast, tr]);

  const handleRemoveItems = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      const removeSet = new Set(ids);

      for (const it of itemsRef.current) {
        if (!removeSet.has(it.id)) continue;
        jobVersionRef.current.set(it.id, (jobVersionRef.current.get(it.id) ?? 0) + 1);
        if (!it.isSample) URL.revokeObjectURL(it.originalUrl);
        if (it.resultUrl) URL.revokeObjectURL(it.resultUrl);
        if (it.alphaUrl) URL.revokeObjectURL(it.alphaUrl);
        pdiWorkerClient.evictImage(it.id);
      }

      const remaining = itemsRef.current.filter((it) => !removeSet.has(it.id));
      const remainingIds = remaining.map((it) => it.id);

      setItems(remaining);
      setSelection((prev) => reconcileSelectionAfterRemoval(remainingIds, prev));

      if (remaining.length === 0) {
        setActiveTool('pan');
      }

      showToast(
        ids.length === 1
          ? tr('Foto removida do lote.', 'Photo removed from batch.')
          : tr(`${ids.length} fotos removidas do lote.`, `${ids.length} photos removed from batch.`)
      );
    },
    [showToast, tr]
  );

  const handleOpenExportConfirm = useCallback((initialMode?: ExportSelectionMode) => {
    setExportModalInitialSelection(initialMode);
    setIsExportModalOpen(true);
  }, []);

  const handleStartRewardedAd = useCallback(async () => {
    const gptResult = await attemptGptRewardedAd();
    if (gptResult.mode === 'gpt') {
      if (gptResult.granted && gptResult.sessionToken) {
        const res = await quotaManager.grantAdReward(gptResult.sessionToken);
        if (res.granted) {
          showToast(
            tr(
              `+${res.addedDownloads} downloads liberados hoje!`,
              `+${res.addedDownloads} downloads unlocked today!`
            )
          );
        } else {
          showToast(tr('Obrigado por apoiar o LabCut!', 'Thank you for supporting LabCut!'));
        }
      } else {
        showToast(
          tr(
            'Anúncio fechado antes do final — cota mantida.',
            'Ad closed before completion — quota unchanged.'
          )
        );
      }
      return;
    }

    setIsRewardedAdOpen(true);
  }, [showToast, tr]);

  const handleRewardedAdComplete = useCallback(
    (addedDownloads: number) => {
      if (addedDownloads > 0) {
        showToast(
          tr(
            `+${addedDownloads} downloads liberados hoje!`,
            `+${addedDownloads} downloads unlocked today!`
          )
        );
      } else {
        showToast(tr('Obrigado por apoiar o LabCut!', 'Thank you for supporting LabCut!'));
      }
    },
    [showToast, tr]
  );

  const handleCommitHeldDownload = useCallback((payload: PreparedDownloadPayload) => {
    triggerBlobDownload(payload.blob, payload.filename);
    void quotaManager.consumeDownloads(payload.itemCount);
    setDownloadHoldSession((curr) =>
      curr && curr.kind === 'download' ? { ...curr, status: 'completed' } : curr
    );
  }, []);

  const handleCloseDownloadHold = useCallback(() => {
    activeDownloadSeqRef.current += 1;
    setDownloadHoldSession(null);
    setPreparedDownloadPayload(null);
  }, []);

  const handleDownloadSingle = useCallback(
    async (item: BatchItem, configOverride?: ExportConfig) => {
      if (!item.resultUrl || item.status !== 'done') return;
      const cfg = configOverride ?? exportConfig;

      const quotaCheck = await quotaManager.canDownload(1);
      if (!quotaCheck.allowed) {
        pendingDownloadActionRef.current = () => void handleDownloadSingle(item, cfg);
        setPreparedDownloadPayload(null);
        setDownloadHoldSession({
          kind: 'quota-exceeded',
          requestedCount: 1,
          remaining: quotaCheck.remaining,
          limit: quotaCheck.snapshot.limit,
          seq: Date.now(),
        });
        return;
      }

      pendingDownloadActionRef.current = null;
      const seq = ++activeDownloadSeqRef.current;
      setPreparedDownloadPayload(null);
      setDownloadHoldSession({
        kind: 'download',
        itemCount: 1,
        subtitle: item.name,
        status: 'preparing',
        seq,
      });

      try {
        if (cfg.format === 'pdf') {
          const { buildMultiPagePdf } = await import('./pdi/pdfBuilder');
          const rendered = await renderFramedExportBlob(
            item.resultUrl,
            item.width,
            item.height,
            item.cropBounds,
            cfg,
            'jpeg'
          );
          const jpegBytes = new Uint8Array(await rendered.blob.arrayBuffer());
          const opTag = buildExportOperationTag({ ...cfg, format: 'pdf' });
          const pdfBytes = buildMultiPagePdf(
            [{ jpegBytes, width: rendered.width, height: rendered.height }],
            { signature: LABCUT_SIGNATURE, operation: opTag, creator: LABCUT_SOFTWARE_NAME }
          );
          const pdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });
          const filename = buildSignedExportFilename(item.name, cfg, undefined, 'pdf');

          if (activeDownloadSeqRef.current !== seq) return;
          setPreparedDownloadPayload({
            blob: pdfBlob,
            filename,
            itemCount: 1,
            subtitle: filename,
          });
          setDownloadHoldSession((curr) =>
            curr && curr.kind === 'download' && curr.seq === seq
              ? { ...curr, status: 'ready-to-trigger', subtitle: filename }
              : curr
          );
          return;
        }

        const { blob, actualFormat } = await renderFramedExportBlob(
          item.resultUrl,
          item.width,
          item.height,
          item.cropBounds,
          cfg
        );
        const effectiveCfg = actualFormat === cfg.format ? cfg : { ...cfg, format: actualFormat };
        const filename = buildSignedExportFilename(item.name, effectiveCfg, undefined, actualFormat);

        if (activeDownloadSeqRef.current !== seq) return;
        setPreparedDownloadPayload({
          blob,
          filename,
          itemCount: 1,
          subtitle: filename,
        });
        setDownloadHoldSession((curr) =>
          curr && curr.kind === 'download' && curr.seq === seq
            ? { ...curr, status: 'ready-to-trigger', subtitle: filename }
            : curr
        );
      } catch {
        if (activeDownloadSeqRef.current !== seq) return;
        setDownloadHoldSession({
          kind: 'download',
          itemCount: 1,
          subtitle: item.name,
          status: 'error',
          errorMessage: tr('Não foi possível salvar esta imagem.', 'Could not save this image.'),
          seq,
        });
      }
    },
    [exportConfig, tr]
  );

  const handleConfirmExport = useCallback(
    async (targets: BatchItem[], cfg: ExportConfig, shouldSaveDefault: boolean) => {
      const readyItems = targets.filter((it) => it.status === 'done' && it.resultUrl);
      if (readyItems.length === 0 || isZipping) return;

      setExportConfig(cfg);
      setSaveExportDefault(shouldSaveDefault);
      if (shouldSaveDefault) {
        persistExportDefault(cfg);
      } else {
        try {
          localStorage.setItem('labcut-export-default-enabled', 'false');
        } catch {
          // ignore
        }
      }

      setIsExportModalOpen(false);

      const quotaCheck = await quotaManager.canDownload(readyItems.length);
      if (!quotaCheck.allowed) {
        pendingDownloadActionRef.current = () =>
          void handleConfirmExport(readyItems, cfg, shouldSaveDefault);
        setPreparedDownloadPayload(null);
        setDownloadHoldSession({
          kind: 'quota-exceeded',
          requestedCount: readyItems.length,
          remaining: quotaCheck.remaining,
          limit: quotaCheck.snapshot.limit,
          seq: Date.now(),
        });
        return;
      }

      pendingDownloadActionRef.current = null;

      if (readyItems.length === 1) {
        setIsZipping(true);
        try {
          await handleDownloadSingle(readyItems[0], cfg);
        } finally {
          setIsZipping(false);
        }
        return;
      }

      setIsZipping(true);
      const isPdf = cfg.format === 'pdf';
      const initialSubtitle = isPdf
        ? tr(
            `Catálogo PDF · ${readyItems.length} páginas`,
            `PDF catalog · ${readyItems.length} pages`
          )
        : tr(
            `Pacote ZIP · ${readyItems.length} arquivos ${cfg.format.toUpperCase()}`,
            `ZIP archive · ${readyItems.length} ${cfg.format.toUpperCase()} files`
          );

      const seq = ++activeDownloadSeqRef.current;
      setPreparedDownloadPayload(null);
      setDownloadHoldSession({
        kind: 'download',
        itemCount: readyItems.length,
        subtitle: initialSubtitle,
        status: 'preparing',
        seq,
      });

      const bannerLabel = isPdf
        ? tr(
            `Gerando catálogo PDF (${readyItems.length} páginas)`,
            `Building PDF catalog (${readyItems.length} pages)`
          )
        : tr(
            `Preparando ZIP com ${readyItems.length} arquivos ${cfg.format.toUpperCase()}`,
            `Preparing ZIP with ${readyItems.length} ${cfg.format.toUpperCase()} files`
          );
      setProgressBanner({
        label: bannerLabel,
        current: 0,
        total: readyItems.length,
      });

      try {
        const dateStamp = new Date().toISOString().slice(0, 10);
        const opTag = buildExportOperationTag(cfg);

        if (isPdf) {
          const { buildMultiPagePdf } = await import('./pdi/pdfBuilder');
          const pages: PdfImagePage[] = [];
          for (let i = 0; i < readyItems.length; i++) {
            const item = readyItems[i];
            const rendered = await renderFramedExportBlob(
              item.resultUrl!,
              item.width,
              item.height,
              item.cropBounds,
              cfg,
              'jpeg'
            );
            pages.push({
              jpegBytes: new Uint8Array(await rendered.blob.arrayBuffer()),
              width: rendered.width,
              height: rendered.height,
            });
            setProgressBanner({
              label: bannerLabel,
              current: i + 1,
              total: readyItems.length,
            });
          }

          const pdfBytes = buildMultiPagePdf(pages, {
            signature: LABCUT_SIGNATURE,
            operation: opTag,
            creator: LABCUT_SOFTWARE_NAME,
          });
          const pdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });
          const pdfFilename = `lote-${readyItems.length}_${LABCUT_SIGNATURE}_${opTag}_${dateStamp}.pdf`;

          if (activeDownloadSeqRef.current !== seq) return;
          setPreparedDownloadPayload({
            blob: pdfBlob,
            filename: pdfFilename,
            itemCount: readyItems.length,
            subtitle: initialSubtitle,
          });
          setDownloadHoldSession((curr) =>
            curr && curr.kind === 'download' && curr.seq === seq
              ? { ...curr, status: 'ready-to-trigger', subtitle: pdfFilename }
              : curr
          );
        } else {
          const { default: JSZip } = await import('jszip');
          const zip = new JSZip();
          const usedNames = new Map<string, number>();
          let effectiveExtLabel = cfg.format.toUpperCase();

          for (let i = 0; i < readyItems.length; i++) {
            const item = readyItems[i];
            const { blob, actualFormat } = await renderFramedExportBlob(
              item.resultUrl!,
              item.width,
              item.height,
              item.cropBounds,
              cfg
            );
            effectiveExtLabel = actualFormat.toUpperCase();
            const itemCfg = actualFormat === cfg.format ? cfg : { ...cfg, format: actualFormat };
            const finalName = buildSignedExportFilename(item.name, itemCfg, usedNames, actualFormat);
            zip.file(finalName, blob);
            setProgressBanner({
              label: bannerLabel,
              current: i + 1,
              total: readyItems.length,
            });
          }

          const zipBlob = await zip.generateAsync({ type: 'blob' });
          const zipFilename = `lote-${readyItems.length}_${LABCUT_SIGNATURE}_${opTag}_${dateStamp}.zip`;
          const finalSubtitle = tr(
            `Pacote ZIP · ${readyItems.length} arquivos ${effectiveExtLabel}`,
            `ZIP archive · ${readyItems.length} ${effectiveExtLabel} files`
          );

          if (activeDownloadSeqRef.current !== seq) return;
          setPreparedDownloadPayload({
            blob: zipBlob,
            filename: zipFilename,
            itemCount: readyItems.length,
            subtitle: finalSubtitle,
          });
          setDownloadHoldSession((curr) =>
            curr && curr.kind === 'download' && curr.seq === seq
              ? { ...curr, status: 'ready-to-trigger', subtitle: zipFilename }
              : curr
          );
        }
      } catch {
        if (activeDownloadSeqRef.current !== seq) return;
        setDownloadHoldSession({
          kind: 'download',
          itemCount: readyItems.length,
          subtitle: initialSubtitle,
          status: 'error',
          errorMessage: isPdf
            ? tr('Erro ao gerar o documento PDF.', 'Error generating PDF document.')
            : tr('Erro ao gerar o arquivo ZIP do lote.', 'Error generating batch ZIP archive.'),
          seq,
        });
      } finally {
        setIsZipping(false);
        window.setTimeout(() => setProgressBanner(null), 600);
      }
    },
    [isZipping, persistExportDefault, handleDownloadSingle, tr]
  );

  const isAnyModalOpen =
    isExportModalOpen ||
    isHelpOpen ||
    isDonationModalOpen ||
    isRewardedAdOpen ||
    downloadHoldSession !== null;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }

      if (isAnyModalOpen) return;

      if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setIsHelpOpen(true);
        return;
      }

      if (itemsRef.current.length === 0) return;

      if (e.key === 'Tab') {
        e.preventDefault();
        setActiveDrawer((curr) => (curr ? null : lastDrawerRef.current));
        return;
      }

      if (e.key === 'Escape') {
        if (selectionRef.current.selectedIds.length > 1) {
          handleClearMultiSelection();
        } else if (activeTool !== 'pan') {
          setActiveTool('pan');
        }
        return;
      }

      const lowerKey = e.key.toLowerCase();

      if ((e.ctrlKey || e.metaKey) && lowerKey === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && lowerKey === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && lowerKey === 'a' && itemsRef.current.length > 1) {
        e.preventDefault();
        const allIds = itemsRef.current.map((it) => it.id);
        setSelection((prev) => ({
          activeId: prev.activeId ?? allIds[0],
          anchorId: prev.anchorId ?? allIds[0],
          selectedIds: allIds,
        }));
        return;
      }
      if ((e.ctrlKey || e.metaKey) && lowerKey === 's') {
        e.preventDefault();
        const isSubset = selectionRef.current.selectedIds.length > 1;
        handleOpenExportConfirm(isSubset ? 'selected' : undefined);
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (itemsRef.current.length > 1) {
        if (e.key === 'Home') {
          e.preventDefault();
          handleNavigate('first');
          return;
        }
        if (e.key === 'End') {
          e.preventDefault();
          handleNavigate('last');
          return;
        }
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || lowerKey === 'd') {
          e.preventDefault();
          handleNavigate('next');
          return;
        }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || lowerKey === 'a') {
          e.preventDefault();
          handleNavigate('prev');
          return;
        }
      }

      if (e.code === 'Space' || e.key === ' ') {
        const activeEl =
          (document.activeElement instanceof HTMLElement ? document.activeElement : null) ?? target;
        const isInteractiveControl = Boolean(
          activeEl?.closest(
            'button, a[href], input, textarea, select, [role="button"], [role="tab"], [role="menuitem"], [role="menuitemradio"]'
          )
        );
        if (isInteractiveControl) return;
        e.preventDefault();
        handleToolChange('pan');
        return;
      }

      if (e.code === 'KeyW' || lowerKey === 'w') handleToolChange('eyedropper');
      else if (lowerKey === 'e') handleToolChange('erase');
      else if (lowerKey === 'r') handleToolChange('restore');
      else if (e.key === '1') handleCompareLayoutChange('side-by-side');
      else if (e.key === '2') handleCompareLayoutChange('slider');
      else if (e.key === '3') handleCompareLayoutChange('result-only');
      else if (lowerKey === 's') {
        setBackdrop((curr) => (curr === 'alpha' ? lastColorBackdropRef.current : 'alpha'));
      } else if (e.code === 'KeyZ' || lowerKey === 'z') {
        // Ignore key repeat so holding Z never flickers the loupe; clean tap toggles on keyup
        if (e.repeat) return;
        if (!zHeldRef.current) {
          zHeldRef.current = true;
          zUsedWithWheelRef.current = false;
        }
      } else if (e.key === '0') {
        setResetViewSignal((n) => n + 1);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'KeyZ' && e.key.toLowerCase() !== 'z') return;
      if (!zHeldRef.current) return;
      const usedWithWheel = zUsedWithWheelRef.current;
      zHeldRef.current = false;
      zUsedWithWheelRef.current = false;

      if (usedWithWheel) return;
      if (isAnyModalOpen) return;
      if (itemsRef.current.length === 0) return;

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }

      setLoupeEnabled((v) => !v);
    };

    const onWheelCapture = (e: WheelEvent) => {
      if (!zHeldRef.current || e.deltaY === 0) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isAnyModalOpen) return;
      if (itemsRef.current.length === 0) return;

      e.preventDefault();
      e.stopPropagation();
      zUsedWithWheelRef.current = true;
      setLoupeEnabled(true);
      setLoupeMultiplier((prev) => {
        const levels: LoupeMultiplier[] = [2, 3, 4];
        const idx = levels.indexOf(prev);
        const nextIdx = e.deltaY < 0 ? Math.min(levels.length - 1, idx + 1) : Math.max(0, idx - 1);
        return levels[nextIdx];
      });
    };

    const onWindowBlur = () => {
      zHeldRef.current = false;
      zUsedWithWheelRef.current = false;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('wheel', onWheelCapture, { passive: false, capture: true });
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('wheel', onWheelCapture, { capture: true });
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [
    isAnyModalOpen,
    handleUndo,
    handleRedo,
    handleNavigate,
    handleClearMultiSelection,
    handleToolChange,
    handleCompareLayoutChange,
    handleOpenExportConfirm,
    activeTool,
  ]);

  const isAnyProcessing = items.some((it) => it.status === 'processing' || it.status === 'pending');

  const handleGlobalDragOver = (e: React.DragEvent) => {
    if (items.length === 0) return;
    // Ignore internal thumbnail reorder drags and footer-handled drags
    const overFooter = Boolean((e.target as HTMLElement | null)?.closest('footer'));
    if (e.dataTransfer.types.includes(REORDER_MIME) || e.defaultPrevented || overFooter) {
      clearGlobalDrag();
      return;
    }
    if (e.dataTransfer.types.includes('Files')) {
      e.preventDefault();
      if (!isGlobalDragging) setIsGlobalDragging(true);
      // Watchdog: browser continuously fires dragover while hovering; auto-clear if drag exits window/iframe or cancels
      if (dragWatchdogRef.current) window.clearTimeout(dragWatchdogRef.current);
      dragWatchdogRef.current = window.setTimeout(() => {
        setIsGlobalDragging(false);
        dragWatchdogRef.current = null;
      }, 220);
    }
  };

  const handleGlobalDragLeave = (e: React.DragEvent) => {
    if (
      !e.relatedTarget ||
      !e.currentTarget.contains(e.relatedTarget as Node) ||
      e.clientX <= 0 ||
      e.clientY <= 0
    ) {
      clearGlobalDrag();
    }
  };

  const handleGlobalDrop = (e: React.DragEvent) => {
    clearGlobalDrag();
    if (items.length === 0) return;
    if (e.dataTransfer.types.includes(REORDER_MIME) || e.defaultPrevented) {
      return;
    }
    e.preventDefault();
    const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith('image/'));
    if (files.length > 0) void handleFilesAdded(files);
  };

  return (
    <div
      onDragOver={handleGlobalDragOver}
      onDragLeave={handleGlobalDragLeave}
      onDrop={handleGlobalDrop}
      className="h-screen w-screen overflow-hidden flex flex-col bg-studio-canvas text-studio-ink"
    >
      {/* Full-Height Workspace — Zero Top Header, Maximum Image Canvas */}
      {items.length === 0 ? (
        <EmptyDropzone
          onFilesAdded={(files) => void handleFilesAdded(files)}
          onLoadAllSamples={() => void loadSampleList(SAMPLE_ASSETS)}
          onLoadSingleSample={(sample) => void loadSampleList([sample])}
          isLoadingSamples={isLoadingSamples}
          isDark={isDark}
          onToggleTheme={toggleTheme}
          onOpenHelp={() => setIsHelpOpen(true)}
          onOpenDonation={() => setIsDonationModalOpen(true)}
        />
      ) : (
        <main className="flex-1 min-h-0 flex flex-row overflow-hidden relative">
          {/* Streamlined Left Rail: Logo Toggle + Recorte & Exportar + Direct Export CTA */}
          <StudioToolRail
            activeDrawer={activeDrawer}
            onToggleDrawer={handleToggleDrawer}
            onToggleDrawerVisibility={handleToggleDrawerVisibility}
            downloadTargetCount={readyTargetItems.length}
            isSubsetDownload={batchResolution.isSubset}
            onDownloadPrimary={() =>
              handleOpenExportConfirm(batchResolution.isSubset ? 'selected' : undefined)
            }
            isPrimaryDownloadDisabled={readyTargetItems.length === 0 || isZipping || isAnyProcessing}
            isZipping={isZipping}
            showShortcuts={showShortcuts}
            onToggleShowShortcuts={toggleShowShortcuts}
            isDark={isDark}
            onToggleTheme={toggleTheme}
            onOpenHelp={() => setIsHelpOpen(true)}
          />

          {/* Single Collapsible Contextual Left Drawer (Recorte | Exportar) */}
          <AnimatePresence initial={false}>
            {activeDrawer && selectedItem && (
              <StudioDrawer
                activeTab={activeDrawer}
                onClose={() => setActiveDrawer(null)}
                items={items}
                selectedIds={selection.selectedIds}
                totalItems={items.length}
                selectedCount={selection.selectedIds.length}
                selectedItem={selectedItem}
                eyedropperFocusSignal={eyedropperFocusSignal}
                lastPickedColorId={lastPickedColorId}
                colorPickFeedback={colorPickFeedback}
                onDownloadSingle={(item) => void handleDownloadSingle(item)}
                onOpenExportConfirm={() => handleOpenExportConfirm()}
                exportConfig={exportConfig}
                saveExportDefault={saveExportDefault}
                onToggleSaveExportDefault={handleToggleSaveExportDefault}
                activeTool={activeTool}
                onUpdateParams={handleUpdateSelectedParams}
                onUpdateExportConfig={updateExportConfig}
                onApplyToTargets={(includeExtra) => void handleApplyToTargets(includeExtra)}
                onActivateEyedropper={() =>
                  handleToolChange(activeTool === 'eyedropper' ? 'pan' : 'eyedropper')
                }
                isBatchBusy={isAnyProcessing || isZipping}
                isZipping={isZipping}
                showShortcuts={showShortcuts}
                onWatchAd={() => void handleStartRewardedAd()}
              />
            )}
          </AnimatePresence>

          {/* 100% Full-Height Darkroom Viewport with Top-Left Compare Window, Top-Center Tool Dock, Wheel Zoom & Interactive Filmstrip Footer */}
          {selectedItem && (
            <ComparisonStage
              items={items}
              item={selectedItem}
              selectedIds={selection.selectedIds}
              compareLayout={compareLayout}
              onCompareLayoutChange={handleCompareLayoutChange}
              onSelectClick={handleSelectClick}
              onClearMultiSelection={handleClearMultiSelection}
              onNavigate={handleNavigate}
              onReorder={handleReorder}
              onFilesAdded={(files) => void handleFilesAdded(files)}
              onLoadSamples={() => void loadSampleList(SAMPLE_ASSETS)}
              onRemoveItems={handleRemoveItems}
              onApplyToSelection={() => void handleApplyToTargets(false)}
              onDownloadSelection={() =>
                handleOpenExportConfirm(selection.selectedIds.length > 1 ? 'selected' : undefined)
              }
              isLoadingSamples={isLoadingSamples}
              isBatchBusy={isAnyProcessing || isZipping}
              pipelineTask={pipelineTask}
              resultRevealCue={resultRevealCue}
              activeTool={activeTool}
              onToolChange={handleToolChange}
              brushRadius={brushRadius}
              onBrushRadiusChange={setBrushRadius}
              backdrop={backdrop}
              onBackdropChange={handleBackdropChange}
              exportConfig={exportConfig}
              showShortcuts={showShortcuts}
              loupeEnabled={loupeEnabled}
              onToggleLoupe={() => setLoupeEnabled((v) => !v)}
              loupeMultiplier={loupeMultiplier}
              onLoupeMultiplierChange={setLoupeMultiplier}
              resetViewSignal={resetViewSignal}
              onPickColor={handlePickColor}
              onCommitBrushStroke={handleCommitBrushStroke}
              onUndo={handleUndo}
              onRedo={handleRedo}
              onClearOverrides={handleClearOverrides}
              onResetItemParams={handleResetSelectedParams}
              onUpdateParams={handleUpdateSelectedParams}
            />
          )}
        </main>
      )}

      {/* Non-Layout-Shifting Real-Time Floating Progress Indicator */}
      <AnimatePresence>
        {progressBanner && !downloadHoldSession && (
          <motion.div
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            role="status"
            aria-live="polite"
            className="fixed top-3 left-1/2 -translate-x-1/2 z-50 w-[300px] rounded-lg border border-studio-border-strong bg-studio-surface/95 backdrop-blur-sm shadow-2xl px-3.5 py-2.5"
          >
            <div className="flex items-center justify-between text-xs mb-1.5 gap-3">
              <div className="flex items-center gap-2 text-studio-ink font-medium truncate">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-signal shrink-0" />
                <span className="truncate">{progressBanner.label}</span>
              </div>
              <span className="font-mono tabular-nums text-signal font-semibold shrink-0">
                {progressBanner.current}/{progressBanner.total}
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-studio-elevated overflow-hidden">
              <div
                style={{
                  transform: `scaleX(${progressBanner.current / Math.max(1, progressBanner.total)})`,
                  transformOrigin: 'left center',
                }}
                className="h-full w-full bg-signal transition-transform duration-150 ease-out"
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Global Drag Overlay */}
      <AnimatePresence>
        {isGlobalDragging && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-6 pointer-events-none"
          >
            <div className="rounded-xl border-2 border-dashed border-signal bg-studio-surface px-10 py-8 text-center shadow-2xl">
              <Upload className="w-8 h-8 text-signal mx-auto mb-3" />
              <p className="text-base font-semibold text-studio-ink">
                {tr('Solte aqui para adicionar ao lote', 'Drop here to add to batch')}
              </p>
              <p className="text-xs text-studio-muted mt-1">
                {tr(
                  'O fundo será removido automaticamente assim que os arquivos entrarem.',
                  'Backgrounds will be removed automatically as soon as files are dropped.'
                )}
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Subtle Feedback Toast */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            role="status"
            aria-live="polite"
            className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg border border-studio-border-strong bg-studio-surface text-studio-ink shadow-xl text-xs font-medium whitespace-nowrap"
          >
            {toastMessage}
          </motion.div>
        )}
      </AnimatePresence>

      <ExportConfirmModal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
        items={items}
        activeId={selection.activeId}
        selectedIds={selection.selectedIds}
        exportConfig={exportConfig}
        initialSelectionMode={exportModalInitialSelection}
        saveAsDefault={saveExportDefault}
        onToggleSaveAsDefault={handleToggleSaveExportDefault}
        onConfirmExport={(targets, cfg, shouldSave) =>
          void handleConfirmExport(targets, cfg, shouldSave)
        }
        isExporting={isZipping}
      />

      <ShortcutsModal isOpen={isHelpOpen} onClose={() => setIsHelpOpen(false)} />

      <DonationModal
        isOpen={isDonationModalOpen}
        onClose={() => setIsDonationModalOpen(false)}
        onWatchAd={() => void handleStartRewardedAd()}
      />

      <DownloadHoldModal
        session={downloadHoldSession}
        preparedPayload={preparedDownloadPayload}
        onTriggerBrowserDownload={handleCommitHeldDownload}
        onClose={handleCloseDownloadHold}
        onWatchAd={() => void handleStartRewardedAd()}
        onRetryAfterReward={() => {
          const retry = pendingDownloadActionRef.current;
          pendingDownloadActionRef.current = null;
          setDownloadHoldSession(null);
          if (retry) retry();
        }}
      />

      <RewardedAdModal
        isOpen={isRewardedAdOpen}
        onClose={() => setIsRewardedAdOpen(false)}
        onRewardGranted={handleRewardedAdComplete}
      />
    </div>
  );
}
