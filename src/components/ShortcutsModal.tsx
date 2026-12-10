import React, { useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRight,
  Brush,
  Columns2,
  Download,
  Eraser,
  Eye,
  Hand,
  Keyboard,
  Layers,
  MoveHorizontal,
  Palette,
  Pipette,
  ScanSearch,
  SlidersHorizontal,
  Upload,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n';
import { useModalFocusTrap } from '../hooks/useModalFocusTrap';

interface ShortcutsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function ShortcutsModal({ isOpen, onClose }: ShortcutsModalProps) {
  const { tr } = useI18n();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useModalFocusTrap(isOpen, dialogRef);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const workflowSteps = [
    {
      step: '01',
      title: tr('Envie suas fotos', 'Add your photos'),
      desc: tr(
        'Arraste uma ou dezenas de imagens para o estúdio ou rodapé. O fundo é removido na hora.',
        'Drag one or dozens of images into the workspace or bottom bar. Backgrounds are removed immediately.'
      ),
      icon: Upload,
      accent: 'text-signal bg-signal/12 border-signal/30',
    },
    {
      step: '02',
      title: tr('Ajuste o recorte', 'Tune the cutout'),
      desc: tr(
        'Refine tolerância, sombras e contorno no painel esquerdo até as bordas ficarem limpas.',
        'Refine tolerance, shadows, and contour in the left panel until edges look clean.'
      ),
      icon: SlidersHorizontal,
      accent: 'text-ochre bg-ochre/12 border-ochre/30',
    },
    {
      step: '03',
      title: tr('Retoque detalhes', 'Retouch details'),
      desc: tr(
        'Use Apagar cor, Borracha, Recuperar e Furos na barra superior para corrigir pontos específicos.',
        'Use Pick color, Eraser, Restore, and Holes in the top dock to clean up tricky spots.'
      ),
      icon: Brush,
      accent: 'text-viridian bg-viridian/12 border-viridian/30',
    },
    {
      step: '04',
      title: tr('Exporte o pacote', 'Export package'),
      desc: tr(
        'Escolha formato, fundo, enquadramento (Original, Sem sobras ou 1:1) e baixe tudo junto.',
        'Pick format, background, framing (Original, Trimmed, or 1:1), and download everything together.'
      ),
      icon: Download,
      accent: 'text-studio-ink bg-studio-elevated border-studio-border-strong',
    },
  ];

  const featureCards = [
    {
      title: tr('Painel Recorte (lateral esquerda)', 'Cutout panel (left sidebar)'),
      icon: MoveHorizontal,
      items: [
        {
          label: tr('Tolerância e Sombras', 'Tolerance & Shadows'),
          text: tr(
            'Aumente para limpar fundos mais escuros ou sombras projetadas; reduza se o objeto estiver sumindo.',
            'Increase to clear darker backdrops or cast shadows; lower if parts of the object start disappearing.'
          ),
        },
        {
          label: tr('Ajuste de contorno', 'Contour shift'),
          text: tr(
            'Valores negativos contraem a borda para eliminar rebarbas; positivos expandem para recuperar detalhes finos.',
            'Negative values choke the edge to trim fringes; positive values expand it to recover fine details.'
          ),
        },
        {
          label: tr('Acabamento de bordas', 'Edge refinement'),
          text: tr(
            'Suavize a transição, ajuste a firmeza do recorte, remova halos coloridos ou libere vários objetos na mesma foto.',
            'Feather the transition, tune edge firmness, remove color halos, or allow multiple objects in the same shot.'
          ),
        },
      ],
    },
    {
      title: tr('Barra de ferramentas (topo do visor)', 'Top toolbar (above viewport)'),
      icon: Eraser,
      items: [
        {
          label: tr('Apagar cor (W)', 'Erase color (W)'),
          text: tr(
            'Clique em suportes, mesas ou cores extras na foto para apagá-las e controle o alcance no painel Recorte.',
            'Click props, tables, or stray colors in the photo to remove them, then tune their range in the Cutout panel.'
          ),
        },
        {
          label: tr('Borracha (E) e Recuperar (R)', 'Eraser (E) & Restore (R)'),
          text: tr(
            'Pinte diretamente sobre a imagem para apagar sobras ou restaurar partes. Segure Ctrl + Scroll no visor para ajustar o raio na hora.',
            'Paint directly over the image to erase leftovers or restore areas. Hold Ctrl + Scroll over the viewport to resize the brush live.'
          ),
        },
        {
          label: tr('Furos, Silhueta e Fundo', 'Holes, Silhouette & Backdrop'),
          text: tr(
            'Abra vazados internos no botão Furos, confira imperfeições na Silhueta (S) e teste o recorte em fundos claro ou escuro.',
            'Cut inner background holes via Holes, inspect edges in Silhouette mode (S), and test cutouts on light or dark backdrops.'
          ),
        },
      ],
    },
    {
      title: tr('Comparação e navegação', 'Comparison & navigation'),
      icon: Columns2,
      items: [
        {
          label: tr('Modos de visualização', 'View modes'),
          text: tr(
            'Use o menu flutuante no canto superior esquerdo ou as teclas 1, 2 e 3 para alternar entre Lado a lado, Divisória e Só recorte.',
            'Use the top-left floating switcher or keys 1, 2, and 3 to toggle Side by side, Divider, and Cutout only.'
          ),
        },
        {
          label: tr('Zoom e movimento', 'Zoom & pan'),
          text: tr(
            'Role o scroll para aproximar até 400%, segure o botão direito para mover sem trocar de ferramenta ou use Espaço e 0 para centralizar.',
            'Scroll to zoom up to 400%, hold right-click to pan without switching tools, or press Space and 0 to reset view.'
          ),
        },
      ],
    },
    {
      title: tr('Lote no rodapé e exportação', 'Bottom batch bar & export'),
      icon: Layers,
      items: [
        {
          label: tr('Gerenciar várias fotos', 'Manage multiple photos'),
          text: tr(
            'Arraste novos arquivos para o rodapé, mude a ordem puxando as miniaturas e navegue com ←/→ ou A/D.',
            'Drag new files onto the footer, reorder thumbnails by dragging, and switch photos with ←/→ or A/D.'
          ),
        },
        {
          label: tr('Baixar e salvar padrão', 'Download & save defaults'),
          text: tr(
            'Exporte em PNG, JPEG, WebP ou catálogo PDF, com fundo transparente, branco, preto ou cor personalizada.',
            'Export as PNG, JPEG, WebP, or multi-page PDF with transparent, white, black, or custom color backgrounds.'
          ),
        },
      ],
    },
  ];

  const shortcutGroups: {
    title: string;
    items: { keys: string[]; sep?: '+' | '/'; desc: string }[];
  }[] = [
    {
      title: tr('Ferramentas', 'Tools'),
      items: [
        { keys: [tr('Espaço', 'Space')], desc: tr('Mover imagem', 'Pan image') },
        {
          keys: [tr('Botão direito', 'Right-click')],
          desc: tr('Segurar para mover temporariamente', 'Hold to pan temporarily'),
        },
        { keys: ['W'], desc: tr('Apagar cor (conta-gotas)', 'Erase color (eyedropper)') },
        { keys: ['E'], desc: tr('Borracha', 'Eraser') },
        { keys: ['R'], desc: tr('Recuperar', 'Restore') },
        { keys: ['Esc'], desc: tr('Voltar para Mover / limpar seleção', 'Return to Pan / clear selection') },
      ],
    },
    {
      title: tr('Retoque e pincel', 'Retouch & brush'),
      items: [
        {
          keys: ['Ctrl', 'Scroll'],
          desc: tr('Alterar raio do pincel no visor', 'Resize brush in viewport'),
        },
        { keys: ['Ctrl', 'Z'], desc: tr('Desfazer último traço', 'Undo last stroke') },
        { keys: ['Ctrl', 'Y'], desc: tr('Refazer traço desfeito', 'Redo stroke') },
      ],
    },
    {
      title: tr('Navegação e lote', 'Navigation & batch'),
      items: [
        { keys: ['← / A', '→ / D'], sep: '/', desc: tr('Foto anterior / próxima', 'Previous / next photo') },
        { keys: ['Home', 'End'], sep: '/', desc: tr('Primeira / última foto', 'First / last photo') },
        { keys: ['Ctrl', 'A'], desc: tr('Selecionar todas as fotos', 'Select all batch photos') },
        { keys: ['Ctrl', tr('Clique', 'Click')], desc: tr('Selecionar fotos individuais', 'Select individual photos') },
        { keys: ['Shift', tr('Clique', 'Click')], desc: tr('Selecionar intervalo no rodapé', 'Select range in footer') },
      ],
    },
    {
      title: tr('Visualização e exportação', 'View & export'),
      items: [
        { keys: ['Scroll'], desc: tr('Zoom de 50% a 400%', 'Zoom from 50% to 400%') },
        { keys: ['0'], desc: tr('Resetar zoom e enquadramento', 'Reset zoom & framing') },
        { keys: ['1', '2', '3'], sep: '/', desc: tr('Modos de comparação', 'Comparison view modes') },
        { keys: ['Z'], desc: tr('Alternar lupa de precisão', 'Toggle precision loupe') },
        { keys: ['Z', 'Scroll'], desc: tr('Ajustar nível da lupa (2x–4x)', 'Step loupe zoom (2x–4x)') },
        { keys: ['S'], desc: tr('Alternar silhueta P&B', 'Toggle B&W silhouette') },
        { keys: ['Tab'], desc: tr('Abrir ou fechar painel lateral', 'Toggle left options drawer') },
        { keys: ['Ctrl', 'S'], desc: tr('Abrir janela de exportação', 'Open export dialog') },
        { keys: ['?'], desc: tr('Abrir guia e atalhos', 'Open guide & shortcuts') },
      ],
    },
  ];

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/72 backdrop-blur-[3px]"
          onClick={onClose}
          role="dialog"
          aria-modal="true"
          aria-labelledby="guide-title"
        >
          <motion.div
            ref={dialogRef}
            tabIndex={-1}
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-5xl max-h-[88vh] flex flex-col rounded-2xl border border-studio-border-strong bg-studio-surface shadow-2xl overflow-hidden outline-none"
          >
            {/* Header */}
            <div className="px-5 py-4 border-b border-studio-border flex items-center justify-between gap-4 shrink-0">
              <div>
                <h2 id="guide-title" className="text-base font-semibold text-studio-ink">
                  {tr('Guia rápido do LabCut', 'LabCut Quick Guide')}
                </h2>
                <p className="text-xs text-studio-muted mt-0.5">
                  {tr(
                    'Entenda o passo a passo do recorte, o papel de cada ferramenta e os atalhos para trabalhar mais rápido.',
                    'Learn the cutout workflow step by step, what each tool does, and shortcuts to work faster.'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label={tr('Fechar guia rápido', 'Close quick guide')}
                className="p-1.5 rounded-lg text-studio-muted hover:text-studio-ink hover:bg-studio-elevated transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 2-Column Body */}
            <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[1.45fr_0.95fr] divide-y lg:divide-y-0 lg:divide-x divide-studio-border overflow-hidden">
              {/* LEFT: Visual Workflow + Tool Explanations */}
              <div className="overflow-y-auto studio-scroll p-5 space-y-5">
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-studio-subtle">
                      {tr('Fluxo recomendado', 'Recommended workflow')}
                    </h3>
                    <span className="text-[11px] text-studio-muted">
                      {tr('Tudo roda localmente no navegador', 'Runs 100% locally in your browser')}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {workflowSteps.map((item, idx) => {
                      const Icon = item.icon;
                      return (
                        <div
                          key={item.step}
                          className="relative p-3 rounded-xl border border-studio-border bg-studio-elevated/45 flex items-start gap-3"
                        >
                          <div
                            className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${item.accent}`}
                          >
                            <Icon className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono text-[10px] font-bold text-studio-subtle">
                                {item.step}
                              </span>
                              <h4 className="text-xs font-semibold text-studio-ink">
                                {item.title}
                              </h4>
                              {idx < workflowSteps.length - 1 && (
                                <ArrowRight className="w-3 h-3 text-studio-subtle hidden sm:inline opacity-50" />
                              )}
                            </div>
                            <p className="text-[11px] text-studio-muted mt-1 leading-relaxed">
                              {item.desc}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>

                {/* Quick Visual Legend of Top Bar Icons */}
                <section className="p-3 rounded-xl border border-studio-border bg-studio-canvas/55">
                  <div className="text-[11px] font-semibold text-studio-ink mb-2">
                    {tr('Resumo visual da barra superior', 'Top toolbar quick legend')}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-studio-muted">
                    {[
                      { icon: Hand, label: tr('Mover', 'Pan') },
                      { icon: Pipette, label: tr('Apagar cor', 'Erase color') },
                      { icon: Eraser, label: tr('Borracha', 'Eraser') },
                      { icon: Brush, label: tr('Recuperar', 'Restore') },
                      { icon: ScanSearch, label: tr('Furos', 'Holes') },
                      { icon: Eye, label: tr('Silhueta', 'Silhouette') },
                      { icon: Palette, label: tr('Fundo', 'Backdrop') },
                    ].map((badge) => {
                      const BadgeIcon = badge.icon;
                      return (
                        <span
                          key={badge.label}
                          className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-studio-surface border border-studio-border text-studio-ink font-medium"
                        >
                          <BadgeIcon className="w-3.5 h-3.5 text-signal shrink-0" />
                          <span>{badge.label}</span>
                        </span>
                      );
                    })}
                  </div>
                </section>

                {/* Detailed Feature Cards */}
                <section className="space-y-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-studio-subtle">
                    {tr('O que faz cada opção principal', 'What each main control does')}
                  </h3>

                  <div className="grid grid-cols-1 gap-3">
                    {featureCards.map((card) => {
                      const CardIcon = card.icon;
                      return (
                        <div
                          key={card.title}
                          className="p-3.5 rounded-xl border border-studio-border bg-studio-surface space-y-2.5"
                        >
                          <div className="flex items-center gap-2">
                            <CardIcon className="w-4 h-4 text-signal shrink-0" />
                            <h4 className="text-xs font-semibold text-studio-ink">{card.title}</h4>
                          </div>
                          <div className="space-y-2">
                            {card.items.map((entry) => (
                              <div key={entry.label} className="text-xs leading-relaxed">
                                <span className="font-semibold text-studio-ink">{entry.label}: </span>
                                <span className="text-studio-muted">{entry.text}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              </div>

              {/* RIGHT: Dedicated Keyboard Shortcuts Sidebar */}
              <aside className="overflow-y-auto studio-scroll p-5 bg-studio-canvas/55 space-y-5">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-signal/12 border border-signal/30 flex items-center justify-center text-signal shrink-0">
                    <Keyboard className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-studio-ink leading-tight">
                      {tr('Atalhos de teclado', 'Keyboard shortcuts')}
                    </h3>
                    <p className="text-[11px] text-studio-muted">
                      {tr('Funcionam a qualquer momento no visor', 'Work anytime while viewing images')}
                    </p>
                  </div>
                </div>

                <div className="space-y-4">
                  {shortcutGroups.map((group) => (
                    <div key={group.title} className="space-y-1.5">
                      <h4 className="text-[11px] font-semibold uppercase tracking-wider text-studio-subtle">
                        {group.title}
                      </h4>
                      <div className="rounded-xl border border-studio-border bg-studio-surface divide-y divide-studio-border">
                        {group.items.map((shortcut) => (
                          <div
                            key={shortcut.desc}
                            className="px-3 py-2 flex items-center justify-between gap-3 text-xs"
                          >
                            <span className="text-studio-muted leading-snug">{shortcut.desc}</span>
                            <div className="flex items-center gap-1 shrink-0">
                              {shortcut.keys.map((keyLabel, idx) => (
                                <React.Fragment key={`${shortcut.desc}-${keyLabel}`}>
                                  {idx > 0 && (
                                    <span className="text-[10px] text-studio-subtle font-mono">
                                      {shortcut.sep ?? '+'}
                                    </span>
                                  )}
                                  <kbd className="min-w-[24px] text-center px-1.5 py-0.5 rounded-md border border-studio-border-strong bg-studio-elevated font-mono text-[11px] font-semibold text-studio-ink shadow-[0_1px_0_rgba(0,0,0,0.18)] whitespace-nowrap">
                                    {keyLabel}
                                  </kbd>
                                </React.Fragment>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </aside>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
