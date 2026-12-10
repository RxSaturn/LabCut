import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  ChevronUp,
  CopyCheck,
  Download,
  ImagePlus,
  Layers,
  Loader2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { SAMPLE_ASSETS, type BatchItem } from '../pdi/types';
import type { SelectionClickModifiers } from '../pdi/batchOperations';
import { ShortcutBadge } from './ShortcutBadge';
import { useI18n } from '../i18n';

const REORDER_MIME = 'application/x-labcut-item';

interface FilmstripFooterProps {
  items: BatchItem[];
  activeId: string;
  selectedIds: string[];
  showFilmstrip: boolean;
  onToggleFilmstrip: (show: boolean) => void;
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
  showShortcuts: boolean;
}

export function FilmstripFooter({
  items,
  activeId,
  selectedIds,
  showFilmstrip,
  onToggleFilmstrip,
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
  showShortcuts,
}: FilmstripFooterProps) {
  const { tr } = useI18n();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const footerDragWatchdogRef = useRef<number | null>(null);

  const [isFileDragOver, setIsFileDragOver] = useState(false);
  const [draggingItemId, setDraggingItemId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const clearFooterDrag = useCallback(() => {
    if (footerDragWatchdogRef.current) {
      window.clearTimeout(footerDragWatchdogRef.current);
      footerDragWatchdogRef.current = null;
    }
    setIsFileDragOver(false);
  }, []);

  useEffect(() => {
    if (!isFileDragOver) return;
    window.addEventListener('dragend', clearFooterDrag);
    window.addEventListener('drop', clearFooterDrag);
    window.addEventListener('blur', clearFooterDrag);
    window.addEventListener('pointermove', clearFooterDrag);
    return () => {
      window.removeEventListener('dragend', clearFooterDrag);
      window.removeEventListener('drop', clearFooterDrag);
      window.removeEventListener('blur', clearFooterDrag);
      window.removeEventListener('pointermove', clearFooterDrag);
    };
  }, [isFileDragOver, clearFooterDrag]);

  useEffect(() => {
    return () => {
      if (footerDragWatchdogRef.current) window.clearTimeout(footerDragWatchdogRef.current);
    };
  }, []);

  const selectedSet = new Set(selectedIds);
  const isMultiSelected = selectedIds.length > 1;
  const activeIndex = Math.max(
    0,
    items.findIndex((i) => i.id === activeId)
  );
  const activeItem = items[activeIndex] ?? items[0];

  const updateScrollState = useCallback(() => {
    const el = trackRef.current;
    if (!el) {
      setCanScrollLeft(false);
      setCanScrollRight(false);
      return;
    }
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    updateScrollState();
    const el = trackRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => updateScrollState());
    ro.observe(el);
    return () => ro.disconnect();
  }, [items.length, showFilmstrip, updateScrollState]);

  // Keep active thumbnail gently scrolled into view
  useEffect(() => {
    const track = trackRef.current;
    if (!track || !showFilmstrip) return;
    const activeBtn = track.querySelector<HTMLElement>(`[data-item-id="${activeId}"]`);
    if (activeBtn) {
      activeBtn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    }
  }, [activeId, showFilmstrip]);

  const scrollTrackBy = (delta: number) => {
    trackRef.current?.scrollBy({ left: delta, behavior: 'smooth' });
  };

  const isExternalFileDrag = (dt: DataTransfer) =>
    dt.types.includes('Files') && !dt.types.includes(REORDER_MIME);

  const handleFooterDragOver = (e: React.DragEvent) => {
    if (isExternalFileDrag(e.dataTransfer)) {
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'copy';
      if (!isFileDragOver) setIsFileDragOver(true);
      if (footerDragWatchdogRef.current) window.clearTimeout(footerDragWatchdogRef.current);
      footerDragWatchdogRef.current = window.setTimeout(() => {
        setIsFileDragOver(false);
        footerDragWatchdogRef.current = null;
      }, 220);
    }
  };

  const handleFooterDragLeave = (e: React.DragEvent) => {
    if (!e.relatedTarget || !e.currentTarget.contains(e.relatedTarget as Node)) {
      clearFooterDrag();
    }
  };

  const handleFooterDrop = (e: React.DragEvent) => {
    clearFooterDrag();
    if (isExternalFileDrag(e.dataTransfer)) {
      e.preventDefault();
      e.stopPropagation();
      const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith('image/'));
      if (files.length > 0) onFilesAdded(files);
    }
  };

  const handleThumbDragStart = (e: React.DragEvent, id: string) => {
    e.dataTransfer.setData(REORDER_MIME, id);
    e.dataTransfer.effectAllowed = 'move';
    setDraggingItemId(id);
  };

  const handleThumbDragOver = (e: React.DragEvent, targetId: string) => {
    if (draggingItemId || e.dataTransfer.types.includes(REORDER_MIME)) {
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      if (dropTargetId !== targetId) setDropTargetId(targetId);
    }
  };

  const handleThumbDrop = (e: React.DragEvent, targetId: string) => {
    const sourceId = e.dataTransfer.getData(REORDER_MIME) || draggingItemId;
    if (sourceId && sourceId !== targetId) {
      e.preventDefault();
      e.stopPropagation();
      onReorder(sourceId, targetId);
    }
    setDraggingItemId(null);
    setDropTargetId(null);
  };

  const handleThumbDragEnd = () => {
    setDraggingItemId(null);
    setDropTargetId(null);
  };

  const hasSamples = items.some((i) => i.isSample);
  const readySelectedCount = items.filter(
    (i) => selectedSet.has(i.id) && i.status === 'done'
  ).length;

  return (
    <footer
      onDragOver={handleFooterDragOver}
      onDragLeave={handleFooterDragLeave}
      onDrop={handleFooterDrop}
      aria-label={tr('Fila de fotos do lote', 'Batch photo queue')}
      className={`relative border-t bg-studio-surface shrink-0 transition-colors ${
        isFileDragOver ? 'border-signal' : 'border-studio-border'
      }`}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []).filter((f) =>
            f.type.startsWith('image/')
          );
          if (files.length > 0) onFilesAdded(files);
          e.target.value = '';
        }}
        className="hidden"
      />

      {/* Context-Sensitive Bulk Drag-and-Drop Overlay on Footer */}
      {isFileDragOver && (
        <div className="absolute inset-0 z-40 bg-studio-surface/95 border-2 border-dashed border-signal flex items-center justify-center gap-2.5 text-signal pointer-events-none">
          <Upload className="w-4 h-4" />
          <span className="text-xs font-semibold">
            {tr(
              'Solte qualquer quantidade de imagens aqui para incorporar ao lote',
              'Drop any number of images here to add them to the batch'
            )}
          </span>
        </div>
      )}

      {/* Contextual Multi-Selection Action Bar (Shown when Ctrl/Shift selects >1 photo) */}
      {isMultiSelected && (
        <div className="px-3 py-1.5 border-b border-studio-border bg-studio-elevated/80 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-mono font-semibold tabular-nums text-signal">
              {selectedIds.length} {tr('selecionadas', 'selected')}
            </span>
            <span className="text-studio-subtle hidden sm:inline">
              ({tr('Ctrl alterna · Shift seleciona intervalo', 'Ctrl toggles · Shift selects range')})
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onApplyToSelection}
              disabled={isBatchBusy}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-studio-surface border border-studio-border-strong hover:border-signal text-studio-ink font-medium transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
            >
              <CopyCheck className="w-3.5 h-3.5 text-signal" />
              <span>
                {tr(`Aplicar ajuste (${selectedIds.length})`, `Apply cutout (${selectedIds.length})`)}
              </span>
            </button>
            <button
              type="button"
              onClick={onDownloadSelection}
              disabled={readySelectedCount === 0 || isBatchBusy}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-signal-cta hover:bg-signal-cta-hover text-white font-semibold transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{tr(`Baixar (${readySelectedCount})`, `Download (${readySelectedCount})`)}</span>
            </button>
            <button
              type="button"
              onClick={() => onRemoveItems(selectedIds)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-studio-muted hover:text-crimson hover:bg-studio-surface transition-colors cursor-pointer whitespace-nowrap"
              title={tr('Remover fotos selecionadas', 'Remove selected photos')}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{tr('Remover', 'Remove')}</span>
            </button>
            <button
              type="button"
              onClick={onClearMultiSelection}
              title={tr('Limpar seleção múltipla', 'Clear multi-selection')}
              aria-label={tr('Limpar seleção múltipla', 'Clear multi-selection')}
              className="p-1 rounded-md text-studio-muted hover:text-studio-ink hover:bg-studio-surface transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {showFilmstrip ? (
        <div className="h-[68px] px-3 flex items-center gap-2">
          {/* Multi-Image Upload + Optional Samples Trigger */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title={tr(
                'Adicionar uma ou várias fotos (ou arraste arquivos nesta barra)',
                'Add one or more photos (or drag files onto this bar)'
              )}
              aria-label={tr('Adicionar múltiplas fotos', 'Add multiple photos')}
              className="h-12 px-2.5 rounded-lg border border-dashed border-studio-border-strong hover:border-signal hover:bg-signal/8 text-studio-muted hover:text-signal flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <ImagePlus className="w-4 h-4 shrink-0" />
              <span className="hidden xl:inline text-xs font-medium whitespace-nowrap">
                {tr('Adicionar', 'Add')}
              </span>
            </button>

            {!hasSamples && (
              <button
                type="button"
                onClick={onLoadSamples}
                disabled={isLoadingSamples}
                title={tr(
                  `Carregar as ${SAMPLE_ASSETS.length} fotos de amostra`,
                  `Load the ${SAMPLE_ASSETS.length} sample photos`
                )}
                className="h-12 px-2 rounded-lg border border-studio-border bg-studio-elevated hover:border-signal text-studio-muted hover:text-studio-ink flex items-center gap-1 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
              >
                <Layers className="w-3.5 h-3.5 text-signal" />
                <span className="hidden lg:inline">{tr('Amostras', 'Samples')}</span>
              </button>
            )}
          </div>

          {/* First / Previous Navigation Controls */}
          {items.length > 1 && (
            <div className="flex items-center gap-0.5 pl-1 border-l border-studio-border shrink-0">
              <button
                type="button"
                onClick={() => onNavigate('first')}
                disabled={activeIndex === 0}
                title={tr('Primeira foto (Home)', 'First photo (Home)')}
                aria-label={tr('Ir para a primeira foto', 'Go to first photo')}
                className="w-7 h-8 rounded-md flex items-center justify-center text-studio-muted hover:text-studio-ink hover:bg-studio-elevated disabled:opacity-30 transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                <ChevronsLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('prev')}
                title={tr('Foto anterior (← ou A)', 'Previous photo (← or A)')}
                aria-label={tr('Foto anterior', 'Previous photo')}
                className="relative w-7 h-8 rounded-md flex items-center justify-center text-studio-muted hover:text-studio-ink hover:bg-studio-elevated transition-colors cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4 shrink-0" />
                {showShortcuts && <ShortcutBadge keys="A" position="top-center" staggerIndex={0} />}
              </button>
            </div>
          )}

          {/* Scrollable Draggable Thumbnail Strip with Overflow Gradients & Contextual Scroll Arrows */}
          <div className="relative flex-1 min-w-0 h-full flex items-center overflow-hidden">
            {/* Left Overflow Fade + Scroll Arrow */}
            {canScrollLeft && (
              <div className="absolute left-0 inset-y-0 z-20 flex items-center pr-5 bg-gradient-to-r from-studio-surface via-studio-surface/90 to-transparent pointer-events-none">
                <button
                  type="button"
                  onClick={() => scrollTrackBy(-220)}
                  aria-label={tr('Rolar miniaturas para a esquerda', 'Scroll thumbnails left')}
                  title={tr('Rolar para a esquerda', 'Scroll left')}
                  className="pointer-events-auto w-7 h-7 rounded-full bg-studio-elevated border border-studio-border-strong shadow-md flex items-center justify-center text-studio-ink hover:border-signal transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
              </div>
            )}

            <div
              ref={trackRef}
              onScroll={updateScrollState}
              className="flex items-center gap-2 overflow-x-auto studio-scroll py-1 px-0.5 w-full"
            >
              {items.map((it, idx) => {
                const isActive = it.id === activeId;
                const isSelected = selectedSet.has(it.id);
                const isDragging = draggingItemId === it.id;
                const isDropTarget = dropTargetId === it.id && draggingItemId !== it.id;

                return (
                  <div
                    key={it.id}
                    data-item-id={it.id}
                    draggable
                    onDragStart={(e) => handleThumbDragStart(e, it.id)}
                    onDragOver={(e) => handleThumbDragOver(e, it.id)}
                    onDrop={(e) => handleThumbDrop(e, it.id)}
                    onDragEnd={handleThumbDragEnd}
                    className={`relative group shrink-0 transition-transform ${
                      isDragging ? 'opacity-40 scale-95' : ''
                    }`}
                  >
                    {isDropTarget && (
                      <span
                        aria-hidden="true"
                        className="absolute -left-1.5 top-0 bottom-0 w-1 rounded-full bg-signal z-30"
                      />
                    )}

                    <button
                      type="button"
                      onClick={(e) =>
                        onSelectClick(it.id, {
                          ctrlOrMeta: e.ctrlKey || e.metaKey,
                          shift: e.shiftKey,
                        })
                      }
                      title={`${it.name} — ${tr(
                        'Arraste para reordenar · Ctrl+clique (individual) · Shift+clique (intervalo)',
                        'Drag to reorder · Ctrl+click (single) · Shift+click (range)'
                      )}`}
                      className={`relative h-12 w-16 rounded-lg overflow-hidden border transition-all cursor-pointer checkerboard-canvas flex items-center justify-center ${
                        isActive
                          ? 'border-signal ring-2 ring-signal/60'
                          : isSelected
                            ? 'border-ochre ring-2 ring-ochre/50'
                            : 'border-studio-border opacity-80 hover:opacity-100 hover:border-studio-border-strong'
                      }`}
                    >
                      <img
                        src={it.resultUrl ?? it.originalUrl}
                        alt={it.name}
                        draggable={false}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-contain pointer-events-none"
                      />

                      {it.status === 'processing' && (
                        <div className="absolute inset-0 bg-black/45 flex items-center justify-center">
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-signal" />
                        </div>
                      )}

                      <span className="absolute bottom-0.5 left-1 font-mono text-[10px] font-semibold text-white bg-black/70 px-1 rounded-xs leading-tight pointer-events-none">
                        {idx + 1}
                      </span>

                      {isMultiSelected && isSelected && (
                        <span
                          aria-hidden="true"
                          className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-sm flex items-center justify-center ${
                            isActive ? 'bg-signal text-white' : 'bg-ochre text-[#141416]'
                          }`}
                        >
                          <Check className="w-2.5 h-2.5" strokeWidth={3} />
                        </span>
                      )}
                    </button>

                    {/* Quick Per-Item Delete on Hover (24x24px WCAG 2.2 AA target box) */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveItems([it.id]);
                      }}
                      title={tr(`Remover ${it.name}`, `Remove ${it.name}`)}
                      aria-label={tr(`Remover ${it.name}`, `Remove ${it.name}`)}
                      className="group/del absolute -top-2 -right-2 z-20 w-6 h-6 flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer"
                    >
                      <span className="w-4 h-4 rounded-full bg-studio-surface border border-studio-border-strong text-studio-muted group-hover/del:text-white group-hover/del:bg-crimson group-hover/del:border-crimson flex items-center justify-center transition-colors">
                        <X className="w-2.5 h-2.5" />
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Right Overflow Fade + Scroll Arrow */}
            {canScrollRight && (
              <div className="absolute right-0 inset-y-0 z-20 flex items-center pl-5 bg-gradient-to-l from-studio-surface via-studio-surface/90 to-transparent pointer-events-none">
                <button
                  type="button"
                  onClick={() => scrollTrackBy(220)}
                  aria-label={tr('Rolar miniaturas para a direita', 'Scroll thumbnails right')}
                  title={tr('Rolar para a direita', 'Scroll right')}
                  className="pointer-events-auto w-7 h-7 rounded-full bg-studio-elevated border border-studio-border-strong shadow-md flex items-center justify-center text-studio-ink hover:border-signal transition-colors cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          {/* Next / Last Navigation Controls + Counter + Collapse */}
          <div className="flex items-center gap-1 pl-1 border-l border-studio-border shrink-0">
            {items.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => onNavigate('next')}
                  title={tr('Próxima foto (→ ou D)', 'Next photo (→ or D)')}
                  aria-label={tr('Próxima foto', 'Next photo')}
                  className="relative w-7 h-8 rounded-md flex items-center justify-center text-studio-muted hover:text-studio-ink hover:bg-studio-elevated transition-colors cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4 shrink-0" />
                  {showShortcuts && <ShortcutBadge keys="D" position="top-center" staggerIndex={1} />}
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('last')}
                  disabled={activeIndex === items.length - 1}
                  title={tr('Última foto (End)', 'Last photo (End)')}
                  aria-label={tr('Ir para a última foto', 'Go to last photo')}
                  className="w-7 h-8 rounded-md flex items-center justify-center text-studio-muted hover:text-studio-ink hover:bg-studio-elevated disabled:opacity-30 transition-colors cursor-pointer disabled:cursor-not-allowed"
                >
                  <ChevronsRight className="w-4 h-4" />
                </button>
              </>
            )}

            <span className="hidden md:inline font-mono text-xs tabular-nums text-studio-muted px-1">
              {activeIndex + 1}/{items.length}
            </span>

            <button
              type="button"
              onClick={() => onToggleFilmstrip(false)}
              title={tr('Recolher barra de fotos', 'Collapse photo strip')}
              aria-label={tr('Recolher barra de fotos', 'Collapse photo strip')}
              className="w-7 h-8 rounded-md flex items-center justify-center text-studio-muted hover:text-studio-ink hover:bg-studio-elevated transition-colors cursor-pointer"
            >
              <ChevronDown className="w-4 h-4" />
            </button>
          </div>
        </div>
      ) : (
        <div className="h-8 px-3 flex items-center justify-between text-xs text-studio-muted">
          <span className="truncate">
            {activeItem?.name} ·{' '}
            <span className="font-mono tabular-nums">
              {activeIndex + 1}/{items.length}
            </span>
          </span>
          <button
            type="button"
            onClick={() => onToggleFilmstrip(true)}
            className="inline-flex items-center gap-1 font-medium hover:text-studio-ink cursor-pointer whitespace-nowrap"
          >
            <span>{tr(`Mostrar fotos (${items.length})`, `Show photos (${items.length})`)}</span>
            <ChevronUp className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </footer>
  );
}
