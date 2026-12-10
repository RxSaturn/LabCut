import React, { useImperativeHandle, useRef, forwardRef, useEffect } from 'react';
import type { ActiveTool, PreviewBackdrop } from '../pdi/types';

export type LoupeMultiplier = 2 | 3 | 4;

export interface LoupePointerPayload {
  visible: boolean;
  clientX: number;
  clientY: number;
  pane: 'orig' | 'res' | 'slider';
  imgX: number;
  imgY: number;
  imgWidth: number;
  imgHeight: number;
  displayScale: number;
  splitPercent?: number;
  hex?: string | null;
}

export interface PrecisionLoupeHandle {
  updatePointer: (payload: LoupePointerPayload) => void;
  hide: () => void;
  redraw: () => void;
}

interface PrecisionLoupeOverlayProps {
  multiplier: LoupeMultiplier;
  activeTool: ActiveTool;
  brushRadius: number;
  backdrop: PreviewBackdrop;
  getSourceElements: (pane: 'orig' | 'res' | 'slider') => {
    primary: HTMLImageElement | null;
    secondary?: HTMLImageElement | null;
    overlay?: HTMLCanvasElement | null;
  };
}

const LOUPE_SIZE = 180;
const LOUPE_RADIUS = LOUPE_SIZE / 2;

function drawScaledCheckerboard(
  ctx: CanvasRenderingContext2D,
  isDark: boolean,
  imgX: number,
  imgY: number,
  loupePixelScale: number,
  multiplier: LoupeMultiplier
) {
  const tileSize = Math.max(6, Math.round(8 * multiplier));
  const c1 = isDark ? '#161619' : '#e6e5e0';
  const c2 = isDark ? '#232329' : '#d3d1ca';

  ctx.fillStyle = c1;
  ctx.fillRect(0, 0, LOUPE_SIZE, LOUPE_SIZE);

  // World-locked phase so checkerboard moves smoothly with pointer rather than swimming
  const phaseX = (((imgX * loupePixelScale) % (tileSize * 2)) + tileSize * 2) % (tileSize * 2);
  const phaseY = (((imgY * loupePixelScale) % (tileSize * 2)) + tileSize * 2) % (tileSize * 2);
  const startX = -phaseX - tileSize;
  const startY = -phaseY - tileSize;

  ctx.fillStyle = c2;
  for (let y = startY, row = 0; y < LOUPE_SIZE + tileSize; y += tileSize, row++) {
    for (let x = startX, col = 0; x < LOUPE_SIZE + tileSize; x += tileSize, col++) {
      if (((row + col) & 1) === 0) {
        ctx.fillRect(x, y, tileSize, tileSize);
      }
    }
  }
}

function drawCroppedSource(
  ctx: CanvasRenderingContext2D,
  source: HTMLImageElement | HTMLCanvasElement,
  imgX: number,
  imgY: number,
  imgW: number,
  imgH: number,
  sourceRadiusImg: number
) {
  const idealSx = imgX - sourceRadiusImg;
  const idealSy = imgY - sourceRadiusImg;
  const idealSw = sourceRadiusImg * 2;
  const idealSh = sourceRadiusImg * 2;

  const sx = Math.max(0, idealSx);
  const sy = Math.max(0, idealSy);
  const ex = Math.min(imgW, idealSx + idealSw);
  const ey = Math.min(imgH, idealSy + idealSh);
  const sw = ex - sx;
  const sh = ey - sy;

  if (sw <= 0 || sh <= 0) return;

  // Map image-space coordinates to source element's intrinsic dimensions (handles naturalWidth !== canvas.width safely)
  const intrinsicW =
    source instanceof HTMLImageElement ? source.naturalWidth || imgW : source.width || imgW;
  const intrinsicH =
    source instanceof HTMLImageElement ? source.naturalHeight || imgH : source.height || imgH;
  if (intrinsicW <= 0 || intrinsicH <= 0) return;

  const scaleX = intrinsicW / Math.max(1, imgW);
  const scaleY = intrinsicH / Math.max(1, imgH);

  const dx = ((sx - idealSx) / idealSw) * LOUPE_SIZE;
  const dy = ((sy - idealSy) / idealSh) * LOUPE_SIZE;
  const dw = (sw / idealSw) * LOUPE_SIZE;
  const dh = (sh / idealSh) * LOUPE_SIZE;

  ctx.drawImage(
    source,
    sx * scaleX,
    sy * scaleY,
    sw * scaleX,
    sh * scaleY,
    dx,
    dy,
    dw,
    dh
  );
}

