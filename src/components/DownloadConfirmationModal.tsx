import React, { useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useI18n } from '../i18n';
import { useModalFocusTrap } from '../hooks/useModalFocusTrap';

export interface DownloadConfirmationState {
  title: string;
  subtitle?: string;
  seq: number;
}

interface DownloadConfirmationModalProps {
  confirmation: DownloadConfirmationState | null;
  onDismiss: () => void;
}

/**
 * Snappy, centralized download confirmation modal with GPU-only opacity/scale transitions,
 * animated checkmark, auto-dismiss after ~1.3s, and smooth focus return to the viewport.
 */
export function DownloadConfirmationModal({
  confirmation,
  onDismiss,
}: DownloadConfirmationModalProps) {
  const { tr } = useI18n();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useModalFocusTrap(Boolean(confirmation), dialogRef, '[data-studio-viewport]');

  useEffect(() => {
    if (!confirmation) return;

    const dismissAndFocusViewport = () => {
      onDismiss();
      requestAnimationFrame(() => {
        const viewport = document.querySelector<HTMLElement>('[data-studio-viewport]');
        viewport?.focus({ preventScroll: true });
      });
    };

    const timer = window.setTimeout(dismissAndFocusViewport, 1300);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        dismissAndFocusViewport();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [confirmation, onDismiss]);

  const handleBackdropClick = () => {
    onDismiss();
    requestAnimationFrame(() => {
      const viewport = document.querySelector<HTMLElement>('[data-studio-viewport]');
      viewport?.focus({ preventScroll: true });
    });
  };

  return (
    <AnimatePresence>
      {confirmation && (
        <motion.div
          key="download-confirm-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16, ease: 'easeOut' }}
          onClick={handleBackdropClick}
          role="dialog"
          aria-modal="true"
          aria-live="polite"
          aria-label={confirmation.title}
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/38 backdrop-blur-[3px]"
        >
          <motion.div
            ref={dialogRef}
            tabIndex={-1}
            key={confirmation.seq}
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[300px] rounded-2xl border border-studio-border-strong bg-studio-surface/96 backdrop-blur-md shadow-2xl px-6 py-5 flex flex-col items-center text-center gap-2.5 outline-none"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.72 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
              className="w-11 h-11 rounded-full bg-viridian/15 border border-viridian/35 flex items-center justify-center text-viridian"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                className="w-6 h-6"
                aria-hidden="true"
              >
                <motion.path
                  d="M5 13l4.2 4.2L19 7.5"
                  stroke="currentColor"
                  strokeWidth={2.5}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  initial={{ pathLength: 0, opacity: 0 }}
                  animate={{ pathLength: 1, opacity: 1 }}
                  transition={{ duration: 0.28, delay: 0.06, ease: [0.22, 1, 0.36, 1] }}
                />
              </svg>
            </motion.div>

            <div className="space-y-0.5 max-w-full">
              <p className="text-sm font-semibold text-studio-ink leading-tight">
                {confirmation.title}
              </p>
              {confirmation.subtitle && (
                <p className="text-xs text-studio-muted truncate max-w-[248px]" title={confirmation.subtitle}>
                  {confirmation.subtitle}
                </p>
              )}
            </div>

            <span className="sr-only">
              {tr('Clique fora ou pressione Esc para fechar', 'Click outside or press Esc to dismiss')}
            </span>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
