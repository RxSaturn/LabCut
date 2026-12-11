import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  BookmarkCheck,
  Check,
  Download,
  FileImage,
  FileText,
  Layers,
  Loader2,
  Palette,
  X,
} from 'lucide-react';
import type {
  BatchItem,
  ExportBackgroundMode,
  ExportConfig,
  ExportFormat,
  ExportFramingMode,
  ExportSelectionMode,
} from '../pdi/types';
import {
  buildSignedExportFilename,
  formatIndicesAsRange,
  getExportFileExtension,
  resolveExportBackgroundHex,
  resolveExportItems,
} from '../pdi/batchOperations';
import { ColorWheelPicker } from './ColorWheelPicker';
import { useI18n } from '../i18n';
import { useModalFocusTrap } from '../hooks/useModalFocusTrap';
import { supportsWebpEncoding } from '../pdi/engine';
import { useDownloadQuota } from '../hooks/useDownloadQuota';

interface ExportConfirmModalProps {
  isOpen: boolean;
  onClose: () => void;
  items: BatchItem[];
  activeId: string | null;
  selectedIds: string[];
  exportConfig: ExportConfig;
  initialSelectionMode?: ExportSelectionMode;
  saveAsDefault: boolean;
  onToggleSaveAsDefault: (next: boolean) => void;
  onConfirmExport: (targets: BatchItem[], config: ExportConfig, saveDefault: boolean) => void;
  isExporting: boolean;
}

const FORMAT_OPTIONS: { id: ExportFormat; label: string; hintPt: string; hintEn: string }[] = [
  { id: 'png', label: 'PNG', hintPt: 'Alta qualidade · Alpha', hintEn: 'High quality · Alpha' },
  { id: 'jpeg', label: 'JPEG', hintPt: 'Compacto · Fundo sólido', hintEn: 'Compact · Solid fill' },
  { id: 'webp', label: 'WebP', hintPt: 'Web leve · Alpha', hintEn: 'Web optimized · Alpha' },
  { id: 'pdf', label: 'PDF', hintPt: 'Catálogo multi-página', hintEn: 'Multi-page catalog' },
];

const BG_OPTIONS: {
  id: ExportBackgroundMode;
  labelPt: string;
  labelEn: string;
}[] = [
  { id: 'transparent', labelPt: 'Transparente', labelEn: 'Transparent' },
  { id: 'white', labelPt: 'Branco', labelEn: 'White' },
  { id: 'black', labelPt: 'Preto', labelEn: 'Black' },
  { id: 'custom', labelPt: 'Cor livre', labelEn: 'Custom' },
];

