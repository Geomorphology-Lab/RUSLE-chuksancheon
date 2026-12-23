import { useTx } from '@/i18n';
import type { Layer } from '@/types/data';
import { NONE, num } from '@/utils/format';
import { digitsOf } from '@/maps/value';
import { KeyValue } from './ui';
import type { Stats } from '@/utils/stats';

export function StatsTable({ s, layer, areaHa }: { s: Partial<Stats>; layer: Layer; areaHa: number | null }) {
  const tx = useTx(), d = digitsOf(layer), u = layer.unit && layer.unit !== '–' ? layer.unit : undefined;
  // A mean direction cannot be averaged arithmetically, so circular layers list only their extent.
  const rows: [string, string, string?][] = layer.circular ? [] : [
    [tx('Mean', '평균'), num(s.mean, d), u], [tx('Median', '중앙값'), num(s.median, d), u], [tx('Standard deviation', '표준편차'), num(s.sd, d), u],
    [tx('Minimum', '최솟값'), num(s.min, d), u], [tx('Maximum', '최댓값'), num(s.max, d), u], ['P90', num(s.p90, d), u], ['P95', num(s.p95, d), u],
  ];
  // Packages deliver fixed percentiles; a missing one is left out rather than shown empty.
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i][1] === NONE) rows.splice(i, 1);
  if (layer.unit === 't ha⁻¹ yr⁻¹' && !layer.id.startsWith('delta') && s.mean !== undefined && areaHa) rows.push([tx('Estimated total soil loss', '추정 총 토양유실량'), num(s.mean * areaHa, 0), 't yr⁻¹']);
  rows.push([tx('Valid area', '유효 면적'), num(areaHa, 1), 'ha'], [tx('Valid pixels', '유효 픽셀'), num(s.n, 0)]);
  return <KeyValue rows={rows} />;
}
