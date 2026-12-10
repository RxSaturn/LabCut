import React, { useCallback, useEffect, useRef, useState } from 'react';
import { sanitizeHexColor } from '../pdi/batchOperations';
import { useI18n } from '../i18n';

export interface HsvColor {
  h: number; // 0..360
  s: number; // 0..1
  v: number; // 0..1
}

export function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const hue = ((h % 360) + 360) % 360;
  const c = v * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = v - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];

  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  ];
}

export function hsvToHex(h: number, s: number, v: number): string {
  const [r, g, b] = hsvToRgb(h, s, v);
  const toHex = (n: number) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

export function hexToHsv(hex: string): HsvColor {
  const safe = sanitizeHexColor(hex, '#F3F4F6');
  const r = parseInt(safe.slice(1, 3), 16) / 255;
  const g = parseInt(safe.slice(3, 5), 16) / 255;
  const b = parseInt(safe.slice(5, 7), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;

  let h = 0;
  if (delta > 1e-6) {
    if (max === r) h = 60 * (((g - b) / delta) % 6);
    else if (max === g) h = 60 * ((b - r) / delta + 2);
    else h = 60 * ((r - g) / delta + 4);
  }
  if (h < 0) h += 360;

  const s = max <= 1e-6 ? 0 : delta / max;
  return { h, s, v: max };
}

const STUDIO_SWATCHES = [
  '#F4F4F5',
  '#E5E7EB',
  '#D6D3D1',
  '#18181B',
  '#FEF3C7',
  '#DBEAFE',
  '#DCFCE7',
  '#FFE4E6',
];

interface ColorWheelPickerProps {
  value: string;
  onChange: (hex: string) => void;
  compact?: boolean;
}

export function ColorWheelPicker({ value, onChange, compact = false }: ColorWheelPickerProps) {
  const { tr } = useI18n();
  const [hsv, setHsv] = useState<HsvColor>(() => hexToHsv(value));
  const [hexDraft, setHexDraft] = useState<string>(() => sanitizeHexColor(value, '#F3F4F6'));
  const wheelCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDraggingRef = useRef(false);

  const wheelSize = compact ? 112 : 124;

  // Keep internal HSV synced when parent value changes externally
  useEffect(() => {
    const clean = sanitizeHexColor(value, '#F3F4F6');
    setHexDraft(clean);
    const currentHex = hsvToHex(hsv.h, hsv.s, hsv.v);
    if (currentHex !== clean) {
      setHsv(hexToHsv(clean));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  // Paint crisp HSV Color Wheel disc at current brightness (v)
  useEffect(() => {
    const canvas = wheelCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = wheelSize;
    if (canvas.width !== size || canvas.height !== size) {
      canvas.width = size;
      canvas.height = size;
    }

    const imgData = ctx.createImageData(size, size);
    const data = imgData.data;
    const radius = size / 2;

    for (let y = 0; y < size; y++) {
      const dy = y + 0.5 - radius;
      for (let x = 0; x < size; x++) {
        const dx = x + 0.5 - radius;
        const dist = Math.hypot(dx, dy);
        const idx = (y * size + x) * 4;
        if (dist > radius) {
          data[idx + 3] = 0;
          continue;
        }
        const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
        const h = (angle + 360) % 360;
        const s = Math.min(1, dist / radius);
        const [r, g, b] = hsvToRgb(h, s, hsv.v);
        const edgeAlpha = dist > radius - 1 ? Math.max(0, (radius - dist) * 255) : 255;
        data[idx] = r;
        data[idx + 1] = g;
        data[idx + 2] = b;
        data[idx + 3] = Math.round(edgeAlpha);
      }
    }

    ctx.putImageData(imgData, 0, 0);
  }, [wheelSize, hsv.v]);

  const updateFromPointer = useCallback(
    (clientX: number, clientY: number) => {
      const canvas = wheelCanvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const radius = rect.width / 2;
      const dx = clientX - (rect.left + radius);
      const dy = clientY - (rect.top + radius);
      const dist = Math.min(radius, Math.hypot(dx, dy));
      const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
      const nextH = (angle + 360) % 360;
      const nextS = radius > 0 ? dist / radius : 0;

      const nextHsv = { h: nextH, s: nextS, v: hsv.v };
      setHsv(nextHsv);
      const nextHex = hsvToHex(nextHsv.h, nextHsv.s, nextHsv.v);
      setHexDraft(nextHex);
      onChange(nextHex);
    },
    [hsv.v, onChange]
  );

  const handleBrightnessChange = (nextV: number) => {
    const clampedV = Math.max(0.05, Math.min(1, nextV));
    const nextHsv = { ...hsv, v: clampedV };
    setHsv(nextHsv);
    const nextHex = hsvToHex(nextHsv.h, nextHsv.s, nextHsv.v);
    setHexDraft(nextHex);
    onChange(nextHex);
  };

  const handleHexInputChange = (raw: string) => {
    setHexDraft(raw);
    const trimmed = raw.trim();
    if (/^#?[0-9a-fA-F]{6}$/.test(trimmed)) {
      const clean = sanitizeHexColor(trimmed);
      setHsv(hexToHsv(clean));
      onChange(clean);
    }
  };

  const handleHexBlur = () => {
    const clean = sanitizeHexColor(hexDraft, sanitizeHexColor(value, '#F3F4F6'));
    setHexDraft(clean);
    setHsv(hexToHsv(clean));
    onChange(clean);
  };

  const rad = (hsv.h * Math.PI) / 180;
  const knobR = (wheelSize / 2) * hsv.s;
  const knobX = wheelSize / 2 + Math.cos(rad) * knobR;
  const knobY = wheelSize / 2 + Math.sin(rad) * knobR;
  const activeHex = sanitizeHexColor(value, '#F3F4F6');

  return (
    <div className="p-3 rounded-lg bg-studio-elevated/70 border border-studio-border space-y-3 overflow-hidden">
      <div
        className={
          compact
            ? 'flex flex-col items-center gap-3 w-full min-w-0'
            : 'flex flex-col sm:flex-row items-center gap-3.5 w-full min-w-0'
        }
      >
        {/* Interactive HSV Color Wheel */}
        <div
          className="relative shrink-0 rounded-full ring-1 ring-studio-border-strong shadow-inner select-none touch-none cursor-crosshair"
          style={{ width: wheelSize, height: wheelSize }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            isDraggingRef.current = true;
            updateFromPointer(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (!isDraggingRef.current) return;
            updateFromPointer(e.clientX, e.clientY);
          }}
          onPointerUp={(e) => {
            isDraggingRef.current = false;
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
          }}
          aria-label={tr('Roda de cores personalizada', 'Custom color wheel')}
        >
          <canvas
            ref={wheelCanvasRef}
            width={wheelSize}
            height={wheelSize}
            className="block rounded-full w-full h-full pointer-events-none"
          />
          <span
            aria-hidden="true"
            style={{
              left: knobX,
              top: knobY,
              backgroundColor: activeHex,
            }}
            className="absolute -translate-x-1/2 -translate-y-1/2 w-4 h-4 rounded-full border-2 border-white shadow-[0_0_0_1.5px_rgba(0,0,0,0.65)] pointer-events-none"
          />
        </div>

        {/* Brightness Slider + Hex Input (Always fits cleanly inside container) */}
        <div className="w-full flex-1 min-w-0 space-y-2.5">
          <div className="w-full min-w-0">
            <div className="flex items-center justify-between gap-2 text-[11px] mb-1">
              <span className="font-medium text-studio-muted truncate">
                {tr('Luminosidade', 'Brightness')}
              </span>
              <span className="font-mono tabular-nums text-studio-ink shrink-0">
                {Math.round(hsv.v * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={5}
              max={100}
              step={1}
              value={Math.round(hsv.v * 100)}
              onChange={(e) => handleBrightnessChange(Number(e.target.value) / 100)}
              aria-label={tr('Luminosidade da cor de fundo', 'Background color brightness')}
              className="pdi-slider w-full"
            />
          </div>

          <div className="flex items-center gap-2 w-full min-w-0">
            <label
              title={tr('Abrir seletor do sistema', 'Open system color picker')}
              className="relative w-8 h-8 rounded-md border border-studio-border-strong shrink-0 cursor-pointer overflow-hidden shadow-xs"
              style={{ backgroundColor: activeHex }}
            >
              <input
                type="color"
                value={activeHex}
                onChange={(e) => {
                  const clean = sanitizeHexColor(e.target.value);
                  setHexDraft(clean);
                  setHsv(hexToHsv(clean));
                  onChange(clean);
                }}
                aria-label={tr('Seletor de cor do sistema', 'System color picker')}
                className="opacity-0 absolute inset-0 w-full h-full cursor-pointer"
              />
            </label>
            <input
              type="text"
              value={hexDraft}
              onChange={(e) => handleHexInputChange(e.target.value)}
              onBlur={handleHexBlur}
              maxLength={7}
              spellCheck={false}
              aria-label={tr('Código hexadecimal da cor', 'Color hex code')}
              className="flex-1 min-w-0 w-full px-2.5 py-1.5 rounded-md bg-studio-surface border border-studio-border-strong font-mono text-xs text-studio-ink uppercase focus:outline-none focus:border-signal"
            />
          </div>
        </div>
      </div>

      {/* Quick Studio Swatches */}
      <div className="flex items-center justify-between gap-1.5 flex-wrap pt-2 border-t border-studio-border/60">
        {STUDIO_SWATCHES.map((swatch) => {
          const isCurrent = activeHex === swatch;
          return (
            <button
              key={swatch}
              type="button"
              onClick={() => {
                setHexDraft(swatch);
                setHsv(hexToHsv(swatch));
                onChange(swatch);
              }}
              title={swatch}
              aria-label={tr(`Aplicar cor ${swatch}`, `Apply color ${swatch}`)}
              style={{ backgroundColor: swatch }}
              className={`w-6 h-6 rounded-[4px] border transition-transform cursor-pointer ${
                isCurrent
                  ? 'border-signal ring-2 ring-signal/40 scale-110'
                  : 'border-black/25 dark:border-white/25 hover:scale-105'
              }`}
            />
          );
        })}
      </div>
    </div>
  );
}
