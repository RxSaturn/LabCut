import React from 'react';
import {
  Crop,
  Download,
  HelpCircle,
  Keyboard,
  Loader2,
  Moon,
  SlidersHorizontal,
  Sun,
} from 'lucide-react';
import { useI18n } from '../i18n';
import { LanguageSwitch } from './LanguageSwitch';
import { ShortcutBadge } from './ShortcutBadge';
import { PWAInstallButton } from './PWAInstallButton';
import { useDownloadQuota } from '../hooks/useDownloadQuota';

export type DrawerTab = 'adjust' | 'export';
export type CompareLayout = 'side-by-side' | 'slider' | 'result-only';

interface StudioToolRailProps {
  activeDrawer: DrawerTab | null;
  onToggleDrawer: (tab: DrawerTab) => void;
  onToggleDrawerVisibility: () => void;
  downloadTargetCount: number;
  isSubsetDownload: boolean;
  onDownloadPrimary: () => void;
  isPrimaryDownloadDisabled: boolean;
  isZipping: boolean;
  showShortcuts: boolean;
  onToggleShowShortcuts: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
  onOpenHelp: () => void;
}

export function StudioToolRail({
  activeDrawer,
  onToggleDrawer,
  onToggleDrawerVisibility,
  downloadTargetCount,
  isSubsetDownload,
  onDownloadPrimary,
  isPrimaryDownloadDisabled,
  isZipping,
  showShortcuts,
  onToggleShowShortcuts,
  isDark,
  onToggleTheme,
  onOpenHelp,
}: StudioToolRailProps) {
  const { tr } = useI18n();
  const quota = useDownloadQuota();

  const panels: {
    id: DrawerTab;
    label: string;
    icon: typeof SlidersHorizontal;
  }[] = [
    { id: 'adjust', label: tr('Recorte', 'Cutout'), icon: SlidersHorizontal },
    { id: 'export', label: tr('Exportar', 'Export'), icon: Crop },
  ];

  return (
    <aside
      aria-label={tr('Navegação do estúdio', 'Studio navigation')}
      className="w-[78px] shrink-0 h-full bg-studio-surface border-r border-studio-border flex flex-col items-center py-3 justify-between select-none z-30"
    >
      {/* Top Group: Logo Drawer Toggle + Recorte & Exportar + Direct Export CTA */}
      <div className="flex flex-col items-center gap-3 w-full px-1.5">
        <button
          type="button"
          onClick={onToggleDrawerVisibility}
          aria-expanded={activeDrawer !== null}
          title={
            activeDrawer
              ? tr('Fechar painel de opções (Tab)', 'Close options panel (Tab)')
              : tr('Abrir painel de opções (Tab)', 'Open options panel (Tab)')
          }
          aria-label={
            activeDrawer
              ? tr('Fechar painel de opções', 'Close options panel')
              : tr('Abrir painel de opções', 'Open options panel')
          }
          className={`relative w-11 h-11 rounded-xl border flex items-center justify-center transition-colors cursor-pointer ${
            activeDrawer
              ? 'bg-studio-elevated border-signal/70'
              : 'bg-studio-elevated/60 border-studio-border hover:border-studio-border-strong'
          }`}
        >
          <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" aria-hidden="true">
            <rect
              x="3"
              y="3"
              width="12"
              height="12"
              rx="2.5"
              className="stroke-studio-ink"
              strokeWidth="1.9"
            />
            <rect
              x="9"
              y="9"
              width="12"
              height="12"
              rx="2.5"
              className="fill-signal/20 stroke-signal"
              strokeWidth="1.9"
            />
            <circle cx="15" cy="15" r="2" className="fill-signal" />
          </svg>
          {showShortcuts && <ShortcutBadge keys="Tab" position="bottom-center" staggerIndex={0} />}
        </button>

        <div className="w-9 h-px bg-studio-border" aria-hidden="true" />

        {/* Streamlined Panel Tabs: Recorte & Exportar */}
        <div
          role="tablist"
          aria-label={tr('Painéis de controle', 'Control panels')}
          aria-orientation="vertical"
          className="flex flex-col items-center gap-1.5 w-full"
        >
          {panels.map((panel) => {
            const Icon = panel.icon;
            const isOpen = activeDrawer === panel.id;
            return (
              <button
                key={panel.id}
                type="button"
                role="tab"
                aria-selected={isOpen}
                onClick={() => onToggleDrawer(panel.id)}
                title={`${panel.label} (${tr('clique para abrir ou fechar · Tab', 'click to open or close · Tab')})`}
                className={`relative w-full py-2.5 px-1 rounded-xl flex flex-col items-center justify-center gap-1 transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-signal ${
                  isOpen
                    ? 'bg-studio-elevated text-studio-ink'
                    : 'text-studio-muted hover:text-studio-ink hover:bg-studio-elevated/60'
                }`}
              >
                {isOpen && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-r-full bg-signal"
                  />
                )}
                <Icon className="w-5 h-5" strokeWidth={isOpen ? 2.1 : 1.85} />
                <span className="text-[11px] font-medium leading-none tracking-tight">
                  {panel.label}
                </span>
              </button>
            );
          })}
        </div>

        <div className="w-9 h-px bg-studio-border" aria-hidden="true" />

        {/* Direct Export / Download Confirmation Trigger */}
        <button
          type="button"
          onClick={onDownloadPrimary}
          disabled={isPrimaryDownloadDisabled}
          title={
            downloadTargetCount > 1
              ? isSubsetDownload
                ? tr(
                    `Revisar e baixar as ${downloadTargetCount} fotos selecionadas (Ctrl+S)`,
                    `Review and download ${downloadTargetCount} selected photos (Ctrl+S)`
                  )
                : tr(
                    `Revisar e baixar as ${downloadTargetCount} fotos do lote (Ctrl+S)`,
                    `Review and download all ${downloadTargetCount} batch photos (Ctrl+S)`
                  )
              : tr('Revisar e baixar imagem (Ctrl+S)', 'Review and download image (Ctrl+S)')
          }
          className="relative w-full py-2.5 px-1 rounded-xl bg-signal-cta hover:bg-signal-cta-hover text-white flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shadow-sm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-signal"
        >
          {isZipping ? (
            <Loader2 className="w-[18px] h-[18px] animate-spin" />
          ) : (
            <Download className="w-[18px] h-[18px]" strokeWidth={2.2} />
          )}
          <span className="text-[10px] font-semibold leading-tight text-center tabular-nums">
            {isZipping
              ? tr('Gerando...', 'Building...')
              : downloadTargetCount > 1
                ? `${tr('Baixar', 'Save')} (${downloadTargetCount})`
                : tr('Baixar', 'Download')}
          </span>
          {showShortcuts && !isZipping && (
            <ShortcutBadge keys="Ctrl+S" position="bottom-center" staggerIndex={1} />
          )}
        </button>

        {/* Discrete Daily Download Quota Counter */}
        <div
          title={tr(
            `Restam ${quota.remaining} de ${quota.limit} downloads hoje`,
            `${quota.remaining} of ${quota.limit} downloads left today`
          )}
          className={`text-[10px] font-mono tabular-nums font-medium leading-none tracking-tight text-center ${
            quota.remaining === 0
              ? 'text-crimson'
              : quota.remaining <= 3
                ? 'text-ochre'
                : 'text-studio-subtle'
          }`}
        >
          {quota.remaining}/{quota.limit}
        </div>
      </div>

      {/* Bottom Stack: Shortcuts Toggle ABOVE Language Toggle (BR/EN) ABOVE Theme (Light/Dark) + Help */}
      <div className="flex flex-col items-center gap-2 w-full px-1.5">
        <button
          type="button"
          onClick={onToggleShowShortcuts}
          aria-pressed={showShortcuts}
          title={
            showShortcuts
              ? tr('Ocultar indicadores de atalhos na interface', 'Hide keyboard shortcut hints in the UI')
              : tr('Mostrar indicadores de atalhos na interface', 'Show keyboard shortcut hints in the UI')
          }
          aria-label={
            showShortcuts
              ? tr('Ocultar atalhos na interface', 'Hide shortcut hints')
              : tr('Mostrar atalhos na interface', 'Show shortcut hints')
          }
          className={`w-full py-2 px-1 rounded-lg border flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-signal ${
            showShortcuts
              ? 'border-signal/60 bg-signal/14 text-signal'
              : 'border-transparent text-studio-muted hover:text-studio-ink hover:bg-studio-elevated'
          }`}
        >
          <Keyboard className="w-[17px] h-[17px]" strokeWidth={showShortcuts ? 2.1 : 1.85} />
          <span className="text-[10px] font-medium leading-none">
            {tr('Atalhos', 'Shortcuts')}
          </span>
        </button>

        <LanguageSwitch variant="rail" />

        <div className="flex flex-col items-center gap-1.5 pt-2 border-t border-studio-border w-full">
          <button
            type="button"
            onClick={onToggleTheme}
            title={
              isDark
                ? tr('Alternar para modo claro', 'Switch to light mode')
                : tr('Alternar para modo escuro', 'Switch to dark mode')
            }
            aria-label={
              isDark
                ? tr('Mudar para modo claro', 'Switch to light mode')
                : tr('Mudar para modo escuro', 'Switch to dark mode')
            }
            className="w-full py-2 rounded-lg flex flex-col items-center justify-center gap-0.5 text-studio-muted hover:text-studio-ink hover:bg-studio-elevated transition-colors cursor-pointer"
          >
            {isDark ? (
              <Sun className="w-[18px] h-[18px] text-ochre" />
            ) : (
              <Moon className="w-[18px] h-[18px]" />
            )}
            <span className="text-[10px] font-medium leading-none">
              {isDark ? tr('Claro', 'Light') : tr('Escuro', 'Dark')}
            </span>
          </button>

          <PWAInstallButton variant="rail" />

          <button
            type="button"
            onClick={onOpenHelp}
            title={tr('Como usar e atalhos (?)', 'How to use & shortcuts (?)')}
            aria-label={tr('Abrir guia e atalhos', 'Open guide & shortcuts')}
            className="relative w-full py-2 rounded-lg flex flex-col items-center justify-center gap-0.5 text-studio-muted hover:text-studio-ink hover:bg-studio-elevated transition-colors cursor-pointer"
          >
            <HelpCircle className="w-[18px] h-[18px]" />
            <span className="text-[10px] font-medium leading-none">{tr('Ajuda', 'Help')}</span>
            {showShortcuts && <ShortcutBadge keys="?" position="top-right" staggerIndex={2} />}
          </button>
        </div>
      </div>
    </aside>
  );
}
