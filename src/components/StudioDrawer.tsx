import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  BookmarkCheck,
  BoxSelect,
  ChevronDown,
  Contrast,
  CopyCheck,
  Crop,
  Download,
  Feather,
  FileImage,
  FileText,
  Focus,
  Layers,
  Loader2,
  Maximize2,
  MoveHorizontal,
  Palette,
  Pipette,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Sun,
  SunDim,
  Wand2,
  X,
} from 'lucide-react';
import {
  PDI_PRESETS,
  type ActiveTool,
  type BatchItem,
  type ExportBackgroundMode,
  type ExportConfig,
  type ExportFormat,
  type ExportFramingMode,
  type ExportSelectionMode,
  type PdiParams,
} from '../pdi/types';
import {
  getExportFileExtension,
  resolveExportBackgroundHex,
  resolveExportItems,
} from '../pdi/batchOperations';
import type { DrawerTab } from './StudioToolRail';
import { ColorWheelPicker } from './ColorWheelPicker';
import { ShortcutBadge } from './ShortcutBadge';
import { useI18n } from '../i18n';
import { useDownloadQuota } from '../hooks/useDownloadQuota';

export interface ColorPickFeedback {
  colorId: string;
  type: 'added' | 'duplicate';
  hex: string;
  seq: number;
}

interface StudioDrawerProps {
  activeTab: DrawerTab;
  onClose: () => void;
  items: BatchItem[];
  selectedIds: string[];
  totalItems: number;
  selectedCount: number;
  selectedItem: BatchItem;
  eyedropperFocusSignal: number;
  lastPickedColorId: string | null;
  colorPickFeedback: ColorPickFeedback | null;
  onDownloadSingle: (item: BatchItem) => void;
  onOpenExportConfirm: () => void;
  exportConfig: ExportConfig;
  saveExportDefault: boolean;
  onToggleSaveExportDefault: (next: boolean) => void;
  activeTool: ActiveTool;
  onUpdateParams: (next: PdiParams, revealKind?: 'major' | 'subtle') => void;
  onUpdateExportConfig: (next: ExportConfig) => void;
  onApplyToTargets: (includeExtraColors: boolean) => void;
  onActivateEyedropper: () => void;
  isBatchBusy: boolean;
  isZipping: boolean;
  showShortcuts: boolean;
  onWatchAd: () => void;
}

const PRESET_EN: Record<string, { label: string; description: string }> = {
  'paper-product': {
    label: 'Balanced',
    description: 'Recommended for products on light surfaces with soft shadows and uneven lighting.',
  },
  'studio-uniform': {
    label: 'Clean bg',
    description: 'Evenly lit uniform background with conservative edge preservation.',
  },
  'high-contrast': {
    label: 'Strong',
    description: 'Stronger removal for dense shadows and irregular backdrops.',
  },
};

