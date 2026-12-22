/**
 * Reglas puras de los esquemas de comisión (sin base de datos), cubiertas
 * por commission-rules.spec.ts.
 */

/** Qué comisiones existen en el ecosistema: app → concepto. */
export const COMMISSION_CATALOG = [
  // Shotra y Magenta no tienen planes: una sola tarifa (BASE) para todos.
  // monthlyCap: la app aplica un tope mensual por técnico (solo Magenta).
  { application: 'SHOTRA', concept: 'INTERMEDIACION', label: 'Shotra · Intermediación', plans: ['BASE'], monthlyCap: false },
  { application: 'MAGENTA', concept: 'USO_HERRAMIENTA', label: 'Magenta · Uso de la herramienta', plans: ['BASE'], monthlyCap: true },
  { application: 'INOUT', concept: 'PASARELA', label: 'InOut · Pasarela de pagos', plans: ['DEFAULT'], monthlyCap: false },
] as const;

export interface TierInput {
  planKey: string;
  minAmount?: number;
  maxAmount?: number | null;
  ratePercent: number;
  minFee?: number;
  maxFee?: number | null;
  priority?: number;
}

export interface Tier {
  planKey: string;
  minAmount: number;
  maxAmount: number | null;
  ratePercent: number;
  minFee: number;
  maxFee: number | null;
  priority: number;
}

export interface SchemeRange {
  id?: string;
  validFrom: string;
  validTo: string | null;
}

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isPeriod(value: unknown): value is string {
  return typeof value === 'string' && PERIOD_RE.test(value);
}

