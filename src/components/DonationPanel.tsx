import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Heart, PlayCircle, QrCode, Smartphone } from 'lucide-react';
import { MONETIZATION_CONFIG } from '../config/monetization';
import { buildPixPayload, buildQrSvgData } from '../utils/pixPayload';
import { useDownloadQuota } from '../hooks/useDownloadQuota';
import { useI18n } from '../i18n';

export type DonationOptionId = 'pix-250' | 'pix-500' | 'pix-custom' | 'watch-ad';

interface DonationPanelProps {
  onWatchAd: () => void;
  compact?: boolean;
  initialOption?: DonationOptionId;
}

function parseBrlInput(raw: string): number | null {
  const normalized = raw.replace(/[^\d.,]/g, '').replace(',', '.');
  if (!normalized) return null;
  const parsed = Number.parseFloat(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.min(5000, Math.round(parsed * 100) / 100);
}

/**
 * Reusable client-side PIX (BR Code EMV + CRC16-CCITT) donation & Rewarded Ad panel.
 * Embeds cleanly inside both the standalone DonationModal and the unified DownloadHoldModal.
 */
export function DonationPanel({
  onWatchAd,
  compact = false,
  initialOption = 'pix-250',
}: DonationPanelProps) {
  const { tr } = useI18n();
  const quota = useDownloadQuota();

  const [selectedOption, setSelectedOption] = useState<DonationOptionId>(initialOption);
  const [customValueRaw, setCustomValueRaw] = useState<string>('10,00');
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const parsedCustomAmount = useMemo(() => parseBrlInput(customValueRaw), [customValueRaw]);
  const isCustomInvalid =
    selectedOption === 'pix-custom' &&
    customValueRaw.trim().length > 0 &&
    (parsedCustomAmount === null || parsedCustomAmount < 1 || parsedCustomAmount > 5000);

  const activeAmount: number | null = useMemo(() => {
    if (selectedOption === 'pix-250') return 2.5;
    if (selectedOption === 'pix-500') return 5.0;
    if (selectedOption === 'pix-custom') {
      if (parsedCustomAmount !== null && parsedCustomAmount >= 1 && parsedCustomAmount <= 5000) {
        return parsedCustomAmount;
      }
      return null; // Omitting field 54 lets the banking app prompt for any amount
    }
    return null;
  }, [selectedOption, parsedCustomAmount]);

  const pixPayload = useMemo(
    () =>
      buildPixPayload({
        amount: activeAmount,
      }),
    [activeAmount]
  );

  const qrSvg = useMemo(() => buildQrSvgData(pixPayload, 3), [pixPayload]);

  const handleCopyPix = async () => {
    let success = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(pixPayload);
        success = true;
      }
    } catch {
      success = false;
    }

    if (!success) {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = pixPayload;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
        success = true;
      } catch {
        success = false;
      }
    }

    if (success) {
      setCopied(true);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 2500);
    }
  };

  const formattedAmountLabel =
    activeAmount !== null
      ? `R$ ${activeAmount.toFixed(2).replace('.', ',')}`
      : tr('Valor livre no app', 'Open amount in app');

  const adSubtitle = quota.canWatchMoreAds
    ? tr(
        `+${MONETIZATION_CONFIG.REWARD_AD_BONUS} downloads hoje`,
        `+${MONETIZATION_CONFIG.REWARD_AD_BONUS} downloads today`
      )
    : tr('Apoiar assistindo anúncio', 'Support by watching ad');

  return (
    <div className={compact ? 'space-y-3' : 'space-y-4'}>
      {/* Empathetic Support Message */}
      <div className="flex items-start gap-2.5">
        <div className="w-8 h-8 rounded-lg bg-signal/12 border border-signal/25 flex items-center justify-center text-signal shrink-0 mt-0.5">
          <Heart className="w-4 h-4" />
        </div>
        <p className="text-xs sm:text-[13px] text-studio-ink leading-relaxed">
          {tr(
            'Faça uma doação — qualquer valor ajuda a motivar e manter programas como esses gratuitos e para seguir a minha paixão.',
            'Make a donation — any amount helps motivate and keep free tools like this running and fuels my passion.'
          )}
        </p>
      </div>

      {/* 4 Interactive Option Tabs (Spacious 2x2 grid — zero truncation in PT-BR or EN) */}
      <div
        role="tablist"
        aria-label={tr('Opções de apoio', 'Support options')}
        className="grid grid-cols-1 sm:grid-cols-2 gap-2"
      >
        {(
          [
            { id: 'pix-250', label: 'R$ 2,50', hint: 'PIX' },
            { id: 'pix-500', label: 'R$ 5,00', hint: 'PIX' },
            {
              id: 'pix-custom',
              label: tr('Digite o seu valor', 'Custom amount'),
              hint: 'PIX',
            },
            {
              id: 'watch-ad',
              label: tr('Assista um Ad', 'Watch an Ad'),
              hint: adSubtitle,
            },
          ] as { id: DonationOptionId; label: string; hint: string }[]
        ).map((opt) => {
          const isActive = selectedOption === opt.id;
          const isAd = opt.id === 'watch-ad';
          return (
            <button
              key={opt.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => {
                if (isAd) {
                  setSelectedOption('watch-ad');
                  onWatchAd();
                } else {
                  setSelectedOption(opt.id);
                }
              }}
              className={`px-3 py-2.5 rounded-lg border text-left transition-colors cursor-pointer flex flex-col items-start justify-center gap-0.5 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-signal ${
                isActive
                  ? isAd
                    ? 'border-viridian bg-viridian/12 text-studio-ink'
                    : 'border-signal bg-signal/12 text-studio-ink'
                  : 'border-studio-border bg-studio-elevated/60 hover:border-studio-border-strong text-studio-muted hover:text-studio-ink'
              }`}
            >
              <span className="text-xs font-semibold leading-snug flex items-center gap-1.5">
                {isAd && <PlayCircle className="w-3.5 h-3.5 text-viridian shrink-0" />}
                <span>{opt.label}</span>
              </span>
              <span
                className={`text-[11px] font-mono tabular-nums leading-snug ${
                  isAd ? 'text-viridian font-semibold' : 'text-studio-subtle'
                }`}
              >
                {opt.hint}
              </span>
            </button>
          );
        })}
      </div>

      {/* Custom Amount Input (revealed only when "Digite o seu valor" is active) */}
      {selectedOption === 'pix-custom' && (
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <label
              htmlFor="pix-custom-amount"
              className="text-xs font-medium text-studio-muted shrink-0"
            >
              {tr('Valor (R$):', 'Amount (R$):')}
            </label>
            <div className="relative flex-1 max-w-[180px]">
              <span
                aria-hidden="true"
                className="absolute left-2.5 top-1/2 -translate-y-1/2 font-mono text-xs text-studio-subtle pointer-events-none"
              >
                R$
              </span>
              <input
                id="pix-custom-amount"
                type="text"
                inputMode="decimal"
                value={customValueRaw}
                onChange={(e) => {
                  const cleaned = e.target.value.replace(/[^\d.,]/g, '');
                  setCustomValueRaw(cleaned);
                }}
                placeholder="10,00"
                aria-invalid={isCustomInvalid}
                className={`w-full pl-8 pr-2.5 py-1.5 rounded-lg border bg-studio-canvas font-mono tabular-nums text-xs text-studio-ink outline-none transition-colors ${
                  isCustomInvalid
                    ? 'border-crimson focus:border-crimson'
                    : 'border-studio-border-strong focus:border-signal'
                }`}
              />
            </div>
            <span className="text-[11px] text-studio-subtle hidden sm:inline">
              {tr('R$ 1 a R$ 5.000', 'R$ 1 to R$ 5,000')}
            </span>
          </div>
          {isCustomInvalid && (
            <p className="text-[11px] text-crimson">
              {tr(
                'Digite um valor entre R$ 1,00 e R$ 5.000,00 (ou deixe em branco para definir no banco).',
                'Enter an amount between R$ 1.00 and R$ 5,000.00 (or leave blank to set in your bank app).'
              )}
            </p>
          )}
        </div>
      )}

      {/* PIX QR Code + Copy-Paste Section (for the 3 PIX options) */}
      {selectedOption !== 'watch-ad' ? (
        <div className="rounded-xl border border-studio-border bg-studio-canvas/70 p-3 sm:p-3.5 flex flex-col sm:flex-row items-center gap-3.5">
          {/* Crisp Pure-SVG QR Code inside white quiet zone (100% CSP-safe) */}
          <div className="bg-white p-2 rounded-lg border border-black/10 shadow-xs shrink-0">
            <svg
              viewBox={qrSvg.viewBox}
              role="img"
              aria-label={tr(
                `QR Code PIX para ${formattedAmountLabel}`,
                `PIX QR Code for ${formattedAmountLabel}`
              )}
              shapeRendering="crispEdges"
              className={compact ? 'w-[126px] h-[126px] block' : 'w-[148px] h-[148px] block'}
            >
              <rect width="100%" height="100%" fill="#FFFFFF" />
              <path d={qrSvg.pathData} fill="#141416" />
            </svg>
          </div>

          {/* Right Column: Instructions, Amount Summary & Copy Button */}
          <div className="flex-1 min-w-0 flex flex-col items-center sm:items-start text-center sm:text-left gap-2 w-full">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-studio-ink">
              <QrCode className="w-3.5 h-3.5 text-signal shrink-0" />
              <span>PIX · {formattedAmountLabel}</span>
            </div>

            <p className="text-xs text-studio-muted leading-snug flex items-start gap-1.5">
              <Smartphone className="w-3.5 h-3.5 text-studio-subtle shrink-0 mt-0.5 hidden sm:block" />
              <span>
                {tr(
                  'Escaneie pelo app do seu banco ou carteira (Mercado Pago, Nubank, PicPay...) ou use o Copia e Cola',
                  'Scan inside your bank or wallet app (Mercado Pago, Nubank, PicPay...) or copy the code below'
                )}
              </span>
            </p>

            <button
              type="button"
              onClick={() => void handleCopyPix()}
              className={`w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal ${
                copied
                  ? 'bg-viridian text-white'
                  : 'bg-studio-ink text-studio-surface hover:opacity-90'
              }`}
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  <span>{tr('Copiado! ✓', 'Copied! ✓')}</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 shrink-0" />
                  <span>{tr('Copiar PIX Copia e Cola', 'Copy PIX Copy & Paste')}</span>
                </>
              )}
            </button>

            <p className="text-[10px] font-mono text-studio-subtle truncate max-w-full">
              {MONETIZATION_CONFIG.PIX_MERCHANT_NAME} · {MONETIZATION_CONFIG.PIX_MERCHANT_CITY}
            </p>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-viridian/30 bg-viridian/8 p-3.5 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="space-y-0.5 text-center sm:text-left">
            <p className="text-xs font-semibold text-studio-ink">
              {quota.canWatchMoreAds
                ? tr(
                    `Libere +${MONETIZATION_CONFIG.REWARD_AD_BONUS} downloads extras hoje`,
                    `Unlock +${MONETIZATION_CONFIG.REWARD_AD_BONUS} extra downloads today`
                  )
                : tr('Apoie assistindo uma exibição rápida', 'Support by watching a short sponsor view')}
            </p>
            <p className="text-[11px] text-studio-muted tabular-nums">
              {tr(
                `Saldo atual: ${quota.remaining}/${quota.limit} downloads · Bônus hoje: ${quota.bonusAdsWatched}/${quota.maxAdsPerDay}`,
                `Current balance: ${quota.remaining}/${quota.limit} downloads · Bonuses today: ${quota.bonusAdsWatched}/${quota.maxAdsPerDay}`
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onWatchAd}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-viridian hover:opacity-92 text-white text-xs font-semibold transition-opacity cursor-pointer whitespace-nowrap shrink-0"
          >
            <PlayCircle className="w-3.5 h-3.5" />
            <span>{tr('Assistir agora', 'Watch now')}</span>
          </button>
        </div>
      )}
    </div>
  );
}
