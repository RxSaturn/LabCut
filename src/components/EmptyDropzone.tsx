import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowDown, HelpCircle, ImagePlus, Layers, Moon, Sun, Upload } from 'lucide-react';
import { SAMPLE_ASSETS, type SampleAsset } from '../pdi/types';
import { useI18n } from '../i18n';
import { LanguageSwitch } from './LanguageSwitch';
import { PWAInstallButton } from './PWAInstallButton';
import { Footer } from './Footer';

interface EmptyDropzoneProps {
  onFilesAdded: (files: File[]) => void;
  onLoadAllSamples: () => void;
  onLoadSingleSample: (sample: SampleAsset) => void;
  isLoadingSamples: boolean;
  isDark: boolean;
  onToggleTheme: () => void;
  onOpenHelp: () => void;
  onOpenDonation: () => void;
}


export function EmptyDropzone({
  onFilesAdded,
  onLoadAllSamples,
  onLoadSingleSample,
  isLoadingSamples,
  isDark,
  onToggleTheme,
  onOpenHelp,
  onOpenDonation,
}: EmptyDropzoneProps) {
  const { lang, tr } = useI18n();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const samplesSectionRef = useRef<HTMLElement | null>(null);
  const dragWatchdogRef = useRef<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [showScrollCue, setShowScrollCue] = useState(false);

  const clearDrag = useCallback(() => {
    if (dragWatchdogRef.current) {
      window.clearTimeout(dragWatchdogRef.current);
      dragWatchdogRef.current = null;
    }
    setIsDragging(false);
  }, []);

  useEffect(() => {
    if (!isDragging) return;
    window.addEventListener('dragend', clearDrag);
    window.addEventListener('drop', clearDrag);
    window.addEventListener('blur', clearDrag);
    window.addEventListener('pointermove', clearDrag);
    return () => {
      window.removeEventListener('dragend', clearDrag);
      window.removeEventListener('drop', clearDrag);
      window.removeEventListener('blur', clearDrag);
      window.removeEventListener('pointermove', clearDrag);
    };
  }, [isDragging, clearDrag]);

  useEffect(() => {
    return () => {
      if (dragWatchdogRef.current) window.clearTimeout(dragWatchdogRef.current);
    };
  }, []);

  // Track inner scroll container (and window fallback) to fade out the scroll cue cleanly
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const evaluateScrollCue = () => {
      const scrollTop = Math.max(el.scrollTop, window.scrollY);
      const hasOverflow = el.scrollHeight - el.clientHeight > 44;
      const distanceFromBottom = el.scrollHeight - el.clientHeight - el.scrollTop;
      setShowScrollCue(hasOverflow && scrollTop <= 40 && distanceFromBottom > 32);
    };

    evaluateScrollCue();
    const rafId = requestAnimationFrame(evaluateScrollCue);

    el.addEventListener('scroll', evaluateScrollCue, { passive: true });
    window.addEventListener('scroll', evaluateScrollCue, { passive: true });
    window.addEventListener('resize', evaluateScrollCue);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(evaluateScrollCue);
      observer.observe(el);
      if (el.firstElementChild) observer.observe(el.firstElementChild);
    }

    return () => {
      cancelAnimationFrame(rafId);
      el.removeEventListener('scroll', evaluateScrollCue);
      window.removeEventListener('scroll', evaluateScrollCue);
      window.removeEventListener('resize', evaluateScrollCue);
      observer?.disconnect();
    };
  }, []);

  const handleScrollToSamples = () => {
    samplesSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDragging) setIsDragging(true);
    if (dragWatchdogRef.current) window.clearTimeout(dragWatchdogRef.current);
    dragWatchdogRef.current = window.setTimeout(() => {
      setIsDragging(false);
      dragWatchdogRef.current = null;
    }, 220);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!e.relatedTarget || !e.currentTarget.contains(e.relatedTarget as Node)) {
      clearDrag();
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    clearDrag();
    const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith('image/'));
    if (files.length > 0) onFilesAdded(files);
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []).filter((f) => f.type.startsWith('image/'));
    if (files.length > 0) onFilesAdded(files);
    e.target.value = '';
  };

  return (
    <div
      ref={scrollContainerRef}
      className="relative flex-1 h-full overflow-y-auto studio-scroll bg-studio-canvas"
    >
      <div className="w-full max-w-[1140px] mx-auto px-6 pt-8 pb-24 lg:pt-12 flex flex-col gap-10">
        {/* Minimal Studio Masthead */}
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-studio-surface border border-studio-border flex items-center justify-center shrink-0">
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" aria-hidden="true">
                <rect
                  x="3"
                  y="3"
                  width="12"
                  height="12"
                  rx="2.5"
                  className="stroke-studio-ink"
                  strokeWidth="1.8"
                />
                <rect
                  x="9"
                  y="9"
                  width="12"
                  height="12"
                  rx="2.5"
                  className="fill-signal/20 stroke-signal"
                  strokeWidth="1.8"
                />
                <circle cx="15" cy="15" r="2" className="fill-signal" />
              </svg>
            </div>
            <span className="font-display text-base font-bold tracking-tight text-studio-ink">
              LabCut
            </span>
          </div>

          <div className="flex items-center gap-2">
            <PWAInstallButton variant="horizontal" />
            <LanguageSwitch variant="horizontal" />
            <button
              type="button"
              onClick={onOpenHelp}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-studio-border bg-studio-surface text-studio-muted hover:text-studio-ink hover:border-studio-border-strong transition-colors cursor-pointer whitespace-nowrap"
            >
              <HelpCircle className="w-3.5 h-3.5" />
              <span>{tr('Como usar', 'How to use')}</span>
            </button>
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={
                isDark
                  ? tr('Mudar para modo claro', 'Switch to light mode')
                  : tr('Mudar para modo escuro', 'Switch to dark mode')
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-studio-border bg-studio-surface text-studio-muted hover:text-studio-ink hover:border-studio-border-strong transition-colors cursor-pointer whitespace-nowrap"
            >
              {isDark ? (
                <Sun className="w-3.5 h-3.5 text-ochre" />
              ) : (
                <Moon className="w-3.5 h-3.5" />
              )}
              <span>{isDark ? tr('Claro', 'Light') : tr('Escuro', 'Dark')}</span>
            </button>
          </div>
        </div>

        {/* Asymmetric Swiss Studio Grid: Copy + Interactive Drop Canvas */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-5 flex flex-col justify-between gap-6 py-2">
            <div>
              <h1 className="text-3xl sm:text-[38px] font-semibold tracking-tight text-studio-ink leading-[1.12]">
                {tr(
                  'Estúdio de recorte em lote para fotos de produto',
                  'Batch cutout studio for product photography'
                )}
              </h1>
              <p className="mt-4 text-sm sm:text-[15px] text-studio-muted leading-relaxed">
                {tr(
                  'Remova o fundo de várias fotos de uma só vez diretamente no navegador. Compare em tela cheia, faça retoques precisos e baixe em PNG, JPEG, WebP ou PDF.',
                  'Remove backgrounds from multiple photos at once right in your browser. Compare full-screen, retouch details with precision, and download as PNG, JPEG, WebP, or PDF.'
                )}
              </p>
            </div>

            <div className="grid grid-cols-3 gap-4 pt-6 border-t border-studio-border text-left">
              <div>
                <p className="font-mono text-xs font-semibold text-signal">01</p>
                <p className="text-xs font-semibold text-studio-ink mt-1">
                  {tr('Arraste o lote', 'Drop your batch')}
                </p>
                <p className="text-[11px] text-studio-muted mt-0.5 leading-relaxed">
                  {tr(
                    'Recorte automático assim que as fotos entram.',
                    'Automatic cutout as soon as photos are added.'
                  )}
                </p>
              </div>
              <div>
                <p className="font-mono text-xs font-semibold text-ochre">02</p>
                <p className="text-xs font-semibold text-studio-ink mt-1">
                  {tr('Retoque fino', 'Fine retouch')}
                </p>
                <p className="text-[11px] text-studio-muted mt-0.5 leading-relaxed">
                  {tr(
                    'Conta-gotas e pincéis não-destrutivos à mão.',
                    'Eyedropper and non-destructive brushes on hand.'
                  )}
                </p>
              </div>
              <div>
                <p className="font-mono text-xs font-semibold text-viridian">03</p>
                <p className="text-xs font-semibold text-studio-ink mt-1">
                  {tr('PNG ou ZIP', 'PNG or ZIP')}
                </p>
                <p className="text-[11px] text-studio-muted mt-0.5 leading-relaxed">
                  {tr(
                    'Original, sem sobras ou catálogo 1:1.',
                    'Original, trimmed, or 1:1 catalog framing.'
                  )}
                </p>
              </div>
            </div>
          </div>

          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className={`lg:col-span-7 rounded-xl border-2 border-dashed transition-colors p-8 sm:p-10 flex flex-col items-center justify-center text-center ${
              isDragging
                ? 'border-signal bg-signal/10'
                : 'border-studio-border-strong bg-studio-surface hover:border-signal/60'
            }`}
          >
            <input
              ref={inputRef}
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp"
              onChange={handleInputChange}
              className="hidden"
            />

            <div
              className={`w-12 h-12 rounded-xl flex items-center justify-center mb-4 transition-transform ${
                isDragging
                  ? 'scale-105 bg-signal text-white'
                  : 'bg-studio-elevated text-signal border border-studio-border'
              }`}
            >
              <Upload className="w-5 h-5" />
            </div>

            <h2 className="text-lg font-semibold text-studio-ink">
              {isDragging
                ? tr('Solte as fotos para recortar', 'Drop photos to cut out')
                : tr(
                    'Arraste suas fotos ou selecione do computador',
                    'Drag your photos here or choose from your computer'
                  )}
            </h2>
            <p className="mt-1.5 text-xs sm:text-sm text-studio-muted max-w-md">
              {tr(
                'JPG, PNG e WebP processados localmente no seu dispositivo, sem enviar nada para servidores.',
                'JPG, PNG, and WebP processed locally on your device — nothing is uploaded to servers.'
              )}
            </p>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-signal-cta hover:bg-signal-cta-hover text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal"
              >
                <ImagePlus className="w-4 h-4" />
                <span>{tr('Escolher fotos', 'Choose photos')}</span>
              </button>

              <button
                type="button"
                onClick={onLoadAllSamples}
                disabled={isLoadingSamples}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg border border-studio-border-strong bg-studio-elevated hover:bg-studio-border text-studio-ink text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-55"
              >
                <Layers className="w-4 h-4 text-signal" />
                <span>
                  {isLoadingSamples
                    ? tr('Carregando...', 'Loading...')
                    : tr(
                        `Abrir ${SAMPLE_ASSETS.length} fotos de amostra`,
                        `Open ${SAMPLE_ASSETS.length} sample photos`
                      )}
                </span>
              </button>
            </div>
          </motion.div>
        </div>

        {/* Sample Gallery Strip */}
        <section ref={samplesSectionRef} className="pt-2">
          <div className="flex items-baseline justify-between gap-4 mb-4">
            <h3 className="text-sm font-semibold text-studio-ink">
              {tr(
                'Ou teste diretamente com fotos abertas do Openverse (CC0)',
                'Or test directly with open-licensed Openverse (CC0) photos'
              )}
            </h3>
            <span className="text-xs text-studio-muted hidden sm:inline">
              {tr(
                'Cenários variados para calibrar recortes · Domínio público CC0',
                'Diverse scenarios for cutout validation · Public domain CC0'
              )}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            {SAMPLE_ASSETS.map((sample, idx) => (
              <button
                key={sample.id}
                type="button"
                onClick={() => onLoadSingleSample(sample)}
                disabled={isLoadingSamples}
                className="group text-left rounded-lg overflow-hidden border border-studio-border bg-studio-surface hover:border-signal/70 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-signal"
              >
                <div className="aspect-[4/3] w-full overflow-hidden bg-studio-elevated">
                  <img
                    src={sample.url}
                    alt={`${lang === 'en' ? sample.titleEn : sample.title} — ${sample.credit}`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                  />
                </div>
                <div className="p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-studio-ink truncate">
                      {lang === 'en' ? sample.titleEn : sample.title}
                    </p>
                    <span className="font-mono text-[10px] text-studio-subtle shrink-0">
                      0{idx + 1} · {sample.license.split(' ')[0]}
                    </span>
                  </div>
                  <p className="text-xs text-studio-muted mt-0.5 line-clamp-1">
                    {lang === 'en' ? sample.subtitleEn : sample.subtitle}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </section>
      </div>

      {/* Subtle Scroll Cue Scrim + Indicator above fixed Footer (fades out after scrolling > 40px) */}
      <div
        aria-hidden={!showScrollCue}
        className={`pointer-events-none fixed bottom-[44px] inset-x-0 z-30 h-16 bg-gradient-to-t from-studio-canvas via-studio-canvas/85 to-transparent flex items-end justify-center pb-2.5 transition-opacity duration-300 ${
          showScrollCue ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <button
          type="button"
          tabIndex={showScrollCue ? 0 : -1}
          onClick={handleScrollToSamples}
          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-studio-border-strong bg-studio-surface/92 backdrop-blur-sm shadow-sm text-[11px] font-medium text-studio-muted hover:text-studio-ink hover:border-signal/60 transition-colors cursor-pointer ${
            showScrollCue ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          <span>{tr('Role para ver exemplos', 'Scroll to see examples')}</span>
          <ArrowDown className="w-3 h-3 text-signal animate-bounce" aria-hidden="true" />
        </button>
      </div>

      <Footer onOpenDonation={onOpenDonation} />
    </div>
  );
}