/** 'YYYY-MM' del momento dado, en hora de Colombia (UTC-5, sin horario de verano). */
export function periodOf(date: Date): string {
  const bogota = new Date(date.getTime() - 5 * 60 * 60 * 1000);
  return `${bogota.getUTCFullYear()}-${String(bogota.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function shiftPeriod(period: string, months: number): string {
  const [y, m] = period.split('-').map(Number);
  const total = y * 12 + (m - 1) + months;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

/** ¿El esquema cubre ese mes? */
export function covers(s: SchemeRange, period: string): boolean {
  return s.validFrom <= period && (s.validTo == null || period <= s.validTo);
}

/** Dos rangos de meses se solapan. */
export function overlaps(a: SchemeRange, b: SchemeRange): boolean {
  const aEnd = a.validTo ?? '9999-12';
  const bEnd = b.validTo ?? '9999-12';
  return a.validFrom <= bEnd && b.validFrom <= aEnd;
}

/** Un esquema solo se edita o borra si todavía no ha empezado (no hay cobros con él). */
export function isFuture(s: SchemeRange, current: string): boolean {
  return s.validFrom > current;
}

export function activeFor<T extends SchemeRange>(schemes: T[], period: string): T | null {
  return schemes.find((s) => covers(s, period)) ?? null;
}

/** Normaliza y valida los tramos. Devuelve el error en español o los tramos limpios. */
export function normalizeTiers(input: TierInput[] | undefined, plans: readonly string[]): { error?: string; tiers?: Tier[] } {
  if (!Array.isArray(input) || input.length === 0) return { error: 'Agregue al menos un tramo.' };
  const tiers: Tier[] = [];
  for (const [i, t] of input.entries()) {
    const n = i + 1;
    const plan = String(t?.planKey || '').toUpperCase();
    if (!plans.includes(plan)) return { error: `Tramo ${n}: el plan debe ser ${plans.join(' o ')}.` };
    const rate = Number(t.ratePercent);
    if (!Number.isFinite(rate) || rate < 0 || rate > 50) return { error: `Tramo ${n}: la tasa debe estar entre 0 y 50 %.` };
    const minAmount = Number(t.minAmount ?? 0);
    const maxAmount = t.maxAmount == null || (t.maxAmount as any) === '' ? null : Number(t.maxAmount);
    const minFee = Number(t.minFee ?? 0);
    const maxFee = t.maxFee == null || (t.maxFee as any) === '' ? null : Number(t.maxFee);
    if (![minAmount, minFee].every((v) => Number.isFinite(v) && v >= 0)) return { error: `Tramo ${n}: los valores no pueden ser negativos.` };
    if (maxAmount != null && (!Number.isFinite(maxAmount) || maxAmount < minAmount)) return { error: `Tramo ${n}: el monto máximo debe ser mayor que el mínimo.` };
    if (maxFee != null && (!Number.isFinite(maxFee) || maxFee < minFee)) return { error: `Tramo ${n}: el tope debe ser mayor o igual al piso.` };
    tiers.push({ planKey: plan, minAmount, maxAmount, ratePercent: rate, minFee, maxFee, priority: Number(t.priority ?? 0) || 0 });
  }
  for (const plan of plans) {
    if (!tiers.some((t) => t.planKey === plan)) return { error: `Falta un tramo para el plan ${plan}.` };
  }
  return { tiers };
}

/**
 * Comisión de un monto con los tramos de un plan: tasa × monto, con piso y
 * tope, redondeada al peso. Misma fórmula que Shotra y Magenta.
 */
export function commissionFor(tiers: Tier[], planKey: string, amount: number): { ratePercent: number; commission: number } | null {
  if (!(amount > 0)) return null;
  const matching = tiers
    .filter((t) => t.planKey === planKey && amount >= t.minAmount && (t.maxAmount == null || amount <= t.maxAmount))
    .sort((a, b) => b.priority - a.priority);
  const tier = matching[0];
  if (!tier) return null;
  let fee = (amount * tier.ratePercent) / 100;
  fee = Math.max(fee, tier.minFee);
  if (tier.maxFee != null) fee = Math.min(fee, tier.maxFee);
  return { ratePercent: tier.ratePercent, commission: Math.round(fee) };
}

/**
 * Al crear un esquema nuevo: el que estaba vigente sin fin se cierra el mes
 * anterior, y el nuevo termina justo antes del siguiente esquema (si lo hay).
 * Devuelve el error, o el validTo del nuevo y el ajuste del anterior.
 */
export function planInsertion(
  existing: SchemeRange[],
  validFrom: string,
  validTo: string | null,
): { error?: string; validTo?: string | null; closePrevious?: { id: string; validTo: string } } {
  if (validTo != null && validTo < validFrom) return { error: 'La vigencia termina antes de empezar.' };
  if (existing.some((s) => s.validFrom === validFrom)) {
    return { error: 'Ya hay un esquema que empieza ese mes. Edítelo en vez de crear otro.' };
  }

  const previous = existing
    .filter((s) => s.validFrom < validFrom)
    .sort((a, b) => (a.validFrom < b.validFrom ? 1 : -1))[0];
  let closePrevious: { id: string; validTo: string } | undefined;
  if (previous && covers(previous, validFrom)) {
    closePrevious = { id: previous.id!, validTo: shiftPeriod(validFrom, -1) };
  }

  const next = existing
    .filter((s) => s.validFrom > validFrom)
    .sort((a, b) => (a.validFrom < b.validFrom ? -1 : 1))[0];
  let end = validTo;
  if (next) {
    const limit = shiftPeriod(next.validFrom, -1);
    if (end == null) end = limit;
    else if (end > limit) return { error: `Se cruza con el esquema que empieza en ${next.validFrom}.` };
  }

  const others = existing
    .filter((s) => s.id !== closePrevious?.id)
    .concat(closePrevious ? [{ ...previous!, validTo: closePrevious.validTo }] : []);
  if (others.some((s) => overlaps(s, { validFrom, validTo: end }))) {
    return { error: 'La vigencia se cruza con otro esquema.' };
  }
  return { validTo: end, closePrevious };
}

/**
 * Al borrar un esquema futuro, el anterior se estira para no dejar meses sin
 * esquema: hereda el validTo del borrado.
 */
export function planRemoval(existing: SchemeRange[], removed: SchemeRange): { id: string; validTo: string | null } | null {
  const previous = existing
    .filter((s) => s.id !== removed.id && s.validFrom < removed.validFrom)
    .sort((a, b) => (a.validFrom < b.validFrom ? 1 : -1))[0];
  if (!previous || previous.validTo !== shiftPeriod(removed.validFrom, -1)) return null;
  return { id: previous.id!, validTo: removed.validTo };
}
