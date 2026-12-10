#!/usr/bin/env node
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
      // Try next candidate
    }
  }
  console.error('Playwright not found. Run: npm install --no-save playwright');
  process.exit(1);
}

function startPreviewServer() {
  const viteBin = path.join(ROOT_DIR, 'node_modules', 'vite', 'bin', 'vite.js');
  const child = spawn(
    process.execPath,
    [viteBin, 'preview', '--port', String(PREVIEW_PORT), '--strictPort', '--host', PREVIEW_HOST],
    {
      cwd: ROOT_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, FORCE_COLOR: '0' },
    }
  );
  return child;
}

async function waitForServer(url, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function blurActiveInput(page) {
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  });
  await page.waitForTimeout(60);
}

async function waitForAllSamplesDone(page, timeoutMs = 90_000) {
  await page.waitForFunction(
    () => {
      const btn = Array.from(document.querySelectorAll('aside button')).find((b) =>
        /Baixar\s*\(9\)/i.test(b.textContent || '')
      );
      return Boolean(btn && !btn.hasAttribute('disabled'));
    },
    null,
    { timeout: timeoutMs }
  );
  await page.waitForTimeout(3400);
}

async function waitForCutoutReady(page, expectedNamePart = null, timeoutMs = 30_000) {
  await page.waitForFunction(
    (namePart) => {
      const img = document.querySelector('img[alt^="Sem fundo —"]');
      if (!img) return false;
      const alt = img.getAttribute('alt') || '';
      if (namePart && !alt.includes(namePart)) return false;
      const src = img.getAttribute('src') || '';
      return src.startsWith('blob:') && img.complete && img.naturalWidth > 0;
    },
    expectedNamePart,
    { timeout: timeoutMs }
  );
  await page.waitForTimeout(450);
}

