import React from 'react';
import { useI18n, type Language } from '../i18n';

interface LanguageSwitchProps {
  variant?: 'horizontal' | 'rail';
}

function BrazilFlag({ className = 'w-4 h-3' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 16"
      className={`${className} rounded-[2px] shrink-0 overflow-hidden ring-1 ring-black/15 dark:ring-white/15`}
      aria-hidden="true"
    >
      <rect width="24" height="16" fill="#009B3A" />
      <polygon points="12,2 21.5,8 12,14 2.5,8" fill="#FFDF00" />
      <circle cx="12" cy="8" r="3.6" fill="#002776" />
      <path
        d="M8.7 7.4C10.9 6.6 13.6 7.1 15.4 8.5"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="0.95"
        strokeLinecap="round"
      />
    </svg>
  );
}

function UsFlag({ className = 'w-4 h-3' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 16"
      className={`${className} rounded-[2px] shrink-0 overflow-hidden ring-1 ring-black/15 dark:ring-white/15`}
      aria-hidden="true"
    >
      <rect width="24" height="16" fill="#FFFFFF" />
      <rect y="0" width="24" height="1.23" fill="#B22234" />
      <rect y="2.46" width="24" height="1.23" fill="#B22234" />
      <rect y="4.92" width="24" height="1.23" fill="#B22234" />
      <rect y="7.38" width="24" height="1.23" fill="#B22234" />
      <rect y="9.84" width="24" height="1.23" fill="#B22234" />
      <rect y="12.3" width="24" height="1.23" fill="#B22234" />
      <rect y="14.77" width="24" height="1.23" fill="#B22234" />
      <rect width="10.2" height="8.62" fill="#3C3B6E" />
      <circle cx="2.2" cy="2.1" r="0.6" fill="#FFFFFF" />
      <circle cx="5.1" cy="2.1" r="0.6" fill="#FFFFFF" />
      <circle cx="8.0" cy="2.1" r="0.6" fill="#FFFFFF" />
      <circle cx="3.65" cy="4.3" r="0.6" fill="#FFFFFF" />
      <circle cx="6.55" cy="4.3" r="0.6" fill="#FFFFFF" />
      <circle cx="2.2" cy="6.5" r="0.6" fill="#FFFFFF" />
      <circle cx="5.1" cy="6.5" r="0.6" fill="#FFFFFF" />
      <circle cx="8.0" cy="6.5" r="0.6" fill="#FFFFFF" />
    </svg>
  );
}

const OPTIONS: { id: Language; code: string; labelPt: string; labelEn: string }[] = [
  { id: 'pt', code: 'BR', labelPt: 'Português (Brasil)', labelEn: 'Portuguese (Brazil)' },
  { id: 'en', code: 'EN', labelPt: 'Inglês (EN)', labelEn: 'English (US)' },
];

export function LanguageSwitch({ variant = 'horizontal' }: LanguageSwitchProps) {
  const { lang, setLang, tr } = useI18n();

  if (variant === 'rail') {
    return (
      <div
        role="group"
        aria-label={tr('Idioma da interface', 'Interface language')}
        className="w-full p-0.5 rounded-lg border border-studio-border bg-studio-elevated/70 flex flex-col gap-0.5"
      >
        {OPTIONS.map((opt) => {
          const active = lang === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => setLang(opt.id)}
              aria-pressed={active}
              title={tr(opt.labelPt, opt.labelEn)}
              className={`w-full py-1 px-1.5 rounded-md flex items-center justify-center gap-1.5 text-[10px] font-semibold font-mono transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-signal ${
                active
                  ? 'bg-studio-surface text-studio-ink shadow-xs ring-1 ring-signal/55'
                  : 'text-studio-muted opacity-65 hover:opacity-100 hover:text-studio-ink'
              }`}
            >
              {opt.id === 'pt' ? (
                <BrazilFlag className="w-3.5 h-2.5" />
              ) : (
                <UsFlag className="w-3.5 h-2.5" />
              )}
              <span>{opt.code}</span>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      role="group"
      aria-label={tr('Idioma da interface', 'Interface language')}
      className="inline-flex items-center p-0.5 rounded-lg border border-studio-border bg-studio-surface"
    >
      {OPTIONS.map((opt) => {
        const active = lang === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => setLang(opt.id)}
            aria-pressed={active}
            title={tr(opt.labelPt, opt.labelEn)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold font-mono transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-signal ${
              active
                ? 'bg-studio-elevated text-studio-ink shadow-xs ring-1 ring-signal/45'
                : 'text-studio-muted opacity-70 hover:opacity-100 hover:text-studio-ink'
            }`}
          >
            {opt.id === 'pt' ? (
              <BrazilFlag className="w-4 h-3" />
            ) : (
              <UsFlag className="w-4 h-3" />
            )}
            <span>{opt.code}</span>
          </button>
        );
      })}
    </div>
  );
}
