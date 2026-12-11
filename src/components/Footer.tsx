import React from 'react';
import { Heart } from 'lucide-react';
import { MONETIZATION_CONFIG } from '../config/monetization';
import { useI18n } from '../i18n';
import { AuthorLogo } from './AuthorLogo';

interface FooterProps {
  onOpenDonation: () => void;
}

function GitHubIcon({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z" />
    </svg>
  );
}

function LinkedInIcon({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.88 8.56a1.68 1.68 0 0 0 1.68-1.68c0-.93-.75-1.69-1.68-1.69a1.69 1.69 0 0 0-1.69 1.69c0 .93.76 1.68 1.69 1.68m1.39 9.94v-8.37H5.5v8.37h2.77Z" />
    </svg>
  );
}

/**
 * Fixed bottom footer for the Home / Landing screen.
 * Reuses the exact `.kbd-badge` physical keycap styling for the inline ♥ signature badge.
 */
export function Footer({ onOpenDonation }: FooterProps) {
  const { tr } = useI18n();

  return (
    <footer
      aria-label={tr('Rodapé institucional', 'Site footer')}
      className="fixed bottom-0 inset-x-0 z-40 border-t border-studio-border bg-studio-surface/90 backdrop-blur-md"
    >
      <div className="max-w-[1140px] mx-auto px-4 sm:px-6 py-2.5 overflow-x-auto studio-scroll">
        <div className="flex items-center justify-center sm:justify-between gap-2.5 sm:gap-3 text-xs text-studio-muted whitespace-nowrap min-w-max mx-auto">
          {/* 1. Copyright */}
          <span className="font-medium text-studio-ink tracking-tight shrink-0">
            © 2026 LabCut
            <sup className="text-[9px] font-semibold ml-0.5 text-studio-muted">™</sup>
          </span>

          <span aria-hidden="true" className="text-studio-border-strong select-none">
            |
          </span>

          {/* 2. Clickable Donation Trigger */}
          <button
            type="button"
            onClick={onOpenDonation}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium text-studio-ink bg-studio-elevated/70 hover:bg-signal/12 hover:text-signal border border-studio-border hover:border-signal/35 transition-colors cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal"
          >
            <Heart className="w-3.5 h-3.5 text-signal shrink-0" />
            <span>{tr('Faça uma doação', 'Make a donation')}</span>
          </button>

          <span aria-hidden="true" className="text-studio-border-strong select-none">
            |
          </span>

          {/* 3. Author Signature with Exact `.kbd-badge` Keycap Heart + Theme-Aware Author Logo */}
          <span className="inline-flex items-center gap-1.5 text-studio-muted shrink-0">
            <span>{tr('Desenvolvido com', 'Built with')}</span>
            <kbd
              aria-label={tr('carinho', 'love')}
              className="kbd-badge relative !pointer-events-auto !text-[#d0411c]"
            >
              ♥
            </kbd>
            <span>
              {tr('por:', 'by:')}{' '}
              <strong className="font-semibold text-studio-ink">Henrique Augusto</strong>
            </span>
            <AuthorLogo className="h-[22px] w-auto ml-1" alt="Henrique Augusto logo" />
          </span>

          <span aria-hidden="true" className="text-studio-border-strong select-none">
            |
          </span>

          {/* 4. GitHub Link */}
          <a
            href={MONETIZATION_CONFIG.GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-studio-muted hover:text-studio-ink transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal rounded-sm"
          >
            <GitHubIcon className="w-3.5 h-3.5 shrink-0" />
            <span className="font-medium">RxSaturn</span>
          </a>

          <span aria-hidden="true" className="text-studio-border-strong select-none">
            |
          </span>

          {/* 5. LinkedIn Link */}
          <a
            href={MONETIZATION_CONFIG.LINKEDIN_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-studio-muted hover:text-studio-ink transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal rounded-sm"
          >
            <LinkedInIcon className="w-3.5 h-3.5 shrink-0" />
            <span className="font-medium">LinkedIn</span>
          </a>
        </div>
      </div>
    </footer>
  );
}
