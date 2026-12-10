import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  Check,
  CircleDot,
  Columns2,
  Contrast,
  Eraser,
  Hand,
  Loader2,
  Maximize2,
  Paintbrush,
  Pipette,
  Redo2,
  RotateCcw,
  Scan,
  SlidersVertical,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { ActiveTool, BatchItem, ExportConfig, PdiParams, PreviewBackdrop } from '../pdi/types';
import {
  computeBrushWheelRadius,
  computeWheelZoom,
  MAX_ZOOM,
  MIN_ZOOM,
  type SelectionClickModifiers,
} from '../pdi/batchOperations';
import type { CompareLayout } from './StudioToolRail';
import { FilmstripFooter } from './FilmstripFooter';
import { ShortcutBadge } from './ShortcutBadge';
import {
  PrecisionLoupeOverlay,
  type LoupeMultiplier,
  type PrecisionLoupeHandle,
} from './PrecisionLoupeOverlay';
import {
  SilhouetteFoilOverlay,
  type ResultRevealKind,
  type ResultRevealSignal,
} from './SilhouetteFoilOverlay';
import { pdiWorkerClient } from '../pdi/workerClient';
import { useI18n } from '../i18n';

interface BrushPoint {
  x: number;
  y: number;
}

type ColorBackdrop = Exclude<PreviewBackdrop, 'alpha'>;

export interface PipelineTaskState {
  label: string;
  current?: number;
  total?: number;
}

export type { ResultRevealKind };

export interface ResultRevealCue {
  itemId: string;
  seq: number;
  kind: ResultRevealKind;
}

interface ComparisonStageProps {
  items: BatchItem[];
  item: BatchItem;
  selectedIds: string[];
  compareLayout: CompareLayout;
  onCompareLayoutChange: (layout: CompareLayout) => void;
  onSelectClick: (id: string, modifiers: SelectionClickModifiers) => void;
  onClearMultiSelection: () => void;
  onNavigate: (direction: 'first' | 'last' | 'prev' | 'next') => void;
  onReorder: (sourceId: string, targetId: string) => void;
  onFilesAdded: (files: File[]) => void;
  onLoadSamples: () => void;
  onRemoveItems: (ids: string[]) => void;
  onApplyToSelection: () => void;
  onDownloadSelection: () => void;
  isLoadingSamples: boolean;
  isBatchBusy: boolean;
  pipelineTask: PipelineTaskState | null;
  resultRevealCue: ResultRevealCue | null;
  activeTool: ActiveTool;
  onToolChange: (tool: ActiveTool) => void;
  brushRadius: number;
  onBrushRadiusChange: React.Dispatch<React.SetStateAction<number>>;
  backdrop: PreviewBackdrop;
  onBackdropChange: (b: PreviewBackdrop) => void;
  exportConfig: ExportConfig;
  showShortcuts: boolean;
  loupeEnabled: boolean;
  onToggleLoupe: () => void;
  loupeMultiplier: LoupeMultiplier;
  onLoupeMultiplierChange: (multiplier: LoupeMultiplier) => void;
  resetViewSignal: number;
  onPickColor: (imgX: number, imgY: number) => void;
  onCommitBrushStroke: (points: BrushPoint[], radius: number, mode: 'erase' | 'restore') => void;
  onUndo: () => void;
  onRedo: () => void;
  onClearOverrides: () => void;
  onResetItemParams: () => void;
  onUpdateParams: (next: PdiParams, revealKind?: ResultRevealKind) => void;
}

const BACKDROP_OPTIONS: {
  id: ColorBackdrop;
  labelPt: string;
  labelEn: string;
  swatchClass: string;
}[] = [
  { id: 'checker', labelPt: 'Xadrez', labelEn: 'Checker', swatchClass: 'checkerboard-swatch' },
  { id: 'dark', labelPt: 'Escuro', labelEn: 'Dark', swatchClass: 'bg-[#09090B]' },
  { id: 'light', labelPt: 'Claro', labelEn: 'Light', swatchClass: 'bg-white' },
];

const COMPARE_MODES: {
  id: CompareLayout;
  shortcut: string;
  labelPt: string;
  labelEn: string;
  titlePt: string;
  titleEn: string;
  icon: typeof Columns2;
}[] = [
  {
    id: 'side-by-side',
    shortcut: '1',
    labelPt: 'Lado a lado',
    labelEn: 'Side by side',
    titlePt: 'Comparar lado a lado (1)',
    titleEn: 'Compare side by side (1)',
    icon: Columns2,
  },
  {
    id: 'slider',
    shortcut: '2',
    labelPt: 'Divisória',
    labelEn: 'Divider',
    titlePt: 'Comparador deslizante antes/depois (2)',
    titleEn: 'Before / after split slider (2)',
    icon: SlidersVertical,
  },
  {
    id: 'result-only',
    shortcut: '3',
    labelPt: 'Só recorte',
    labelEn: 'Cutout only',
    titlePt: 'Visualizar apenas o recorte em tela cheia (3)',
    titleEn: 'View cutout full-screen (3)',
    icon: Scan,
  },
];

