import React from 'react';

export type ShortcutBadgePosition =
  | 'bottom-center'
  | 'top-center'
  | 'top-right'
  | 'top-right-outer'
  | 'top-right-rim'
  | 'bottom-right';

export type ShortcutBadgeVariant = 'default' | 'micro' | 'symbol';

interface ShortcutBadgeProps {
  keys: string;
  position?: ShortcutBadgePosition;
  variant?: ShortcutBadgeVariant;
  staggerIndex?: number;
  ariaLabel?: string;
  title?: string;
  className?: string;
}

const POSITION_CLASSES: Record<ShortcutBadgePosition, string> = {
  'bottom-center': '-bottom-[9px] left-1/2 -translate-x-1/2',
  'top-center': '-top-[9px] left-1/2 -translate-x-1/2',
  'top-right': '-top-[6px] -right-[4px]',
  'top-right-outer': '-top-[5px] -right-[6px]',
  'top-right-rim': '-top-[8px] -right-[9px]',
  'bottom-right': '-bottom-[5px] -right-[5px]',
};

/**
 * Tactile keycap shortcut badge rendered with semantic <kbd>, native monospace typography,
 * GPU-composited pop-in reveal, and a one-shot diagonal foil shimmer sweep on mount.
 * Renders a crisp inline SVG spacebar tray icon for "␣" and compact micro sizing for "Esc".
 */
export function ShortcutBadge({
  keys,
  position = 'bottom-center',
  variant,
  staggerIndex = 0,
  ariaLabel,
  title,
  className = '',
}: ShortcutBadgeProps) {
  const popDelayMs = Math.max(0, staggerIndex) * 20;
  const shimmerDelayMs = 120 + Math.max(0, staggerIndex) * 35;

  const isSpacebar = keys === '␣';
  const resolvedVariant: ShortcutBadgeVariant =
    variant ??
    (isSpacebar
      ? 'symbol'
      : keys.toLowerCase() === 'esc'
        ? 'micro'
        : 'default');

  const variantClass =
    resolvedVariant === 'micro'
      ? 'kbd-badge--micro'
      : resolvedVariant === 'symbol'
        ? 'kbd-badge--symbol'
        : '';

  return (
    <kbd
      aria-label={ariaLabel}
      aria-hidden={ariaLabel ? undefined : true}
      title={title}
      style={
        {
          '--kbd-pop-delay': `${popDelayMs}ms`,
          '--kbd-shimmer-delay': `${shimmerDelayMs}ms`,
        } as React.CSSProperties
      }
      className={`kbd-badge ${variantClass} absolute ${POSITION_CLASSES[position]} z-20 ${className}`}
    >
      {isSpacebar ? (
        <svg
          width="10"
          height="6"
          viewBox="0 0 10 6"
          fill="none"
          aria-hidden="true"
          className="block shrink-0"
        >
          <path
            d="M1 1.5V4.5H9V1.5"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ) : (
        keys
      )}
    </kbd>
  );
}
