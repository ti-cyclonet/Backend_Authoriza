import { isFreeContract } from '../../package/custom-price';
import { toYmd } from '../../contract/payment-plan';
import { AppActivity } from './ecosystem-apps';

/**
 * Cálculos de los indicadores del ecosistema (sin base de datos ni red): así
 * se prueban con datos simulados. Los usa EcosystemService.
 */
export const RISK_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
const num = (v: unknown) => Number(v) || 0;

export interface ContractRow {
  id: string;
  code: string | null;
  userId: string;
  email: string;
  client: string;
  status: string;
  value: number | string;
  startDate: Date | string | null;
  endDate: Date | string | null;
  createdAt: Date | string;
  clientSignedAt: Date | string | null;
  packageName: string;
  price: number | string | null;
  isBillable: boolean;
  application: string | null;
}

export interface PlanChangeRow { userId: string; application: string; fromPackage: string; toPackage: string; contractId: string; createdAt: Date | string }

export const appKey = (name: string | null | undefined) => String(name || '').trim().toLowerCase();
const isFree = (c: ContractRow) => isFreeContract({ name: c.packageName, price: c.price, isBillable: c.isBillable }, c.value);
export const monthlyValue = (c: { value: number | string }) => num(c.value) / 12;

/** Planes gratis que se ofrecen para probar (no los de comisiones, DEV ni los de cortesía). */
export const isTrialPlan = (name: string) => /(^|\s)(FREE|GRATIS)(\s|$)/i.test(name) || name.toUpperCase() === 'KOTIZA BASE';

/** El contrato llegó a funcionar (uno pago sin firmar todavía no es una venta). */
const wasActive = (c: ContractRow) =>
  ['ACTIVE', 'SUSPENDED', 'EXPIRED', 'TERMINATED', 'RENEWED'].includes(c.status) || (c.status === 'CANCELLED' && !!c.clientSignedAt);

// ─── De gratis a pago ──────────────────────────────────────────────────────

export interface ConversionStats {
  /** Cuentas que empezaron con un plan gratis (una por persona y aplicación). */
  started: number;
  converted: number;
  /** Porcentaje; null si nadie ha empezado con un plan gratis. */
  rate: number | null;
  /** Pasaron a un plan pago en los últimos 30 días. */
  converted30: number;
  /** Su plan gratis venció y no compraron. */
  expired: number;
  byApp: { application: string; started: number; converted: number; expired: number; rate: number | null }[];
}

const rate = (part: number, total: number) => (total ? Math.round((part / total) * 100) : null);

export function conversionStats(contracts: ContractRow[], changes: PlanChangeRow[], today: string, now = new Date()): ConversionStats {
  const since30 = now.getTime() - 30 * DAY_MS;
  const accounts = new Map<string, { application: string; contracts: ContractRow[]; changes: PlanChangeRow[] }>();
  const account = (userId: string, application: string) => {
    const key = `${userId}|${appKey(application)}`;
    if (!accounts.has(key)) accounts.set(key, { application, contracts: [], changes: [] });
    return accounts.get(key)!;
  };
  for (const c of contracts) if (c.application) account(c.userId, c.application).contracts.push(c);
  for (const c of changes) if (c.application) account(c.userId, c.application).changes.push(c);

  const byApp = new Map<string, { application: string; started: number; converted: number; expired: number }>();
  let converted30 = 0;
  for (const a of accounts.values()) {
    const trials = a.contracts.filter((c) => isTrialPlan(c.packageName));
    const fromTrial = a.changes.filter((c) => isTrialPlan(c.fromPackage));
    if (!trials.length && !fromTrial.length) continue;
    const start = Math.min(...[...trials, ...fromTrial].map((x) => new Date(x.createdAt).getTime()));
    // Compró después de empezar gratis: un contrato pago que llegó a funcionar, o el mismo contrato cambiado de plan
    const paid = a.contracts.filter((c) => !isFree(c) && wasActive(c));
    const purchases = [
      ...paid.filter((c) => new Date(c.createdAt).getTime() >= start).map((c) => new Date(c.createdAt).getTime()),
      ...fromTrial.filter((ch) => paid.some((c) => c.id === ch.contractId)).map((ch) => new Date(ch.createdAt).getTime()),
    ];
    const key = appKey(a.application);
    const row = byApp.get(key) || { application: a.application, started: 0, converted: 0, expired: 0 };
    byApp.set(key, row);
    row.started++;
    if (purchases.length) {
      row.converted++;
      if (Math.min(...purchases) >= since30) converted30++;
    } else if (trials.length) {
      const ends = trials.filter((c) => c.status !== 'CANCELLED').map((c) => toYmd(c.endDate));
      if (ends.length && ends.every((e) => !!e && e < today)) row.expired++;
    }
  }

  const rows = [...byApp.values()].map((r) => ({ ...r, rate: rate(r.converted, r.started) })).sort((x, y) => y.started - x.started);
  const total = (k: 'started' | 'converted' | 'expired') => rows.reduce((s, r) => s + r[k], 0);
  return { started: total('started'), converted: total('converted'), rate: rate(total('converted'), total('started')), converted30, expired: total('expired'), byApp: rows };
}

