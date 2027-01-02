/**
 * Línea de tiempo del inicio: qué pasó, con quién y por cuánto. Aquí solo se
 * arma (sin base de datos); las consultas están en activity.service.ts y las
 * frases las escribe el front.
 */
export type ActivityKind =
  | 'payment' | 'reported' | 'invoice'
  | 'contract' | 'signed' | 'activated' | 'stopped' | 'plan'
  | 'user' | 'deleted' | 'einvoicing' | 'onprem'
  | 'access';

export interface ActivityEvent {
  id: string;
  kind: ActivityKind;
  at: string;
  /** Día en Colombia ('YYYY-MM-DD'): agrupa la lista. */
  day: string;
  /** Se sabe el día, no la hora (pagos registrados con fecha anterior). */
  dateOnly?: boolean;
  who: string;
  code?: string | null;
  plan?: string | null;
  fromPlan?: string | null;
  application?: string | null;
  value?: number;
  /** Cuántos hechos iguales resume esta línea y a quiénes. */
  count?: number;
  people?: string[];
  /** Negocio al que pertenece (equipo) o en cuya tienda se registró (cliente). */
  business?: string | null;
  storeClient?: boolean;
  /** La persona se registró y contrató en el mismo paso. */
  newClient?: boolean;
  /** Qué falta: 'client-sign' | 'admin-sign' | 'confirm-email' | 'approve'. */
  pending?: 'client-sign' | 'admin-sign' | 'confirm-email' | 'approve' | null;
  status?: string;
  apps?: string[];
}

type When = Date | string;
export interface InvoiceRow { id: number | string; code: string | null; value: any; status: string; who: string; plan: string | null; application: string | null; concept: string | null; createdAt: When; updatedAt: When; paidDay: string | null; paidValue: any }
export interface ContractRow { id: string; code: string | null; userId: string; status: string; who: string; plan: string | null; application: string | null; createdAt: When; clientSignedAt: When | null; adminSignedAt: When | null }
export interface UserRow { id: string; who: string; status: string; createdAt: When; business: string | null; storeClient: boolean }
export interface PlanRow { id: string; who: string; application: string | null; fromPlan: string; plan: string; createdAt: When }
export interface LogRow { id: string; action: string; userId: string | null; contractId: string | null; who: string | null; message: string; application: string | null; status: string | null; code: string | null; createdAt: When }
export interface RequestRow { id: string; who: string; createdAt: When }

export interface ActivitySources {
  invoices: InvoiceRow[];
  contracts: ContractRow[];
  users: UserRow[];
  plans: PlanRow[];
  logs: LogRow[];
  einvoicing: RequestRow[];
  onprem: RequestRow[];
}

/** Colombia no tiene horario de verano: UTC-5 fijo. */
const BOGOTA_OFFSET_MS = 5 * 60 * 60 * 1000;
/** Registro, contrato, firma y activación hechos de corrido son un solo hecho. */
const SAME_STEP_MS = 10 * 60 * 1000;
/** Desde cuántas facturas del mismo día se resumen en una línea (la facturación mensual). */
const INVOICE_GROUP = 3;
export const MAX_EVENTS = 40;
export const MAX_ACCESSES = 30;

const ms = (d: When) => new Date(d).getTime();
const iso = (d: When) => new Date(d).toISOString();
export const bogotaDay = (d: When) => new Date(ms(d) - BOGOTA_OFFSET_MS).toISOString().slice(0, 10);
const near = (a: When, b: When) => Math.abs(ms(a) - ms(b)) <= SAME_STEP_MS;
const num = (v: any) => Number(v) || 0;
const STOPPED = ['SUSPENDED', 'CANCELLED', 'EXPIRED', 'TERMINATED'];

function groupBy<T>(rows: T[], key: (r: T) => string): T[][] {
  const map = new Map<string, T[]>();
  for (const r of rows) map.set(key(r), [...(map.get(key(r)) || []), r]);
  return [...map.values()];
}