export function ExportConfirmModal({
  isOpen,
  onClose,
  items,
  activeId,
  selectedIds,
  exportConfig,
  initialSelectionMode,
  saveAsDefault,
  onToggleSaveAsDefault,
  onConfirmExport,
  isExporting,
}: ExportConfirmModalProps) {
  const { tr } = useI18n();
  const quota = useDownloadQuota();
  const [draft, setDraft] = useState<ExportConfig>(exportConfig);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const canEncodeWebp = useMemo(() => supportsWebpEncoding(), []);
  useModalFocusTrap(isOpen, dialogRef);

  // Sync draft when modal opens
  useEffect(() => {
    if (!isOpen) return;
    const effectiveSelectionMode: ExportSelectionMode =
      initialSelectionMode ??
      (selectedIds.length > 1 && exportConfig.selectionMode === 'all'
        ? 'selected'
        : exportConfig.selectionMode);

    setDraft({
      ...exportConfig,
      selectionMode: effectiveSelectionMode,
      rangeExpression:
        exportConfig.rangeExpression ||
        (items.length > 0 ? `1-${items.length}` : ''),
    });
  }, [isOpen, exportConfig, initialSelectionMode, selectedIds.length, items.length]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isExporting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isExporting, onClose]);

  const { targets, invalidTokens } = useMemo(
    () =>
      resolveExportItems(items, activeId, selectedIds, {
        selectionMode: draft.selectionMode,
        rangeExpression: draft.rangeExpression,
      }),
    [items, activeId, selectedIds, draft.selectionMode, draft.rangeExpression]
  );

  const readyTargets = useMemo(
    () => targets.filter((it) => it.status === 'done' && it.resultUrl),
    [targets]
  );

  const includedIdSet = useMemo(() => new Set(targets.map((t) => t.id)), [targets]);
  const activeIndex = useMemo(() => {
    const idx = items.findIndex((it) => it.id === activeId);
    return idx >= 0 ? idx + 1 : 1;
  }, [items, activeId]);

  const resolvedBgHex = resolveExportBackgroundHex(draft);
  const supportsAlpha = draft.format === 'png' || draft.format === 'webp';

  const toggleCardSelection = (itemIndex: number) => {
    const currentIndices = items
      .map((it, idx) => (includedIdSet.has(it.id) ? idx : -1))
      .filter((idx) => idx >= 0);

    const exists = currentIndices.includes(itemIndex);
    const nextIndices = exists
      ? currentIndices.filter((i) => i !== itemIndex)
      : [...currentIndices, itemIndex].sort((a, b) => a - b);

    if (nextIndices.length === items.length) {
      setDraft((prev) => ({
        ...prev,
        selectionMode: 'all',
        rangeExpression: formatIndicesAsRange(nextIndices),
      }));
    } else {
      setDraft((prev) => ({
        ...prev,
        selectionMode: 'range',
        rangeExpression: formatIndicesAsRange(nextIndices),
      }));
    }
  };

  const outputSummary = useMemo(() => {
    const count = readyTargets.length;
    if (count === 0) {
      return tr('Nenhuma imagem pronta selecionada', 'No ready images selected');
    }
    if (draft.format === 'pdf') {
      return tr(
        `1 arquivo PDF (${count} ${count === 1 ? 'página' : 'páginas'})`,
        `1 PDF file (${count} ${count === 1 ? 'page' : 'pages'})`
      );
    }
    const ext = getExportFileExtension(draft.format).toUpperCase();
    if (count === 1) {
      return tr(`1 arquivo ${ext}`, `1 ${ext} file`);
    }
    return tr(
      `1 pacote ZIP com ${count} arquivos ${ext}`,
      `1 ZIP archive with ${count} ${ext} files`
    );
  }, [readyTargets.length, draft.format, tr]);

  const promptHeading =
    readyTargets.length === items.length && items.length > 1
      ? tr(
          `Baixar todas as ${readyTargets.length} imagens a seguir?`,
          `Download all ${readyTargets.length} images below?`
        )
      : readyTargets.length === 1
        ? tr('Baixar 1 imagem selecionada?', 'Download 1 selected image?')
        : tr(
            `Baixar as ${readyTargets.length} imagens selecionadas?`,
            `Download ${readyTargets.length} selected images?`
          );

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={() => !isExporting && onClose()}
          role="dialog"
          aria-modal="true"
          aria-labelledby="export-confirm-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/72 backdrop-blur-[3px]"
        >
          <motion.div
            ref={dialogRef}
            tabIndex={-1}
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl border border-studio-border-strong bg-studio-surface shadow-2xl overflow-hidden outline-none"
          >
            {/* Header */}
            <div className="px-5 py-4 border-b border-studio-border flex items-start justify-between gap-4 shrink-0">
              <div>
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h2 id="export-confirm-title" className="text-base font-semibold text-studio-ink">
                    {promptHeading}
                  </h2>
                  <span className="px-2 py-0.5 rounded-md bg-signal/15 text-signal font-mono text-xs font-semibold tabular-nums">
                    {readyTargets.length}/{items.length}
                  </span>
                </div>
                <p className="text-xs text-studio-muted mt-1">
                  {tr(
                    'Revise as miniaturas com o fundo escolhido, ajuste o intervalo ou formato e confirme o download.',
                    'Review thumbnails with your chosen background, adjust range or format, and confirm download.'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                disabled={isExporting}
                aria-label={tr('Fechar confirmação de download', 'Close download confirmation')}
                className="p-1.5 rounded-lg text-studio-muted hover:text-studio-ink hover:bg-studio-elevated transition-colors cursor-pointer disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body: 2-Column Interactive Card View + Export Controls */}
            <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[1.15fr_1fr] divide-y lg:divide-y-0 lg:divide-x divide-studio-border overflow-hidden">
              {/* LEFT: Card View Preview of Images to Export */}
              <div className="flex flex-col min-h-0 bg-studio-canvas/55">
                <div className="px-4 py-2.5 border-b border-studio-border shrink-0 space-y-0.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-studio-ink min-w-0">
                      <Layers className="w-3.5 h-3.5 text-signal shrink-0" />
                      <span className="truncate">{tr('Prévia do pacote', 'Package preview')}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const allSelected = items.length > 0 && targets.length === items.length;
                        if (allSelected) {
                          setDraft((prev) => ({
                            ...prev,
                            selectionMode: 'range',
                            rangeExpression: '',
                          }));
                        } else {
                          setDraft((prev) => ({
                            ...prev,
                            selectionMode: 'all',
                            rangeExpression: `1-${items.length}`,
                          }));
                        }
                      }}
                      className="text-[11px] font-semibold text-signal hover:underline cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {items.length > 0 && targets.length === items.length
                        ? tr('Desmarcar todas', 'Deselect all')
                        : tr('Marcar todas', 'Select all')}
                    </button>
                  </div>
                  <p className="text-[11px] text-studio-subtle leading-tight">
                    {tr(
                      'Clique em qualquer card para marcar ou desmarcar',
                      'Click any card to include or exclude it'
                    )}
                  </p>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto studio-scroll p-3.5">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {items.map((it, idx) => {
                      const included = includedIdSet.has(it.id);
                      const isReady = it.status === 'done' && Boolean(it.resultUrl);

                      return (
                        <button
                          key={it.id}
                          type="button"
                          onClick={() => toggleCardSelection(idx)}
                          aria-pressed={included}
                          className={`group relative rounded-xl border text-left overflow-hidden transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-signal ${
                            included
                              ? 'border-signal ring-2 ring-signal/25 bg-studio-surface shadow-sm'
                              : 'border-studio-border bg-studio-surface/40 opacity-50 hover:opacity-80'
                          }`}
                        >
                          {/* Live Background Preview Canvas */}
                          <div
                            className={`relative aspect-square w-full flex items-center justify-center overflow-hidden transition-[padding] duration-150 ${
                              resolvedBgHex === null ? 'checkerboard-canvas' : ''
                            }`}
                            style={{
                              ...(resolvedBgHex !== null ? { backgroundColor: resolvedBgHex } : {}),
                              padding:
                                draft.mode === 'original'
                                  ? '8px'
                                  : `${Math.max(4, Math.round(draft.marginPercent * 0.9))}px`,
                            }}
                          >
                            {isReady ? (
                              <img
                                src={it.resultUrl!}
                                alt={it.name}
                                draggable={false}
                                className="max-w-full max-h-full object-contain drop-shadow-[0_1px_2px_rgba(0,0,0,0.2)]"
                              />
                            ) : (
                              <div className="flex flex-col items-center gap-1 text-[11px] text-studio-muted">
                                <Loader2 className="w-4 h-4 animate-spin text-signal" />
                                <span>{tr('Processando', 'Processing')}</span>
                              </div>
                            )}

                            {/* Top-left Index Badge */}
                            <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-white font-mono text-[10px] font-semibold tabular-nums">
                              #{idx + 1}
                            </span>

                            {/* Top-right Check Indicator */}
                            <span
                              className={`absolute top-1.5 right-1.5 w-5 h-5 rounded-md border flex items-center justify-center transition-colors ${
                                included
                                  ? 'bg-signal border-signal text-white shadow-xs'
                                  : 'bg-black/50 border-white/40 text-transparent'
                              }`}
                            >
                              <Check className="w-3 h-3" strokeWidth={3} />
                            </span>

                            {/* Framing tag */}
                            {draft.mode !== 'original' && (
                              <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/70 text-white text-[10px] font-medium">
                                {draft.mode === 'square1x1' ? '1:1' : tr('Sem sobras', 'Trimmed')}
                              </span>
                            )}
                          </div>

                          <div className="px-2 py-1.5 border-t border-studio-border/80 flex items-center justify-between gap-1.5">
                            <span
                              title={buildSignedExportFilename(it.name, draft)}
                              className="text-[10px] font-mono font-medium text-studio-ink truncate"
                            >
                              {buildSignedExportFilename(it.name, draft)}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* RIGHT: Format, Background, Range & Default Controls */}
              <div className="flex-1 min-h-0 overflow-y-auto studio-scroll p-4 space-y-4">
                {/* 1. Image Selection / Page Range */}
                <section className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-studio-ink">
                      {tr('Quais imagens baixar', 'Which images to download')}
                    </span>
                    <span className="text-[11px] font-mono text-studio-muted tabular-nums">
                      {targets.length} {tr('de', 'of')} {items.length}
                    </span>
                  </div>

                  {(() => {
                    const selectionOptions: { id: ExportSelectionMode; label: string }[] = [
                      { id: 'all', label: `${tr('Todas', 'All')} (${items.length})` },
                      { id: 'current', label: `${tr('Atual', 'Current')} (#${activeIndex})` },
                      ...(selectedIds.length > 1
                        ? [
                            {
                              id: 'selected' as ExportSelectionMode,
                              label: `${tr('Seleção', 'Selected')} (${selectedIds.length})`,
                            },
                          ]
                        : []),
                      { id: 'range', label: tr('Intervalo', 'Range') },
                    ];
                    return (
                      <div
                        className={`grid gap-1 p-1 rounded-lg bg-studio-elevated border border-studio-border ${
                          selectionOptions.length === 4
                            ? 'grid-cols-2 sm:grid-cols-4'
                            : 'grid-cols-3'
                        }`}
                      >
                        {selectionOptions.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setDraft((prev) => ({ ...prev, selectionMode: opt.id }))}
                            className={`py-1.5 px-2 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                              draft.selectionMode === opt.id
                                ? 'bg-studio-surface text-studio-ink shadow-xs'
                                : 'text-studio-muted hover:text-studio-ink'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    );
                  })()}

                  {draft.selectionMode === 'range' && (
                    <div className="space-y-1.5">
                      <input
                        type="text"
                        value={draft.rangeExpression}
                        onChange={(e) =>
                          setDraft((prev) => ({ ...prev, rangeExpression: e.target.value }))
                        }
                        placeholder={tr(
                          `Ex: 1-${Math.min(items.length, 3)} ou 1, 3-4`,
                          `e.g. 1-${Math.min(items.length, 3)} or 1, 3-4`
                        )}
                        aria-label={tr('Intervalo de imagens para exportar', 'Image range to export')}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-studio-elevated border border-studio-border-strong font-mono text-xs text-studio-ink placeholder:text-studio-subtle focus:outline-none focus:border-signal"
                      />
                      {invalidTokens.length > 0 ? (
                        <p className="text-[11px] text-crimson flex items-center gap-1">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {tr(
                              `Fora do intervalo (1–${items.length}):`,
                              `Out of range (1–${items.length}):`
                            )}{' '}
                            {invalidTokens.join(', ')}
                          </span>
                        </p>
                      ) : (
                        <p className="text-[11px] text-studio-muted">
                          {tr('Separe por vírgulas ou hífens (ex.:', 'Use commas or hyphens (e.g.')}{' '}
                          <span className="font-mono text-studio-ink">1-3, 5</span>
                          {tr(') ou clique nos cards ao lado.', ') or click cards on the left.')}
                        </p>
                      )}
                    </div>
                  )}
                </section>

                {/* 2. Background Fill */}
                <section className="space-y-2.5 pt-3 border-t border-studio-border">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-studio-ink inline-flex items-center gap-1.5">
                      <Palette className="w-3.5 h-3.5 text-signal" />
                      <span>{tr('Fundo das imagens', 'Image background')}</span>
                    </span>
                    <span className="text-[11px] font-mono text-studio-muted">
                      {resolvedBgHex ?? 'Alpha'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    {BG_OPTIONS.map((opt) => {
                      const active = draft.backgroundMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            setDraft((prev) => ({ ...prev, backgroundMode: opt.id }))
                          }
                          aria-pressed={active}
                          className={`flex items-center gap-1.5 px-2 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                            active
                              ? 'border-signal bg-signal/12 text-studio-ink'
                              : 'border-studio-border bg-studio-elevated/60 text-studio-muted hover:text-studio-ink hover:border-studio-border-strong'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`w-4 h-4 rounded-[3px] border border-black/25 dark:border-white/25 shrink-0 ${
                              opt.id === 'transparent'
                                ? 'checkerboard-swatch'
                                : opt.id === 'white'
                                  ? 'bg-white'
                                  : opt.id === 'black'
                                    ? 'bg-black'
                                    : ''
                            }`}
                            style={
                              opt.id === 'custom'
                                ? { backgroundColor: draft.customBackgroundColor }
                                : undefined
                            }
                          />
                          <span className="truncate text-[11px] font-semibold">
                            {tr(opt.labelPt, opt.labelEn)}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {!supportsAlpha && draft.backgroundMode === 'transparent' && (
                    <p className="text-[11px] text-ochre leading-snug">
                      {tr(
                        `O formato ${draft.format.toUpperCase()} não suporta transparência — o fundo será preenchido em branco automaticamente.`,
                        `${draft.format.toUpperCase()} does not support transparency — background will be filled with white automatically.`
                      )}
                    </p>
                  )}

                  {draft.backgroundMode === 'custom' && (
                    <ColorWheelPicker
                      value={draft.customBackgroundColor}
                      onChange={(hex) =>
                        setDraft((prev) => ({ ...prev, customBackgroundColor: hex }))
                      }
                    />
                  )}
                </section>

                {/* 3. Export Format + Quality */}
                <section className="space-y-2.5 pt-3 border-t border-studio-border">
                  <span className="text-xs font-semibold text-studio-ink inline-flex items-center gap-1.5">
                    {draft.format === 'pdf' ? (
                      <FileText className="w-3.5 h-3.5 text-signal" />
                    ) : (
                      <FileImage className="w-3.5 h-3.5 text-signal" />
                    )}
                    <span>{tr('Formato do arquivo', 'File format')}</span>
                  </span>

                  <div className="grid grid-cols-2 gap-1.5">
                    {FORMAT_OPTIONS.map((fmt) => {
                      const active = draft.format === fmt.id;
                      const isWebpUnsupported = fmt.id === 'webp' && !canEncodeWebp;
                      return (
                        <button
                          key={fmt.id}
                          type="button"
                          disabled={isWebpUnsupported}
                          onClick={() => setDraft((prev) => ({ ...prev, format: fmt.id }))}
                          aria-pressed={active}
                          title={
                            isWebpUnsupported
                              ? tr(
                                  'Este navegador não suporta codificação WebP (use PNG)',
                                  'This browser does not support WebP encoding (use PNG)'
                                )
                              : undefined
                          }
                          className={`px-2.5 py-2 rounded-lg border text-left transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                            active
                              ? 'border-signal bg-signal/12 text-studio-ink'
                              : 'border-studio-border bg-studio-elevated/60 text-studio-muted hover:text-studio-ink hover:border-studio-border-strong'
                          }`}
                        >
                          <div className="text-xs font-bold leading-tight">{fmt.label}</div>
                          <div className="text-[10px] text-studio-muted mt-0.5 leading-tight">
                            {isWebpUnsupported
                              ? tr('Indisponível neste navegador', 'Unavailable in this browser')
                              : tr(fmt.hintPt, fmt.hintEn)}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {draft.format !== 'png' && (
                    <div>
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="text-studio-muted">
                          {tr('Qualidade da compressão', 'Compression quality')}
                        </span>
                        <span className="font-mono tabular-nums font-semibold text-studio-ink">
                          {draft.quality}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={65}
                        max={100}
                        step={1}
                        value={draft.quality}
                        onChange={(e) =>
                          setDraft((prev) => ({ ...prev, quality: Number(e.target.value) }))
                        }
                        aria-label={tr('Qualidade de exportação', 'Export quality')}
                        className="pdi-slider w-full"
                      />
                    </div>
                  )}
                </section>

                {/* 4. Framing, Square Dimension & Spacing Sliders */}
                <section className="space-y-3 pt-3 border-t border-studio-border">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-studio-ink">
                      {tr('Enquadramento', 'Framing')}
                    </span>
                    {draft.mode === 'square1x1' && (
                      <span className="text-[11px] font-mono text-studio-muted">
                        {draft.squareSizePx > 0
                          ? `${draft.squareSizePx} × ${draft.squareSizePx} px`
                          : tr('Resolução automática', 'Auto resolution')}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-studio-elevated border border-studio-border">
                    {(
                      [
                        { id: 'original', label: tr('Original', 'Original') },
                        { id: 'autocrop', label: tr('Sem sobras', 'Trimmed') },
                        { id: 'square1x1', label: '1:1' },
                      ] as { id: ExportFramingMode; label: string }[]
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setDraft((prev) => ({ ...prev, mode: m.id }))}
                        className={`py-1.5 px-1.5 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                          draft.mode === m.id
                            ? 'bg-studio-surface text-studio-ink shadow-xs'
                            : 'text-studio-muted hover:text-studio-ink'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>

                  {draft.mode === 'square1x1' && (
                    <div className="space-y-3">
                      <div>
                        <div className="flex items-center justify-between text-xs mb-1.5">
                          <span className="text-studio-muted">
                            {tr('Dimensão quadrada', 'Square dimension')}
                          </span>
                          <span className="font-mono tabular-nums text-[11px] font-semibold text-studio-ink">
                            {draft.squareSizePx > 0 ? `${draft.squareSizePx} px` : 'Auto'}
                          </span>
                        </div>
                        <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-studio-elevated border border-studio-border">
                          {[
                            { px: 0, label: 'Auto' },
                            { px: 1000, label: '1000 px' },
                            { px: 1500, label: '1500 px' },
                            { px: 2000, label: '2000 px' },
                          ].map((preset) => (
                            <button
                              key={preset.px}
                              type="button"
                              onClick={() =>
                                setDraft((prev) => ({ ...prev, squareSizePx: preset.px }))
                              }
                              className={`py-1 px-1 text-[11px] font-semibold font-mono rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                                (draft.squareSizePx ?? 0) === preset.px
                                  ? 'bg-studio-surface text-studio-ink shadow-xs'
                                  : 'text-studio-muted hover:text-studio-ink'
                              }`}
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <div className="flex items-center justify-between text-xs mb-1">
                          <label htmlFor="modal-export-margin" className="text-studio-muted">
                            {tr('Espaçamento interno', 'Inner spacing')}
                          </label>
                          <span className="font-mono tabular-nums font-semibold text-studio-ink">
                            {draft.marginPercent}%
                          </span>
                        </div>
                        <input
                          id="modal-export-margin"
                          type="range"
                          min={0}
                          max={25}
                          step={1}
                          value={draft.marginPercent}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              marginPercent: Number(e.target.value),
                            }))
                          }
                          aria-label={tr('Espaçamento interno no enquadramento 1:1', 'Inner spacing for 1:1 framing')}
                          className="pdi-slider w-full"
                        />
                        <div className="flex justify-between text-[11px] text-studio-muted mt-1">
                          <span>{tr('Objeto maior', 'Larger object')}</span>
                          <span>{tr('Mais margem', 'More margin')}</span>
                        </div>
                      </div>
                    </div>
                  )}

                  {draft.mode === 'autocrop' && (
                    <div>
                      <div className="flex items-center justify-between text-xs mb-1">
                        <label htmlFor="modal-export-margin" className="text-studio-muted">
                          {tr('Borda extra ao redor', 'Extra padding around object')}
                        </label>
                        <span className="font-mono tabular-nums font-semibold text-studio-ink">
                          {draft.marginPercent}%
                        </span>
                      </div>
                      <input
                        id="modal-export-margin"
                        type="range"
                        min={0}
                        max={25}
                        step={1}
                        value={draft.marginPercent}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            marginPercent: Number(e.target.value),
                          }))
                        }
                        aria-label={tr('Borda extra ao redor do objeto', 'Extra padding around object')}
                        className="pdi-slider w-full"
                      />
                      <div className="flex justify-between text-[11px] text-studio-muted mt-1">
                        <span>{tr('Rente ao objeto', 'Tight to object')}</span>
                        <span>{tr('Mais espaço', 'More space')}</span>
                      </div>
                    </div>
                  )}
                </section>

                {/* 5. Save as Default Checkbox */}
                <label className="flex items-start gap-2.5 p-2.5 rounded-lg border border-studio-border bg-studio-elevated/45 hover:bg-studio-elevated/75 transition-colors cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={saveAsDefault}
                    onChange={(e) => onToggleSaveAsDefault(e.target.checked)}
                    className="mt-0.5 accent-signal w-4 h-4 cursor-pointer shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-studio-ink flex items-center gap-1.5">
                      <BookmarkCheck className="w-3.5 h-3.5 text-signal shrink-0" />
                      <span>
                        {tr(
                          'Salvar essas configurações como padrão para exportar',
                          'Save these settings as export default'
                        )}
                      </span>
                    </div>
                    <p className="text-[11px] text-studio-muted mt-0.5 leading-snug">
                      {tr(
                        'Mantém formato, fundo, cor e enquadramento prontos nos próximos downloads.',
                        'Keeps format, background, color, and framing ready for future downloads.'
                      )}
                    </p>
                  </div>
                </label>
              </div>
            </div>

            {/* Footer */}
            <div className="px-5 py-3.5 border-t border-studio-border bg-studio-canvas/70 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2.5 flex-wrap text-xs text-studio-muted font-medium">
                  <span>
                    {tr('Saída:', 'Output:')}{' '}
                    <span className="text-studio-ink font-semibold">{outputSummary}</span>
                  </span>
                  <span aria-hidden="true" className="text-studio-border-strong">
                    ·
                  </span>
                  <span
                    className={`font-mono text-[11px] tabular-nums ${
                      readyTargets.length > quota.remaining
                        ? 'text-ochre font-semibold'
                        : 'text-studio-subtle'
                    }`}
                  >
                    {tr(
                      `Restam ${quota.remaining}/${quota.limit} downloads hoje`,
                      `${quota.remaining}/${quota.limit} downloads left today`
                    )}
                  </span>
                </div>
                {readyTargets.length > 0 && (
                  <div className="text-[11px] font-mono text-studio-subtle truncate max-w-[380px]">
                    {tr('ex.:', 'e.g.')} {buildSignedExportFilename(readyTargets[0].name, draft)}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={isExporting}
                  className="px-3.5 py-2 rounded-lg border border-studio-border-strong bg-studio-elevated hover:bg-studio-border text-studio-ink text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40"
                >
                  {tr('Cancelar', 'Cancel')}
                </button>
                <button
                  type="button"
                  disabled={readyTargets.length === 0 || isExporting}
                  onClick={() => onConfirmExport(readyTargets, draft, saveAsDefault)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-signal-cta hover:bg-signal-cta-hover text-white text-xs font-semibold shadow-sm transition-colors cursor-pointer disabled:opacity-40"
                >
                  {isExporting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  <span>
                    {isExporting
                      ? tr('Gerando arquivos...', 'Generating files...')
                      : tr(
                          `Confirmar e baixar (${readyTargets.length})`,
                          `Confirm & download (${readyTargets.length})`
                        )}
                  </span>
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
