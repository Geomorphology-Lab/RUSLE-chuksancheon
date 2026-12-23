import { gzipSync } from 'node:zlib';
import { describe as suite, expect, it } from 'vitest';
import type { Layer, Manifest, RainFile } from '@/types/data';
import { toCsv } from '@/utils/download';
import { num } from '@/utils/format';
import { breakIndex, colorizer, passesFilter } from '@/utils/palette';
import { expandRain, rollingSum, totals } from '@/utils/rain';
import { cellAt, cellCentre, cellsInPolygon, RasterStore } from '@/utils/raster';
import { commonMask, describe, spearman } from '@/utils/stats';
import { lonLatToUtm, utmToLonLat } from '@/utils/utm';
import { resolveBase } from '../../vite.config';

const T: [number, number, number, number, number, number] = [20, 0, 645320, 0, -20, 4071120];
const grid = { crs: 'EPSG:32652', transform: T, width: 3, height: 2, corners: [] as never, basinPixels: 5, basinAreaKm2: 0 };

suite('UTM zone 52N', () => {
  it('agrees with PROJ', () => {
    // pyproj EPSG:32652 -> EPSG:4326
    for (const [e, n, lon, lat] of [[645320, 4071120, 130.6283942, 36.77473547], [648420, 4068060, 130.66252296, 36.74668136]]) {
      const p = utmToLonLat(e, n);
      expect(p[0]).toBeCloseTo(lon, 7); expect(p[1]).toBeCloseTo(lat, 7);
      const q = lonLatToUtm(lon, lat);
      expect(Math.hypot(q[0] - e, q[1] - n)).toBeLessThan(0.01);
    }
  });
});

suite('statistics', () => {
  it('ignores NoData and never reads it as 0', () => {
    const s = describe([1, NaN, 3, 2])!;
    expect([s.n, s.mean, s.min, s.median]).toEqual([3, 2, 1, 2]);
    expect(describe([NaN])).toBeNull();
  });
  it('matches numpy percentiles', () => expect(describe([1, 2, 3, 4, 10])!.p90).toBeCloseTo(7.6, 10));
  it('keeps only cells valid on every date', () => expect([...commonMask([1, NaN, 3], [1, 2, NaN])]).toEqual([1, 0, 0]));
  it('ranks ties in Spearman', () => { expect(spearman([1, 2, 3, 4], [10, 20, 30, 40])).toBeCloseTo(1); expect(spearman([1, 2, 2, 3], [3, 2, 2, 1])).toBeCloseTo(-1); });
});

suite('rasters', () => {
  const layer = (id: string, more: Partial<Layer>): Layer => ({ id, group: 'g', title: { en: id, ko: id }, kind: 'continuous', temporal: 'static', ...more });
  const file = (id: string, v: number[], temporal: Layer['temporal'] = 'static', key = 'static') => layer(id, { temporal, asset: { dtype: 'float32', nodata: null, files: { [key]: `${id}@${key}:${v.join()}` } } });
  const manifest = {
    grid, conditions: { PRE: '2025-03-14' }, layers: [
      file('k_factor', [1, 1, 1, 1, 1, 1]), file('ls_factor', [2, 2, 2, 2, 2, 2]), file('dem', [1, 1, 1, 1, 1, NaN]),
      file('c_factor', [0.1, NaN, 0, 0.2, 1, 0.5], 'dated', '2025-03-14'), layer('rusle_a', { temporal: 'dated', derive: { op: 'rusle', r: 'date' } }), layer('rusle_a_fixed', { temporal: 'dated', derive: { op: 'rusle', r: 'fixed' } }),
    ],
  } as unknown as Manifest;
  const load = (p: string) => { const b = gzipSync(new Uint8Array(Float32Array.from(p.split(':')[1].split(','), Number).buffer)); return Promise.resolve(new Uint8Array(b).buffer); };
  const store = new RasterStore(manifest, { fixed: { value: null }, byDate: { '2025-03-14': 100 }, monthly: [], conditions: {}, method: null, p: 1 }, load);
  it('computes A = R K LS C P and keeps NoData', async () => { const a = [...await store.grid('rusle_a', '2025-03-14')]; expect(a[0]).toBeCloseTo(20, 4); expect(a[1]).toBeNaN(); expect(a[2]).toBe(0); expect(a[4]).toBe(200); });
  it('reports a layer without its inputs as unavailable', () => { expect(store.available('rusle_a_fixed', '2025-03-14')).toBe(false); expect(store.available('rusle_a', '2025-04-08')).toBe(false); });
  it('finds cells and polygons by cell centre', () => {
    const c = cellCentre(grid, 4);
    expect([c.easting, c.northing]).toEqual([645350, 4071090]);
    expect(cellAt(grid, c.lon, c.lat)?.index).toBe(4);
    const ring = ([[645321, 4071119], [645355, 4071119], [645355, 4071081], [645321, 4071081]] as const).map(([e, n]) => utmToLonLat(e, n));
    expect([...cellsInPolygon(grid, ring as [number, number][])]).toEqual([1, 1, 0, 1, 1, 0]);
  });
});

suite('legend', () => {
  const a = { id: 'a', kind: 'continuous', breaks: [0, 5, 10], palette: 'erosion' } as Layer;
  it('puts a value on a class limit into the upper class', () => { expect(breakIndex([0, 5, 10], 5)).toBe(1); expect(breakIndex([0, 5, 10], 999)).toBe(2); });
  it('hides filtered classes', () => { expect(passesFilter(a, 7, { hidden: [1] })).toBe(false); expect(passesFilter(a, 3, { hidden: [1] })).toBe(true); });
  it('does not colour unknown classes', () => expect(colorizer({ kind: 'categorical', classes: [{ id: 1, en: '', ko: '', color: '#ffffff' }] } as unknown as Layer)(9)).toBeNull());
});

suite('rain', () => {
  const f: RainFile = { station: { network: 'x', id: '0' }, timezone: 'Asia/Seoul', start: '2025-01-01T00:00', hours: 48, wet: [[0, 1], [30, 2]], missing: [[5, 6]] };
  it('leaves windows with a missing hour empty', () => { const { mm } = expandRain(f), r = rollingSum(mm, 24); expect(r[23]).toBeNaN(); expect(r[28]).toBeNaN(); expect(r[30]).toBe(2); });
  it('reports completeness with daily totals', () => { const { t0, mm } = expandRain(f), d = totals(t0, mm, 'day'); expect(d.map((x) => [x.key, x.mm])).toEqual([['2025-01-01', 1], ['2025-01-02', 2]]); expect(d[0].completeness).toBeCloseTo((100 * 23) / 24); });
});

suite('output', () => {
  it('writes NoData as an empty CSV cell and disarms formulas', () => expect(toCsv(['a', 'b'], [[NaN, '=1+1'], [0, 'x,"y"']], ['c'])).toBe('# c\r\na,b\r\n,\'=1+1\r\n0,"x,""y"""\r\n'));
  it('formats numbers', () => { expect(num(-1234.5, 1)).toBe('−1,234.5'); expect(num(undefined)).toBe('–'); expect(num(0.2, 1, true)).toBe('+0.2'); });
  it('uses the repository path', () => { expect(resolveBase({})).toBe('/RUSLE-chuksancheon/'); expect(resolveBase({ GITHUB_REPOSITORY: 'x/Other' })).toBe('/Other/'); expect(resolveBase({ BASE_PATH: '/' })).toBe('/'); });
});