const latest = (rows: { createdAt: When }[]) => rows.reduce((m, r) => (ms(r.createdAt) > ms(m) ? r.createdAt : m), rows[0].createdAt);

function invoiceEvents(rows: InvoiceRow[], from: number): ActivityEvent[] {
  const out: ActivityEvent[] = [];
  const base = (i: InvoiceRow) => ({ who: i.who, code: i.code, plan: i.concept || i.plan, application: i.application });

  for (const i of rows) {
    if (i.status === 'Paid') {
      const day = i.paidDay || bogotaDay(i.updatedAt);
      // Solo hay hora si se registró el mismo día en que se pagó
      const dateOnly = day !== bogotaDay(i.updatedAt);
      const at = dateOnly ? `${day}T17:00:00.000Z` : iso(i.updatedAt);
      if (ms(at) >= from) out.push({ id: `payment:${i.id}`, kind: 'payment', at, day, dateOnly, ...base(i), value: num(i.paidValue) });
    } else if (i.status === 'Payment Reported' && ms(i.updatedAt) >= from) {
      out.push({ id: `reported:${i.id}`, kind: 'reported', at: iso(i.updatedAt), day: bogotaDay(i.updatedAt), ...base(i), value: num(i.paidValue), pending: 'approve' });
    }
  }

  const issued = rows.filter((i) => i.status !== 'Unconfirmed' && ms(i.createdAt) >= from);
  for (const g of groupBy(issued, (i) => bogotaDay(i.createdAt))) {
    const day = bogotaDay(g[0].createdAt);
    if (g.length >= INVOICE_GROUP) {
      out.push({
        id: `invoices:${day}`, kind: 'invoice', at: iso(latest(g)), day, who: '', count: g.length,
        people: [...new Set(g.map((i) => i.who))], value: g.reduce((s, i) => s + num(i.value), 0),
      });
    } else {
      for (const i of g) out.push({ id: `invoice:${i.id}`, kind: 'invoice', at: iso(i.createdAt), day, ...base(i), value: num(i.value) });
    }
  }
  return out;
}

function contractPending(c: ContractRow): ActivityEvent['pending'] {
  if (!['DRAFT', 'PENDING'].includes(c.status)) return null;
  if (!c.clientSignedAt) return 'client-sign';
  return c.adminSignedAt ? null : 'admin-sign';
}

function contractEvents(rows: ContractRow[], users: UserRow[], from: number): ActivityEvent[] {
  const registered = new Map(users.map((u) => [u.id, u.createdAt]));
  const out: ActivityEvent[] = [];
  for (const c of rows) {
    const base = { who: c.who, code: c.code, plan: c.plan, application: c.application };
    if (ms(c.createdAt) >= from) {
      const reg = registered.get(c.userId);
      out.push({
        id: `contract:${c.id}`, kind: 'contract', at: iso(c.createdAt), day: bogotaDay(c.createdAt), ...base,
        newClient: !!reg && near(reg, c.createdAt), pending: contractPending(c),
      });
    }
    if (c.clientSignedAt && ms(c.clientSignedAt) >= from && !near(c.clientSignedAt, c.createdAt)) {
      out.push({ id: `signed:${c.id}`, kind: 'signed', at: iso(c.clientSignedAt), day: bogotaDay(c.clientSignedAt), ...base, pending: contractPending(c) });
    }
  }
  return out;
}

