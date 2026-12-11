import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { CheckCircle2, ExternalLink, Gift, PauseCircle, Sparkles, X } from 'lucide-react';
import { MONETIZATION_CONFIG } from '../config/monetization';
import { buildPixPayload, buildQrSvgData } from '../utils/pixPayload';
import { claimNativeSponsorToken } from '../services/rewardedAdService';
import { quotaManager } from '../services/quotaManager';
import { useDownloadQuota } from '../hooks/useDownloadQuota';
import { useModalFocusTrap } from '../hooks/useModalFocusTrap';
import { useI18n } from '../i18n';
import { AuthorLogo } from './AuthorLogo';

interface RewardedAdModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRewardGranted: (addedDownloads: number) => void;
}

const REQUIRED_MS = MONETIZATION_CONFIG.REWARD_AD_FALLBACK_MS;

/**
 * Mode 2 Native Anti-AdBlock / Interactive Sponsor Modal (15s real visible dwell).
 * Uses `performance.now()` + `document.visibilityState === 'visible'` so switching tabs
 * or minimizing the browser pauses the timer cleanly.
 */
export function RewardedAdModal({
  isOpen,
  onClose,
  onRewardGranted,
}: RewardedAdModalProps) {
  const { tr } = useI18n();
  const quota = useDownloadQuota();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useModalFocusTrap(isOpen, dialogRef);

  const [elapsedMs, setElapsedMs] = useState(0);
  const [isPausedHidden, setIsPausedHidden] = useState(false);
  const [isClaiming, setIsClaiming] = useState(false);

  const elapsedRef = useRef(0);
  const lastTickRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);

  const optionalPixQr = useMemo(() => {
    const payload = buildPixPayload({ amount: 2.5 });
    return buildQrSvgData(payload, 3);
  }, []);

  useEffect(() => {
    if (!isOpen) {
      elapsedRef.current = 0;
      lastTickRef.current = null;
      setElapsedMs(0);
      setIsPausedHidden(false);
      setIsClaiming(false);
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      return;
    }

    const handleVisibilityChange = () => {
      const visible = document.visibilityState === 'visible';
      setIsPausedHidden(!visible);
      if (visible) {
        lastTickRef.current = performance.now();
      } else {
        lastTickRef.current = null;
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    setIsPausedHidden(document.visibilityState !== 'visible');
    lastTickRef.current = document.visibilityState === 'visible' ? performance.now() : null;

    const tick = (now: number) => {
      if (document.visibilityState === 'visible') {
        if (lastTickRef.current !== null) {
          const delta = Math.max(0, Math.min(250, now - lastTickRef.current));
          elapsedRef.current = Math.min(REQUIRED_MS, elapsedRef.current + delta);
          setElapsedMs(elapsedRef.current);
        }
        lastTickRef.current = now;
      } else {
        lastTickRef.current = null;
      }

      if (elapsedRef.current < REQUIRED_MS) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
      }
    };

    rafRef.current = requestAnimationFrame(tick);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [isOpen]);

  const isUnlocked = elapsedMs >= REQUIRED_MS;
  const secondsRemaining = Math.max(0, Math.ceil((REQUIRED_MS - elapsedMs) / 1000));
  const progressFraction = Math.min(1, elapsedMs / REQUIRED_MS);

  const handleClaim = async () => {
    if (!isUnlocked || isClaiming) return;
    setIsClaiming(true);
    try {
      const token = claimNativeSponsorToken(elapsedRef.current);
      if (!token) {
        setIsClaiming(false);
        return;
      }

      if (!quota.canWatchMoreAds) {
        // Daily bonus cap reached: thank user for supporting without exceeding cap
        onRewardGranted(0);
        onClose();
        return;
      }

      const res = await quotaManager.grantAdReward(token);
      onRewardGranted(res.granted ? res.addedDownloads : 0);
      onClose();
    } finally {
      setIsClaiming(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="rewarded-ad-title"
          className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/76 backdrop-blur-[4px]"
        >
          <motion.div
            ref={dialogRef}
            tabIndex={-1}
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="w-full max-w-[540px] rounded-2xl border border-studio-border-strong bg-studio-surface shadow-2xl overflow-hidden outline-none"
          >
            {/* Header + Countdown */}
            <div className="px-5 py-3.5 border-b border-studio-border flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <Gift className="w-4 h-4 text-viridian shrink-0" />
                <h2 id="rewarded-ad-title" className="text-sm font-semibold text-studio-ink truncate">
                  {quota.canWatchMoreAds
                    ? tr(
                        `Apoio Interativo · +${MONETIZATION_CONFIG.REWARD_AD_BONUS} Downloads`,
                        `Interactive Support · +${MONETIZATION_CONFIG.REWARD_AD_BONUS} Downloads`
                      )
                    : tr('Apoio Interativo ao LabCut', 'Support LabCut')}
                </h2>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span className="font-mono tabular-nums text-xs font-semibold text-studio-ink">
                  {isUnlocked
                    ? tr('Pronto ✓', 'Ready ✓')
                    : isPausedHidden
                      ? tr('Pausado', 'Paused')
                      : `${secondsRemaining}s`}
                </span>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label={tr('Cancelar apoio', 'Cancel support view')}
                  title={
                    isUnlocked
                      ? tr('Fechar', 'Close')
                      : tr('Sair sem resgatar recompensa', 'Leave without claiming reward')
                  }
                  className="w-7 h-7 rounded-lg flex items-center justify-center text-studio-muted hover:text-studio-ink hover:bg-studio-elevated transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Smooth 60fps Visible Dwell Progress Bar */}
            <div className="h-1.5 w-full bg-studio-elevated overflow-hidden">
              <div
                style={{
                  transform: `scaleX(${progressFraction})`,
                  transformOrigin: 'left center',
                }}
                className={`h-full w-full transition-colors ${
                  isUnlocked ? 'bg-viridian' : 'bg-signal'
                }`}
              />
            </div>

            {/* Sponsor / Author Showcase Content */}
            <div className="p-5 space-y-4">
              {isPausedHidden && !isUnlocked && (
                <div className="px-3 py-2 rounded-lg border border-ochre/40 bg-ochre/10 text-xs text-studio-ink flex items-center gap-2">
                  <PauseCircle className="w-4 h-4 text-ochre shrink-0" />
                  <span>
                    {tr(
                      'Contagem pausada — mantenha esta aba visível para concluir os 15s.',
                      'Timer paused — keep this tab visible to finish the 15s countdown.'
                    )}
                  </span>
                </div>
              )}

              <div className="rounded-xl border border-studio-border bg-studio-canvas/70 p-4 flex flex-col sm:flex-row items-center gap-4">
                <div className="flex-1 min-w-0 space-y-2.5 text-center sm:text-left">
                  <div className="flex items-center justify-center sm:justify-start gap-2.5">
                    <AuthorLogo className="h-7 w-auto" alt="Henrique Augusto logo" />
                    <span className="text-xs font-mono text-studio-subtle">· RxSaturn</span>
                  </div>

                  <h3 className="text-sm font-semibold text-studio-ink leading-snug">
                    {tr(
                      'Software 100% local, privado e sem servidores',
                      '100% local, private, zero-server software'
                    )}
                  </h3>

                  <p className="text-xs text-studio-muted leading-relaxed">
                    {tr(
                      'O LabCut foi desenvolvido por Henrique Augusto usando Processamento Digital de Imagens determinístico em CIELAB direto no navegador. Conheça outros projetos de engenharia no GitHub e LinkedIn.',
                      'LabCut is crafted by Henrique Augusto using deterministic classical Digital Image Processing in CIELAB right in your browser. Explore more engineering work on GitHub and LinkedIn.'
                    )}
                  </p>

                  <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1">
                    <a
                      href={MONETIZATION_CONFIG.GITHUB_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-studio-border-strong bg-studio-surface hover:border-signal/60 text-xs font-medium text-studio-ink transition-colors"
                    >
                      <span>GitHub · RxSaturn</span>
                      <ExternalLink className="w-3 h-3 text-studio-muted" />
                    </a>
                    <a
                      href={MONETIZATION_CONFIG.LINKEDIN_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-studio-border-strong bg-studio-surface hover:border-signal/60 text-xs font-medium text-studio-ink transition-colors"
                    >
                      <span>LinkedIn</span>
                      <ExternalLink className="w-3 h-3 text-studio-muted" />
                    </a>
                  </div>
                </div>

                {/* Optional quick PIX QR code while the 15s run */}
                <div className="shrink-0 flex flex-col items-center gap-1.5">
                  <div className="bg-white p-2 rounded-lg border border-black/10 shadow-xs">
                    <svg
                      viewBox={optionalPixQr.viewBox}
                      role="img"
                      aria-label={tr('QR Code PIX opcional de R$ 2,50', 'Optional R$ 2.50 PIX QR Code')}
                      shapeRendering="crispEdges"
                      className="w-[104px] h-[104px] block"
                    >
                      <rect width="100%" height="100%" fill="#FFFFFF" />
                      <path d={optionalPixQr.pathData} fill="#141416" />
                    </svg>
                  </div>
                  <span className="text-[10px] font-mono text-studio-subtle">
                    {tr('PIX opcional · R$ 2,50', 'Optional PIX · R$ 2.50')}
                  </span>
                </div>
              </div>

              {/* Action Footer */}
              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-1">
                <p className="text-[11px] text-studio-muted tabular-nums text-center sm:text-left">
                  {quota.canWatchMoreAds
                    ? tr(
                        `Bônus disponíveis hoje: ${quota.adsRemaining} de ${quota.maxAdsPerDay}`,
                        `Bonuses remaining today: ${quota.adsRemaining} of ${quota.maxAdsPerDay}`
                      )
                    : tr(
                        'Limite diário de bônus já atingido — obrigado por apoiar!',
                        'Daily bonus cap already reached — thank you for supporting!'
                      )}
                </p>

                <button
                  type="button"
                  disabled={!isUnlocked || isClaiming}
                  onClick={() => void handleClaim()}
                  className={`w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal ${
                    isUnlocked
                      ? 'bg-viridian hover:opacity-92 text-white cursor-pointer shadow-sm'
                      : 'bg-studio-elevated border border-studio-border text-studio-subtle cursor-not-allowed'
                  }`}
                >
                  {isUnlocked ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>
                        {quota.canWatchMoreAds
                          ? tr(
                              `Resgatar +${MONETIZATION_CONFIG.REWARD_AD_BONUS} Downloads`,
                              `Claim +${MONETIZATION_CONFIG.REWARD_AD_BONUS} Downloads`
                            )
                          : tr('Concluir apoio', 'Finish support')}
                      </span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5 shrink-0" />
                      <span className="tabular-nums">
                        {tr(
                          `Aguarde ${secondsRemaining}s para resgatar`,
                          `Wait ${secondsRemaining}s to claim`
                        )}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
