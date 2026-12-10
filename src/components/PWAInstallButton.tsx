import React, { useRef, useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useModalFocusTrap } from '../hooks/useModalFocusTrap';
import { useI18n } from '../i18n';

interface PWAInstallButtonProps {
  variant?: 'rail' | 'horizontal';
}

export function PWAInstallButton({ variant = 'horizontal' }: PWAInstallButtonProps) {
  const { tr } = useI18n();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useModalFocusTrap(showIOSGuide, dialogRef);

  if (isInstalled || (!isInstallable && !isIOS)) {
    return null;
  }

  const handleClick = () => {
    if (isInstallable) {
      void install();
    } else if (isIOS) {
      setShowIOSGuide(true);
    }
  };

  return (
    <>
      {variant === 'rail' ? (
        <button
          type="button"
          onClick={handleClick}
          title={tr('Instalar LabCut para uso offline', 'Install LabCut for offline use')}
          aria-label={tr('Instalar aplicativo LabCut', 'Install LabCut app')}
          className="w-full py-2 px-1 rounded-lg flex flex-col items-center justify-center gap-0.5 text-studio-muted hover:text-studio-ink hover:bg-studio-elevated transition-colors cursor-pointer"
        >
          <Download className="w-[17px] h-[17px]" strokeWidth={1.9} />
          <span className="text-[10px] font-medium leading-none">{tr('Instalar', 'Install')}</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={handleClick}
          title={tr('Instalar LabCut para uso offline', 'Install LabCut for offline use')}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-studio-border bg-studio-surface text-studio-muted hover:text-studio-ink hover:border-studio-border-strong transition-colors cursor-pointer whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5 text-signal" />
          <span>{tr('Instalar app', 'Install app')}</span>
        </button>
      )}

      {showIOSGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="ios-pwa-install-title"
          onClick={() => setShowIOSGuide(false)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-[3px]"
        >
          <div
            ref={dialogRef}
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-studio-border-strong bg-studio-surface p-5 shadow-2xl space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 id="ios-pwa-install-title" className="text-sm font-semibold text-studio-ink">
                {tr('Instalar LabCut no iPhone / iPad', 'Install LabCut on iPhone / iPad')}
              </h3>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                aria-label={tr('Fechar instruções', 'Close instructions')}
                className="w-7 h-7 rounded-lg flex items-center justify-center text-studio-muted hover:text-studio-ink hover:bg-studio-elevated cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ol className="text-xs text-studio-muted space-y-2 leading-relaxed list-decimal list-inside">
              <li>
                {tr('Toque no botão', 'Tap the')}{' '}
                <strong className="text-studio-ink inline-flex items-center gap-1">
                  <Share className="w-3 h-3" /> {tr('Compartilhar', 'Share')}
                </strong>{' '}
                {tr('na barra do Safari.', 'button in the Safari toolbar.')}
              </li>
              <li>
                {tr('Role e toque em', 'Scroll down and tap')}{' '}
                <strong className="text-studio-ink">
                  {tr('Adicionar à Tela de Início', 'Add to Home Screen')}
                </strong>
                .
              </li>
            </ol>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="w-full py-2 rounded-lg bg-signal-cta hover:bg-signal-cta-hover text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              {tr('Entendi', 'Got it')}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
