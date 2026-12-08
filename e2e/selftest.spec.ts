// Runs the in-browser self-test page under headless Firefox and fails if any
// check fails. Headless rendering here is software (no real GPU), so this
// catches shader compile errors and broken render paths, not driver quirks:
// open selftest.html in your own browser for those.

import { expect, test } from '@playwright/test';
import type { SelfTestReport } from '../src/selftest';

test('GPU self-test page passes', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/selftest.html');
  await page.waitForFunction(() => window.__selftest?.done === true, null, { timeout: 110_000 });
  const report = (await page.evaluate(() => window.__selftest)) as SelfTestReport;

  console.log(report.env);
  console.log(`passed ${report.passed}, failed ${report.failed}, skipped ${report.skipped}`);
  const interesting = (name: string) =>
    name.startsWith('df64') || name.startsWith('double shows') || name.startsWith('Newton basins');
  for (const r of report.results.filter((x) => x.status !== 'pass' || interesting(x.name))) {
    console.log(`${r.status.toUpperCase()}  ${r.name}: ${r.detail}`);
  }

  expect(errors).toEqual([]);
  expect(report.results.filter((r) => r.status === 'fail')).toEqual([]);
  expect(report.passed).toBeGreaterThan(0);
  // Headless rendering is software with exact IEEE rounding, so every df64
  // guard level should work here.
  expect(report.results.filter((r) => r.name.startsWith('df64') && r.status !== 'pass')).toEqual([]);
});

test('app loads and renders without errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });

  await page.goto('/');
  const hud = page.locator('#hud');
  await expect(hud).toContainText('zoom');
  await expect(hud).not.toHaveClass(/error/);

  // Switch fractal and coloring through the URL and make sure it still renders.
  await page.goto('/#f=burningShip&x=-0.4&y=0.45&r=1.2&cm=distance');
  await expect(hud).toContainText('Burning Ship');
  await expect(hud).not.toHaveClass(/error/);

  expect(errors).toEqual([]);
});

test('typing a formula shows mistakes and renders valid ones', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });

  await page.goto('/#f=custom');
  const hud = page.locator('#hud');
  await expect(hud).toContainText('z ← z^2 + c');
  const box = page.locator('.formula-row input').first();

  await box.fill('z^2 + sni(c)');
  await expect(page.locator('.formula-error')).toContainText("Unknown function 'sni'");
  await expect(hud).toContainText('z ← z^2 + c'); // still the last good formula

  await box.fill('z^3 + c^2 - 0.4');
  await expect(page.locator('.formula-error')).toBeHidden();
  await expect(hud).toContainText('z ← z^3 + c^2 - 0.4');
  await expect(hud).not.toHaveClass(/error/);
  await expect.poll(() => decodeURIComponent(page.url())).toContain('fx=z^3+++c^2+-+0.4');

  expect(errors).toEqual([]);
});

test('Export PNG downloads a screen-size PNG', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/');
  await expect(page.locator('#hud')).toContainText('zoom');
  await page.getByText('Export', { exact: true }).click(); // open the folder
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export PNG' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^zfractal-mandelbrot-\d{8}-\d{6}\.png$/);

  const stream = await download.createReadStream();
  const chunks: Uint8Array[] = [];
  for await (const c of stream) chunks.push(c as Uint8Array);
  const png = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  chunks.reduce((at, c) => (png.set(c, at), at + c.length), 0);
  expect(String.fromCharCode(...png.subarray(1, 4))).toBe('PNG');
  // Width and height sit at bytes 16-23 of the IHDR chunk.
  const header = new DataView(png.buffer);
  const size = page.viewportSize()!;
  const dpr = await page.evaluate(() => window.devicePixelRatio);
  expect(header.getUint32(16)).toBe(Math.round(size.width * dpr));
  expect(header.getUint32(20)).toBe(Math.round(size.height * dpr));
  await expect(page.locator('#progress')).toBeHidden();

  expect(errors).toEqual([]);
});
