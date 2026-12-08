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
    name.startsWith('df64') || name.startsWith('double shows') || name.startsWith('Newton basins') || name.startsWith('IFS view');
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
  await expect(page.locator('.formula-editor:not(.lsystem-editor) .formula-error')).toContainText("Unknown function 'sni'");
  await expect(hud).toContainText('z ← z^2 + c'); // still the last good formula

  await box.fill('z^3 + c^2 - 0.4');
  await expect(page.locator('.formula-editor:not(.lsystem-editor) .formula-error')).toBeHidden();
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

test('IFS: draws until finished; dragging a map edits it and the link', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });

  await page.goto('/#f=ifs');
  const hud = page.locator('#hud');
  await expect(hud).toContainText('IFS  4 maps');
  await expect(hud).toContainText('finished', { timeout: 60_000 });
  const before = decodeURIComponent(page.url());
  expect(before).toContain('im=');

  // Pick a preset from the panel, then drag the selected map's center.
  await page.locator('.lil-controller:visible', { hasText: 'Load preset' }).locator('select').selectOption('Heighway dragon');
  await expect(hud).toContainText('IFS  2 maps');
  await expect(hud).toContainText('finished', { timeout: 60_000 });
  const handle = page.locator('.map-handle.move');
  const box = (await handle.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  // Big, quick steps: the pointer runs ahead of the handle, so this only
  // works if the handle keeps hold of the pointer (pointer capture).
  for (let i = 1; i <= 6; i++) {
    await page.mouse.move(x + 30 * i, y - 15 * i);
    await page.waitForTimeout(30);
  }
  await page.mouse.up();
  await expect
    .poll(async () => {
      const b = (await handle.boundingBox())!;
      return Math.hypot(b.x + b.width / 2 - (x + 180), b.y + b.height / 2 - (y - 90));
    })
    .toBeLessThan(2);
  await expect(hud).toContainText('finished', { timeout: 60_000 });
  await expect(hud).not.toHaveClass(/error/);
  // The first map moved (the dragon's first map starts centered at -0.373885, 0.160246);
  // its shape and the second map stayed.
  await expect.poll(() => decodeURIComponent(page.url())).toMatch(/im=0\.5,-0\.5,0\.5,0\.5,(?!-0\.373885,)[-\d.]+,[-\d.]+,1;/);
  expect(decodeURIComponent(page.url())).toContain(';-0.5,-0.5,0.5,-0.5,0.373949,-0.053394,1');

  expect(errors).toEqual([]);
});

test('IFS: Export PNG downloads a screen-size PNG', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/#f=ifs');
  await expect(page.locator('#hud')).toContainText('IFS');
  await page.getByText('Export', { exact: true }).click(); // open the folder
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 100_000 }),
    page.getByRole('button', { name: 'Export PNG' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^zfractal-ifs-\d{8}-\d{6}\.png$/);
  const stream = await download.createReadStream();
  const chunks: Uint8Array[] = [];
  for await (const c of stream) chunks.push(c as Uint8Array);
  const png = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  chunks.reduce((at, c) => (png.set(c, at), at + c.length), 0);
  const header = new DataView(png.buffer);
  const size = page.viewportSize()!;
  const dpr = await page.evaluate(() => window.devicePixelRatio);
  expect(header.getUint32(16)).toBe(Math.round(size.width * dpr));
  expect(header.getUint32(20)).toBe(Math.round(size.height * dpr));
  await expect(page.locator('#progress')).toBeHidden();

  expect(errors).toEqual([]);
});

test('L-system: presets, live rule edits with mistakes pointed out, line limit, export', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });

  await page.goto('/#f=lsystem');
  const hud = page.locator('#hud');
  await expect(hud).toContainText('L-system  depth 6 · 6,048 lines');

  await page.locator('.lil-controller:visible', { hasText: 'Load preset' }).locator('select').selectOption('Koch snowflake');
  await expect(hud).toContainText('depth 5 · 3,072 lines');
  await expect.poll(() => decodeURIComponent(page.url())).toContain('la=F--F--F');

  // A mistake keeps the last drawing and points at the spot; fixing it redraws.
  const rules = page.locator('.lsystem-editor textarea');
  await rules.fill('F = F+F--F+F]');
  await expect(page.locator('.lsystem-editor .formula-error')).toContainText('This ] has no [ before it');
  await expect(rules).toHaveClass(/bad/);
  await expect(hud).toContainText('the text has a mistake');
  await expect(hud).toContainText('3,072 lines');
  await rules.fill('F = F+F-F');
  await expect(page.locator('.lsystem-editor .formula-error')).toBeHidden();
  await expect(hud).toContainText('depth 5 · 729 lines'); // 3 sides x 3^5
  await expect.poll(() => new URLSearchParams(new URL(page.url()).hash.slice(1)).get('lr')).toBe('F = F+F-F');

  // Too deep for the line limit: the deepest depth that fits is drawn.
  await page.goto('/#f=lsystem&la=F&lr=F%3DFF&ld=25');
  await expect(hud).toContainText('depth 19 · 524,288 lines');
  await expect(hud).toContainText('depth 25 would be 33.6M lines, over the line limit');

  await page.getByText('Export', { exact: true }).click(); // open the folder
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 100_000 }),
    page.getByRole('button', { name: 'Export PNG' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^zfractal-lsystem-\d{8}-\d{6}\.png$/);
  await expect(page.locator('#progress')).toBeHidden();

  expect(errors).toEqual([]);
});
