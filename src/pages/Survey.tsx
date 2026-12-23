import { useMemo, useState } from 'react';
import { useCsv } from '@/components/common';
import { CsvButton, Field, PageHead, Panel, Unavailable } from '@/components/ui';
import { useData, useDate } from '@/hooks/data';
import { useApp } from '@/hooks/store';
import { useTx } from '@/i18n';
import { LazyMap } from '@/maps/LazyMap';
import { daysBetween, NONE, num } from '@/utils/format';

export default function Survey() {
  const tx = useTx(), d = useData(), date = useDate(), csv = useCsv(), { layer, overlays, toggleOverlay } = useApp();
  const [on, setOn] = useState(''), [site, setSite] = useState(''), recs = d.survey?.records;
  const rows = useMemo(() => (recs ?? []).filter((r) => (!on || r.date === on) && (!site || r.siteId === site)).map((r) => {
    // Closest satellite value at the site, valid pixels only
    const s = Object.entries(d.sites?.sites.find((x) => x.id === r.siteId)?.series.ndvi ?? {}).filter(([, v]) => v !== null).sort(([a], [b]) => Math.abs(daysBetween(r.date, a)) - Math.abs(daysBetween(r.date, b)))[0];
    return { ...r, ndvi: s?.[1] ?? null, ndviDate: s?.[0] ?? null };
  }), [recs, on, site, d.sites]);
  const [open, setOpen] = useState<string | null>(null), shot = rows.find((r) => r.id === open);
  return (
    <>
      <PageHead title={tx('Field Survey', '현장조사')} sub={tx('Survey records and photos, with the closest valid satellite observation.', '현장조사 기록과 사진, 가장 가까운 유효 위성 관측값입니다.')} />
      {!recs?.length ? <Panel title={tx('Survey records', '조사 기록')}><Unavailable reason={tx('No approved survey records in this data source.', '현재 자료에 공개 승인된 조사 기록이 없습니다.')} /></Panel> : (
        <div className="grid gap-3 xl:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
          <Panel flush title={tx('Survey records', '조사 기록')} sub={`${rows.length} / ${recs.length}`} actions={<>
            <Field label={tx('Survey', '조사일')}><select className="control num" value={on} onChange={(e) => setOn(e.target.value)}><option value="">{tx('All', '전체')}</option>{[...new Set(recs.map((r) => r.date))].map((x) => <option key={x}>{x}</option>)}</select></Field>
            <Field label={tx('Site', '지점')}><select className="control" value={site} onChange={(e) => setSite(e.target.value)}><option value="">{tx('All', '전체')}</option>{[...new Set(recs.map((r) => r.siteId))].map((x) => <option key={x}>{x}</option>)}</select></Field>
            <CsvButton onClick={() => csv('field_survey', ['id', 'date', 'site', 'surveyor', 'soil_moisture_pct', 'litter_depth_cm', 'ground_cover_pct', 'nearest_ndvi', 'nearest_ndvi_date', 'note'], rows.map((r) => [r.id, r.date, r.siteId, r.surveyor, r.soilMoisturePct, r.litterDepthCm, r.groundCoverPct, r.ndvi, r.ndviDate, r.note]))} /></>}>
            <div className="max-h-[36rem] overflow-auto"><table className="data-table text-[13px]"><thead><tr><th>{tx('Date', '날짜')}</th><th>{tx('Site', '지점')}</th><th className="!text-right">{tx('Soil moisture (%)', '토양수분 (%)')}</th><th className="!text-right">{tx('Litter (cm)', '낙엽층 (cm)')}</th><th className="!text-right">{tx('Cover (%)', '피복 (%)')}</th><th className="!text-right">{tx('NDVI (nearest)', 'NDVI (최근접)')}</th><th>{tx('Photo', '사진')}</th></tr></thead>
              <tbody>{rows.map((r) => <tr key={r.id}><td className="num whitespace-nowrap">{r.date}</td><td>{r.siteId}</td><td className="n">{num(r.soilMoisturePct, 1)}</td><td className="n">{num(r.litterDepthCm, 1)}</td><td className="n">{num(r.groundCoverPct, 0)}</td><td className="n whitespace-nowrap">{num(r.ndvi, 3)}{r.ndviDate && <span className="ml-1 text-[11.5px] text-muted">{num(daysBetween(r.date, r.ndviDate), 0, true)} d</span>}</td>
                <td>{r.photos.length ? <button type="button" className="text-teal underline underline-offset-2" onClick={() => setOpen(r.id)}>{tx('View', '보기')}</button> : NONE}</td></tr>)}</tbody></table></div>
          </Panel>
          <div className="flex min-w-0 flex-col gap-3">
            <Panel flush title={tx('Survey locations', '조사 위치')} actions={(['survey', 'photos'] as const).map((k) => <label key={k} className="flex items-center gap-1.5"><input type="checkbox" checked={overlays[k]} onChange={() => toggleOverlay(k)} />{k === 'survey' ? tx('Surveys', '조사') : tx('Photos', '사진')}</label>)}><LazyMap layerId={layer} date={date} className="h-[22rem]" /></Panel>
            <Panel title={tx('Photo', '사진')}>{shot ? <figure><img src={d.base + shot.photos[0]} alt={`${shot.siteId} ${shot.date}`} className="max-h-80 w-full object-contain" /><figcaption className="mt-1 text-[13px] text-muted">{shot.siteId} · {shot.date}{shot.note ? ` · ${shot.note}` : ''}</figcaption></figure> : <p className="text-muted">{tx('Choose View in the table.', '표에서 보기를 선택하세요.')}</p>}</Panel>
          </div>
        </div>
      )}
    </>
  );
}
