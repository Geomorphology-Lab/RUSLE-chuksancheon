import type { MethodVersion, ModelRole, RSource, StudyConfig } from '@/types/data';
import type { ContractLayer } from './types';

/** Variable without the window length some names end with. */
export const baseVariable = (v: string) => v.replace(/_\d+d$/, '');
/** Results that change with the C factor coefficients. Indices, terrain, R, K and LS do not. */
const DEPENDENT = new Set(['C', 'A', 'A_fixed', 'A_dynamic', 'A_event', 'A_ratio', 'delta_A', 'persistence_type']);
export const dependsOnMethod = (l: ContractLayer) => DEPENDENT.has(baseVariable(l.variable));
export const isSoilLoss = (l: ContractLayer) => ['A', 'A_fixed', 'A_dynamic'].includes(baseVariable(l.variable));

const ROLES: ModelRole[] = ['primary', 'legacy', 'sensitivity', 'unresolved'];
const role = (v: unknown): ModelRole => (ROLES.includes(v as ModelRole) ? (v as ModelRole) : 'unresolved');
const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const matches = (id: string, pattern: string) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(id);

export function rSourceOf(id: string): RSource {
  return /event/.test(id) ? 'event' : /fixed/.test(id) ? 'fixed844' : /idw/.test(id) ? 'idw' : /dyn/.test(id) ? 'dynamic844' : 'other';
}

/** What the package itself says about the method, from the `method` object of v1.1 or from single fields. */
export function declared(l: ContractLayer) {
  const p = { ...l.method_parameters, ...l.method }, version = l.method?.method_version ?? l.method_version ?? null;
  return { version, role: l.method?.model_role ?? l.model_role ?? null, alpha: n(l.alpha ?? p.alpha), beta: n(l.beta ?? p.beta), cFloor: n(l.c_floor ?? p.c_floor), cMax: n(l.c_max ?? p.c_max) };
}
/** The package could not confirm the method of this result, so it is counted but not offered. */
export const isWithheld = (l: ContractLayer) => { const d = declared(l); return !!d.version && d.role === 'unresolved'; };

/** Version of a result that neither the package nor the study configuration identifies. */
const UNKNOWN = 'unspecified';
const COEFFICIENTS = ['alpha', 'beta', 'cFloor', 'cMax'] as const;
const name = (v: Pick<MethodVersion, 'version' | 'role' | 'alpha' | 'cFloor'>) => (v.alpha === null ? v.version : `C α=${v.alpha}${v.cFloor === null ? '' : `, min ${v.cFloor}`}`) + (v.role === 'sensitivity' ? ' (sensitivity)' : '');

/**
 * Method version of every coefficient-dependent layer. The package decides when it declares a version
 * and a role (v1.1); otherwise data_private/config/study.json does. The same coefficients can serve two
 * roles, for example the main results and a recalculation for comparison: these stay apart. quality_status
 * is never used to rank versions.
 */
export function resolveMethods(layers: ContractLayer[], study: StudyConfig | null): { versions: MethodVersion[]; of: Map<string, string>; issues: string[] } {
  const versions = new Map<string, MethodVersion>(), of = new Map<string, string>(), issues: string[] = [], results = layers.filter((l) => dependsOnMethod(l) && !isWithheld(l));
  const own = new Map<string, Set<ModelRole>>();
  for (const l of results) { const d = declared(l); if (d.version && d.role) own.set(d.version, (own.get(d.version) ?? new Set()).add(role(d.role))); }
  const idOf = (version: string, r: ModelRole) => { const all = own.get(version); return !all || all.size < 2 || r === ROLES.find((x) => all.has(x)) ? version : `${version}~${r}`; };
  const add = (v: MethodVersion) => {
    const old = versions.get(v.id);
    if (!old) { versions.set(v.id, v); return; }
    const differs = (['role', ...COEFFICIENTS] as const).filter((k) => old[k] !== v[k]);
    if (!differs.length) return;
    issues.push(`Method version ${v.id}: layers disagree on ${differs.join(', ')}. The role is shown as unresolved.`);
    for (const k of differs) if (k !== 'role') old[k] = null;
    old.role = 'unresolved';
  };
  // Declared results first, so that the others can join a version the package already names.
  for (const l of [...results].sort((a, b) => +!declared(a).version - +!declared(b).version)) {
    const d = declared(l), known = study?.method_versions?.find((m) => (d.version ? m.id === d.version : m.match?.some((p) => matches(l.id, p))));
    const version = d.version ?? known?.id ?? UNKNOWN, r = role(d.role ?? known?.model_role);
    const v = { version, role: r, alpha: d.alpha ?? n(known?.alpha), beta: d.beta ?? n(known?.beta), cFloor: d.cFloor ?? n(known?.c_floor), cMax: d.cMax ?? n(known?.c_max) };
    const same = d.version || !known ? undefined : [...versions.values()].find((x) => x.source === 'package' && x.role === r && x.alpha !== null && COEFFICIENTS.every((k) => x[k] === v[k]));
    if (same) { of.set(l.id, same.id); continue; }
    const id = idOf(version, r);
    of.set(l.id, id);
    add({ ...v, id, label: known?.label ?? (version === UNKNOWN ? 'Version not stated' : name(v)), note: known?.note ?? null, source: d.version ? 'package' : known ? 'study-config' : 'none' });
  }
  const order = (v: MethodVersion) => ROLES.indexOf(v.role);
  return { versions: [...versions.values()].sort((a, b) => order(a) - order(b) || a.id.localeCompare(b.id)), of, issues };
}

/** The default version, which exists only when exactly one version is declared primary. */
export function defaultMethod(versions: MethodVersion[]): string | null {
  const p = versions.filter((v) => v.role === 'primary');
  return p.length === 1 ? p[0].id : null;
}
