import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

export type Language = 'pt' | 'en';

interface I18nContextValue {
  lang: Language;
  setLang: (next: Language) => void;
  toggleLang: () => void;
  /** Inline concise bilingual helper: returns Portuguese when lang === 'pt', English when lang === 'en'. */
  tr: (pt: string, en: string) => string;
}

const STORAGE_KEY = 'labcut-lang';

const I18nContext = createContext<I18nContextValue>({
  lang: 'pt',
  setLang: () => {},
  toggleLang: () => {},
  tr: (pt) => pt,
});

export function getInitialLanguage(): Language {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'en' || saved === 'pt') return saved;
  } catch {
    // ignore storage errors
  }
  return 'pt';
}

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Language>(getInitialLanguage);

  const setLang = useCallback((next: Language) => {
    setLangState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleLang = useCallback(() => {
    setLangState((prev) => {
      const next: Language = prev === 'pt' ? 'en' : 'pt';
      try {
        localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.lang = lang === 'pt' ? 'pt-BR' : 'en';
    document.title =
      lang === 'pt'
        ? 'LabCut — Remoção de Fundo em Lote'
        : 'LabCut — Batch Background Removal';
  }, [lang]);

  const tr = useCallback((pt: string, en: string) => (lang === 'pt' ? pt : en), [lang]);

  return (
    <I18nContext.Provider value={{ lang, setLang, toggleLang, tr }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n() {
  return useContext(I18nContext);
}