function getHexRelativeLuminance(hex: string): number {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (full.length !== 6) return 0.5;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return 0.5;
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

function ToggleRow({
  icon: Icon,
  label,
  hint,
  checked,
  onChange,
}: {
  icon: typeof Sun;
  label: string;
  hint: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="w-full flex items-center justify-between gap-3 py-2 text-left group cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal rounded-md"
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <Icon
          className={`w-4 h-4 mt-0.5 shrink-0 transition-colors ${
            checked ? 'text-signal' : 'text-studio-muted group-hover:text-studio-ink'
          }`}
        />
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-studio-ink leading-snug">{label}</p>
          <p className="text-xs text-studio-muted leading-snug mt-0.5">{hint}</p>
        </div>
      </div>
      {/* Pixel-aligned Toggle Track & Thumb (20px height, 2px padding, 16px thumb, exact 16px travel) */}
      <span
        aria-hidden="true"
        className={`relative inline-flex items-center h-5 w-9 p-0.5 rounded-full shrink-0 transition-colors duration-150 ${
          checked ? 'bg-signal' : 'bg-studio-border-strong'
        }`}
      >
        <span
          className={`block h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-150 ${
            checked ? 'translate-x-4' : 'translate-x-0'
          }`}
        />
      </span>
    </button>
  );
}

export function StudioDrawer({
  activeTab,
  onClose,
  items,
  selectedIds,
  totalItems,
  selectedCount,
  selectedItem,
  eyedropperFocusSignal,
  lastPickedColorId,
  colorPickFeedback,
  onDownloadSingle,
  onOpenExportConfirm,
  exportConfig,
  saveExportDefault,
  onToggleSaveExportDefault,
  activeTool,
  onUpdateParams,
  onUpdateExportConfig,
  onApplyToTargets,
  onActivateEyedropper,
  isBatchBusy,
  isZipping,
  showShortcuts,
  onWatchAd,
}: StudioDrawerProps) {
  const { lang, tr } = useI18n();
  const quota = useDownloadQuota();
  const [showFineTuning, setShowFineTuning] = useState(false);
  const [includeExtraInBatch, setIncludeExtraInBatch] = useState(true);
  const [highlightColors, setHighlightColors] = useState(false);
  const [activeColorPulse, setActiveColorPulse] = useState<ColorPickFeedback | null>(null);

  const extraColorsSectionRef = useRef<HTMLElement | null>(null);
  const swatchCardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const swatchSliderRefs = useRef<Map<string, HTMLInputElement>>(new Map());

  const { params } = selectedItem;
  const tabTitle =
    activeTab === 'adjust'
      ? tr('Ajustes de recorte', 'Cutout adjustments')
      : tr('Exportar arquivos', 'Export files');
  const TabIcon = activeTab === 'adjust' ? SlidersHorizontal : Crop;

  // Auto-scroll and highlight the Extra Colors section when Eyedropper tool is activated
  useEffect(() => {
    if (eyedropperFocusSignal === 0 || activeTab !== 'adjust') return;
    setHighlightColors(true);
    const frame = requestAnimationFrame(() => {
      extraColorsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
    const timer = window.setTimeout(() => setHighlightColors(false), 1200);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [eyedropperFocusSignal, activeTab]);

  // Distinct peripheral feedback whenever a color is sampled (new pop+halo or duplicate shake+pulse)
  useEffect(() => {
    if (!colorPickFeedback || activeTab !== 'adjust') return;
    setActiveColorPulse(colorPickFeedback);
    const frame = requestAnimationFrame(() => {
      const cardEl = swatchCardRefs.current.get(colorPickFeedback.colorId);
      if (cardEl) {
        cardEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      } else {
        extraColorsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
      const sliderEl = swatchSliderRefs.current.get(colorPickFeedback.colorId);
      sliderEl?.focus({ preventScroll: true });
    });
    const timer = window.setTimeout(() => {
      setActiveColorPulse((curr) => (curr?.seq === colorPickFeedback.seq ? null : curr));
    }, 700);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [colorPickFeedback, activeTab]);

  const patch = <K extends keyof PdiParams>(key: K, value: PdiParams[K]) => {
    onUpdateParams({ ...params, [key]: value });
  };

  const activePresetId =
    PDI_PRESETS.find(
      (p) =>
        p.params.tolerance === params.tolerance &&
        p.params.shadowSuppression === params.shadowSuppression &&
        (p.params.edgeShift ?? 0) === (params.edgeShift ?? 0) &&
        (p.params.edgeContrast ?? 50) === (params.edgeContrast ?? 50) &&
        p.params.keepLargestComponent === params.keepLargestComponent &&
        p.params.removeInternalHoles === params.removeInternalHoles
    )?.id ?? null;

  const hasCustomAdjustments =
    params.tolerance !== PDI_PRESETS[0].params.tolerance ||
    params.shadowSuppression !== PDI_PRESETS[0].params.shadowSuppression ||
    (params.edgeShift ?? 0) !== PDI_PRESETS[0].params.edgeShift ||
    (params.edgeContrast ?? 50) !== PDI_PRESETS[0].params.edgeContrast ||
    params.extraColors.length > 0 ||
    params.edgeFeather !== PDI_PRESETS[0].params.edgeFeather;

  const exportPreviewDims = useMemo(() => {
    if (exportConfig.mode === 'original' || !selectedItem.cropBounds) {
      return { width: selectedItem.width, height: selectedItem.height };
    }
    const marginFrac = Math.max(0, Math.min(0.35, exportConfig.marginPercent / 100));
    const { width: bw, height: bh } = selectedItem.cropBounds;
    if (exportConfig.mode === 'autocrop') {
      return {
        width: bw + Math.round(bw * marginFrac) * 2,
        height: bh + Math.round(bh * marginFrac) * 2,
      };
    }
    if (exportConfig.squareSizePx && exportConfig.squareSizePx >= 128) {
      return { width: exportConfig.squareSizePx, height: exportConfig.squareSizePx };
    }
    const maxSide = Math.max(bw, bh);
    const size = maxSide + Math.round(maxSide * marginFrac) * 2;
    return { width: size, height: size };
  }, [exportConfig, selectedItem.cropBounds, selectedItem.width, selectedItem.height]);

  const applyTargetCount = selectedCount > 1 ? selectedCount : totalItems;

  return (
    <motion.aside
      initial={{ opacity: 0, x: -12 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -12 }}
      transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
      aria-label={tabTitle}
      className="w-[308px] shrink-0 h-full bg-studio-surface border-r border-studio-border flex flex-col overflow-hidden z-20"
    >
      {/* Clear Readable Drawer Header */}
      <div className="h-11 px-4 border-b border-studio-border flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <TabIcon className="w-4 h-4 text-signal shrink-0" />
          <h2 className="text-sm font-semibold text-studio-ink tracking-tight whitespace-nowrap truncate">
            {tabTitle}
          </h2>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {activeTab === 'adjust' && hasCustomAdjustments && (
            <button
              type="button"
              onClick={() =>
                onUpdateParams(
                  {
                    ...PDI_PRESETS[0].params,
                    extraColors: [],
                  },
                  'major'
                )
              }
              title={tr('Restaurar padrão desta foto', 'Reset defaults for this photo')}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium text-studio-muted hover:text-studio-ink hover:bg-studio-elevated transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{tr('Resetar', 'Reset')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            title={tr('Fechar painel (Tab)', 'Close panel (Tab)')}
            aria-label={tr('Fechar painel', 'Close panel')}
            className="w-7 h-7 rounded-md flex items-center justify-center text-studio-muted hover:text-studio-ink hover:bg-studio-elevated transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* TAB 1: ADJUST */}
      {activeTab === 'adjust' && (
        <>
          <div className="flex-1 overflow-y-auto studio-scroll divide-y divide-studio-border">
            {/* Section 1: Quick Scene Presets (Top) */}
            <section className="px-4 py-3.5 space-y-2.5">
              <div className="flex items-center gap-2">
                <Wand2 className="w-4 h-4 text-viridian shrink-0" />
                <h3 className="text-[13px] font-semibold text-studio-ink">
                  {tr('Perfis prontos', 'Quick presets')}
                </h3>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {PDI_PRESETS.map((preset) => {
                  const isActive = activePresetId === preset.id;
                  const enPreset = PRESET_EN[preset.id];
                  const presetLabel = lang === 'en' && enPreset ? enPreset.label : preset.label;
                  const presetDesc =
                    lang === 'en' && enPreset ? enPreset.description : preset.description;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() =>
                        onUpdateParams(
                          {
                            ...preset.params,
                            extraColors: params.extraColors,
                          },
                          'major'
                        )
                      }
                      title={presetDesc}
                      className={`px-2 py-2 rounded-lg text-xs font-semibold text-center transition-colors border cursor-pointer whitespace-nowrap truncate ${
                        isActive
                          ? 'border-signal bg-signal/14 text-signal'
                          : 'border-studio-border bg-studio-elevated/60 hover:border-studio-border-strong text-studio-muted hover:text-studio-ink'
                      }`}
                    >
                      {presetLabel}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Section 2: Main Cutout Sliders (Refined compact spacing) */}
            <section className="px-4 py-3.5 space-y-3.5">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="pdi-tolerance"
                    className="inline-flex items-center gap-2 text-[13px] font-semibold text-studio-ink"
                  >
                    <SlidersHorizontal className="w-4 h-4 text-signal shrink-0" />
                    <span>{tr('Tolerância de fundo', 'Background tolerance')}</span>
                  </label>
                  <span className="font-mono tabular-nums text-[13px] text-signal font-semibold">
                    {Math.round(((params.tolerance - 5) / 60) * 100)}%
                  </span>
                </div>
                <input
                  id="pdi-tolerance"
                  type="range"
                  min={5}
                  max={65}
                  step={1}
                  value={params.tolerance}
                  onChange={(e) => patch('tolerance', Number(e.target.value))}
                  className="pdi-slider w-full"
                />
                <div className="flex justify-between text-[11px] text-studio-muted mt-1">
                  <span>{tr('Mais suave', 'Softer')}</span>
                  <span>{tr('Mais forte', 'Stronger')}</span>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="pdi-shadow"
                    className="inline-flex items-center gap-2 text-[13px] font-semibold text-studio-ink"
                  >
                    <SunDim className="w-4 h-4 text-[#F59E0B] shrink-0" />
                    <span>{tr('Remover sombras', 'Remove shadows')}</span>
                  </label>
                  <span className="font-mono tabular-nums text-[13px] text-studio-ink font-medium">
                    {params.shadowSuppression}%
                  </span>
                </div>
                <input
                  id="pdi-shadow"
                  type="range"
                  min={0}
                  max={100}
                  step={2}
                  value={params.shadowSuppression}
                  onChange={(e) => patch('shadowSuppression', Number(e.target.value))}
                  className="pdi-slider w-full"
                  style={
                    {
                      '--slider-thumb': '#f59e0b',
                      '--slider-thumb-hover': '#d97706',
                      '--slider-thumb-ring': '#ffffff',
                      '--slider-thumb-halo': 'rgba(245, 158, 11, 0.3)',
                    } as React.CSSProperties
                  }
                />
                <div className="flex justify-between text-[11px] text-studio-muted mt-1">
                  <span>{tr('Mais suave', 'Softer')}</span>
                  <span>{tr('Mais forte', 'Stronger')}</span>
                </div>
              </div>

              {/* Sub-pixel Morphological Contour Shift */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="pdi-edge-shift"
                    className="inline-flex items-center gap-2 text-[13px] font-semibold text-studio-ink"
                  >
                    <MoveHorizontal className="w-4 h-4 text-viridian shrink-0" />
                    <span>{tr('Ajuste de contorno', 'Contour shift')}</span>
                  </label>
                  <span className="font-mono tabular-nums text-[13px] text-studio-ink font-medium">
                    {(params.edgeShift ?? 0) > 0
                      ? `+${(params.edgeShift ?? 0).toFixed(1)}`
                      : (params.edgeShift ?? 0).toFixed(1)}{' '}
                    px
                  </span>
                </div>
                <input
                  id="pdi-edge-shift"
                  type="range"
                  min={-4}
                  max={4}
                  step={0.5}
                  value={params.edgeShift ?? 0}
                  onChange={(e) => patch('edgeShift', Number(e.target.value))}
                  className="pdi-slider w-full"
                  style={
                    {
                      '--slider-thumb': 'var(--studio-viridian)',
                      '--slider-thumb-hover': 'var(--studio-viridian)',
                      '--slider-thumb-halo': 'rgba(22, 179, 137, 0.26)',
                    } as React.CSSProperties
                  }
                />
                <div className="flex justify-between text-[11px] text-studio-muted mt-1">
                  <span>{tr('Contrair borda', 'Shrink edge')}</span>
                  <span>{tr('Expandir borda', 'Expand edge')}</span>
                </div>
              </div>
            </section>

            {/* Section 3: Eyedropper Extra Colors (Royal/Cobalt Blue Theme) */}
            <section
              ref={extraColorsSectionRef}
              className={`relative px-4 py-3.5 space-y-2.5 transition-colors duration-300 ${
                highlightColors || activeTool === 'eyedropper' ? 'bg-cobalt-soft' : ''
              }`}
            >
              {activeColorPulse && (
                <div
                  key={`section-pulse-${activeColorPulse.seq}`}
                  aria-hidden="true"
                  className="section-accent-pulse absolute inset-0 pointer-events-none"
                />
              )}

              <div className="relative flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Pipette className="w-4 h-4 text-cobalt-accent shrink-0" />
                  <h3 className="text-[13px] font-semibold text-studio-ink">
                    {tr('Apagar suportes ou cores extras', 'Remove props or extra colors')}
                  </h3>
                </div>
                {activeTool === 'eyedropper' && (
                  <span className="px-1.5 py-0.5 rounded bg-cobalt-soft border border-cobalt-border font-mono text-[10px] font-semibold text-cobalt-accent shrink-0">
                    {tr('Ativo', 'Active')}
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={onActivateEyedropper}
                className={`relative w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg text-[13px] font-semibold transition-colors border cursor-pointer ${
                  activeTool === 'eyedropper'
                    ? 'border-cobalt bg-cobalt hover:bg-cobalt-hover text-white shadow-xs'
                    : 'border-studio-border-strong bg-studio-elevated hover:border-cobalt-border hover:bg-cobalt-soft text-studio-ink'
                }`}
              >
                <Pipette className="w-4 h-4 shrink-0" />
                <span>
                  {activeTool === 'eyedropper'
                    ? tr('Clique numa cor da foto...', 'Click a color on the photo...')
                    : tr('Escolher cor na foto', 'Pick color on photo')}
                </span>
                {showShortcuts && activeTool !== 'eyedropper' && (
                  <ShortcutBadge keys="W" position="top-right" />
                )}
              </button>

              {params.extraColors.length === 0 && activeTool === 'eyedropper' && (
                <p className="relative text-xs text-studio-muted leading-relaxed">
                  {tr(
                    'Clique diretamente sobre a cor ou suporte na imagem. O controle de alcance aparecerá aqui logo abaixo.',
                    'Click directly on the color or prop in the image. Its range slider will appear right below.'
                  )}
                </p>
              )}

              {params.extraColors.length > 0 && (
                <div className="relative space-y-2 pt-1">
                  {params.extraColors.map((ec) => {
                    const isNewest = ec.id === lastPickedColorId;
                    const isPulsingThis = activeColorPulse?.colorId === ec.id;
                    const isAddedPulse = isPulsingThis && activeColorPulse.type === 'added';
                    const isDuplicatePulse = isPulsingThis && activeColorPulse.type === 'duplicate';
                    const rangePercent = Math.round(((ec.tolerance - 10) / 45) * 100);
                    const isLightSample = getHexRelativeLuminance(ec.hex) > 0.72;
                    const activeTrackFill = isLightSample
                      ? 'var(--swatch-light-active-track)'
                      : ec.hex;
                    return (
                      <motion.div
                        key={ec.id}
                        ref={(el) => {
                          if (el) swatchCardRefs.current.set(ec.id, el);
                          else swatchCardRefs.current.delete(ec.id);
                        }}
                        animate={
                          isDuplicatePulse
                            ? { x: [0, -4, 4, -3, 2, 0] }
                            : { x: 0 }
                        }
                        transition={
                          isDuplicatePulse
                            ? { duration: 0.42, ease: 'easeInOut' }
                            : { duration: 0.12 }
                        }
                        className={`relative p-2.5 rounded-lg bg-studio-elevated border min-w-0 transition-colors ${
                          isAddedPulse ? 'swatch-pop-in' : ''
                        } ${
                          isPulsingThis || (isNewest && highlightColors)
                            ? 'border-cobalt ring-1 ring-cobalt/25'
                            : 'border-studio-border'
                        }`}
                      >
                        {isPulsingThis && (
                          <div
                            key={`halo-${activeColorPulse.seq}`}
                            aria-hidden="true"
                            style={{ '--swatch-accent': 'var(--studio-cobalt)' } as React.CSSProperties}
                            className="swatch-halo-flash absolute inset-0 rounded-lg pointer-events-none"
                          />
                        )}

                        <div className="flex items-center justify-between gap-2 mb-1.5 min-w-0">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`w-4 h-4 rounded-sm shrink-0 ${
                                isLightSample
                                  ? 'border-[1.5px] border-slate-900/35 dark:border-white/40 shadow-[0_1px_3px_rgba(15,23,42,0.2)]'
                                  : 'border border-black/20 dark:border-white/25'
                              }`}
                              style={{ backgroundColor: ec.hex }}
                            />
                            <span className="text-xs font-mono font-medium tabular-nums text-studio-ink truncate">
                              {ec.hex}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              patch(
                                'extraColors',
                                params.extraColors.filter((c) => c.id !== ec.id)
                              )
                            }
                            aria-label={tr(
                              `Desfazer remoção da cor ${ec.hex}`,
                              `Undo removal of color ${ec.hex}`
                            )}
                            title={tr('Desfazer cor', 'Remove color')}
                            className="p-1 text-studio-muted hover:text-crimson transition-colors cursor-pointer shrink-0"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-studio-muted">{tr('Alcance', 'Range')}</span>
                            <span className="font-mono tabular-nums font-medium text-studio-ink">
                              {rangePercent}%
                            </span>
                          </div>
                          <input
                            ref={(el) => {
                              if (el) swatchSliderRefs.current.set(ec.id, el);
                              else swatchSliderRefs.current.delete(ec.id);
                            }}
                            type="range"
                            min={10}
                            max={55}
                            step={1}
                            value={ec.tolerance}
                            onChange={(e) =>
                              patch(
                                'extraColors',
                                params.extraColors.map((c) =>
                                  c.id === ec.id ? { ...c, tolerance: Number(e.target.value) } : c
                                )
                              )
                            }
                            className={`pdi-slider pdi-slider--swatch ${
                              isLightSample ? 'pdi-slider--swatch-light' : ''
                            } w-full block`}
                            style={
                              {
                                '--slider-thumb': ec.hex,
                                '--slider-thumb-hover': ec.hex,
                                '--slider-thumb-halo': isLightSample
                                  ? 'rgba(71, 85, 105, 0.22)'
                                  : `color-mix(in srgb, ${ec.hex} 34%, rgba(15, 23, 42, 0.14))`,
                                background: `linear-gradient(to right, ${activeTrackFill} 0%, ${activeTrackFill} ${rangePercent}%, var(--swatch-track-unfilled) ${rangePercent}%, var(--swatch-track-unfilled) 100%)`,
                              } as React.CSSProperties
                            }
                            aria-label={tr(`Alcance para cor ${ec.hex}`, `Range for color ${ec.hex}`)}
                          />
                        </div>
                      </motion.div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Section 4: Scene & Detection Options (Standalone box) */}
            <section className="px-4 py-3.5 space-y-1.5">
              <div className="flex items-center gap-2 pb-1">
                <Focus className="w-4 h-4 text-signal shrink-0" />
                <h3 className="text-[13px] font-semibold text-studio-ink">
                  {tr('Detecção e cena', 'Scene & detection')}
                </h3>
              </div>
              <div className="divide-y divide-studio-border/60">
                <ToggleRow
                  icon={Sun}
                  label={tr('Equalizar iluminação', 'Balance lighting')}
                  hint={tr('Compensa luz desigual no fundo', 'Compensates for uneven backdrop light')}
                  checked={params.flatFieldNormalization}
                  onChange={(v) => patch('flatFieldNormalization', v)}
                />
                <ToggleRow
                  icon={Focus}
                  label={tr('Preservar cantos nítidos', 'Preserve sharp corners')}
                  hint={tr('Alinha o recorte às bordas reais do objeto', 'Snaps mask to real object edges')}
                  checked={params.guidedFilterRefinement}
                  onChange={(v) => patch('guidedFilterRefinement', v)}
                />
                <ToggleRow
                  icon={BoxSelect}
                  label={tr('Só objeto principal', 'Main object only')}
                  hint={tr('Desative se houver mais de um objeto na foto', 'Turn off if there are multiple objects')}
                  checked={params.keepLargestComponent}
                  onChange={(v) => patch('keepLargestComponent', v)}
                />
              </div>
            </section>

            {/* Section 5: Acabamento de Bordas (Edge-finish sliders only) */}
            <section>
              <button
                type="button"
                onClick={() => setShowFineTuning((v) => !v)}
                aria-expanded={showFineTuning}
                className="w-full px-4 py-3.5 flex items-center justify-between text-[13px] font-semibold text-studio-ink hover:bg-studio-elevated/40 transition-colors cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-studio-muted" />
                  <span>{tr('Acabamento de bordas', 'Edge refinement')}</span>
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-studio-muted transition-transform duration-150 ${
                    showFineTuning ? 'rotate-180' : ''
                  }`}
                />
              </button>

              <AnimatePresence initial={false}>
                {showFineTuning && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.14 }}
                    className="px-4 pb-4 pt-3 space-y-3.5 border-t border-studio-border"
                  >
                    <div>
                      <div className="flex items-center justify-between text-[13px] mb-1.5">
                        <label
                          htmlFor="pdi-feather"
                          className="inline-flex items-center gap-1.5 font-medium text-studio-ink"
                        >
                          <Feather className="w-3.5 h-3.5 text-studio-muted" />
                          <span>{tr('Suavizar borda', 'Feather edge')}</span>
                        </label>
                        <span className="font-mono tabular-nums text-xs text-studio-muted">
                          {params.edgeFeather.toFixed(1)} px
                        </span>
                      </div>
                      <input
                        id="pdi-feather"
                        type="range"
                        min={0}
                        max={5}
                        step={0.5}
                        value={params.edgeFeather}
                        onChange={(e) => patch('edgeFeather', Number(e.target.value))}
                        className="pdi-slider w-full"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-[13px] mb-1.5">
                        <label
                          htmlFor="pdi-contrast"
                          className="inline-flex items-center gap-1.5 font-medium text-studio-ink"
                        >
                          <Contrast className="w-3.5 h-3.5 text-studio-muted" />
                          <span>{tr('Firmeza da borda', 'Edge firmness')}</span>
                        </label>
                        <span className="font-mono tabular-nums text-xs text-studio-muted">
                          {params.edgeContrast ?? 50}%
                        </span>
                      </div>
                      <input
                        id="pdi-contrast"
                        type="range"
                        min={0}
                        max={100}
                        step={2}
                        value={params.edgeContrast ?? 50}
                        onChange={(e) => patch('edgeContrast', Number(e.target.value))}
                        className="pdi-slider w-full"
                      />
                      <div className="flex justify-between text-[11px] text-studio-muted mt-1">
                        <span>{tr('Transição suave', 'Soft transition')}</span>
                        <span>{tr('Corte firme', 'Crisp edge')}</span>
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-[13px] mb-1.5">
                        <label
                          htmlFor="pdi-despill"
                          className="inline-flex items-center gap-1.5 font-medium text-studio-ink"
                        >
                          <Sparkles className="w-3.5 h-3.5 text-studio-muted" />
                          <span>{tr('Remover halo da borda', 'Remove edge halo')}</span>
                        </label>
                        <span className="font-mono tabular-nums text-xs text-studio-muted">
                          {params.despillStrength}%
                        </span>
                      </div>
                      <input
                        id="pdi-despill"
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        value={params.despillStrength}
                        onChange={(e) => patch('despillStrength', Number(e.target.value))}
                        className="pdi-slider w-full"
                      />
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </section>
          </div>

          {/* Sticky Batch Apply Footer */}
          {totalItems > 1 && (
            <div className="p-3.5 border-t border-studio-border bg-studio-canvas/50 space-y-2 shrink-0">
              {params.extraColors.length > 0 && (
                <label className="flex items-center gap-2 text-xs text-studio-muted cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={includeExtraInBatch}
                    onChange={(e) => setIncludeExtraInBatch(e.target.checked)}
                    className="accent-signal cursor-pointer"
                  />
                  <span>{tr('Incluir cores apagadas', 'Include erased colors')}</span>
                </label>
              )}
              <button
                type="button"
                onClick={() => onApplyToTargets(includeExtraInBatch)}
                disabled={isBatchBusy}
                className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg border border-studio-border-strong bg-studio-elevated hover:bg-studio-border text-studio-ink text-[13px] font-semibold transition-colors cursor-pointer disabled:opacity-45 whitespace-nowrap"
              >
                <CopyCheck className="w-4 h-4 text-signal" />
                <span>
                  {selectedCount > 1
                    ? tr(`Aplicar às ${applyTargetCount} selecionadas`, `Apply to ${applyTargetCount} selected`)
                    : tr(`Aplicar às ${applyTargetCount} fotos`, `Apply to all ${applyTargetCount} photos`)}
                </span>
              </button>
            </div>
          )}
        </>
      )}

      {/* TAB 2: FULL-FEATURED EXPORT & FRAMING */}
      {activeTab === 'export' && (() => {
        const exportResolution = resolveExportItems(items, selectedItem.id, selectedIds, {
          selectionMode: exportConfig.selectionMode,
          rangeExpression: exportConfig.rangeExpression,
        });
        const readyExportCount = exportResolution.targets.filter(
          (it) => it.status === 'done' && it.resultUrl
        ).length;
        const activeIndex = Math.max(1, items.findIndex((it) => it.id === selectedItem.id) + 1);
        const resolvedBgHex = resolveExportBackgroundHex(exportConfig);
        const supportsAlpha = exportConfig.format === 'png' || exportConfig.format === 'webp';
        const activeExt = getExportFileExtension(exportConfig.format).toUpperCase();

        return (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="flex-1 min-h-0 overflow-y-auto studio-scroll divide-y divide-studio-border">
              {/* 1. Export Format */}
              <section className="p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    {exportConfig.format === 'pdf' ? (
                      <FileText className="w-4 h-4 text-signal shrink-0" />
                    ) : (
                      <FileImage className="w-4 h-4 text-signal shrink-0" />
                    )}
                    <h3 className="text-[13px] font-semibold text-studio-ink">
                      {tr('Formato', 'Format')}
                    </h3>
                  </div>
                  <span className="font-mono text-[11px] text-studio-muted uppercase">
                    {exportConfig.format === 'pdf' ? tr('Catálogo', 'Catalog') : activeExt}
                  </span>
                </div>

                <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-studio-elevated border border-studio-border">
                  {(
                    [
                      { id: 'png', label: 'PNG' },
                      { id: 'jpeg', label: 'JPEG' },
                      { id: 'webp', label: 'WebP' },
                      { id: 'pdf', label: 'PDF' },
                    ] as { id: ExportFormat; label: string }[]
                  ).map((fmt) => (
                    <button
                      key={fmt.id}
                      type="button"
                      onClick={() => onUpdateExportConfig({ ...exportConfig, format: fmt.id })}
                      className={`py-1.5 px-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                        exportConfig.format === fmt.id
                          ? 'bg-studio-surface text-studio-ink shadow-xs'
                          : 'text-studio-muted hover:text-studio-ink'
                      }`}
                    >
                      {fmt.label}
                    </button>
                  ))}
                </div>

                {exportConfig.format !== 'png' && (
                  <div>
                    <div className="flex items-center justify-between text-xs mb-1">
                      <label htmlFor="drawer-export-quality" className="text-studio-muted">
                        {tr('Qualidade', 'Quality')}
                      </label>
                      <span className="font-mono tabular-nums text-studio-ink font-semibold">
                        {exportConfig.quality}%
                      </span>
                    </div>
                    <input
                      id="drawer-export-quality"
                      type="range"
                      min={65}
                      max={100}
                      step={1}
                      value={exportConfig.quality}
                      onChange={(e) =>
                        onUpdateExportConfig({
                          ...exportConfig,
                          quality: Number(e.target.value),
                        })
                      }
                      className="pdi-slider w-full"
                    />
                  </div>
                )}
              </section>

              {/* 2. Background Fill */}
              <section className="p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Palette className="w-4 h-4 text-signal shrink-0" />
                    <h3 className="text-[13px] font-semibold text-studio-ink">
                      {tr('Fundo da saída', 'Output background')}
                    </h3>
                  </div>
                  <span className="font-mono text-[11px] text-studio-muted">
                    {resolvedBgHex ?? 'Alpha'}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { id: 'transparent', label: tr('Transparente', 'Transparent') },
                      { id: 'white', label: tr('Branco', 'White') },
                      { id: 'black', label: tr('Preto', 'Black') },
                      { id: 'custom', label: tr('Cor livre', 'Custom') },
                    ] as { id: ExportBackgroundMode; label: string }[]
                  ).map((bg) => {
                    const active = exportConfig.backgroundMode === bg.id;
                    return (
                      <button
                        key={bg.id}
                        type="button"
                        onClick={() =>
                          onUpdateExportConfig({ ...exportConfig, backgroundMode: bg.id })
                        }
                        aria-pressed={active}
                        className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                          active
                            ? 'border-signal bg-signal/12 text-studio-ink'
                            : 'border-studio-border bg-studio-elevated/60 text-studio-muted hover:text-studio-ink'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`w-4 h-4 rounded-[3px] border border-black/25 dark:border-white/25 shrink-0 ${
                            bg.id === 'transparent'
                              ? 'checkerboard-swatch'
                              : bg.id === 'white'
                                ? 'bg-white'
                                : bg.id === 'black'
                                  ? 'bg-black'
                                  : ''
                          }`}
                          style={
                            bg.id === 'custom'
                              ? { backgroundColor: exportConfig.customBackgroundColor }
                              : undefined
                          }
                        />
                        <span className="truncate">{bg.label}</span>
                      </button>
                    );
                  })}
                </div>

                {!supportsAlpha && exportConfig.backgroundMode === 'transparent' && (
                  <p className="text-[11px] text-ochre leading-snug">
                    {tr(
                      `${exportConfig.format.toUpperCase()} usa fundo sólido — transparência será preenchida em branco.`,
                      `${exportConfig.format.toUpperCase()} uses solid fill — transparency will default to white.`
                    )}
                  </p>
                )}

                {exportConfig.backgroundMode === 'custom' && (
                  <ColorWheelPicker
                    compact
                    value={exportConfig.customBackgroundColor}
                    onChange={(hex) =>
                      onUpdateExportConfig({ ...exportConfig, customBackgroundColor: hex })
                    }
                  />
                )}
              </section>

              {/* 3. Image Selection / Range */}
              <section className="p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Layers className="w-4 h-4 text-signal shrink-0" />
                    <h3 className="text-[13px] font-semibold text-studio-ink">
                      {tr('Quais imagens', 'Which images')}
                    </h3>
                  </div>
                  <span className="font-mono text-[11px] font-semibold text-signal tabular-nums">
                    {readyExportCount}/{totalItems}
                  </span>
                </div>

                {(() => {
                  const selectionOptions: { id: ExportSelectionMode; label: string }[] = [
                    { id: 'all', label: `${tr('Todas', 'All')} (${totalItems})` },
                    { id: 'current', label: `${tr('Atual', 'Current')} (#${activeIndex})` },
                    ...(selectedCount > 1
                      ? [
                          {
                            id: 'selected' as ExportSelectionMode,
                            label: `${tr('Seleção', 'Selected')} (${selectedCount})`,
                          },
                        ]
                      : []),
                    { id: 'range', label: tr('Intervalo', 'Range') },
                  ];
                  return (
                    <div
                      className={`grid gap-1.5 ${
                        selectionOptions.length === 4 ? 'grid-cols-2' : 'grid-cols-3'
                      }`}
                    >
                      {selectionOptions.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            onUpdateExportConfig({
                              ...exportConfig,
                              selectionMode: opt.id,
                              rangeExpression:
                                opt.id === 'range' && !exportConfig.rangeExpression
                                  ? `1-${totalItems}`
                                  : exportConfig.rangeExpression,
                            })
                          }
                          className={`py-1.5 px-1.5 rounded-lg border text-xs font-semibold transition-colors truncate cursor-pointer ${
                            exportConfig.selectionMode === opt.id
                              ? 'border-signal bg-signal/12 text-studio-ink'
                              : 'border-studio-border bg-studio-elevated/60 text-studio-muted hover:text-studio-ink'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  );
                })()}

                {exportConfig.selectionMode === 'range' && (
                  <div className="space-y-1.5">
                    <input
                      type="text"
                      value={exportConfig.rangeExpression}
                      onChange={(e) =>
                        onUpdateExportConfig({
                          ...exportConfig,
                          rangeExpression: e.target.value,
                        })
                      }
                      placeholder={tr(
                        `Ex: 1-${Math.min(totalItems, 3)} ou 2-4, 6`,
                        `e.g. 1-${Math.min(totalItems, 3)} or 2-4, 6`
                      )}
                      aria-label={tr('Intervalo de imagens para exportar', 'Image range to export')}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-studio-elevated border border-studio-border-strong font-mono text-xs text-studio-ink placeholder:text-studio-subtle focus:outline-none focus:border-signal"
                    />
                    {exportResolution.invalidTokens.length > 0 ? (
                      <p className="text-[11px] text-crimson flex items-center gap-1">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {tr(`Inválido (1–${totalItems}):`, `Invalid (1–${totalItems}):`)}{' '}
                          {exportResolution.invalidTokens.join(', ')}
                        </span>
                      </p>
                    ) : (
                      <p className="text-[11px] text-studio-muted">
                        {tr('Use vírgulas e hífens:', 'Use commas and hyphens:')}{' '}
                        <span className="font-mono text-studio-ink">1-5</span> {tr('ou', 'or')}{' '}
                        <span className="font-mono text-studio-ink">2-4, 6-7, 10</span>.
                      </p>
                    )}
                  </div>
                )}
              </section>

              {/* 4. Framing, Dimension & Spacing */}
              <section className="p-4 space-y-3">
                <div className="flex items-center gap-2">
                  <Maximize2 className="w-4 h-4 text-signal shrink-0" />
                  <h3 className="text-[13px] font-semibold text-studio-ink">
                    {tr('Enquadramento', 'Framing')}
                  </h3>
                </div>

                <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-studio-elevated border border-studio-border">
                  {(
                    [
                      { id: 'original', label: tr('Original', 'Original') },
                      { id: 'autocrop', label: tr('Sem sobras', 'Trimmed') },
                      { id: 'square1x1', label: '1:1' },
                    ] as { id: ExportFramingMode; label: string }[]
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => onUpdateExportConfig({ ...exportConfig, mode: mode.id })}
                      className={`py-1.5 px-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        exportConfig.mode === mode.id
                          ? 'bg-studio-surface text-studio-ink shadow-xs'
                          : 'text-studio-muted hover:text-studio-ink'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>

                {exportConfig.mode === 'square1x1' && (
                  <div className="space-y-3">
                    <div>
                      <div className="flex items-center justify-between text-xs mb-1.5">
                        <span className="font-medium text-studio-ink">
                          {tr('Dimensão quadrada', 'Square dimension')}
                        </span>
                        <span className="font-mono tabular-nums text-[11px] text-studio-muted">
                          {exportConfig.squareSizePx > 0
                            ? `${exportConfig.squareSizePx} px`
                            : tr('Automática', 'Auto')}
                        </span>
                      </div>
                      <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-studio-elevated border border-studio-border">
                        {[
                          { px: 0, label: 'Auto' },
                          { px: 1000, label: '1000' },
                          { px: 1500, label: '1500' },
                          { px: 2000, label: '2000' },
                        ].map((preset) => (
                          <button
                            key={preset.px}
                            type="button"
                            onClick={() =>
                              onUpdateExportConfig({
                                ...exportConfig,
                                squareSizePx: preset.px,
                              })
                            }
                            className={`py-1 px-1 text-[11px] font-semibold font-mono rounded-md transition-colors cursor-pointer ${
                              (exportConfig.squareSizePx ?? 0) === preset.px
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
                        <label htmlFor="export-margin" className="font-medium text-studio-ink">
                          {tr('Espaçamento interno', 'Inner spacing')}
                        </label>
                        <span className="font-mono tabular-nums text-studio-ink">
                          {exportConfig.marginPercent}%
                        </span>
                      </div>
                      <input
                        id="export-margin"
                        type="range"
                        min={0}
                        max={25}
                        step={1}
                        value={exportConfig.marginPercent}
                        onChange={(e) =>
                          onUpdateExportConfig({
                            ...exportConfig,
                            marginPercent: Number(e.target.value),
                          })
                        }
                        className="pdi-slider w-full"
                      />
                      <div className="flex justify-between text-[11px] text-studio-muted mt-1">
                        <span>{tr('Objeto maior', 'Larger object')}</span>
                        <span>{tr('Mais margem', 'More margin')}</span>
                      </div>
                    </div>
                  </div>
                )}

                {exportConfig.mode === 'autocrop' && (
                  <div>
                    <div className="flex items-center justify-between text-xs mb-1">
                      <label htmlFor="export-margin" className="font-medium text-studio-ink">
                        {tr('Borda extra ao redor', 'Extra padding around object')}
                      </label>
                      <span className="font-mono tabular-nums text-studio-ink">
                        {exportConfig.marginPercent}%
                      </span>
                    </div>
                    <input
                      id="export-margin"
                      type="range"
                      min={0}
                      max={25}
                      step={1}
                      value={exportConfig.marginPercent}
                      onChange={(e) =>
                        onUpdateExportConfig({
                          ...exportConfig,
                          marginPercent: Number(e.target.value),
                        })
                      }
                      className="pdi-slider w-full"
                    />
                    <div className="flex justify-between text-[11px] text-studio-muted mt-1">
                      <span>{tr('Rente ao objeto', 'Tight to object')}</span>
                      <span>{tr('Mais espaço', 'More space')}</span>
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between pt-1 text-xs">
                  <span className="text-studio-muted">
                    {tr('Dimensão final (foto atual)', 'Final size (current photo)')}
                  </span>
                  <span className="font-mono tabular-nums text-signal font-semibold">
                    {exportPreviewDims.width} × {exportPreviewDims.height} px
                  </span>
                </div>
              </section>

              {/* 5. Save as Default Checkbox */}
              <section className="p-4">
                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={saveExportDefault}
                    onChange={(e) => onToggleSaveExportDefault(e.target.checked)}
                    className="mt-0.5 accent-signal w-4 h-4 cursor-pointer shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-studio-ink flex items-center gap-1.5">
                      <BookmarkCheck className="w-3.5 h-3.5 text-signal shrink-0" />
                      <span>
                        {tr('Salvar como padrão para exportar', 'Save as export default')}
                      </span>
                    </div>
                    <p className="text-[11px] text-studio-muted mt-0.5 leading-snug">
                      {saveExportDefault
                        ? tr(
                            'Suas preferências de exportação ficam salvas automaticamente.',
                            'Your export preferences are saved automatically.'
                          )
                        : tr(
                            'Marque para reutilizar este formato e fundo nos próximos acessos.',
                            'Check to reuse this format and background next time.'
                          )}
                    </p>
                  </div>
                </label>
              </section>
            </div>

            {/* Sticky Export Action Footer */}
            <div className="p-3.5 border-t border-studio-border space-y-2 bg-studio-canvas/60 shrink-0">
              <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
                <span
                  className={
                    quota.remaining === 0
                      ? 'text-crimson font-semibold'
                      : quota.remaining <= 3
                        ? 'text-ochre font-medium'
                        : 'text-studio-muted'
                  }
                >
                  {tr(
                    `Restam ${quota.remaining}/${quota.limit} downloads hoje`,
                    `${quota.remaining}/${quota.limit} downloads left today`
                  )}
                </span>
                {quota.canWatchMoreAds && quota.remaining < 5 && (
                  <button
                    type="button"
                    onClick={onWatchAd}
                    className="font-semibold text-signal hover:underline cursor-pointer whitespace-nowrap"
                  >
                    {tr('Ganhar +15', 'Get +15')}
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={onOpenExportConfirm}
                disabled={readyExportCount === 0 || isBatchBusy || isZipping}
                className="relative w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg bg-signal-cta hover:bg-signal-cta-hover text-white text-[13px] font-semibold transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
              >
                {isZipping ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
                <span>
                  {isZipping
                    ? tr('Exportando...', 'Exporting...')
                    : tr(
                        `Revisar e exportar (${readyExportCount})`,
                        `Review & export (${readyExportCount})`
                      )}
                </span>
                {showShortcuts && !isZipping && (
                  <ShortcutBadge keys="Ctrl+S" position="top-right" />
                )}
              </button>

              <button
                type="button"
                onClick={() => onDownloadSingle(selectedItem)}
                disabled={selectedItem.status !== 'done' || isZipping}
                className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-studio-border-strong bg-studio-elevated hover:bg-studio-border text-studio-ink text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>
                  {tr(`Baixar só esta foto (${activeExt})`, `Download this photo only (${activeExt})`)}
                </span>
              </button>
            </div>
          </div>
        );
      })()}
    </motion.aside>
  );
}