function userEvents(rows: UserRow[], contracts: ContractRow[], from: number): ActivityEvent[] {
  // Quien se registra y contrata de una vez ya sale como cliente nuevo
  const alreadyShown = (u: UserRow) => contracts.some((c) => c.userId === u.id && near(c.createdAt, u.createdAt));
  const recent = rows.filter((u) => ms(u.createdAt) >= from && !alreadyShown(u));
  const single = (u: UserRow): ActivityEvent => ({
    id: `user:${u.id}`, kind: 'user', at: iso(u.createdAt), day: bogotaDay(u.createdAt), who: u.who, business: u.business,
    storeClient: u.storeClient, pending: u.status === 'UNCONFIRMED' ? 'confirm-email' : null,
  });
  const out = recent.filter((u) => !u.storeClient).map(single);
  for (const g of groupBy(recent.filter((u) => u.storeClient), (u) => `${u.business || ''}|${bogotaDay(u.createdAt)}`)) {
    if (g.length === 1) { out.push(single(g[0])); continue; }
    const day = bogotaDay(g[0].createdAt);
    out.push({
      id: `clients:${g[0].business || ''}:${day}`, kind: 'user', at: iso(latest(g)), day, who: '', business: g[0].business,
      storeClient: true, count: g.length, people: g.map((u) => u.who),
    });
  }
  return out;
}

function logEvents(logs: LogRow[], contracts: ContractRow[]): ActivityEvent[] {
  const byId = new Map(contracts.map((c) => [c.id, c]));
  const out: ActivityEvent[] = [];
  for (const l of logs) {
    const c = l.contractId ? byId.get(l.contractId) : undefined;
    const base = {
      at: iso(l.createdAt), day: bogotaDay(l.createdAt), who: c?.who || l.who || l.message.split(': ').pop()!,
      code: c?.code || l.code, plan: c?.plan, application: c?.application,
    };
    if (l.action === 'CONTRACT_ACTIVATED') {
      const sameStep = c && (near(c.createdAt, l.createdAt) || (c.clientSignedAt && near(c.clientSignedAt, l.createdAt)));
      if (!sameStep) out.push({ id: `log:${l.id}`, kind: 'activated', ...base });
    } else if (l.action === 'CONTRACT_DEACTIVATED' && STOPPED.includes(l.status || '')) {
      out.push({ id: `log:${l.id}`, kind: 'stopped', ...base, status: l.status! });
    } else if (l.action === 'USER_DELETED') {
      out.push({ id: `log:${l.id}`, kind: 'deleted', ...base });
    }
  }
  return out;
}

/** Una línea por persona y día: cuántas veces entró y a qué apps. */
export function accessEvents(logs: LogRow[]): ActivityEvent[] {
  const logins = logs.filter((l) => l.action === 'LOGIN');
  return groupBy(logins, (l) => `${l.userId || l.message}|${bogotaDay(l.createdAt)}`)
    .map((g) => {
      const day = bogotaDay(g[0].createdAt);
      return {
        id: `access:${g[0].userId || g[0].message}:${day}`, kind: 'access' as const, at: iso(latest(g)), day,
        who: g[0].who || g[0].message.split(': ').pop()!, count: g.length,
        apps: [...new Set(g.map((l) => l.application).filter((a): a is string => !!a))],
      };
    })
    .sort((a, b) => ms(b.at) - ms(a.at))
    .slice(0, MAX_ACCESSES);
}

export function buildTimeline(s: ActivitySources, from: Date): ActivityEvent[] {
  const start = from.getTime();
  const at = (d: When) => ({ at: iso(d), day: bogotaDay(d) });
  const events: ActivityEvent[] = [
    ...invoiceEvents(s.invoices, start),
    ...contractEvents(s.contracts, s.users, start),
    ...userEvents(s.users, s.contracts, start),
    ...logEvents(s.logs, s.contracts),
    ...s.plans.map((p) => ({ id: `plan:${p.id}`, kind: 'plan' as const, ...at(p.createdAt), who: p.who, fromPlan: p.fromPlan, plan: p.plan, application: p.application })),
    ...s.einvoicing.map((r) => ({ id: `einvoicing:${r.id}`, kind: 'einvoicing' as const, ...at(r.createdAt), who: r.who })),
    ...s.onprem.map((r) => ({ id: `onprem:${r.id}`, kind: 'onprem' as const, ...at(r.createdAt), who: r.who })),
  ];
  const top = events.sort((a, b) => ms(b.at) - ms(a.at)).slice(0, MAX_EVENTS);
  return [...top, ...accessEvents(s.logs)].sort((a, b) => ms(b.at) - ms(a.at));
}