/**
 * Zero-lag GPU-accelerated circular magnifier loupe overlay.
 * All pointer movement, positioning (translate3d), and cropped canvas rendering
 * run inside requestAnimationFrame via refs with zero React re-renders per pointermove.
 */
export const PrecisionLoupeOverlay = forwardRef<PrecisionLoupeHandle, PrecisionLoupeOverlayProps>(
  function PrecisionLoupeOverlay(
    { multiplier, activeTool, brushRadius, backdrop, getSourceElements },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const hexChipRef = useRef<HTMLDivElement | null>(null);
    const hexSwatchRef = useRef<HTMLSpanElement | null>(null);
    const hexTextRef = useRef<HTMLSpanElement | null>(null);

    const stateRef = useRef<LoupePointerPayload>({
      visible: false,
      clientX: -9999,
      clientY: -9999,
      pane: 'res',
      imgX: 0,
      imgY: 0,
      imgWidth: 1,
      imgHeight: 1,
      displayScale: 1,
      splitPercent: 50,
      hex: null,
    });

    const propsRef = useRef({
      multiplier,
      activeTool,
      brushRadius,
      backdrop,
      getSourceElements,
    });
    propsRef.current = { multiplier, activeTool, brushRadius, backdrop, getSourceElements };

    const rafIdRef = useRef<number | null>(null);

    const renderFrame = () => {
      rafIdRef.current = null;
      const container = containerRef.current;
      const canvas = canvasRef.current;
      if (!container || !canvas) return;

      const s = stateRef.current;
      if (!s.visible) {
        container.style.opacity = '0';
        return;
      }

      const {
        multiplier: mult,
        activeTool: tool,
        brushRadius: radiusImg,
        backdrop: bg,
        getSourceElements: getSources,
      } = propsRef.current;

      // GPU-only positioning (no layout reflow)
      const tx = s.clientX - LOUPE_RADIUS;
      const ty = s.clientY - LOUPE_RADIUS;
      container.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
      container.style.opacity = '1';

      // Retina DPR canvas backing store
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const targetPixelSize = Math.round(LOUPE_SIZE * dpr);
      if (canvas.width !== targetPixelSize || canvas.height !== targetPixelSize) {
        canvas.width = targetPixelSize;
        canvas.height = targetPixelSize;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, LOUPE_SIZE, LOUPE_SIZE);

      // Circular lens clip
      ctx.beginPath();
      ctx.arc(LOUPE_RADIUS, LOUPE_RADIUS, LOUPE_RADIUS, 0, Math.PI * 2);
      ctx.clip();

      const effectiveScale = Math.max(0.05, s.displayScale);
      const loupePixelScale = effectiveScale * mult;
      const sourceRadiusImg = LOUPE_RADIUS / loupePixelScale;
      const isDarkDoc = document.documentElement.classList.contains('dark');

      // 1. Loupe background matching pane/backdrop
      if (s.pane === 'orig') {
        ctx.fillStyle = isDarkDoc ? '#0d0d0f' : '#f2f1ec';
        ctx.fillRect(0, 0, LOUPE_SIZE, LOUPE_SIZE);
      } else if (bg === 'checker') {
        drawScaledCheckerboard(ctx, isDarkDoc, s.imgX, s.imgY, loupePixelScale, mult);
      } else if (bg === 'dark') {
        ctx.fillStyle = '#08080A';
        ctx.fillRect(0, 0, LOUPE_SIZE, LOUPE_SIZE);
      } else if (bg === 'light') {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, LOUPE_SIZE, LOUPE_SIZE);
      } else {
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, LOUPE_SIZE, LOUPE_SIZE);
      }

      // 2. Single cropped drawImage pass (pixel-sharp nearest-neighbor when effective pixel scale >= 2)
      ctx.imageSmoothingEnabled = loupePixelScale < 2;
      if (ctx.imageSmoothingEnabled) {
        ctx.imageSmoothingQuality = 'high';
      }

      const sources = getSources(s.pane);
      if (s.pane === 'slider' && sources.primary && sources.secondary) {
        // Right side: processed cutout (primary), Left side: original (secondary) clipped at split line
        if (sources.primary.complete && sources.primary.naturalWidth > 0) {
          drawCroppedSource(
            ctx,
            sources.primary,
            s.imgX,
            s.imgY,
            s.imgWidth,
            s.imgHeight,
            sourceRadiusImg
          );
        }
        const splitImgX = ((s.splitPercent ?? 50) / 100) * s.imgWidth;
        const splitLoupeX = LOUPE_RADIUS + (splitImgX - s.imgX) * loupePixelScale;
        if (splitLoupeX > 0 && sources.secondary.complete && sources.secondary.naturalWidth > 0) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, 0, Math.min(LOUPE_SIZE, splitLoupeX), LOUPE_SIZE);
          ctx.clip();
          ctx.fillStyle = isDarkDoc ? '#0d0d0f' : '#f2f1ec';
          ctx.fillRect(0, 0, Math.min(LOUPE_SIZE, splitLoupeX), LOUPE_SIZE);
          drawCroppedSource(
            ctx,
            sources.secondary,
            s.imgX,
            s.imgY,
            s.imgWidth,
            s.imgHeight,
            sourceRadiusImg
          );
          ctx.restore();
        }
        if (splitLoupeX > 0 && splitLoupeX < LOUPE_SIZE) {
          ctx.strokeStyle = '#f05d38';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(splitLoupeX, 0);
          ctx.lineTo(splitLoupeX, LOUPE_SIZE);
          ctx.stroke();
        }
      } else {
        if (sources.primary && sources.primary.complete && sources.primary.naturalWidth > 0) {
          drawCroppedSource(
            ctx,
            sources.primary,
            s.imgX,
            s.imgY,
            s.imgWidth,
            s.imgHeight,
            sourceRadiusImg
          );
        }
        // Composite live in-progress brush stroke preview canvas directly inside the loupe
        if (sources.overlay && sources.overlay.width > 0 && sources.overlay.height > 0) {
          drawCroppedSource(
            ctx,
            sources.overlay,
            s.imgX,
            s.imgY,
            s.imgWidth,
            s.imgHeight,
            sourceRadiusImg
          );
        }
      }

      // 3. Tool-specific scaled precision overlays inside the circular lens
      ctx.imageSmoothingEnabled = true;

      if (tool === 'erase' || tool === 'restore') {
        const scaledRadius = radiusImg * loupePixelScale;
        const toolColor = tool === 'erase' ? '#ef4d52' : '#16b389';
        const toolTint = tool === 'erase' ? 'rgba(239, 77, 82, 0.11)' : 'rgba(22, 179, 137, 0.11)';

        // Scaled brush boundary circle (clips cleanly to 180px circle if larger than lens)
        ctx.beginPath();
        ctx.arc(LOUPE_RADIUS, LOUPE_RADIUS, Math.max(2, scaledRadius), 0, Math.PI * 2);
        ctx.fillStyle = toolTint;
        ctx.fill();

        ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
        ctx.lineWidth = 2.6;
        ctx.stroke();

        ctx.strokeStyle = toolColor;
        ctx.lineWidth = 1.6;
        ctx.stroke();

        // Tiny 3px center crosshair dot so center alignment is never lost
        ctx.beginPath();
        ctx.arc(LOUPE_RADIUS, LOUPE_RADIUS, 2.2, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
        ctx.fill();

        ctx.beginPath();
        ctx.arc(LOUPE_RADIUS, LOUPE_RADIUS, 1.5, 0, Math.PI * 2);
        ctx.fillStyle = toolColor;
        ctx.fill();
      } else if (tool === 'eyedropper') {
        // Exact 1-image-pixel highlight box scaled proportionally + crisp crosshair
        const pxSize = Math.max(4, loupePixelScale);
        const snapOffsetX =
          loupePixelScale >= 3
            ? (Math.floor(s.imgX) - s.imgX) * loupePixelScale
            : -pxSize / 2;
        const snapOffsetY =
          loupePixelScale >= 3
            ? (Math.floor(s.imgY) - s.imgY) * loupePixelScale
            : -pxSize / 2;
        const boxX = LOUPE_RADIUS + snapOffsetX;
        const boxY = LOUPE_RADIUS + snapOffsetY;
        const cx = boxX + pxSize / 2;
        const cy = boxY + pxSize / 2;
        const gap = pxSize / 2 + 4;
        const armOuter = Math.min(LOUPE_RADIUS - 12, gap + 18);

        // Crosshair arms (dark casing + crisp white core for readability on any color)
        const drawArms = (stroke: string, width: number) => {
          ctx.strokeStyle = stroke;
          ctx.lineWidth = width;
          ctx.beginPath();
          ctx.moveTo(cx - armOuter, cy);
          ctx.lineTo(cx - gap, cy);
          ctx.moveTo(cx + gap, cy);
          ctx.lineTo(cx + armOuter, cy);
          ctx.moveTo(cx, cy - armOuter);
          ctx.lineTo(cx, cy - gap);
          ctx.moveTo(cx, cy + gap);
          ctx.lineTo(cx, cy + armOuter);
          ctx.stroke();
        };
        drawArms('rgba(0, 0, 0, 0.55)', 2.4);
        drawArms('rgba(255, 255, 255, 0.92)', 1.1);

        // 1-image-pixel target highlight box
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.72)';
        ctx.lineWidth = 2.4;
        ctx.strokeRect(boxX, boxY, pxSize, pxSize);

        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(boxX, boxY, pxSize, pxSize);
      } else {
        // Subtle precision center crosshair dot in Pan/View mode
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(LOUPE_RADIUS - 6, LOUPE_RADIUS);
        ctx.lineTo(LOUPE_RADIUS + 6, LOUPE_RADIUS);
        ctx.moveTo(LOUPE_RADIUS, LOUPE_RADIUS - 6);
        ctx.lineTo(LOUPE_RADIUS, LOUPE_RADIUS + 6);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(LOUPE_RADIUS - 6, LOUPE_RADIUS);
        ctx.lineTo(LOUPE_RADIUS + 6, LOUPE_RADIUS);
        ctx.moveTo(LOUPE_RADIUS, LOUPE_RADIUS - 6);
        ctx.lineTo(LOUPE_RADIUS, LOUPE_RADIUS + 6);
        ctx.stroke();
      }

      ctx.restore();

      // Update optional eyedropper HEX readout DOM refs directly (zero React re-renders)
      if (hexChipRef.current && hexSwatchRef.current && hexTextRef.current) {
        if (tool === 'eyedropper' && s.hex) {
          hexChipRef.current.style.display = 'inline-flex';
          hexSwatchRef.current.style.backgroundColor = s.hex;
          hexTextRef.current.textContent = s.hex;
        } else {
          hexChipRef.current.style.display = 'none';
        }
      }
    };

    const scheduleRender = () => {
      if (rafIdRef.current !== null) return;
      rafIdRef.current = requestAnimationFrame(renderFrame);
    };

    useImperativeHandle(
      ref,
      () => ({
        updatePointer(payload: LoupePointerPayload) {
          stateRef.current = payload;
          scheduleRender();
        },
        hide() {
          if (!stateRef.current.visible) return;
          stateRef.current = { ...stateRef.current, visible: false };
          scheduleRender();
        },
        redraw() {
          if (!stateRef.current.visible) return;
          scheduleRender();
        },
      }),
      []
    );

    // Immediately redraw whenever multiplier, tool, brushRadius, or backdrop updates
    useEffect(() => {
      if (stateRef.current.visible) {
        scheduleRender();
      }
    }, [multiplier, activeTool, brushRadius, backdrop]);

    useEffect(() => {
      return () => {
        if (rafIdRef.current !== null) {
          cancelAnimationFrame(rafIdRef.current);
          rafIdRef.current = null;
        }
        if (canvasRef.current) {
          canvasRef.current.width = 0;
          canvasRef.current.height = 0;
        }
      };
    }, []);

    return (
      <div
        ref={containerRef}
        aria-hidden="true"
        style={{
          width: LOUPE_SIZE,
          height: LOUPE_SIZE,
          opacity: 0,
          transform: 'translate3d(-9999px, -9999px, 0)',
          border: '2px solid rgba(255, 255, 255, 0.95)',
          boxShadow: 'inset 0 0 0 1px rgba(15, 23, 42, 0.18), 0 8px 24px rgba(15, 23, 42, 0.22)',
        }}
        className="fixed top-0 left-0 z-50 rounded-full pointer-events-none will-change-transform select-none"
      >
        <canvas
          ref={canvasRef}
          style={{ width: LOUPE_SIZE, height: LOUPE_SIZE }}
          className="block w-full h-full rounded-full"
        />

        {/* Subtle inner rim overlay for glass crispness */}
        <div
          style={{ boxShadow: 'inset 0 0 0 1px rgba(15, 23, 42, 0.18)' }}
          className="absolute inset-0 rounded-full pointer-events-none"
        />

        {/* Compact inner bottom magnification tag + optional live HEX readout */}
        <div className="absolute bottom-2 left-1/2 -translate-x-1/2 flex items-center gap-1 pointer-events-none">
          <span className="px-1.5 py-0.5 rounded-full bg-[#141416]/82 text-white font-mono text-[10px] font-semibold leading-none tabular-nums border border-white/15 backdrop-blur-[2px]">
            {multiplier}x
          </span>
          <div
            ref={hexChipRef}
            style={{ display: 'none' }}
            className="items-center gap-1 px-1.5 py-0.5 rounded-full bg-[#141416]/86 text-white font-mono text-[10px] font-medium leading-none border border-white/15 backdrop-blur-[2px]"
          >
            <span
              ref={hexSwatchRef}
              className="w-2.5 h-2.5 rounded-full border border-white/40 shrink-0"
            />
            <span ref={hexTextRef} />
          </div>
        </div>
      </div>
    );
  }
);
