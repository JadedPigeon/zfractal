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
  const interesting = (name: string) => name.startsWith('df64') || name.startsWith('double shows');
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
