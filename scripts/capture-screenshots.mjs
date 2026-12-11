#!/usr/bin/env node
/**
 * LabCut — Deterministic Retina UI Screenshot Capture Script (Zero Runtime Impact)
 *
 * Captures all 5 Light-Mode PNG assets referenced in README.md and docs/screenshots/README.md
 * against the production `dist/` bundle served via `vite preview --port 4173`.
 *
 * Prerequisites (one-time local setup):
 *   npx playwright install chromium
 *   npm run build
 *
 * Usage:
 *   node scripts/capture-screenshots.mjs
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_INDEX = path.join(ROOT_DIR, 'dist', 'index.html');
const OUT_DIR = path.join(ROOT_DIR, 'docs', 'screenshots');

const PREVIEW_HOST = '127.0.0.1';
const PREVIEW_PORT = 4173;
const PREVIEW_URL = `http://${PREVIEW_HOST}:${PREVIEW_PORT}`;

const VIEWPORT = { width: 1440, height: 900 };
const DEVICE_SCALE_FACTOR = 2;

async function loadPlaywright() {
  for (const pkg of ['playwright', 'playwright-core']) {
    try {
      const mod = await import(pkg);
      if (mod?.chromium) return mod;
    } catch {
      // Try next package candidate
    }
  }
  console.error(
    '\n[capture-screenshots] Playwright is not installed in this environment.\n' +
      'Run locally:\n' +
      '  npm i -D playwright && npx playwright install chromium\n' +
      '  npm run build && node scripts/capture-screenshots.mjs\n'
  );
  process.exit(1);
}

function startPreviewServer() {
  const isWin = process.platform === 'win32';
  const cmd = isWin ? 'npx.cmd' : 'npx';
  const args = [
    'vite',
    'preview',
    '--port',
    String(PREVIEW_PORT),
    '--strictPort',
    '--host',
    PREVIEW_HOST,
  ];

  const child = spawn(cmd, args, {
    cwd: ROOT_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, FORCE_COLOR: '0' },
  });

  child.stderr.on('data', (chunk) => {
    const text = chunk.toString();
    if (text.toLowerCase().includes('error') || text.includes('EADDRINUSE')) {
      process.stderr.write(`[vite preview] ${text}`);
    }
  });

  return child;
}

async function waitForServer(url, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Server not listening yet
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${url} after ${timeoutMs}ms.`);
}

async function waitForCutoutReady(page, expectedNamePart = null, timeoutMs = 30_000) {
  await page.waitForFunction(
    (namePart) => {
      const img = document.querySelector('img[alt^="Sem fundo —"]');
      if (!img) return false;
      const alt = img.getAttribute('alt') || '';
      if (namePart && !alt.includes(namePart)) return false;
      const src = img.getAttribute('src') || '';
      if (!src.startsWith('blob:')) return false;
      return img.complete && img.naturalWidth > 0;
    },
    expectedNamePart,
    { timeout: timeoutMs }
  );

  // Wait for any transient pipeline progress shimmer bar to clear
  await page
    .waitForFunction(
      () => document.querySelector('.pipeline-shimmer-bar') === null,
      null,
      { timeout: timeoutMs }
    )
    .catch(() => {});

  // Allow CSS transitions and foil reveal animation to settle cleanly
  await page.waitForTimeout(350);
}

async function waitAnimationFrames(page, count = 3) {
  await page.evaluate(
    (n) =>
      new Promise((resolve) => {
        let i = 0;
        const tick = () => {
          i += 1;
          if (i >= n) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    count
  );
}

async function run() {
  if (!fs.existsSync(DIST_INDEX)) {
    console.error(
      '[capture-screenshots] Missing dist/index.html. Run `npm run build` first.'
    );
    process.exit(1);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const { chromium } = await loadPlaywright();

  console.log(`[1/6] Starting vite preview on ${PREVIEW_URL}...`);
  const previewProc = startPreviewServer();

  let browser = null;
  const cleanup = async () => {
    if (browser) {
      await browser.close().catch(() => {});
      browser = null;
    }
    if (previewProc && !previewProc.killed) {
      previewProc.kill('SIGTERM');
    }
  };

  process.on('SIGINT', async () => {
    await cleanup();
    process.exit(130);
  });
  process.on('SIGTERM', async () => {
    await cleanup();
    process.exit(143);
  });

  try {
    await waitForServer(PREVIEW_URL);

    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: DEVICE_SCALE_FACTOR,
      locale: 'pt-BR',
      colorScheme: 'light',
      reducedMotion: 'no-preference',
    });

    // Guarantee a deterministic first-load Light Mode + Shortcut Badges ON state
    await context.addInitScript(() => {
      try {
        localStorage.clear();
      } catch {
        // ignore
      }
    });

    const page = await context.newPage();
    await page.goto(PREVIEW_URL, { waitUntil: 'networkidle' });

    // Load all bundled CC0 Openverse studio samples
    const loadSamplesBtn = page.getByRole('button', {
      name: /Abrir \d+ fotos de amostra/i,
    });
    await loadSamplesBtn.waitFor({ state: 'visible', timeout: 15_000 });
    await loadSamplesBtn.click();

    // Wait for initial batch photo (`camera-vintage-azul.jpg`) cutout to finish
    await waitForCutoutReady(page, 'camera-vintage-azul.jpg', 45_000);
    // Let initial foil sweep finish cleanly so shot 01 shows crisp studio cutout + badges
    await page.waitForTimeout(1200);
    await page.mouse.move(12, 12);

    // -------------------------------------------------------------------------
    // SHOT 01: Default Light Mode Workspace + Tactile <kbd> Shortcut Badges ON
    // -------------------------------------------------------------------------
    const shot1 = path.join(OUT_DIR, '01-workspace-light-shortcuts.png');
    await page.screenshot({ path: shot1, type: 'png' });
    console.log(`[2/6] Captured ${path.relative(ROOT_DIR, shot1)}`);

    // Switch to `bule-porcelana-gradiente.jpg` (index 3) for Shots 02-05:
    // bright studio gradient sweep + enclosed handle loop ideal for luminance slider,
    // precision 3x edge loupe, Furos popup, and B&W Silhouette hole audit!
    for (let step = 0; step < 3; step += 1) {
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(180);
    }
    await waitForCutoutReady(page, 'bule-porcelana-gradiente.jpg', 30_000);
    await page.waitForTimeout(900);

    // -------------------------------------------------------------------------
    // SHOT 02: Color Eraser (W) + Luminance-Guarded Alcance Slider + 3x Loupe (Z)
    // -------------------------------------------------------------------------
    await page.keyboard.press('w');
    await page.waitForTimeout(200);

    // Sample a bright pale background pixel on the original left pane so the
    // luminance-aware (L > 0.72) slate contrast fallback track activates cleanly
    const origImg = page.locator('img[alt^="Original —"]').first();
    const origBox = await origImg.boundingBox();
    if (!origBox) throw new Error('Could not resolve Original image bounding box.');

    await page.mouse.click(
      origBox.x + origBox.width * 0.14,
      origBox.y + origBox.height * 0.16
    );
    await waitForCutoutReady(page, 'bule-porcelana-gradiente.jpg', 25_000);
    await page.waitForTimeout(400);

    // Enable Circle Zoom Loupe (Z) and select 3x magnification
    await page.keyboard.press('z');
    await page.waitForTimeout(220);
    const loupe3xBtn = page.locator('button[title*="3x"]').first();
    if (await loupe3xBtn.isVisible()) {
      await loupe3xBtn.click();
      await page.waitForTimeout(180);
    }

    // Hover over the teapot spout/handle contour on the right cutout pane
    const resImg = page.locator('img[alt^="Sem fundo —"]').first();
    const resBox = await resImg.boundingBox();
    if (!resBox) throw new Error('Could not resolve Cutout image bounding box.');

    await page.mouse.move(
      resBox.x + resBox.width * 0.68,
      resBox.y + resBox.height * 0.48,
      { steps: 8 }
    );
    await waitAnimationFrames(page, 4);
    await page.waitForTimeout(200);

    const shot2 = path.join(OUT_DIR, '02-precision-loupe-color-erase.png');
    await page.screenshot({ path: shot2, type: 'png' });
    console.log(`[3/6] Captured ${path.relative(ROOT_DIR, shot2)}`);

    // -------------------------------------------------------------------------
    // SHOT 03: Independent Hover-Triggered Frosted Contextual Popup (Furos)
    // -------------------------------------------------------------------------
    await page.keyboard.press('z'); // Turn off loupe
    await page.waitForTimeout(150);
    await page.keyboard.press('Escape'); // Return to Pan (Mover)
    await page.waitForTimeout(200);

    const furosBtn = page
      .locator('button')
      .filter({ hasText: /^Furos$/ })
      .first();
    await furosBtn.hover();
    await page
      .locator('[role="dialog"][aria-label*="furos" i]')
      .waitFor({ state: 'visible', timeout: 5_000 });
    await page.waitForTimeout(300);

    const shot3 = path.join(OUT_DIR, '03-contextual-popups-holes-backdrop.png');
    await page.screenshot({ path: shot3, type: 'png' });
    console.log(`[4/6] Captured ${path.relative(ROOT_DIR, shot3)}`);

    // -------------------------------------------------------------------------
    // SHOT 04: Silhouette Alpha Inspection Mode (S) in Side-by-Side Comparison
    // -------------------------------------------------------------------------
    await page.mouse.move(12, 12);
    await page.waitForTimeout(380); // Allow Furos hover-close timer to finish

    const prevResSrc = await resImg.getAttribute('src');
    await page.keyboard.press('s');

    // Wait for lazy GET_ALPHA silhouette blob URL to swap in & decode
    await page
      .waitForFunction(
        (prev) => {
          const img = document.querySelector('img[alt^="Sem fundo —"]');
          if (!img) return false;
          const src = img.getAttribute('src') || '';
          return src.startsWith('blob:') && src !== prev && img.complete && img.naturalWidth > 0;
        },
        prevResSrc,
        { timeout: 15_000 }
      )
      .catch(() => {});
    await page.waitForTimeout(450);

    const shot4 = path.join(OUT_DIR, '04-silhouette-alpha-inspection.png');
    await page.screenshot({ path: shot4, type: 'png' });
    console.log(`[5/6] Captured ${path.relative(ROOT_DIR, shot4)}`);

    // -------------------------------------------------------------------------
    // SHOT 05: Batch Export Confirmation Modal (PNG / JPEG / WebP / PDF / ZIP)
    // -------------------------------------------------------------------------
    await page.keyboard.press('s'); // Exit Silhouette back to clean transparent cutout
    await page.waitForTimeout(350);

    // Open ExportConfirmModal via keyboard shortcut Ctrl+S (or left rail Download CTA)
    await page.keyboard.press('Control+s');
    const exportDialog = page.locator('[role="dialog"][aria-labelledby="export-confirm-title"]');
    const openedViaShortcut = await exportDialog
      .waitFor({ state: 'visible', timeout: 2_500 })
      .then(() => true)
      .catch(() => false);

    if (!openedViaShortcut) {
      await page
        .locator('aside[aria-label*="Navegação"] button')
        .filter({ hasText: /Baixar/i })
        .first()
        .click();
      await exportDialog.waitFor({ state: 'visible', timeout: 5_000 });
    }
    await page.waitForTimeout(380);

    const shot5 = path.join(OUT_DIR, '05-foil-shimmer-cutout-export.png');
    await page.screenshot({ path: shot5, type: 'png' });
    console.log(`[6/6] Captured ${path.relative(ROOT_DIR, shot5)}`);

    console.log('\nAll 5 Retina Light-Mode screenshots captured cleanly in docs/screenshots/!');
  } finally {
    await cleanup();
  }
}

run().catch((err) => {
  console.error('[capture-screenshots] Failed:', err);
  process.exit(1);
});
