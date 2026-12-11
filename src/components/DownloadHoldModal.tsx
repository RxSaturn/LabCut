import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertCircle, CheckCircle2, Download, Loader2, PlayCircle, X } from 'lucide-react';
import { MONETIZATION_CONFIG } from '../config/monetization';
import { useDownloadQuota } from '../hooks/useDownloadQuota';
import { useModalFocusTrap } from '../hooks/useModalFocusTrap';
import { useI18n } from '../i18n';
import { DonationPanel } from './DonationPanel';

export interface PreparedDownloadPayload {
  blob: Blob;
  filename: string;
  itemCount: number;
  subtitle: string;
}

export type DownloadHoldSession =
  | {
      kind: 'quota-exceeded';
      requestedCount: number;
      remaining: number;
      limit: number;
      seq: number;
    }
  | {
      kind: 'download';
      itemCount: number;
      subtitle: string;
      status: 'preparing' | 'ready-to-trigger' | 'completed' | 'error';
      errorMessage?: string;
      seq: number;
    };

interface DownloadHoldModalProps {
  session: DownloadHoldSession | null;
  preparedPayload: PreparedDownloadPayload | null;
  onTriggerBrowserDownload: (payload: PreparedDownloadPayload) => void;
  onClose: () => void;
  onWatchAd: () => void;
  onRetryAfterReward?: () => void;
}

const LOG_K = 18;
const HOLD_MS = MONETIZATION_CONFIG.DOWNLOAD_HOLD_MS;

/**
 * Normalized logarithmic progress curve P(t) = min(100, 100 * ln(1 + k * (t / T)) / ln(1 + k)).
 * Launches quickly early (~56% at 1.5s, ~78% at 3.0s, ~91% at 4.5s) and eases organically to 100% at T.
 */
export function computeLogarithmicProgress(
  elapsedMs: number,
  durationMs: number = HOLD_MS,
  k: number = LOG_K
): number {
  if (durationMs <= 0 || elapsedMs >= durationMs) return 100;
  if (elapsedMs <= 0) return 0;
  const ratio = elapsedMs / durationMs;
  const raw = (100 * Math.log(1 + k * ratio)) / Math.log(1 + k);
  return Math.min(100, Math.max(0, raw));
}

/**
 * Unified Download Hold (+6s Logarithmic Progress) + Embedded PIX Donation + Quota Limit Modal.
 * Never auto-closes at 100% so users scanning the PIX QR code or typing a donation amount are never interrupted.
 */
