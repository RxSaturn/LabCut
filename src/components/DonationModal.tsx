import React, { useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Heart, X } from 'lucide-react';
import { useI18n } from '../i18n';
import { useModalFocusTrap } from '../hooks/useModalFocusTrap';
import { DonationPanel } from './DonationPanel';

interface DonationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onWatchAd: () => void;
}

/**
 * Standalone PIX Donation & Rewarded Ad Support modal opened from the fixed Footer.
 */
export function DonationModal({ isOpen, onClose, onWatchAd }: DonationModalProps) {
  const { tr } = useI18n();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useModalFocusTrap(isOpen, dialogRef);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={onClose}
          role="dialog"
          aria-modal="true"
          aria-labelledby="donation-modal-title"
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/68 backdrop-blur-[3px]"
        >
          <motion.div
            ref={dialogRef}
            tabIndex={-1}
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[590px] rounded-2xl border border-studio-border-strong bg-studio-surface shadow-2xl overflow-hidden outline-none"
          >
            <div className="px-5 py-3.5 border-b border-studio-border flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Heart className="w-4 h-4 text-signal shrink-0" />
                <h2 id="donation-modal-title" className="text-sm font-semibold text-studio-ink">
                  {tr('Apoie o LabCut', 'Support LabCut')}
                </h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label={tr('Fechar janela de doação', 'Close donation dialog')}
                className="w-7 h-7 rounded-lg flex items-center justify-center text-studio-muted hover:text-studio-ink hover:bg-studio-elevated transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5">
              <DonationPanel
                onWatchAd={() => {
                  onClose();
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
