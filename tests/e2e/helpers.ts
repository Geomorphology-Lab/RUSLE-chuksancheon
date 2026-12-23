import { expect, type Page } from '@playwright/test';

export const PAGES = [['', 'Overview', '개요'], ['map', 'Map Explorer', '지도 탐색'], ['vegetation', 'Vegetation Recovery', '식생 회복'], ['erosion', 'Soil Erosion', '토양침식'], ['meteorology', 'Meteorology', '기상'], ['sites', 'Sampling Sites', '채취지점'], ['terrain', 'Terrain Analysis', '지형 분석'], ['survey', 'Field Survey', '현장조사'], ['methods', 'Data & Methods', '자료 및 방법']] as const;

/** Collects console errors and failed requests. GPU driver chatter of headless Chromium is not an app message. */
export function watch(page: Page): string[] {
  const out: string[] = [];
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !m.text().includes('GL Driver Message')) out.push(`${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => out.push(`pageerror: ${e.message}`));
  page.on('requestfailed', (r) => { if (r.failure()?.errorText !== 'net::ERR_ABORTED') out.push(`request: ${r.url()}`); });
  return out;
}
export async function open(page: Page, route: string, heading: string) {
  await page.goto(`#/${route}`);
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeAttached();
  await expect(page.getByText('Loading…')).toHaveCount(0);
}
export const mapReady = (page: Page) => expect(page.getByTestId('map').first()).toHaveAttribute('data-ready', 'true');