export function DownloadHoldModal({
  session,
  preparedPayload,
  onTriggerBrowserDownload,
  onClose,
  onWatchAd,
  onRetryAfterReward,
}: DownloadHoldModalProps) {
  const { tr } = useI18n();
  const quota = useDownloadQuota();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useModalFocusTrap(Boolean(session), dialogRef, '[data-studio-viewport]');

  const [progress, setProgress] = useState(0);
  const [hasTriggeredDownload, setHasTriggeredDownload] = useState(false);
  const [closeBlockedHint, setCloseBlockedHint] = useState(false);

  const triggeredSeqRef = useRef<number | null>(null);
  const preparedPayloadRef = useRef<PreparedDownloadPayload | null>(preparedPayload);
  preparedPayloadRef.current = preparedPayload;
  const triggerCallbackRef = useRef(onTriggerBrowserDownload);
  triggerCallbackRef.current = onTriggerBrowserDownload;

  const isDownloadMode = session?.kind === 'download';
  const sessionSeq = session?.seq ?? 0;
  const sessionStatus = isDownloadMode ? session.status : null;
  const isError = sessionStatus === 'error';

  const isLocked =
    isDownloadMode &&
    !isError &&
    !hasTriggeredDownload;

  // Reset progress ONLY when a brand-new download sessionSeq begins or modal closes
  useEffect(() => {
    if (!isDownloadMode) {
      setProgress(0);
      setHasTriggeredDownload(false);
      setCloseBlockedHint(false);
      return;
    }

    setProgress(0);
    setHasTriggeredDownload(false);
    setCloseBlockedHint(false);
    triggeredSeqRef.current = null;
  }, [isDownloadMode, sessionSeq]);

  // 60fps requestAnimationFrame logarithmic hold loop (+6s controlled release)
  // Keyed ONLY on [isDownloadMode, sessionSeq, isError] so status updates ('preparing' -> 'ready-to-trigger' -> 'completed')
  // NEVER restart the timer or reset the completed green bar.
  useEffect(() => {
    if (!isDownloadMode || isError) return;

    // Already completed for this sessionSeq: pin permanently at 100%
    if (triggeredSeqRef.current === sessionSeq) {
      setProgress(100);
      setHasTriggeredDownload(true);
      return;
    }

    let rafId: number | null = null;
    const startTime = performance.now();
    let payloadReadyAt: number | null = preparedPayloadRef.current ? startTime : null;
    let maxPct = 0;

    const tick = (now: number) => {
      const payload = preparedPayloadRef.current;
      if (payload && payloadReadyAt === null) {
        payloadReadyAt = now;
      }

      const elapsedSinceStart = Math.max(0, now - startTime);

      if (!payload) {
        // Real ZIP/PDF packaging still running: advance smoothly up to 94% ceiling
        const capPct = Math.min(94, computeLogarithmicProgress(elapsedSinceStart, HOLD_MS, LOG_K));
        maxPct = Math.max(maxPct, capPct);
        setProgress(maxPct);
        rafId = requestAnimationFrame(tick);
        return;
      }

      // Strictly monotonic finish: takes at least HOLD_MS (6000ms) from open, plus gentle 450ms ease if packaging exceeded 5.55s
      const readyOffset = Math.max(0, (payloadReadyAt ?? startTime) - startTime);
      const effectiveDuration = Math.max(HOLD_MS, readyOffset + 450);

      if (elapsedSinceStart >= effectiveDuration) {
        maxPct = 100;
        setProgress(100);
        if (triggeredSeqRef.current !== sessionSeq) {
          triggeredSeqRef.current = sessionSeq;
          setHasTriggeredDownload(true);
          setCloseBlockedHint(false);
          triggerCallbackRef.current(payload);
        }
        return;
      }

      const rawPct = computeLogarithmicProgress(elapsedSinceStart, effectiveDuration, LOG_K);
      maxPct = Math.max(maxPct, rawPct);
      setProgress(maxPct);

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [isDownloadMode, sessionSeq, isError]);

  // Escape key handler: blocked during active 6s hold, allowed immediately once completed/quota-exceeded
  useEffect(() => {
    if (!session) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (isLocked) {
        setCloseBlockedHint(true);
      } else {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [session, isLocked, onClose]);

  const handleBackdropClick = () => {
    if (isLocked) {
      setCloseBlockedHint(true);
      return;
    }
    onClose();
  };

  const roundedPct = Math.round(progress);
  const microStatus =
    roundedPct >= 100
      ? tr('✓ Download concluído!', '✓ Download complete!')
      : roundedPct >= 88
        ? tr('Finalizando download...', 'Finalizing download...')
        : roundedPct >= 55
          ? tr('Empacotando arquivos em alta resolução...', 'Packaging high-resolution files...')
          : tr(
              'Otimizando canal alfa e precisão das bordas...',
              'Optimizing alpha channel and edge precision...'
            );

  const canNowProceedFromQuotaModal =
    session?.kind === 'quota-exceeded' && quota.remaining >= session.requestedCount;

  return (
    <AnimatePresence>
      {session && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={handleBackdropClick}
          role="dialog"
          aria-modal="true"
          aria-labelledby="download-hold-title"
          className="fixed inset-0 z-[72] flex items-center justify-center p-4 bg-black/70 backdrop-blur-[3px]"
        >
          <motion.div
            ref={dialogRef}
            tabIndex={-1}
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[590px] max-h-[92vh] flex flex-col rounded-2xl border border-studio-border-strong bg-studio-surface shadow-2xl overflow-hidden outline-none"
          >
            {/* TOP SECTION: Progress or Quota Exceeded Gate */}
            {session.kind === 'quota-exceeded' ? (
              <div className="px-5 py-4 border-b border-studio-border space-y-3 bg-studio-canvas/50">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-ochre/15 border border-ochre/35 flex items-center justify-center text-ochre shrink-0 mt-0.5">
                      <AlertCircle className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <h2
                        id="download-hold-title"
                        className="text-sm font-semibold text-studio-ink leading-snug"
                      >
                        {canNowProceedFromQuotaModal
                          ? tr('Cota liberada! Pronto para baixar', 'Quota unlocked! Ready to download')
                          : tr('Limite diário de downloads atingido', 'Daily download limit reached')}
                      </h2>
                      <p className="text-xs text-studio-muted mt-0.5 leading-relaxed tabular-nums">
                        {canNowProceedFromQuotaModal
                          ? tr(
                              `Você agora tem ${quota.remaining} downloads disponíveis hoje. Seu trabalho continua salvo — clique abaixo para baixar.`,
                              `You now have ${quota.remaining} downloads available today. Your work is intact — click below to download.`
                            )
                          : tr(
                              `Este download precisa de ${session.requestedCount} ${session.requestedCount === 1 ? 'imagem' : 'imagens'}, mas restam ${quota.remaining} de ${quota.limit} downloads gratuitos hoje. Suas edições continuam intactas.`,
                              `This download needs ${session.requestedCount} ${session.requestedCount === 1 ? 'image' : 'images'}, but ${quota.remaining} of ${quota.limit} free downloads remain today. Your edits remain intact.`
                            )}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onClose}
                    aria-label={tr('Fechar aviso de limite', 'Close quota dialog')}
                    className="w-7 h-7 rounded-lg flex items-center justify-center text-studio-muted hover:text-studio-ink hover:bg-studio-elevated transition-colors cursor-pointer shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
                  {canNowProceedFromQuotaModal && onRetryAfterReward ? (
                    <button
                      type="button"
                      onClick={onRetryAfterReward}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-viridian hover:opacity-92 text-white text-xs font-semibold transition-opacity cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>
                        {tr(
                          `Continuar download (${session.requestedCount})`,
                          `Continue download (${session.requestedCount})`
                        )}
                      </span>
                    </button>
                  ) : quota.canWatchMoreAds ? (
                    <button
                      type="button"
                      onClick={onWatchAd}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-signal-cta hover:bg-signal-cta-hover text-white text-xs font-semibold transition-colors cursor-pointer shadow-xs"
                    >
                      <PlayCircle className="w-4 h-4 shrink-0" />
                      <span>
                        {tr(
                          `Assistir Ad (+${MONETIZATION_CONFIG.REWARD_AD_BONUS} downloads agora)`,
                          `Watch Ad (+${MONETIZATION_CONFIG.REWARD_AD_BONUS} downloads now)`
                        )}
                      </span>
                    </button>
                  ) : (
                    <span className="text-xs font-medium text-studio-muted">
                      {tr(
                        'Sua cota renova automaticamente à meia-noite (horário local).',
                        'Your quota resets automatically at local midnight.'
                      )}
                    </span>
                  )}

                  <span className="text-[11px] font-mono tabular-nums text-studio-subtle">
                    {tr(
                      `Bônus usados hoje: ${quota.bonusAdsWatched}/${quota.maxAdsPerDay}`,
                      `Bonuses used today: ${quota.bonusAdsWatched}/${quota.maxAdsPerDay}`
                    )}
                  </span>
                </div>
              </div>
            ) : (
              <div className="px-5 py-4 border-b border-studio-border space-y-3 bg-studio-canvas/55">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {session.status === 'error' ? (
                      <div className="w-8 h-8 rounded-lg bg-crimson/15 border border-crimson/35 flex items-center justify-center text-crimson shrink-0">
                        <AlertCircle className="w-4 h-4" />
                      </div>
                    ) : hasTriggeredDownload ? (
                      <div className="w-8 h-8 rounded-lg bg-viridian/15 border border-viridian/35 flex items-center justify-center text-viridian shrink-0">
                        <CheckCircle2 className="w-4 h-4" />
                      </div>
                    ) : (
                      <div className="w-8 h-8 rounded-lg bg-signal/12 border border-signal/30 flex items-center justify-center text-signal shrink-0">
                        <Loader2 className="w-4 h-4 animate-spin" />
                      </div>
                    )}

                    <div className="min-w-0">
                      <h2
                        id="download-hold-title"
                        className={`text-sm font-semibold leading-tight truncate ${
                          hasTriggeredDownload
                            ? 'text-viridian'
                            : session.status === 'error'
                              ? 'text-crimson'
                              : 'text-studio-ink'
                        }`}
                      >
                        {session.status === 'error'
                          ? tr('Não foi possível concluir o download', 'Could not complete download')
                          : hasTriggeredDownload
                            ? tr('✓ Download iniciado com sucesso!', '✓ Download started successfully!')
                            : tr('Baixando...', 'Downloading...')}
                      </h2>
                      <p className="text-xs text-studio-muted truncate mt-0.5">
                        {session.status === 'error'
                          ? session.errorMessage || tr('Tente novamente.', 'Please try again.')
                          : preparedPayload?.filename || session.subtitle}
                      </p>
                    </div>
                  </div>

                  {/* Close button: locked during initial 6s hold, highlighted once download fires */}
                  <button
                    type="button"
                    onClick={() => {
                      if (isLocked) setCloseBlockedHint(true);
                      else onClose();
                    }}
                    disabled={isLocked}
                    aria-label={tr('Fechar janela de download', 'Close download dialog')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors shrink-0 ${
                      isLocked
                        ? 'text-studio-subtle bg-studio-elevated/60 cursor-not-allowed opacity-55'
                        : 'bg-studio-ink text-studio-surface hover:opacity-90 cursor-pointer shadow-xs'
                    }`}
                  >
                    <span>{tr('Fechar', 'Close')}</span>
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* 60fps Logarithmic Progress Bar + Dynamic Micro-Status */}
                {session.status !== 'error' && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span
                        className={`font-medium truncate ${
                          hasTriggeredDownload ? 'text-viridian' : 'text-studio-muted'
                        }`}
                      >
                        {microStatus}
                      </span>
                      <span className="font-mono tabular-nums font-semibold text-studio-ink shrink-0">
                        {roundedPct}%
                      </span>
                    </div>

                    <div
                      role="progressbar"
                      aria-valuenow={roundedPct}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label={microStatus}
                      className="h-2 w-full rounded-full bg-studio-elevated border border-studio-border overflow-hidden"
                    >
                      <div
                        style={{
                          transform: `scaleX(${Math.max(0.01, progress / 100)})`,
                          transformOrigin: 'left center',
                        }}
                        className={`h-full w-full will-change-transform transition-colors duration-200 ${
                          hasTriggeredDownload ? 'bg-viridian' : 'bg-signal'
                        }`}
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] text-studio-subtle tabular-nums">
                      <span>
                        {closeBlockedHint && isLocked
                          ? tr(
                              'Aguarde alguns instantes — seu arquivo está sendo finalizado.',
                              'Just a moment — your file is being finalized.'
                            )
                          : hasTriggeredDownload
                            ? tr(
                                'Você pode continuar escaneando o QR Code abaixo ou fechar quando quiser.',
                                'You can keep scanning the QR Code below or close whenever you wish.'
                              )
                            : tr(
                                'Processamento 100% local no navegador.',
                                '100% local in-browser processing.'
                              )}
                      </span>
                      <span className="font-mono shrink-0">
                        {tr(
                          `Restam ${quota.remaining}/${quota.limit} hoje`,
                          `${quota.remaining}/${quota.limit} left today`
                        )}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* BOTTOM SECTION: Integrated Reusable PIX Donation Panel */}
            <div className="p-5 overflow-y-auto studio-scroll">
              <DonationPanel
                compact
                onWatchAd={() => {
                  onWatchAd();
                }}
              />
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