// ─── Movimiento del ingreso mensual ────────────────────────────────────────

export interface RevenueRow { userId: string; client: string; application: string; monthlyValue: number }
export type RevenueChangeType = 'NEW' | 'EXPANDED' | 'REDUCED' | 'LOST';
export interface RevenueChange { type: RevenueChangeType; client: string; application: string; before: number; after: number }
export interface RevenueMovement { new: number; expanded: number; reduced: number; lost: number; net: number; changes: RevenueChange[] }

/** Compara por cliente y aplicación: cambiar de plan no es perder un cliente y ganar otro. */
export function revenueMovement(before: RevenueRow[], after: RevenueRow[]): RevenueMovement {
  const map = new Map<string, { client: string; application: string; before: number; after: number }>();
  const add = (rows: RevenueRow[], side: 'before' | 'after') => {
    for (const r of rows) {
      const key = `${r.userId}|${appKey(r.application)}`;
      const e = map.get(key) || { client: r.client, application: r.application, before: 0, after: 0 };
      e[side] += num(r.monthlyValue);
      if (side === 'after') e.client = r.client;
      map.set(key, e);
    }
  };
  add(before, 'before');
  add(after, 'after');

  const out: RevenueMovement = { new: 0, expanded: 0, reduced: 0, lost: 0, net: 0, changes: [] };
  for (const e of map.values()) {
    const b = Math.round(e.before), a = Math.round(e.after);
    if (a === b) continue;
    const type: RevenueChangeType = !b ? 'NEW' : !a ? 'LOST' : a > b ? 'EXPANDED' : 'REDUCED';
    const field = { NEW: 'new', EXPANDED: 'expanded', REDUCED: 'reduced', LOST: 'lost' }[type] as 'new' | 'expanded' | 'reduced' | 'lost';
    out[field] += Math.abs(a - b);
    out.net += a - b;
    out.changes.push({ type, client: e.client, application: e.application, before: b, after: a });
  }
  out.changes.sort((x, y) => Math.abs(y.after - y.before) - Math.abs(x.after - x.before));
  return out;
}

// ─── Clientes en riesgo ────────────────────────────────────────────────────

export interface RiskClient {
  contractId: string;
  code: string | null;
  client: string;
  application: string;
  packageName: string;
  monthly: number;
  lastActivityAt: string | null;
  /** Días sin actividad; null si nunca la ha usado. */
  days: number | null;
}

/** Pagan y llevan 14 días o más sin usar la app. Solo de las apps que respondieron: sin datos no hay alarma. */
export function clientsAtRisk(contracts: ContractRow[], activity: Map<string, AppActivity[]>, now = new Date()): RiskClient[] {
  const limit = now.getTime() - RISK_DAYS * DAY_MS;
  const index = new Map<string, Map<string, string>>();
  for (const [app, rows] of activity) {
    const byRef = new Map<string, string>();
    for (const r of rows) byRef.set(String(r.userId || r.email || '').toLowerCase(), r.lastAt);
    index.set(app, byRef);
  }
  const out: RiskClient[] = [];
  for (const c of contracts) {
    // InOut en el servidor del cliente no reporta uso
    if (c.status !== 'ACTIVE' || isFree(c) || !(num(c.value) > 0) || c.packageName === 'INOUT ON-PREMISE') continue;
    const byRef = index.get(appKey(c.application));
    if (!byRef) continue;
    if (new Date(c.startDate || c.createdAt).getTime() > limit) continue; // recién llegado
    const lastAt = byRef.get(c.userId.toLowerCase()) ?? byRef.get(String(c.email).toLowerCase()) ?? null;
    if (lastAt && new Date(lastAt).getTime() > limit) continue;
    out.push({
      contractId: c.id, code: c.code, client: c.client, application: c.application!, packageName: c.packageName,
      monthly: Math.round(monthlyValue(c)), lastActivityAt: lastAt,
      days: lastAt ? Math.floor((now.getTime() - new Date(lastAt).getTime()) / DAY_MS) : null,
    });
  }
  return out.sort((a, b) => b.monthly - a.monthly || (b.days ?? Infinity) - (a.days ?? Infinity));
}

// ─── Uso ───────────────────────────────────────────────────────────────────

export function usageOf(activity: AppActivity[], now = new Date()) {
  const since = (days: number) => activity.filter((a) => new Date(a.lastAt).getTime() >= now.getTime() - days * DAY_MS).length;
  return { active7: since(7), active30: since(30), ever: activity.length };
}