async function waitAnimationFrames(page, count = 4) {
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
    console.error('[capture-screenshots] Missing dist/index.html. Run `npm run build` first.');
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
      previewProc.kill();
    }
  };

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

    await context.addInitScript(() => {
      try {
        localStorage.clear();
      } catch {
        // ignore
      }
    });

    const page = await context.newPage();
    await page.goto(PREVIEW_URL, { waitUntil: 'networkidle' });

    const loadSamplesBtn = page.getByRole('button', { name: /Abrir \d+ fotos de amostra/i });
    await loadSamplesBtn.waitFor({ state: 'visible', timeout: 15_000 });
    await loadSamplesBtn.click();

    console.log('      Waiting for all 9 CC0 samples to finish processing...');
    await waitForAllSamplesDone(page, 90_000);
    await waitForCutoutReady(page, 'camera-vintage-azul.jpg', 15_000);
    await page.mouse.move(12, 12);
    await page.waitForTimeout(300);

    // SHOT 01: Clean Light-Mode Workspace + All 9 Samples Ready + Shortcut Badges
    const shot1 = path.join(OUT_DIR, '01-workspace-light-shortcuts.png');
    await page.screenshot({ path: shot1, type: 'png' });
    console.log(`[2/6] Captured ${path.relative(ROOT_DIR, shot1)}`);

    // Switch to `bule-porcelana-gradiente.jpg` (#4)
    await blurActiveInput(page);
    for (let step = 0; step < 3; step += 1) {
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(200);
    }
    await waitForCutoutReady(page, 'bule-porcelana-gradiente.jpg', 20_000);
    await page.waitForTimeout(1300);

    // SHOT 02: Color Eraser (W) + Pale Luminance-Guarded Slider (L > 0.72) + 3x Circle Loupe
    await blurActiveInput(page);
    await page.keyboard.press('w');
    await page.waitForTimeout(250);

    const origImg = page.locator('img[alt^="Original —"]').first();
    const origBox = await origImg.boundingBox();
    if (!origBox) throw new Error('Original image bounding box missing.');

    await page.mouse.click(
      origBox.x + origBox.width * 0.12,
      origBox.y + origBox.height * 0.91
    );
    await waitForCutoutReady(page, 'bule-porcelana-gradiente.jpg', 20_000);
    await page.waitForTimeout(1000);

    await blurActiveInput(page);
    const loupeToggleBtn = page.locator('button[aria-label*="Lupa de precisão"]').first();
    await loupeToggleBtn.click();
    await page.waitForTimeout(220);

    const loupe3xBtn = page.locator('button[title*="Ampliação 3x"]').first();
    await loupe3xBtn.waitFor({ state: 'visible', timeout: 5_000 });
    await loupe3xBtn.click();
    await page.waitForTimeout(200);

    const resImg = page.locator('img[alt^="Sem fundo —"]').first();
    const resBox = await resImg.boundingBox();
    if (!resBox) throw new Error('Result image bounding box missing.');

    const targetX = resBox.x + resBox.width * 0.77;
    const targetY = resBox.y + resBox.height * 0.44;
    await page.mouse.move(resBox.x + resBox.width * 0.5, resBox.y + resBox.height * 0.5, { steps: 6 });
    await page.mouse.move(targetX, targetY, { steps: 12 });
    await waitAnimationFrames(page, 6);
    await page.waitForTimeout(250);

    const shot2 = path.join(OUT_DIR, '02-precision-loupe-color-erase.png');
    await page.screenshot({ path: shot2, type: 'png' });
    console.log(`[3/6] Captured ${path.relative(ROOT_DIR, shot2)}`);

    // Clean up Shot 02 state so teapot is 100% pristine for Shots 03-05
    await loupeToggleBtn.click();
    await page.waitForTimeout(160);

    const removeSwatchBtn = page.locator('button[aria-label^="Desfazer remoção da cor"]').first();
    if (await removeSwatchBtn.isVisible()) {
      await removeSwatchBtn.click();
      await waitForCutoutReady(page, 'bule-porcelana-gradiente.jpg', 20_000);
      await page.waitForTimeout(950);
    }

    const moverBtn = page.locator('[role="toolbar"] button').filter({ hasText: /Mover/i }).first();
    await moverBtn.click();
    await page.waitForTimeout(220);

    // SHOT 03: Independent Hover-Triggered Frosted Contextual Popup (Furos)
    const furosBtn = page.locator('[role="toolbar"] button').filter({ hasText: /Furos/i }).first();
    await furosBtn.hover();
    await page
      .locator('[role="dialog"][aria-label*="furos" i]')
      .waitFor({ state: 'visible', timeout: 5_000 });
    await page.waitForTimeout(320);

    const shot3 = path.join(OUT_DIR, '03-contextual-popups-holes-backdrop.png');
    await page.screenshot({ path: shot3, type: 'png' });
    console.log(`[4/6] Captured ${path.relative(ROOT_DIR, shot3)}`);

    // SHOT 04: High-Contrast B&W Silhouette Alpha Inspection Mode (S)
    await page.mouse.move(12, 12);
    await page.waitForTimeout(420);
    await blurActiveInput(page);

    const prevResSrc = await resImg.getAttribute('src');
    const silhuetaBtn = page
      .locator('[role="toolbar"] button')
      .filter({ hasText: /Silhueta/i })
      .first();
    await silhuetaBtn.click();

    await page.waitForFunction(
      (prev) => {
        const img = document.querySelector('img[alt^="Sem fundo —"]');
        if (!img) return false;
        const src = img.getAttribute('src') || '';
        return src.startsWith('blob:') && src !== prev && img.complete && img.naturalWidth > 0;
      },
      prevResSrc,
      { timeout: 15_000 }
    );
    await page.mouse.move(12, 12);
    await page.waitForTimeout(450);

    const shot4 = path.join(OUT_DIR, '04-silhouette-alpha-inspection.png');
    await page.screenshot({ path: shot4, type: 'png' });
    console.log(`[5/6] Captured ${path.relative(ROOT_DIR, shot4)}`);

    // SHOT 05: Batch Export Confirmation Modal (All 9 Pristine Cutout Cards)
    await silhuetaBtn.click();
    await page.waitForTimeout(400);

    const railExportBtn = page
      .locator('aside[aria-label*="Navegação"] button')
      .filter({ hasText: /Baixar/i })
      .first();
    await railExportBtn.click();

    const exportDialog = page.locator('[role="dialog"][aria-labelledby="export-confirm-title"]');
    await exportDialog.waitFor({ state: 'visible', timeout: 5_000 });
	await page.mouse.move(12, 12);
	await page.waitForTimeout(420);
	const shot5 = path.join(OUT_DIR, '05-foil-shimmer-cutout-export.png');
	await page.screenshot({ path: shot5, type: 'png' });
	console.log(`[6/6] Captured ${path.relative(ROOT_DIR, shot5)}`);
	console.log('\nAll 5 Retina Light-Mode screenshots re-captured cleanly!');
	} finally {
	await cleanup();
	}
	}
	run().catch((err) => {
	console.error('[capture-screenshots] Failed:', err);
	process.exit(1);
	});
		