import type { MethodVersion, ModelRole, RSource, StudyConfig } from '@/types/data';
import type { ContractLayer } from './types';

/** Variable without the window length some names end with. */
export const baseVariable = (v: string) => v.replace(/_\d+d$/, '');
/** Results that change with the C factor coefficients. Indices, terrain, R, K and LS do not. */
const DEPENDENT = new Set(['C', 'A', 'A_dynamic', 'A_event', 'A_ratio', 'delta_A', 'persistence_type']);
export const dependsOnMethod = (l: ContractLayer) => DEPENDENT.has(baseVariable(l.variable));
export const isSoilLoss = (l: ContractLayer) => ['A', 'A_dynamic'].includes(baseVariable(l.variable));

const ROLES: ModelRole[] = ['primary', 'legacy', 'sensitivity', 'unresolved'];
const role = (v: unknown): ModelRole => (ROLES.includes(v as ModelRole) ? (v as ModelRole) : 'unresolved');
const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const matches = (id: string, pattern: string) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(id);

export function rSourceOf(id: string): RSource {
  return /event/.test(id) ? 'event' : /fixed/.test(id) ? 'fixed844' : /idw/.test(id) ? 'idw' : /dyn/.test(id) ? 'dynamic844' : 'other';
}

/** Version of a result that neither the package nor the study configuration identifies. */
const UNKNOWN = 'unspecified';

/**
 * Method version of every coefficient-dependent layer. The package decides when it declares
 * method_version and model_role (v1.1); otherwise data_private/config/study.json does. quality_status
 * is never used to rank versions: an "alternative_version" is not automatically secondary.
 */
export function resolveMethods(layers: ContractLayer[], study: StudyConfig | null): { versions: MethodVersion[]; of: Map<string, string>; issues: string[] } {
  const versions = new Map<string, MethodVersion>(), of = new Map<string, string>(), issues: string[] = [];
  const add = (v: MethodVersion) => {
    const old = versions.get(v.id);
    if (!old) { versions.set(v.id, v); return; }
    const differs = (['role', 'alpha', 'beta', 'cFloor', 'cMax'] as const).filter((k) => old[k] !== v[k]);
    if (!differs.length) return;
    issues.push(`Method version ${v.id}: layers disagree on ${differs.join(', ')}. The role is shown as unresolved.`);
    for (const k of differs) if (k !== 'role') old[k] = null;
    old.role = 'unresolved';
  };
  for (const l of layers) {
    if (!dependsOnMethod(l)) continue;
    const known = study?.method_versions?.find((m) => (l.method_version ? m.id === l.method_version : m.match?.some((p) => matches(l.id, p)))), p = { ...l.method_parameters };
    const id = l.method_version || known?.id || UNKNOWN;
    of.set(l.id, id);
    add({
      id, label: known?.label ?? (id === UNKNOWN ? 'Version not stated' : id), role: role(l.model_role ?? known?.model_role),
      alpha: n(l.alpha ?? p.alpha ?? known?.alpha), beta: n(l.beta ?? p.beta ?? known?.beta), cFloor: n(l.c_floor ?? p.c_floor ?? known?.c_floor), cMax: n(l.c_max ?? p.c_max ?? known?.c_max),
      note: known?.note ?? null, source: l.method_version ? 'package' : known ? 'study-config' : 'none',
    });
  }
  const order = (v: MethodVersion) => ROLES.indexOf(v.role);
  return { versions: [...versions.values()].sort((a, b) => order(a) - order(b) || a.id.localeCompare(b.id)), of, issues };
}

/** The default version, which exists only when exactly one version is declared primary. */
export function defaultMethod(versions: MethodVersion[]): string | null {
  const p = versions.filter((v) => v.role === 'primary');
  return p.length === 1 ? p[0].id : null;
}