export function ComparisonStage({
  items,
  item,
  selectedIds,
  compareLayout,
  onCompareLayoutChange,
  onSelectClick,
  onClearMultiSelection,
  onNavigate,
  onReorder,
  onFilesAdded,
  onLoadSamples,
  onRemoveItems,
  onApplyToSelection,
  onDownloadSelection,
  isLoadingSamples,
  isBatchBusy,
  pipelineTask,
  resultRevealCue,
  activeTool,
  onToolChange,
  brushRadius,
  onBrushRadiusChange,
  backdrop,
  onBackdropChange,
  exportConfig,
  showShortcuts,
  loupeEnabled,
  onToggleLoupe,
  loupeMultiplier,
  onLoupeMultiplierChange,
  resetViewSignal,
  onPickColor,
  onCommitBrushStroke,
  onUndo,
  onRedo,
  onClearOverrides,
  onResetItemParams,
  onUpdateParams,
}: ComparisonStageProps) {
  const { tr } = useI18n();
  const [splitPercent, setSplitPercent] = useState(50);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [showFilmstrip, setShowFilmstrip] = useState(true);
  const [holesMenuOpen, setHolesMenuOpen] = useState(false);
  const [backdropMenuOpen, setBackdropMenuOpen] = useState(false);
  const [lastColorBackdrop, setLastColorBackdrop] = useState<ColorBackdrop>('checker');
  const [zoomHovered, setZoomHovered] = useState(false);
  const [activeSliderDrag, setActiveSliderDrag] = useState<'brush' | 'holes' | 'zoom' | null>(null);
  const [eyedropperRipples, setEyedropperRipples] = useState<
    { id: number; x: number; y: number; hex: string }[]
  >([]);
  const [liveDisplayScale, setLiveDisplayScale] = useState(0.5);
  const [sliderPreviewCursor, setSliderPreviewCursor] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [quickBrushFeedback, setQuickBrushFeedback] = useState<{
    phase: 'applied' | 'undone' | 'redone';
    mode: 'erase' | 'restore';
  } | null>(null);
  const [debouncedPipelineTask, setDebouncedPipelineTask] = useState<PipelineTaskState | null>(null);
  const [activeFoilReveal, setActiveFoilReveal] = useState<ResultRevealSignal | null>(null);
  const prevRevealedItemIdRef = useRef<string | null>(null);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const panStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
  const holesHoverTimerRef = useRef<number | null>(null);
  const backdropHoverTimerRef = useRef<number | null>(null);
  const quickActionTimerRef = useRef<number | null>(null);
  const pipelineDebounceRef = useRef<number | null>(null);
  const latestPipelineTaskRef = useRef<PipelineTaskState | null>(null);
  const isShowingPipelineRef = useRef(false);
  const activeSliderDragRef = useRef<'brush' | 'holes' | 'zoom' | null>(null);
  const holesMenuRef = useRef<HTMLDivElement | null>(null);
  const backdropMenuRef = useRef<HTMLDivElement | null>(null);

  latestPipelineTaskRef.current = pipelineTask;
  isShowingPipelineRef.current = debouncedPipelineTask !== null;
  activeSliderDragRef.current = activeSliderDrag;

  const isDrawingRef = useRef(false);
  const strokePointsRef = useRef<BrushPoint[]>([]);
  const origOverlayRef = useRef<HTMLCanvasElement | null>(null);
  const resOverlayRef = useRef<HTMLCanvasElement | null>(null);
  const origImgRef = useRef<HTMLImageElement | null>(null);
  const resImgRef = useRef<HTMLImageElement | null>(null);
  const sliderOrigImgRef = useRef<HTMLImageElement | null>(null);
  const sliderResImgRef = useRef<HTMLImageElement | null>(null);
  const loupeRef = useRef<PrecisionLoupeHandle | null>(null);
  const lastLoupeCursorRef = useRef<{
    clientX: number;
    clientY: number;
    pane: 'orig' | 'res' | 'slider';
  } | null>(null);

  const [hoverInfo, setHoverInfo] = useState<{
    pane: 'orig' | 'res';
    clientX: number;
    clientY: number;
    imgX: number;
    imgY: number;
    hex: string | null;
    displayScale: number;
    inside: boolean;
  } | null>(null);

  const isSilhouette = backdrop === 'alpha';
  const activeColorBackdrop: ColorBackdrop = backdrop === 'alpha' ? lastColorBackdrop : backdrop;

  useEffect(() => {
    if (backdrop !== 'alpha') {
      setLastColorBackdrop(backdrop);
    }
  }, [backdrop]);

  useEffect(() => {
    if (activeTool !== 'pan' && compareLayout === 'slider') {
      onCompareLayoutChange('side-by-side');
    }
  }, [activeTool, compareLayout, onCompareLayoutChange]);

  const triggerFoilReveal = useCallback((kind: ResultRevealKind) => {
    if (
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    setActiveFoilReveal((prev) => ({ seq: (prev?.seq ?? 0) + 1, kind }));

    if (kind === 'major') {
      requestAnimationFrame(() => {
        for (const el of [resImgRef.current, sliderResImgRef.current]) {
          if (el && typeof el.animate === 'function') {
            el.animate([{ opacity: 0.9 }, { opacity: 1 }], {
              duration: 180,
              easing: 'ease-out',
            });
          }
        }
      });
    }
  }, []);

  const handleFoilRevealComplete = useCallback((seq: number) => {
    setActiveFoilReveal((curr) => (curr?.seq === seq ? null : curr));
  }, []);

  const latestResultUrlRef = useRef<string | null>(item.resultUrl);
  latestResultUrlRef.current = item.resultUrl;
  const lastHandledRevealSeqRef = useRef<number>(0);

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setQuickBrushFeedback(null);
    lastLoupeCursorRef.current = null;
    loupeRef.current?.hide();

    // Switching to another already-processed photo in the filmstrip triggers a crisp major reveal
    if (prevRevealedItemIdRef.current !== null && prevRevealedItemIdRef.current !== item.id) {
      if (latestResultUrlRef.current) {
        triggerFoilReveal('major');
      } else {
        setActiveFoilReveal(null);
      }
    }
    prevRevealedItemIdRef.current = item.id;
  }, [item.id, triggerFoilReveal]);

  useEffect(() => {
    if (!resultRevealCue || resultRevealCue.itemId !== item.id) return;
    if (resultRevealCue.seq === lastHandledRevealSeqRef.current) return;
    if (!item.resultUrl) return;
    lastHandledRevealSeqRef.current = resultRevealCue.seq;
    triggerFoilReveal(resultRevealCue.kind);
  }, [resultRevealCue, item.id, item.resultUrl, triggerFoilReveal]);

  useEffect(() => {
    if (loupeEnabled) {
      setHoverInfo(null);
    } else {
      lastLoupeCursorRef.current = null;
      loupeRef.current?.hide();
    }
  }, [loupeEnabled]);

  useEffect(() => {
    lastLoupeCursorRef.current = null;
    loupeRef.current?.hide();
  }, [compareLayout]);

  useEffect(() => {
    if (activeTool === 'pan') {
      setSliderPreviewCursor(null);
    }
  }, [activeTool]);

  // Safeguarded Spacebar handler for "Concluir" on active tool panels (ignores focused buttons/links/inputs outside stage, active drags, mid-brush strokes, and open modals)
  useEffect(() => {
    const onKeyDownCapture = (e: KeyboardEvent) => {
      if (e.code !== 'Space' && e.key !== ' ') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.querySelector('[aria-modal="true"]')) return;

      const target = e.target as HTMLElement | null;
      const activeEl =
        (document.activeElement instanceof HTMLElement ? document.activeElement : null) ?? target;

      if (activeEl) {
        if (activeEl.isContentEditable) return;
        const interactiveEl = activeEl.closest(
          'button, a[href], textarea, select, [role="button"], [role="tab"], [role="menuitem"], [role="menuitemradio"]'
        );
        if (interactiveEl) return;

        if (activeEl.tagName === 'INPUT') {
          const inputType = (activeEl as HTMLInputElement).type.toLowerCase();
          const insideStage = Boolean(activeEl.closest('[data-studio-viewport]'));
          // Allow Space to complete only when focused on a tool-panel range slider inside the stage; otherwise let native controls handle Space
          if (!insideStage || inputType !== 'range') {
            return;
          }
        }
      }

      // Never interrupt an active slider thumb drag or an in-progress canvas brush stroke
      if (activeSliderDragRef.current !== null || isDrawingRef.current) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      if (activeToolRef.current !== 'pan') {
        e.preventDefault();
        e.stopPropagation();
        if (activeEl && activeEl.tagName === 'INPUT') {
          activeEl.blur();
        }
        setSliderPreviewCursor(null);
        onToolChange('pan');
      }
    };

    window.addEventListener('keydown', onKeyDownCapture, true);
    return () => window.removeEventListener('keydown', onKeyDownCapture, true);
  }, [onToolChange]);

  const scheduleHideQuickBrush = useCallback(() => {
    if (quickActionTimerRef.current) window.clearTimeout(quickActionTimerRef.current);
    quickActionTimerRef.current = window.setTimeout(() => {
      setQuickBrushFeedback(null);
    }, 6500);
  }, []);

  const pauseHideQuickBrush = useCallback(() => {
    if (quickActionTimerRef.current) {
      window.clearTimeout(quickActionTimerRef.current);
      quickActionTimerRef.current = null;
    }
  }, []);

  const activeToolRef = useRef<ActiveTool>(activeTool);
  activeToolRef.current = activeTool;

  // Debounce pixel-pipeline loading pill (70ms) so sub-frame micro-operations never flicker
  useEffect(() => {
    if (!pipelineTask) {
      if (pipelineDebounceRef.current) {
        window.clearTimeout(pipelineDebounceRef.current);
        pipelineDebounceRef.current = null;
      }
      setDebouncedPipelineTask(null);
      return;
    }

    if (isShowingPipelineRef.current) {
      setDebouncedPipelineTask(pipelineTask);
      return;
    }

    if (!pipelineDebounceRef.current) {
      pipelineDebounceRef.current = window.setTimeout(() => {
        pipelineDebounceRef.current = null;
        if (latestPipelineTaskRef.current) {
          setDebouncedPipelineTask(latestPipelineTaskRef.current);
        }
      }, 70);
    }
  }, [pipelineTask]);

  useEffect(() => {
    return () => {
      if (pipelineDebounceRef.current) window.clearTimeout(pipelineDebounceRef.current);
      if (holesHoverTimerRef.current) window.clearTimeout(holesHoverTimerRef.current);
      if (backdropHoverTimerRef.current) window.clearTimeout(backdropHoverTimerRef.current);
      if (quickActionTimerRef.current) window.clearTimeout(quickActionTimerRef.current);
    };
  }, []);

  // Keep floating slider panels at full opacity while dragging even if pointer leaves panel bounds
  useEffect(() => {
    if (!activeSliderDrag) return;
    const clearDrag = () => setActiveSliderDrag(null);
    window.addEventListener('pointerup', clearDrag);
    window.addEventListener('pointercancel', clearDrag);
    return () => {
      window.removeEventListener('pointerup', clearDrag);
      window.removeEventListener('pointercancel', clearDrag);
    };
  }, [activeSliderDrag]);

  useEffect(() => {
    if (resetViewSignal === 0) return;
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [resetViewSignal]);

  // Direct mouse scroll wheel: Ctrl/Cmd+Scroll adjusts brush radius when brush tool is active; plain Scroll zooms viewport
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      if (e.deltaY === 0) return;
      const tool = activeToolRef.current;
      if ((e.ctrlKey || e.metaKey) && (tool === 'erase' || tool === 'restore')) {
        e.preventDefault();
        onBrushRadiusChange((prev) => computeBrushWheelRadius(prev, e.deltaY));
        return;
      }
      if (compareLayout === 'slider') return;
      e.preventDefault();
      setZoom((prev) => computeWheelZoom(prev, e.deltaY));
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [compareLayout, onBrushRadiusChange]);

  // Close independent Holes / Backdrop popovers on outside click or Escape
  useEffect(() => {
    if (!holesMenuOpen && !backdropMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (holesMenuRef.current && !holesMenuRef.current.contains(target)) {
        setHolesMenuOpen(false);
      }
      if (backdropMenuRef.current && !backdropMenuRef.current.contains(target)) {
        setBackdropMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setHolesMenuOpen(false);
        setBackdropMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [holesMenuOpen, backdropMenuOpen]);

  const measureDisplayScale = useCallback(() => {
    const el = resImgRef.current ?? origImgRef.current;
    if (!el || item.width <= 0) return;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0) {
      setLiveDisplayScale(rect.width / item.width);
    }
  }, [item.width]);

  useEffect(() => {
    const frame = requestAnimationFrame(measureDisplayScale);
    const onResize = () => measureDisplayScale();
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', onResize);
    };
  }, [measureDisplayScale, zoom, compareLayout, showFilmstrip, item.id, item.resultUrl]);

  const clearOverlayCanvases = useCallback(() => {
    for (const canvas of [origOverlayRef.current, resOverlayRef.current]) {
      if (!canvas) continue;
      if (canvas.width > 0 || canvas.height > 0) {
        const ctx = canvas.getContext('2d');
        if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
        canvas.width = 0;
        canvas.height = 0;
      }
    }
    loupeRef.current?.redraw();
  }, []);

  useEffect(() => {
    clearOverlayCanvases();
  }, [item.resultUrl, item.id, clearOverlayCanvases]);

  const getLoupeSources = useCallback((pane: 'orig' | 'res' | 'slider') => {
    if (pane === 'orig') {
      return { primary: origImgRef.current, overlay: origOverlayRef.current };
    }
    if (pane === 'slider') {
      return { primary: sliderResImgRef.current, secondary: sliderOrigImgRef.current };
    }
    return { primary: resImgRef.current, overlay: resOverlayRef.current };
  }, []);

  const getImageCoordsFromClient = useCallback(
    (clientX: number, clientY: number, imgEl: HTMLImageElement | null) => {
      if (!imgEl) return null;
      const rect = imgEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const relX = (clientX - rect.left) / rect.width;
      const relY = (clientY - rect.top) / rect.height;
      const clampedX = Math.max(0, Math.min(1, relX));
      const clampedY = Math.max(0, Math.min(1, relY));
      return {
        imgX: clampedX * item.width,
        imgY: clampedY * item.height,
        displayScale: rect.width / Math.max(1, item.width),
        inside: relX >= 0 && relX <= 1 && relY >= 0 && relY <= 1,
      };
    },
    [item.width, item.height]
  );

  const getImageCoords = useCallback(
    (e: React.PointerEvent, imgEl: HTMLImageElement | null) =>
      getImageCoordsFromClient(e.clientX, e.clientY, imgEl),
    [getImageCoordsFromClient]
  );

  const latestHoverHexRef = useRef<string | null>(null);
  const sampleInFlightRef = useRef<boolean>(false);
  const pendingSampleRef = useRef<{ imgX: number; imgY: number } | null>(null);

  const requestHoverSampleHex = useCallback(
    (imgX: number, imgY: number) => {
      if (sampleInFlightRef.current) {
        pendingSampleRef.current = { imgX, imgY };
        return;
      }
      sampleInFlightRef.current = true;
      const targetItemId = item.id;
      const targetUrl = item.originalUrl;

      void pdiWorkerClient
        .samplePixel(targetItemId, targetUrl, imgX, imgY, 0)
        .then((res) => {
          if (!res || targetItemId !== item.id) return;
          latestHoverHexRef.current = res.hex;
          if (activeToolRef.current !== 'eyedropper') return;

          if (loupeEnabled && lastLoupeCursorRef.current) {
            const last = lastLoupeCursorRef.current;
            const imgEl =
              last.pane === 'orig'
                ? origImgRef.current
                : last.pane === 'slider'
                  ? sliderResImgRef.current
                  : resImgRef.current;
            const coords = getImageCoordsFromClient(last.clientX, last.clientY, imgEl);
            if (coords && coords.inside) {
              loupeRef.current?.updatePointer({
                visible: true,
                clientX: last.clientX,
                clientY: last.clientY,
                pane: last.pane,
                imgX: coords.imgX,
                imgY: coords.imgY,
                imgWidth: item.width,
                imgHeight: item.height,
                displayScale: coords.displayScale,
                hex: res.hex,
              });
            }
          } else {
            setHoverInfo((prev) => (prev ? { ...prev, hex: res.hex } : prev));
          }
        })
        .catch(() => {
          // ignore transient worker misses during item removal
        })
        .finally(() => {
          sampleInFlightRef.current = false;
          const queued = pendingSampleRef.current;
          pendingSampleRef.current = null;
          if (queued && activeToolRef.current === 'eyedropper') {
            requestHoverSampleHex(queued.imgX, queued.imgY);
          }
        });
    },
    [item.id, item.originalUrl, item.width, item.height, loupeEnabled, getImageCoordsFromClient]
  );

  // Re-sync loupe framing when zoom, pan, splitPercent, or processed cutout updates while pointer is stationary
  useEffect(() => {
    if (!loupeEnabled) return;
    const frame = requestAnimationFrame(() => {
      const last = lastLoupeCursorRef.current;
      if (!last) {
        loupeRef.current?.redraw();
        return;
      }
      const imgEl =
        last.pane === 'orig'
          ? origImgRef.current
          : last.pane === 'slider'
            ? sliderResImgRef.current
            : resImgRef.current;
      const coords = getImageCoordsFromClient(last.clientX, last.clientY, imgEl);
      if (coords && coords.inside) {
        loupeRef.current?.updatePointer({
          visible: true,
          clientX: last.clientX,
          clientY: last.clientY,
          pane: last.pane,
          imgX: coords.imgX,
          imgY: coords.imgY,
          imgWidth: item.width,
          imgHeight: item.height,
          displayScale: coords.displayScale,
          splitPercent: last.pane === 'slider' ? splitPercent : undefined,
          hex: activeTool === 'eyedropper' ? latestHoverHexRef.current : null,
        });
        if (activeTool === 'eyedropper') {
          requestHoverSampleHex(coords.imgX, coords.imgY);
        }
      } else {
        loupeRef.current?.hide();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [
    loupeEnabled,
    zoom,
    pan.x,
    pan.y,
    splitPercent,
    item.resultUrl,
    item.alphaUrl,
    item.width,
    item.height,
    activeTool,
    getImageCoordsFromClient,
    requestHoverSampleHex,
  ]);

  const handleImageLoaded = useCallback(() => {
    measureDisplayScale();
    loupeRef.current?.redraw();
  }, [measureDisplayScale]);

  const drawLiveStrokeSegment = useCallback(
    (from: BrushPoint, to: BrushPoint, mode: 'erase' | 'restore') => {
      const color = mode === 'erase' ? 'rgba(239, 77, 82, 0.58)' : 'rgba(22, 179, 137, 0.58)';
      for (const canvas of [origOverlayRef.current, resOverlayRef.current]) {
        if (!canvas) continue;
        if (canvas.width !== item.width || canvas.height !== item.height) {
          canvas.width = item.width;
          canvas.height = item.height;
        }
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;
        ctx.save();
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = brushRadius * 2;
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(to.x, to.y);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(to.x, to.y, brushRadius, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    },
    [brushRadius, item.width, item.height]
  );

  const handlePanePointerDown = (e: React.PointerEvent, pane: 'orig' | 'res') => {
    const isRightClick = e.button === 2;
    if (e.button !== 0 && !isRightClick) return;
    const imgEl = pane === 'orig' ? origImgRef.current : resImgRef.current;

    if (activeTool === 'pan' || isRightClick) {
      if (isRightClick) e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      setIsPanning(true);
      setHoverInfo(null);
      loupeRef.current?.hide();
      panStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
      return;
    }

    const coords = getImageCoords(e, imgEl);
    if (!coords || !coords.inside) return;

    if (activeTool === 'eyedropper') {
      const rippleId = Date.now() + Math.random();
      const clickX = e.clientX;
      const clickY = e.clientY;
      const initialHex = latestHoverHexRef.current ?? '#2563eb';
      setEyedropperRipples((prev) => [
        ...prev.slice(-4),
        { id: rippleId, x: clickX, y: clickY, hex: initialHex },
      ]);
      void pdiWorkerClient
        .samplePixel(item.id, item.originalUrl, coords.imgX, coords.imgY, 2)
        .then((res) => {
          if (!res) return;
          latestHoverHexRef.current = res.hex;
          setEyedropperRipples((prev) =>
            prev.map((r) => (r.id === rippleId ? { ...r, hex: res.hex } : r))
          );
        })
        .catch(() => {});
      window.setTimeout(() => {
        setEyedropperRipples((prev) => prev.filter((r) => r.id !== rippleId));
      }, 380);
      onPickColor(coords.imgX, coords.imgY);
      return;
    }

    if (activeTool === 'erase' || activeTool === 'restore') {
      e.currentTarget.setPointerCapture(e.pointerId);
      isDrawingRef.current = true;
      const pt = { x: coords.imgX, y: coords.imgY };
      strokePointsRef.current = [pt];
      drawLiveStrokeSegment(pt, pt, activeTool);
      if (loupeEnabled) {
        loupeRef.current?.redraw();
      }
    }
  };

  const handlePanePointerMove = (e: React.PointerEvent, pane: 'orig' | 'res') => {
    const imgEl = pane === 'orig' ? origImgRef.current : resImgRef.current;

    if (isPanning) {
      const dx = e.clientX - panStartRef.current.x;
      const dy = e.clientY - panStartRef.current.y;
      setPan({ x: panStartRef.current.panX + dx, y: panStartRef.current.panY + dy });
      return;
    }

    const coords = getImageCoords(e, imgEl);

    // Zero React re-render path when Precision Loupe is active
    if (loupeEnabled) {
      if (coords && coords.inside) {
        lastLoupeCursorRef.current = { clientX: e.clientX, clientY: e.clientY, pane };
        const hex = activeTool === 'eyedropper' ? latestHoverHexRef.current : null;
        if (activeTool === 'eyedropper') {
          requestHoverSampleHex(coords.imgX, coords.imgY);
        }
        loupeRef.current?.updatePointer({
          visible: true,
          clientX: e.clientX,
          clientY: e.clientY,
          pane,
          imgX: coords.imgX,
          imgY: coords.imgY,
          imgWidth: item.width,
          imgHeight: item.height,
          displayScale: coords.displayScale,
          hex,
        });

        if (isDrawingRef.current && (activeTool === 'erase' || activeTool === 'restore')) {
          const pts = strokePointsRef.current;
          const prev = pts[pts.length - 1];
          const next = { x: coords.imgX, y: coords.imgY };
          pts.push(next);
          drawLiveStrokeSegment(prev, next, activeTool);
          loupeRef.current?.redraw();
        }
      } else {
        lastLoupeCursorRef.current = null;
        loupeRef.current?.hide();
        if (isDrawingRef.current && coords && (activeTool === 'erase' || activeTool === 'restore')) {
          const pts = strokePointsRef.current;
          const prev = pts[pts.length - 1];
          const next = { x: coords.imgX, y: coords.imgY };
          pts.push(next);
          drawLiveStrokeSegment(prev, next, activeTool);
        }
      }
      return;
    }

    if (coords && coords.inside) {
      lastLoupeCursorRef.current = { clientX: e.clientX, clientY: e.clientY, pane };
      const hex = activeTool === 'eyedropper' ? latestHoverHexRef.current : null;
      if (activeTool === 'eyedropper') {
        requestHoverSampleHex(coords.imgX, coords.imgY);
      }
      setLiveDisplayScale(coords.displayScale);
      setHoverInfo({
        pane,
        clientX: e.clientX,
        clientY: e.clientY,
        imgX: coords.imgX,
        imgY: coords.imgY,
        hex,
        displayScale: coords.displayScale,
        inside: true,
      });

      if (isDrawingRef.current && (activeTool === 'erase' || activeTool === 'restore')) {
        const pts = strokePointsRef.current;
        const prev = pts[pts.length - 1];
        const next = { x: coords.imgX, y: coords.imgY };
        pts.push(next);
        drawLiveStrokeSegment(prev, next, activeTool);
      }
    } else if (activeTool === 'erase' || activeTool === 'restore') {
      // Keep the brush cursor visible across empty viewport margins outside the image
      const scale = coords?.displayScale ?? liveDisplayScale;
      if (coords?.displayScale) {
        setLiveDisplayScale(coords.displayScale);
      }
      setHoverInfo({
        pane,
        clientX: e.clientX,
        clientY: e.clientY,
        imgX: coords?.imgX ?? 0,
        imgY: coords?.imgY ?? 0,
        hex: null,
        displayScale: scale,
        inside: false,
      });

      if (isDrawingRef.current && coords) {
        const pts = strokePointsRef.current;
        const prev = pts[pts.length - 1];
        const next = { x: coords.imgX, y: coords.imgY };
        pts.push(next);
        drawLiveStrokeSegment(prev, next, activeTool);
      }
    } else {
      setHoverInfo(null);
    }
  };

  const handlePanePointerLeave = () => {
    setHoverInfo(null);
    lastLoupeCursorRef.current = null;
    loupeRef.current?.hide();
  };

  const handleSliderPointerMove = (e: React.PointerEvent) => {
    const coords = getImageCoords(e, sliderResImgRef.current);
    if (coords && coords.inside) {
      lastLoupeCursorRef.current = { clientX: e.clientX, clientY: e.clientY, pane: 'slider' };
      if (!loupeEnabled) return;
      loupeRef.current?.updatePointer({
        visible: true,
        clientX: e.clientX,
        clientY: e.clientY,
        pane: 'slider',
        imgX: coords.imgX,
        imgY: coords.imgY,
        imgWidth: item.width,
        imgHeight: item.height,
        displayScale: coords.displayScale,
        splitPercent,
        hex: null,
      });
    } else {
      lastLoupeCursorRef.current = null;
      if (loupeEnabled) loupeRef.current?.hide();
    }
  };

  const handlePanePointerUp = (e: React.PointerEvent) => {
    if (isPanning) {
      setIsPanning(false);
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
    if (isDrawingRef.current && (activeTool === 'erase' || activeTool === 'restore')) {
      isDrawingRef.current = false;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      const pts = strokePointsRef.current;
      strokePointsRef.current = [];
      if (pts.length > 0) {
        onCommitBrushStroke(pts, brushRadius, activeTool);
        setQuickBrushFeedback({ phase: 'applied', mode: activeTool });
        scheduleHideQuickBrush();
      }
    }
  };

  const resetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const supportsFineHover = () =>
    typeof window !== 'undefined' && window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  const openHolesMenu = () => {
    if (!supportsFineHover()) return;
    if (holesHoverTimerRef.current) {
      window.clearTimeout(holesHoverTimerRef.current);
      holesHoverTimerRef.current = null;
    }
    setBackdropMenuOpen(false);
    setHolesMenuOpen(true);
  };

  const scheduleCloseHolesMenu = () => {
    if (!supportsFineHover()) return;
    if (holesHoverTimerRef.current) window.clearTimeout(holesHoverTimerRef.current);
    holesHoverTimerRef.current = window.setTimeout(() => {
      if (activeSliderDragRef.current === 'holes') return;
      setHolesMenuOpen(false);
    }, 200);
  };

  const handleToggleHolesMenu = () => {
    if (holesHoverTimerRef.current) {
      window.clearTimeout(holesHoverTimerRef.current);
      holesHoverTimerRef.current = null;
    }
    setBackdropMenuOpen(false);
    setHolesMenuOpen((open) => !open);
  };

  const openBackdropMenu = () => {
    if (!supportsFineHover()) return;
    if (backdropHoverTimerRef.current) {
      window.clearTimeout(backdropHoverTimerRef.current);
      backdropHoverTimerRef.current = null;
    }
    setHolesMenuOpen(false);
    setBackdropMenuOpen(true);
  };

  const scheduleCloseBackdropMenu = () => {
    if (!supportsFineHover()) return;
    if (backdropHoverTimerRef.current) window.clearTimeout(backdropHoverTimerRef.current);
    backdropHoverTimerRef.current = window.setTimeout(() => {
      setBackdropMenuOpen(false);
    }, 200);
  };

  const handleToggleBackdropMenu = () => {
    if (backdropHoverTimerRef.current) {
      window.clearTimeout(backdropHoverTimerRef.current);
      backdropHoverTimerRef.current = null;
    }
    setHolesMenuOpen(false);
    setBackdropMenuOpen((open) => !open);
  };

  const handleToggleSilhouette = () => {
    setHolesMenuOpen(false);
    setBackdropMenuOpen(false);
    if (isSilhouette) {
      onBackdropChange(lastColorBackdrop);
    } else {
      onBackdropChange('alpha');
    }
  };

  const handleSelectColorBackdrop = (next: ColorBackdrop) => {
    setLastColorBackdrop(next);
    onBackdropChange(next);
    setBackdropMenuOpen(false);
  };

  const resultSrc = isSilhouette ? item.alphaUrl ?? item.resultUrl : item.resultUrl;

  const backdropSurfaceClass =
    backdrop === 'checker'
      ? 'checkerboard-canvas'
      : backdrop === 'dark'
        ? 'bg-[#08080A]'
        : backdrop === 'light'
          ? 'bg-white'
          : 'bg-black';

  const cursorClass = isPanning
    ? 'cursor-grabbing'
    : loupeEnabled
      ? 'cursor-none'
      : activeTool === 'pan'
        ? 'cursor-grab'
        : activeTool === 'eyedropper'
          ? 'cursor-crosshair'
          : 'cursor-none';

  const hasOverrides = useMemo(() => {
    if (!item.overrideMask) return false;
    for (let i = 0; i < item.overrideMask.length; i++) {
      if (item.overrideMask[i] !== 0) return true;
    }
    return false;
  }, [item.overrideMask]);

  const isOverErased =
    item.status === 'done' && item.transparencyPercent !== null && item.transparencyPercent >= 96;

  const canUndo = item.undoStack.length > 0;
  const canRedo = item.redoStack.length > 0;

  const activeColorOption =
    BACKDROP_OPTIONS.find((opt) => opt.id === activeColorBackdrop) ?? BACKDROP_OPTIONS[0];

  const isMultiSelected = selectedIds.length > 1;
  const imgMaxHeight = showFilmstrip
    ? isMultiSelected
      ? 'calc(100vh - 134px)'
      : 'calc(100vh - 94px)'
    : 'calc(100vh - 52px)';

  return (
    <div className="flex-1 min-w-0 h-full flex flex-col bg-studio-canvas overflow-hidden">
      {/* Safety Guard Banner if over-erased */}
      {isOverErased && (
        <div className="px-4 py-2 bg-ochre/15 border-b border-ochre/30 text-xs text-studio-ink flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-ochre shrink-0" />
            <span>
              {tr(
                `Quase toda a imagem ficou transparente (${item.transparencyPercent}%). Diminua a tolerância ou restaure o padrão.`,
                `Almost the entire image became transparent (${item.transparencyPercent}%). Lower tolerance or reset defaults.`
              )}
            </span>
          </div>
          <button
            type="button"
            onClick={onResetItemParams}
            className="px-2.5 py-1 rounded-md bg-ochre text-[#141416] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            {tr('Restaurar padrão', 'Reset defaults')}
          </button>
        </div>
      )}

      {/* FULL-BLEED VIEWPORT STAGE */}
      <div
        ref={viewportRef}
        data-studio-viewport
        tabIndex={-1}
        className="relative flex-1 min-h-0 flex flex-col overflow-hidden @container focus:outline-none"
      >
        {/* UNIFIED NON-OVERLAPPING TOP OVERLAY ROW (Compare Panel + Centered Tool Dock) */}
        <div className="absolute top-3 inset-x-3 z-30 flex items-start gap-3 pointer-events-none">
          {/* LEFT FLOATING STACK: COMPARE PANEL + STANDALONE PRECISION LOUPE PILL */}
          <div className="shrink-0 flex flex-col items-start gap-2 overflow-visible pointer-events-none">
            <div
              role="group"
              aria-label={tr('Modos de comparação', 'Comparison modes')}
              className="pointer-events-auto shrink-0 overflow-visible p-1.5 rounded-xl bg-studio-surface/94 backdrop-blur-md border border-studio-border-strong shadow-xl flex flex-col gap-1.5"
            >
              {COMPARE_MODES.map((mode, idx) => {
                const Icon = mode.icon;
                const active = compareLayout === mode.id;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => onCompareLayoutChange(mode.id)}
                    aria-pressed={active}
                    title={tr(mode.titlePt, mode.titleEn)}
                    className={`relative overflow-visible inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-signal ${
                      active
                        ? 'bg-studio-ink text-studio-surface shadow-xs'
                        : 'text-studio-muted hover:text-studio-ink hover:bg-studio-elevated'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" strokeWidth={active ? 2.2 : 1.9} />
                    <span className="hidden @[960px]:inline">{tr(mode.labelPt, mode.labelEn)}</span>
                    {showShortcuts && (
                      <ShortcutBadge
                        keys={mode.shortcut}
                        position="top-right-outer"
                        staggerIndex={idx}
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {/* STANDALONE PRECISION LOUPE ("LUPA DE PRECISÃO") FLOATING PILL + 2x / 3x / 4x STACK */}
            <div
              role="group"
              aria-label={tr('Lupa de precisão', 'Precision loupe')}
              className="pointer-events-auto shrink-0 overflow-visible p-1 rounded-xl bg-studio-surface/94 backdrop-blur-md border border-studio-border-strong shadow-xl flex flex-col items-center"
            >
              <div className="relative group overflow-visible">
                <button
                  type="button"
                  onClick={onToggleLoupe}
                  aria-pressed={loupeEnabled}
                  aria-label={tr(
                    'Lupa de precisão (Z). Segure Z + Scroll para ajustar o nível de zoom',
                    'Precision loupe (Z). Hold Z + Scroll to adjust zoom level'
                  )}
                  className={`relative overflow-visible w-9 h-9 rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-signal ${
                    loupeEnabled
                      ? 'bg-studio-ink text-studio-surface shadow-xs'
                      : 'text-studio-muted hover:text-studio-ink hover:bg-studio-elevated'
                  }`}
                >
                  {/* Clean magnifying glass with precision crosshair inside the lens */}
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 20 20"
                    fill="none"
                    aria-hidden="true"
                    className="shrink-0"
                  >
                    <circle
                      cx="8.75"
                      cy="8.75"
                      r="5.75"
                      stroke="currentColor"
                      strokeWidth={loupeEnabled ? '1.9' : '1.7'}
                    />
                    <path
                      d="M13.1 13.1L17.25 17.25"
                      stroke="currentColor"
                      strokeWidth={loupeEnabled ? '2' : '1.8'}
                      strokeLinecap="round"
                    />
                    <path
                      d="M8.75 6.35V11.15M6.35 8.75H11.15"
                      stroke="currentColor"
                      strokeWidth="1.45"
                      strokeLinecap="round"
                    />
                  </svg>
                  {showShortcuts && (
                    <ShortcutBadge
                      keys="Z"
                      position="top-right-outer"
                      staggerIndex={3}
                    />
                  )}
                </button>

                {/* Clean two-tier right-side hover tooltip */}
                <div
                  role="tooltip"
                  className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-2.5 px-2.5 py-1.5 rounded-lg bg-[#141416]/94 text-white whitespace-nowrap shadow-lg border border-white/10 opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 group-focus-within:opacity-100 group-focus-within:translate-x-0 transition-all duration-150 z-50 flex flex-col gap-0.5"
                >
                  <span className="text-xs font-semibold leading-tight">
                    {tr('Lupa de precisão', 'Precision loupe')}
                  </span>
                  <span className="text-[11px] font-normal text-white/65 leading-tight">
                    {tr('Z + Scroll · Nível de zoom', 'Z + Scroll · Zoom level')}
                  </span>
                </div>
              </div>

              <AnimatePresence initial={false}>
                {loupeEnabled && (
                  <motion.div
                    key="loupe-multiplier-stack"
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                    className="overflow-hidden w-full"
                  >
                    <div className="pt-1 mt-1 border-t border-studio-border flex flex-col gap-1">
                      {([2, 3, 4] as const).map((factor) => {
                        const selected = loupeMultiplier === factor;
                        return (
                          <button
                            key={factor}
                            type="button"
                            onClick={() => onLoupeMultiplierChange(factor)}
                            aria-pressed={selected}
                            title={tr(`Ampliação ${factor}x`, `${factor}x magnification`)}
                            className={`w-9 h-7 rounded-lg font-mono text-[11px] font-semibold tabular-nums inline-flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-signal ${
                              selected
                                ? 'bg-signal-cta text-white shadow-xs'
                                : 'text-studio-muted hover:text-studio-ink hover:bg-studio-elevated'
                            }`}
                          >
                            {factor}x
                          </button>
                        );
                      })}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>

          {/* PERMANENT FLOATING TOP-CENTER VIEWPORT TOOL DOCK */}
          <div className="flex-1 min-w-0 flex flex-col items-center gap-2 pointer-events-none">
            <div
              role="toolbar"
              aria-label={tr('Ferramentas de retoque e visualização', 'Retouch and view tools')}
              className="relative z-40 pointer-events-auto overflow-visible max-w-full flex flex-wrap items-center justify-center gap-2 p-1.5 rounded-xl bg-studio-surface/94 backdrop-blur-md border border-studio-border-strong shadow-xl"
            >
            {(
              [
                {
                  id: 'pan',
                  label: tr('Mover', 'Pan'),
                  shortcut: '␣',
                  shortcutLabel: tr('Espaço', 'Space'),
                  ariaLabel: tr('Espaço', 'Space'),
                  icon: Hand,
                  activeCls: 'bg-studio-ink text-studio-surface shadow-sm',
                },
                {
                  id: 'eyedropper',
                  label: tr('Apagar cor', 'Erase color'),
                  shortcut: 'W',
                  shortcutLabel: 'W',
                  ariaLabel: undefined,
                  icon: Pipette,
                  activeCls: 'bg-cobalt hover:bg-cobalt-hover text-white shadow-sm ring-2 ring-cobalt/35',
                },
                {
                  id: 'erase',
                  label: tr('Borracha', 'Eraser'),
                  shortcut: 'E',
                  shortcutLabel: 'E',
                  ariaLabel: undefined,
                  icon: Eraser,
                  activeCls: 'bg-crimson text-white shadow-sm ring-2 ring-crimson/35',
                },
                {
                  id: 'restore',
                  label: tr('Recuperar', 'Restore'),
                  shortcut: 'R',
                  shortcutLabel: 'R',
                  ariaLabel: undefined,
                  icon: Paintbrush,
                  activeCls: 'bg-viridian text-white shadow-sm ring-2 ring-viridian/35',
                },
              ] as const
            ).map((tool, idx) => {
              const Icon = tool.icon;
              const isActive = activeTool === tool.id;
              return (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => onToolChange(tool.id)}
                  aria-pressed={isActive}
                  title={`${tool.label} (${tool.shortcutLabel})`}
                  className={`relative overflow-visible inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all duration-150 whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-signal ${
                    isActive
                      ? tool.activeCls
                      : 'text-studio-muted hover:text-studio-ink hover:bg-studio-elevated'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" strokeWidth={isActive ? 2.2 : 1.9} />
                  <span className="hidden @[680px]:inline">{tool.label}</span>
                  {showShortcuts && (
                    <ShortcutBadge
                      keys={tool.shortcut}
                      ariaLabel={tool.ariaLabel}
                      position="top-right"
                      staggerIndex={idx}
                    />
                  )}
                </button>
              );
            })}

            <div className="h-6 w-px bg-studio-border-strong shrink-0" aria-hidden="true" />

            {/* Furos Independent Hover-Triggered Contextual Popup */}
            <div
              ref={holesMenuRef}
              onMouseEnter={openHolesMenu}
              onMouseLeave={scheduleCloseHolesMenu}
              className="relative overflow-visible"
            >
              <button
                type="button"
                onClick={handleToggleHolesMenu}
                aria-expanded={holesMenuOpen}
                aria-haspopup="dialog"
                title={tr(
                  'Abrir controle de furos internos (ativação e sensibilidade)',
                  'Open inner holes controls (toggle & sensitivity)'
                )}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  holesMenuOpen
                    ? 'bg-studio-elevated text-studio-ink ring-1 ring-studio-border-strong'
                    : item.params.removeInternalHoles
                      ? 'bg-signal/16 text-signal hover:bg-signal/22'
                      : 'text-studio-muted hover:text-studio-ink hover:bg-studio-elevated'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`w-2 h-2 rounded-full shrink-0 transition-colors ${
                    item.params.removeInternalHoles
                      ? 'bg-signal shadow-[0_0_6px_var(--studio-signal)]'
                      : 'border border-studio-muted/70 bg-transparent'
                  }`}
                />
                <CircleDot className="w-4 h-4 shrink-0" />
                <span className="hidden @[760px]:inline">{tr('Furos', 'Holes')}</span>
              </button>

              <AnimatePresence>
                {holesMenuOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: -4, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -4, scale: 0.97 }}
                    transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                    className="absolute top-full left-1/2 -translate-x-1/2 pt-2 z-50"
                  >
                    <div
                      role="dialog"
                      aria-label={tr('Controle de furos internos', 'Inner holes control')}
                      className="w-60 p-3 rounded-xl [background-color:rgba(255,255,255,0.94)] dark:[background-color:rgba(21,21,24,0.95)] backdrop-blur-[12px] border border-studio-border-strong shadow-2xl space-y-3"
                    >
                      <label className="flex items-center justify-between gap-2.5 cursor-pointer select-none">
                        <span className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={item.params.removeInternalHoles}
                            onChange={(e) =>
                              onUpdateParams({
                                ...item.params,
                                removeInternalHoles: e.target.checked,
                              })
                            }
                            className="accent-signal w-4 h-4 cursor-pointer shrink-0"
                          />
                          <span className="text-xs font-semibold text-studio-ink truncate">
                            {tr('Vazar furos internos', 'Cut inner holes')}
                          </span>
                        </span>
                        <span
                          className={`text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded shrink-0 ${
                            item.params.removeInternalHoles
                              ? 'bg-signal/15 text-signal'
                              : 'bg-studio-elevated text-studio-subtle'
                          }`}
                        >
                          {item.params.removeInternalHoles ? 'ON' : 'OFF'}
                        </span>
                      </label>

                      <div
                        className={`pt-2.5 border-t border-studio-border space-y-1.5 transition-opacity ${
                          item.params.removeInternalHoles ? 'opacity-100' : 'opacity-50'
                        }`}
                      >
                        <div className="flex items-center justify-between text-xs">
                          <label htmlFor="toolbar-holes-slider" className="text-studio-muted font-medium">
                            {tr('Sensibilidade', 'Sensitivity')}
                          </label>
                          <span className="font-mono tabular-nums font-semibold text-studio-ink">
                            {item.params.internalHoleTolerance}
                          </span>
                        </div>
                        <input
                          id="toolbar-holes-slider"
                          type="range"
                          min={6}
                          max={32}
                          step={1}
                          disabled={!item.params.removeInternalHoles}
                          value={item.params.internalHoleTolerance}
                          onPointerDown={() => setActiveSliderDrag('holes')}
                          onChange={(e) =>
                            onUpdateParams({
                              ...item.params,
                              internalHoleTolerance: Number(e.target.value),
                            })
                          }
                          aria-label={tr('Sensibilidade dos furos internos', 'Inner holes sensitivity')}
                          className="pdi-slider w-full disabled:cursor-not-allowed"
                        />
                        <p className="text-[11px] text-studio-muted leading-snug">
                          {tr(
                            'Remove áreas fechadas de fundo visíveis dentro do contorno do objeto.',
                            'Removes enclosed background areas visible inside the object silhouette.'
                          )}
                        </p>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Dedicated Silhouette Mask Toggle */}
            <button
              type="button"
              onClick={handleToggleSilhouette}
              aria-pressed={isSilhouette}
              title={tr('Alternar silhueta da máscara P&B (S)', 'Toggle B&W mask silhouette (S)')}
              className={`relative overflow-visible inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                isSilhouette
                  ? 'bg-studio-ink text-studio-surface shadow-xs'
                  : 'text-studio-muted hover:text-studio-ink hover:bg-studio-elevated'
              }`}
            >
              <Contrast className="w-4 h-4 shrink-0" />
              <span className="hidden @[860px]:inline">{tr('Silhueta', 'Silhouette')}</span>
              {showShortcuts && <ShortcutBadge keys="S" position="top-right" staggerIndex={4} />}
            </button>

            {/* Fundo Independent Hover-Triggered Contextual Popup */}
            <div
              ref={backdropMenuRef}
              onMouseEnter={openBackdropMenu}
              onMouseLeave={scheduleCloseBackdropMenu}
              className="relative overflow-visible"
            >
              <button
                type="button"
                onClick={handleToggleBackdropMenu}
                aria-expanded={backdropMenuOpen}
                aria-haspopup="menu"
                title={tr('Escolher fundo da visualização', 'Choose preview backdrop')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  backdropMenuOpen
                    ? 'bg-studio-elevated text-studio-ink ring-1 ring-studio-border-strong'
                    : 'text-studio-muted hover:text-studio-ink hover:bg-studio-elevated'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`w-4 h-4 rounded-[3px] border border-black/30 dark:border-white/30 shrink-0 ${activeColorOption.swatchClass}`}
                />
                <span className="hidden @[860px]:inline">{tr('Fundo', 'Backdrop')}</span>
              </button>

              <AnimatePresence>
                {backdropMenuOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: -4, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -4, scale: 0.97 }}
                    transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                    className="absolute top-full left-1/2 -translate-x-1/2 pt-2 z-50"
                  >
                    <div
                      role="menu"
                      aria-label={tr('Opções de fundo', 'Backdrop options')}
                      className="w-40 p-1.5 rounded-xl [background-color:rgba(255,255,255,0.94)] dark:[background-color:rgba(21,21,24,0.95)] backdrop-blur-[12px] border border-studio-border-strong shadow-2xl flex flex-col gap-1"
                    >
                      {BACKDROP_OPTIONS.map((opt) => {
                        const selected = !isSilhouette && backdrop === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            role="menuitemradio"
                            aria-checked={selected}
                            onClick={() => handleSelectColorBackdrop(opt.id)}
                            className={`w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-xs font-medium transition-colors cursor-pointer ${
                              selected
                                ? 'bg-studio-elevated text-studio-ink'
                                : 'text-studio-muted hover:text-studio-ink hover:bg-studio-elevated/60'
                            }`}
                          >
                            <span className="flex items-center gap-2">
                              <span
                                aria-hidden="true"
                                className={`w-4 h-4 rounded-[3px] border border-black/30 dark:border-white/30 shrink-0 ${opt.swatchClass}`}
                              />
                              <span>{tr(opt.labelPt, opt.labelEn)}</span>
                            </span>
                            {selected && <Check className="w-3.5 h-3.5 text-signal shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <div className="h-6 w-px bg-studio-border-strong shrink-0" aria-hidden="true" />

            {/* Undo / Redo */}
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={onUndo}
                disabled={!canUndo}
                title={tr('Desfazer retoque (Ctrl+Z)', 'Undo stroke (Ctrl+Z)')}
                aria-label={tr('Desfazer retoque', 'Undo stroke')}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-studio-ink hover:bg-studio-elevated disabled:opacity-30 disabled:hover:bg-transparent transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onRedo}
                disabled={!canRedo}
                title={tr('Refazer retoque (Ctrl+Y)', 'Redo stroke (Ctrl+Y)')}
                aria-label={tr('Refazer retoque', 'Redo stroke')}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-studio-ink hover:bg-studio-elevated disabled:opacity-30 disabled:hover:bg-transparent transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                <Redo2 className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* CONTEXTUAL PRECISION SUB-BAR (Always layered below Holes / Backdrop popovers) */}
          <AnimatePresence mode="wait">
            {(activeTool === 'erase' || activeTool === 'restore') && (
              <motion.div
                key={`brush-${activeTool}`}
                initial={{ opacity: 0, y: -6, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.97 }}
                transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
                className="relative z-20 pointer-events-auto"
              >
                <div
                  className={`flex flex-wrap items-center gap-3 px-3.5 py-2 rounded-xl border shadow-xl backdrop-blur-md text-xs transition-opacity duration-[180ms] ease-out ${
                    activeSliderDrag === 'brush'
                      ? 'opacity-100'
                      : 'opacity-60 hover:opacity-100 focus-within:opacity-100'
                  } ${
                    activeTool === 'erase'
                      ? 'bg-studio-surface/95 border-crimson/65'
                      : 'bg-studio-surface/95 border-viridian/65'
                  }`}
                >
                  <span
                    className={`font-semibold whitespace-nowrap ${
                      activeTool === 'erase' ? 'text-crimson' : 'text-viridian'
                    }`}
                  >
                    {activeTool === 'erase'
                      ? tr('Raio da Borracha', 'Eraser Radius')
                      : tr('Raio do Pincel', 'Brush Radius')}
                  </span>

                  <div
                    onPointerEnter={(e) => {
                      measureDisplayScale();
                      setSliderPreviewCursor({ x: e.clientX, y: e.clientY });
                    }}
                    onPointerMove={(e) => setSliderPreviewCursor({ x: e.clientX, y: e.clientY })}
                    onPointerDown={(e) => {
                      measureDisplayScale();
                      setActiveSliderDrag('brush');
                      setSliderPreviewCursor({ x: e.clientX, y: e.clientY });
                    }}
                    onPointerLeave={() => setSliderPreviewCursor(null)}
                    className="relative flex items-center gap-2.5 py-1"
                  >
                    <input
                      type="range"
                      min={8}
                      max={120}
                      step={2}
                      value={brushRadius}
                      onPointerDown={() => setActiveSliderDrag('brush')}
                      onChange={(e) => onBrushRadiusChange(Number(e.target.value))}
                      aria-label={tr('Tamanho do pincel', 'Brush size')}
                      className="pdi-slider w-36 sm:w-44"
                      style={
                        {
                          '--slider-thumb':
                            activeTool === 'erase' ? 'var(--studio-crimson)' : 'var(--studio-viridian)',
                          '--slider-thumb-hover':
                            activeTool === 'erase' ? 'var(--studio-crimson)' : 'var(--studio-viridian)',
                          '--slider-thumb-halo':
                            activeTool === 'erase'
                              ? 'rgba(239, 77, 82, 0.28)'
                              : 'rgba(22, 179, 137, 0.28)',
                        } as React.CSSProperties
                      }
                    />
                    <span className="font-mono tabular-nums font-semibold text-studio-ink min-w-[40px] text-right">
                      {brushRadius}px
                    </span>
                  </div>

                  {hasOverrides && (
                    <button
                      type="button"
                      onClick={onClearOverrides}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium text-studio-muted hover:text-crimson hover:bg-studio-elevated transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{tr('Limpar traços', 'Clear strokes')}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setSliderPreviewCursor(null);
                      onToolChange('pan');
                    }}
                    title={tr('Concluir (Espaço)', 'Done (Space)')}
                    className="relative overflow-visible pl-3 pr-3.5 py-1 rounded-md bg-studio-ink text-studio-surface text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap"
                  >
                    <span>{tr('Concluir', 'Done')}</span>
                    {showShortcuts && (
                      <ShortcutBadge
                        keys="␣"
                        ariaLabel={tr('Espaço', 'Space')}
                        position="top-right-rim"
                        staggerIndex={0}
                      />
                    )}
                  </button>
                </div>
              </motion.div>
            )}

            {activeTool === 'eyedropper' && (
              <motion.div
                key="eyedropper-bar"
                initial={{ opacity: 0, y: -6, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.97 }}
                transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
                className="relative z-20 pointer-events-auto overflow-visible"
              >
                <div className="overflow-visible flex items-center gap-2.5 px-3 py-1.5 rounded-xl border border-cobalt-border dark:border-cobalt/55 bg-studio-surface/95 backdrop-blur-md shadow-xl text-xs opacity-[0.58] hover:opacity-100 focus-within:opacity-100 transition-opacity duration-[180ms] ease-out">
                  <Pipette className="w-3.5 h-3.5 text-cobalt-accent shrink-0" />
                  <span className="text-studio-ink font-medium whitespace-nowrap">
                    {tr(
                      'Clique na cor para apagar · Alcance no painel à esquerda',
                      'Click a color to erase · Range in left panel'
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => onToolChange('pan')}
                    title={tr('Concluir (Espaço)', 'Done (Space)')}
                    className="relative overflow-visible pl-3 pr-3.5 py-1 rounded-md bg-cobalt hover:bg-cobalt-hover text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <span>{tr('Concluir', 'Done')}</span>
                    {showShortcuts && (
                      <ShortcutBadge
                        keys="␣"
                        ariaLabel={tr('Espaço', 'Space')}
                        position="top-right-rim"
                        staggerIndex={0}
                      />
                    )}
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
          </div>

          {/* Right optical balance spacer on wide viewports so the tool dock stays visually centered */}
          <div className="hidden @[1180px]:block w-[118px] shrink-0" aria-hidden="true" />
        </div>

        {/* MASSIVE FULL-HEIGHT VIEWPORT STAGE */}
        {compareLayout === 'side-by-side' && (
          <div
            onDoubleClick={resetView}
            className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-studio-border overflow-hidden"
          >
            {/* Left Pane: Original */}
            <div
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={(e) => handlePanePointerDown(e, 'orig')}
              onPointerMove={(e) => handlePanePointerMove(e, 'orig')}
              onPointerUp={handlePanePointerUp}
              onPointerCancel={handlePanePointerUp}
              onPointerLeave={handlePanePointerLeave}
              className={`relative min-h-0 min-w-0 overflow-hidden flex items-center justify-center p-2 select-none bg-studio-canvas ${cursorClass}`}
            >
              <div className="absolute bottom-3 left-3 z-10 pointer-events-none flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-black/65 text-white/95 text-xs font-medium backdrop-blur-[2px]">
                <span>Original</span>
                <span className="opacity-50" aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-[11px] opacity-85">
                  {item.width}×{item.height}
                </span>
              </div>

              <div
                style={{
                  transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                  transformOrigin: 'center center',
                }}
                className="relative w-full h-full flex items-center justify-center will-change-transform"
              >
                <div className="relative max-w-full max-h-full flex items-center justify-center">
                  <img
                    ref={origImgRef}
                    src={item.originalUrl}
                    alt={`Original — ${item.name}`}
                    onLoad={handleImageLoaded}
                    draggable={false}
                    referrerPolicy="no-referrer"
                    className="max-w-full max-h-full w-auto h-auto object-contain block pointer-events-none"
                    style={{ maxHeight: imgMaxHeight }}
                  />
                  <canvas
                    ref={origOverlayRef}
                    className="absolute inset-0 w-full h-full pointer-events-none"
                  />
                </div>
              </div>
            </div>

            {/* Right Pane: Processed Cutout */}
            <div
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={(e) => handlePanePointerDown(e, 'res')}
              onPointerMove={(e) => handlePanePointerMove(e, 'res')}
              onPointerUp={handlePanePointerUp}
              onPointerCancel={handlePanePointerUp}
              onPointerLeave={handlePanePointerLeave}
              className={`relative min-h-0 min-w-0 overflow-hidden flex items-center justify-center p-2 select-none ${backdropSurfaceClass} ${cursorClass}`}
            >
              <div className="absolute bottom-3 left-3 z-10 pointer-events-none flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-black/70 text-white/95 text-xs font-medium backdrop-blur-[2px]">
                <span>{isSilhouette ? tr('Silhueta', 'Silhouette') : tr('Sem fundo', 'Cutout')}</span>
                {item.transparencyPercent !== null && (
                  <>
                    <span className="opacity-50" aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums text-[11px] text-viridian">
                      {item.transparencyPercent}% {tr('limpo', 'clean')}
                    </span>
                  </>
                )}
              </div>

              {resultSrc ? (
                <div
                  style={{
                    transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                    transformOrigin: 'center center',
                  }}
                  className="relative w-full h-full flex items-center justify-center will-change-transform"
                >
                  <div className="relative max-w-full max-h-full flex items-center justify-center">
                    <img
                      ref={resImgRef}
                      src={resultSrc}
                      alt={`${tr('Sem fundo', 'Cutout')} — ${item.name}`}
                      onLoad={handleImageLoaded}
                      draggable={false}
                      referrerPolicy="no-referrer"
                      className="max-w-full max-h-full w-auto h-auto object-contain block pointer-events-none"
                      style={{ maxHeight: imgMaxHeight }}
                    />
                    <canvas
                      ref={resOverlayRef}
                      className="absolute inset-0 w-full h-full pointer-events-none"
                    />
                    <SilhouetteFoilOverlay
                      cutoutUrl={item.resultUrl}
                      reveal={activeFoilReveal}
                      isSilhouette={isSilhouette}
                      onComplete={handleFoilRevealComplete}
                    />
                    {exportConfig.mode !== 'original' && item.cropBounds && (
                      <div
                        aria-hidden="true"
                        style={{
                          left: `${(item.cropBounds.x / item.width) * 100}%`,
                          top: `${(item.cropBounds.y / item.height) * 100}%`,
                          width: `${(item.cropBounds.width / item.width) * 100}%`,
                          height: `${(item.cropBounds.height / item.height) * 100}%`,
                        }}
                        className="absolute border border-dashed border-signal pointer-events-none"
                      />
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2 text-studio-muted text-xs">
                  <Loader2 className="w-5 h-5 animate-spin text-signal" />
                  <span>{tr('Processando recorte...', 'Processing cutout...')}</span>
                </div>
              )}
            </div>
          </div>
        )}

        {/* FULL-CANVAS SINGLE RESULT MODE */}
        {compareLayout === 'result-only' && (
          <div
            onDoubleClick={resetView}
            onContextMenu={(e) => e.preventDefault()}
            onPointerDown={(e) => handlePanePointerDown(e, 'res')}
            onPointerMove={(e) => handlePanePointerMove(e, 'res')}
            onPointerUp={handlePanePointerUp}
            onPointerCancel={handlePanePointerUp}
            onPointerLeave={handlePanePointerLeave}
            className={`relative flex-1 min-h-0 overflow-hidden flex items-center justify-center p-2.5 select-none ${backdropSurfaceClass} ${cursorClass}`}
          >
            <div className="absolute bottom-3 left-3 z-10 pointer-events-none flex items-center gap-2 px-2.5 py-1 rounded-md bg-black/70 text-white/95 text-xs font-medium backdrop-blur-[2px]">
              <span>{isSilhouette ? tr('Silhueta', 'Silhouette') : tr('Resultado PNG', 'PNG Result')}</span>
              {item.transparencyPercent !== null && (
                <>
                  <span className="opacity-50" aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-[11px] text-viridian">
                    {item.transparencyPercent}% {tr('fundo removido', 'background removed')}
                  </span>
                </>
              )}
            </div>

            {resultSrc ? (
              <div
                style={{
                  transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                  transformOrigin: 'center center',
                }}
                className="relative w-full h-full flex items-center justify-center will-change-transform"
              >
                <div className="relative max-w-full max-h-full flex items-center justify-center">
                  <img
                    ref={resImgRef}
                    src={resultSrc}
                    alt={`${tr('Sem fundo', 'Cutout')} — ${item.name}`}
                    onLoad={handleImageLoaded}
                    draggable={false}
                    referrerPolicy="no-referrer"
                    className="max-w-full max-h-full w-auto h-auto object-contain block pointer-events-none"
                    style={{ maxHeight: imgMaxHeight }}
                  />
                  <canvas
                    ref={resOverlayRef}
                    className="absolute inset-0 w-full h-full pointer-events-none"
                  />
                  <SilhouetteFoilOverlay
                    cutoutUrl={item.resultUrl}
                    reveal={activeFoilReveal}
                    isSilhouette={isSilhouette}
                    onComplete={handleFoilRevealComplete}
                  />
                  {exportConfig.mode !== 'original' && item.cropBounds && (
                    <div
                      aria-hidden="true"
                      style={{
                        left: `${(item.cropBounds.x / item.width) * 100}%`,
                        top: `${(item.cropBounds.y / item.height) * 100}%`,
                        width: `${(item.cropBounds.width / item.width) * 100}%`,
                        height: `${(item.cropBounds.height / item.height) * 100}%`,
                      }}
                      className="absolute border border-dashed border-signal pointer-events-none"
                    />
                  )}
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2 text-studio-muted text-xs">
                <Loader2 className="w-5 h-5 animate-spin text-signal" />
                <span>{tr('Processando recorte...', 'Processing cutout...')}</span>
              </div>
            )}
          </div>
        )}

        {/* FULL-CANVAS BEFORE / AFTER WIPE SLIDER MODE */}
        {compareLayout === 'slider' && (
          <div
            onPointerMove={handleSliderPointerMove}
            onPointerLeave={handlePanePointerLeave}
            className={`relative flex-1 min-h-0 flex items-center justify-center p-2.5 overflow-hidden select-none ${backdropSurfaceClass}`}
          >
            {resultSrc ? (
              <div className="relative inline-flex items-center justify-center max-w-full max-h-full overflow-hidden rounded-sm shadow-xl">
                <img
                  ref={sliderResImgRef}
                  src={resultSrc}
                  alt={`${tr('Sem fundo', 'Cutout')} — ${item.name}`}
                  onLoad={handleImageLoaded}
                  draggable={false}
                  referrerPolicy="no-referrer"
                  className="max-w-full w-auto h-auto object-contain block pointer-events-none"
                  style={{ maxHeight: imgMaxHeight }}
                />

                {/* Layered directly over the processed cutout and underneath the clipped Original half */}
                <SilhouetteFoilOverlay
                  cutoutUrl={item.resultUrl}
                  reveal={activeFoilReveal}
                  isSilhouette={isSilhouette}
                  onComplete={handleFoilRevealComplete}
                />

                <div
                  style={{ clipPath: `inset(0 ${100 - splitPercent}% 0 0)` }}
                  className="absolute inset-0 pointer-events-none z-16"
                >
                  <img
                    ref={sliderOrigImgRef}
                    src={item.originalUrl}
                    alt={`${tr('Original', 'Original')} — ${item.name}`}
                    onLoad={handleImageLoaded}
                    draggable={false}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain block"
                  />
                </div>

                <div
                  style={{ left: `${splitPercent}%` }}
                  className="absolute inset-y-0 w-0.5 bg-signal shadow-[0_0_10px_rgba(0,0,0,0.75)] pointer-events-none z-20"
                >
                  <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-signal text-white shadow-lg flex items-center justify-center border-2 border-white">
                    <SlidersVertical className="w-3.5 h-3.5" />
                  </div>
                </div>

                <input
                  type="range"
                  min={0}
                  max={100}
                  value={splitPercent}
                  onChange={(e) => setSplitPercent(Number(e.target.value))}
                  aria-label={tr('Comparar antes e depois', 'Compare before and after')}
                  className={`absolute inset-0 w-full h-full opacity-0 ${
                    loupeEnabled ? 'cursor-none' : 'cursor-ew-resize'
                  }`}
                />

                <div className="absolute bottom-3 left-3 px-2.5 py-1 rounded bg-black/70 text-white text-xs font-medium pointer-events-none">
                  {tr('Antes', 'Before')}
                </div>
                <div className="absolute bottom-3 right-3 px-2.5 py-1 rounded bg-black/70 text-white text-xs font-medium pointer-events-none">
                  {tr('Depois', 'After')}
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2 text-studio-muted text-xs">
                <Loader2 className="w-5 h-5 animate-spin text-signal" />
                <span>{tr('Processando recorte...', 'Processing cutout...')}</span>
              </div>
            )}
          </div>
        )}

        {/* UNIFIED VIEWPORT BOTTOM POP-UP PANEL: PIXEL PIPELINE LOADING + QUICK BRUSH UNDO/REDO */}
        <AnimatePresence>
          {(debouncedPipelineTask || (quickBrushFeedback && (canUndo || canRedo))) && (
            <motion.div
              key="viewport-bottom-popup"
              initial={{ opacity: 0, y: 10, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.96 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              onMouseEnter={quickBrushFeedback ? pauseHideQuickBrush : undefined}
              onMouseLeave={quickBrushFeedback ? scheduleHideQuickBrush : undefined}
              role="status"
              aria-live="polite"
              className={`absolute bottom-3 left-1/2 -translate-x-1/2 z-30 ${
                quickBrushFeedback && (canUndo || canRedo)
                  ? 'pointer-events-auto'
                  : 'pointer-events-none'
              }`}
            >
              <div className="relative flex items-center gap-2 px-3 py-1.5 rounded-xl bg-studio-surface/96 backdrop-blur-md border border-studio-border-strong shadow-2xl text-xs">
                {debouncedPipelineTask ? (
                  <>
                    <span
                      aria-hidden="true"
                      className="w-2 h-2 rounded-full bg-signal animate-pulse shrink-0"
                    />
                    <span className="text-studio-ink font-medium whitespace-nowrap">
                      {debouncedPipelineTask.label}
                    </span>
                    {debouncedPipelineTask.total && debouncedPipelineTask.total > 1 && (
                      <span className="font-mono tabular-nums text-[11px] font-semibold text-signal shrink-0">
                        {debouncedPipelineTask.current ?? 0}/{debouncedPipelineTask.total}
                      </span>
                    )}
                    {/* Pure GPU progress edge bar clipped cleanly to pill border radius */}
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 rounded-xl overflow-hidden pointer-events-none"
                    >
                      <div className="absolute inset-x-0 bottom-0 h-[2px] bg-studio-border/60 overflow-hidden">
                        {debouncedPipelineTask.total && debouncedPipelineTask.total > 1 ? (
                          <div
                            style={{
                              transform: `scaleX(${
                                (debouncedPipelineTask.current ?? 0) /
                                Math.max(1, debouncedPipelineTask.total)
                              })`,
                              transformOrigin: 'left center',
                            }}
                            className="h-full w-full bg-signal transition-transform duration-150 ease-out"
                          />
                        ) : (
                          <div className="pipeline-shimmer-bar h-full w-full" />
                        )}
                      </div>
                    </div>
                  </>
                ) : (
                  quickBrushFeedback && (
                    <>
                      <span
                        aria-hidden="true"
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          quickBrushFeedback.mode === 'erase' ? 'bg-crimson' : 'bg-viridian'
                        }`}
                      />
                      <span className="text-studio-ink font-medium whitespace-nowrap">
                        {quickBrushFeedback.phase === 'applied'
                          ? quickBrushFeedback.mode === 'erase'
                            ? tr('Borracha aplicada', 'Eraser applied')
                            : tr('Recuperação aplicada', 'Restore applied')
                          : quickBrushFeedback.phase === 'undone'
                            ? tr('Traço desfeito', 'Stroke undone')
                            : tr('Traço refeito', 'Stroke redone')}
                      </span>
                    </>
                  )
                )}

                {quickBrushFeedback && (canUndo || canRedo) && (
                  <>
                    <div className="h-4 w-px bg-studio-border-strong mx-0.5" aria-hidden="true" />

                    {quickBrushFeedback.phase === 'undone' ? (
                      <>
                        {canRedo && (
                          <button
                            type="button"
                            onClick={() => {
                              onRedo();
                              setQuickBrushFeedback({
                                phase: 'redone',
                                mode: quickBrushFeedback.mode,
                              });
                              scheduleHideQuickBrush();
                            }}
                            title={tr('Refazer (Ctrl+Y)', 'Redo (Ctrl+Y)')}
                            aria-label={tr('Refazer (Ctrl+Y)', 'Redo (Ctrl+Y)')}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-signal-cta hover:bg-signal-cta-hover text-white font-semibold transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <Redo2 className="w-3.5 h-3.5" />
                            <span>{tr('Refazer', 'Redo')}</span>
                          </button>
                        )}
                        {canUndo && (
                          <button
                            type="button"
                            onClick={() => {
                              onUndo();
                              setQuickBrushFeedback({
                                phase: 'undone',
                                mode: quickBrushFeedback.mode,
                              });
                              scheduleHideQuickBrush();
                            }}
                            title={tr('Desfazer (Ctrl+Z)', 'Undo (Ctrl+Z)')}
                            aria-label={tr('Desfazer (Ctrl+Z)', 'Undo (Ctrl+Z)')}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-studio-muted hover:text-studio-ink hover:bg-studio-elevated font-medium transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <Undo2 className="w-3.5 h-3.5" />
                            <span>{tr('Anterior', 'Previous')}</span>
                          </button>
                        )}
                      </>
                    ) : (
                      <>
                        {canUndo && (
                          <button
                            type="button"
                            onClick={() => {
                              onUndo();
                              setQuickBrushFeedback({
                                phase: 'undone',
                                mode: quickBrushFeedback.mode,
                              });
                              scheduleHideQuickBrush();
                            }}
                            title={tr('Desfazer (Ctrl+Z)', 'Undo (Ctrl+Z)')}
                            aria-label={tr('Desfazer (Ctrl+Z)', 'Undo (Ctrl+Z)')}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-studio-ink text-studio-surface hover:opacity-90 font-semibold transition-opacity cursor-pointer whitespace-nowrap"
                          >
                            <Undo2 className="w-3.5 h-3.5" />
                            <span>{tr('Desfazer', 'Undo')}</span>
                          </button>
                        )}
                        {canRedo && (
                          <button
                            type="button"
                            onClick={() => {
                              onRedo();
                              setQuickBrushFeedback({
                                phase: 'redone',
                                mode: quickBrushFeedback.mode,
                              });
                              scheduleHideQuickBrush();
                            }}
                            title={tr('Refazer (Ctrl+Y)', 'Redo (Ctrl+Y)')}
                            aria-label={tr('Refazer (Ctrl+Y)', 'Redo (Ctrl+Y)')}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-signal-cta hover:bg-signal-cta-hover text-white font-semibold transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <Redo2 className="w-3.5 h-3.5" />
                            <span>{tr('Refazer', 'Redo')}</span>
                          </button>
                        )}
                      </>
                    )}

                    <button
                      type="button"
                      onClick={() => setQuickBrushFeedback(null)}
                      aria-label={tr('Fechar atalho rápido', 'Close quick action')}
                      className="p-1 rounded-md text-studio-muted hover:text-studio-ink hover:bg-studio-elevated transition-colors cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* FLOATING BOTTOM-RIGHT ZOOM HUD */}
        {compareLayout !== 'slider' && (
          <div
            onMouseEnter={() => setZoomHovered(true)}
            onMouseLeave={() => setZoomHovered(false)}
            onFocus={() => setZoomHovered(true)}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setZoomHovered(false);
              }
            }}
            className={`absolute bottom-3 right-3 z-30 flex items-center gap-1.5 px-2 py-1.5 rounded-xl bg-studio-surface/94 backdrop-blur-md border border-studio-border-strong shadow-xl transition-opacity duration-[180ms] ease-out ${
              activeSliderDrag === 'zoom' || zoomHovered
                ? 'opacity-100'
                : 'opacity-60 hover:opacity-100 focus-within:opacity-100'
            }`}
          >
            <AnimatePresence initial={false}>
              {(zoomHovered || activeSliderDrag === 'zoom') && (
                <motion.div
                  initial={{ opacity: 0, width: 0 }}
                  animate={{ opacity: 1, width: 108 }}
                  exit={{ opacity: 0, width: 0 }}
                  transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                  className="overflow-hidden flex items-center pl-1"
                >
                  <input
                    type="range"
                    min={MIN_ZOOM}
                    max={MAX_ZOOM}
                    step={0.05}
                    value={zoom}
                    onPointerDown={() => setActiveSliderDrag('zoom')}
                    onChange={(e) => setZoom(Number(e.target.value))}
                    aria-label={tr('Ajustar nível de zoom', 'Adjust zoom level')}
                    className="pdi-slider w-[100px]"
                  />
                </motion.div>
              )}
            </AnimatePresence>

            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(MIN_ZOOM, Number((z - 0.25).toFixed(2))))}
              aria-label={tr('Diminuir zoom', 'Zoom out')}
              title={tr('Diminuir zoom (ou rode o scroll do mouse)', 'Zoom out (or scroll mouse wheel)')}
              className="w-7 h-7 rounded-md flex items-center justify-center text-studio-muted hover:text-studio-ink hover:bg-studio-elevated transition-colors cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={resetView}
              title={tr('Ajustar 100% (0 ou clique duplo no canvas)', 'Reset to 100% (0 or double-click canvas)')}
              className="relative px-1.5 py-0.5 rounded text-xs font-mono font-semibold tabular-nums text-studio-ink hover:bg-studio-elevated min-w-[46px] text-center transition-colors cursor-pointer"
            >
              <span>{Math.round(zoom * 100)}%</span>
            </button>

            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(MAX_ZOOM, Number((z + 0.25).toFixed(2))))}
              aria-label={tr('Aumentar zoom', 'Zoom in')}
              title={tr('Aumentar zoom (ou rode o scroll do mouse)', 'Zoom in (or scroll mouse wheel)')}
              className="w-7 h-7 rounded-md flex items-center justify-center text-studio-muted hover:text-studio-ink hover:bg-studio-elevated transition-colors cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>

            {(zoom !== 1 || pan.x !== 0 || pan.y !== 0) && (
              <button
                type="button"
                onClick={resetView}
                aria-label={tr('Centralizar visualização', 'Center view')}
                title={tr('Centralizar (100%)', 'Center (100%)')}
                className="w-7 h-7 rounded-md flex items-center justify-center text-signal hover:bg-studio-elevated transition-colors cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* GPU-Accelerated Precision Loupe Overlay (mounted ONLY when Circle Zoom is active) */}
      {loupeEnabled && (
        <PrecisionLoupeOverlay
          ref={loupeRef}
          multiplier={loupeMultiplier}
          activeTool={activeTool}
          brushRadius={brushRadius}
          backdrop={backdrop}
          getSourceElements={getLoupeSources}
        />
      )}

      {/* Real-Scale Floating Brush Circle (Hidden while panning or while Precision Loupe is active over canvas) */}
      {!isPanning &&
        (activeTool === 'erase' || activeTool === 'restore') &&
        (!loupeEnabled || sliderPreviewCursor !== null) &&
        (hoverInfo || sliderPreviewCursor) && (
          <div
            aria-hidden="true"
            style={{
              left: hoverInfo ? hoverInfo.clientX : sliderPreviewCursor!.x,
              top: hoverInfo ? hoverInfo.clientY : sliderPreviewCursor!.y,
              width: Math.max(
                10,
                brushRadius * 2 * (hoverInfo ? hoverInfo.displayScale : liveDisplayScale)
              ),
              height: Math.max(
                10,
                brushRadius * 2 * (hoverInfo ? hoverInfo.displayScale : liveDisplayScale)
              ),
            }}
            className={`fixed -translate-x-1/2 -translate-y-1/2 rounded-full border-2 pointer-events-none z-50 transition-[width,height] duration-75 flex items-center justify-center ${
              hoverInfo && !hoverInfo.inside && !sliderPreviewCursor
                ? activeTool === 'erase'
                  ? 'border-dashed border-crimson/85 bg-crimson/5 shadow-[0_0_0_1px_rgba(0,0,0,0.3)]'
                  : 'border-dashed border-viridian/85 bg-viridian/5 shadow-[0_0_0_1px_rgba(0,0,0,0.3)]'
                : activeTool === 'erase'
                  ? 'border-crimson bg-crimson/15 shadow-[0_0_0_1px_rgba(0,0,0,0.35)]'
                  : 'border-viridian bg-viridian/15 shadow-[0_0_0_1px_rgba(0,0,0,0.35)]'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full shadow-[0_0_0_1px_rgba(0,0,0,0.65)] ${
                activeTool === 'erase' ? 'bg-crimson' : 'bg-viridian'
              }`}
            />
          </div>
        )}

      {!loupeEnabled && hoverInfo && activeTool === 'eyedropper' && hoverInfo.hex && (
        <div
          aria-hidden="true"
          style={{ left: hoverInfo.clientX + 16, top: hoverInfo.clientY + 16 }}
          className="fixed z-50 pointer-events-none flex items-center gap-2 px-2.5 py-1 rounded-md bg-[#141416]/95 text-white border border-white/15 shadow-lg text-xs font-mono"
        >
          <span
            className="w-3.5 h-3.5 rounded-xs border border-white/30"
            style={{ backgroundColor: hoverInfo.hex }}
          />
          <span>{hoverInfo.hex}</span>
        </div>
      )}

      {/* GPU-Only Expanding Ring Ripple on Color Erasure Canvas Click */}
      {eyedropperRipples.length > 0 && (
        <div aria-hidden="true" className="fixed inset-0 pointer-events-none z-50">
          {eyedropperRipples.map((ripple) => (
            <span
              key={ripple.id}
              style={
                {
                  left: ripple.x,
                  top: ripple.y,
                  '--ripple-color': ripple.hex,
                } as React.CSSProperties
              }
              className="eyedropper-ripple fixed"
            />
          ))}
        </div>
      )}

      {/* Power-User Interactive Batch Footer */}
      <FilmstripFooter
        items={items}
        activeId={item.id}
        selectedIds={selectedIds}
        showFilmstrip={showFilmstrip}
        onToggleFilmstrip={setShowFilmstrip}
        onSelectClick={onSelectClick}
        onClearMultiSelection={onClearMultiSelection}
        onNavigate={onNavigate}
        onReorder={onReorder}
        onFilesAdded={onFilesAdded}
        onLoadSamples={onLoadSamples}
        onRemoveItems={onRemoveItems}
        onApplyToSelection={onApplyToSelection}
        onDownloadSelection={onDownloadSelection}
        isLoadingSamples={isLoadingSamples}
        isBatchBusy={isBatchBusy}
        showShortcuts={showShortcuts}
      />
    </div>
  );
}
