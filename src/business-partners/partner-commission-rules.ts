/**
 * Reglas puras de la comisión de socios comerciales (sin base de datos),
 * cubiertas por partner-commission-rules.spec.ts.
 *
 * Un socio comercial trae un cliente con su código. CycloNet le paga una
 * comisión SOLO por el primer contrato pago del cliente, firmado y activo:
 * - Base: el valor total de ese contrato, neto de los descuentos con que nació
 *   (meses gratis, descuento de la primera factura y de la siguiente).
 * - La comisión se fija al activarse y no cambia: ni si el cliente sube de
 *   plan, ni si el administrador cambia la política después.
 * - Se paga en una sola cuota (UPFRONT, al pagar el cliente su primera
 *   factura) o en cuotas mensuales iguales (MONTHLY) durante los meses del
 *   primer contrato, hasta su fecha de fin original.
 */

export type PayoutMode = 'UPFRONT' | 'MONTHLY';
export const PAYOUT_MODES: PayoutMode[] = ['UPFRONT', 'MONTHLY'];

/** Estados de un contrato que cuentan como «ya tuvo un contrato pago activo». */
export const ACTIVATED_CONTRACT_STATUSES = ['ACTIVE', 'SUSPENDED', 'EXPIRED', 'TERMINATED', 'RENEWED'];

const CODE_RE = /^[A-Z0-9][A-Z0-9-]{2,19}$/;
const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Código en mayúsculas y sin espacios; null si no tiene forma de código. */
export function normalizeCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.trim().toUpperCase().replace(/\s+/g, '');
  return CODE_RE.test(code) ? code : null;
}

/** Siguiente código consecutivo: SC-0001, SC-0002… a partir de los existentes. */
export function nextSequentialCode(existing: string[]): string {
  let max = 0;
  for (const c of existing) {
    const m = /^SC-(\d+)$/.exec(String(c || '').toUpperCase());
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `SC-${String(max + 1).padStart(4, '0')}`;
}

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

/** Meses del contrato (inicio → fin). Sin fecha de fin: 12. Mínimo 1. */
export function termMonths(start: Date | string | null | undefined, end: Date | string | null | undefined): number {
  if (!start || !end) return 12;
  const s = new Date(start);
  const e = new Date(end);
  if (isNaN(s.getTime()) || isNaN(e.getTime()) || e <= s) return 12;
  const months = (e.getUTCFullYear() - s.getUTCFullYear()) * 12 + (e.getUTCMonth() - s.getUTCMonth()) + (e.getUTCDate() - s.getUTCDate()) / 30;
  return Math.max(1, Math.round(months));
}

const money = (n: number) => Math.round(n * 100) / 100;

export interface ContractDiscounts {
  /** Valor total del contrato (precio mensual × 12, o precio anual). */
  value: number;
  /** MONTHLY | SEMIANNUAL | ANNUAL */
  mode: string;
  /** Meses del contrato. */
  months: number;
  freeMonthsCredit?: number | null;
  firstInvoiceDiscountPct?: number | null;
  nextInvoiceDiscountPct?: number | null;
}

/**
 * Valor neto del contrato: el total menos los descuentos con que nació, como
 * los aplica el generador de facturas. Los meses gratis y el descuento de la
 * siguiente factura valen sobre un mes del plan; el de la primera factura,
 * sobre el valor de esa factura (un mes, seis o el año, según el modo).
 */
export function netContractValue(c: ContractDiscounts): number {
  const value = Math.max(0, Number(c.value) || 0);
  if (!value) return 0;
  const months = Math.max(1, Number(c.months) || 12);
  const monthly = value / months;
  const firstInvoice = c.mode === 'ANNUAL' ? value : c.mode === 'SEMIANNUAL' ? monthly * 6 : monthly;
  const free = Math.min(months, Math.max(0, Number(c.freeMonthsCredit) || 0)) * monthly;
  const firstPct = Math.min(100, Math.max(0, Number(c.firstInvoiceDiscountPct) || 0));
  const nextPct = Math.min(100, Math.max(0, Number(c.nextInvoiceDiscountPct) || 0));
  const net = value - free - (firstInvoice * firstPct) / 100 - (monthly * nextPct) / 100;
  return money(Math.max(0, net));
}

/** Comisión total: tasa sobre la base, en pesos enteros. */
export function commissionTotal(base: number, ratePercent: number): number {
  const rate = Math.min(100, Math.max(0, Number(ratePercent) || 0));
  return Math.round((Math.max(0, Number(base) || 0) * rate) / 100);
}

export interface PlannedInstallment {
  number: number;
  period: string;
  amount: number;
  /** UPFRONT: se causa cuando el cliente paga su primera factura. */
  requiresFirstPayment: boolean;
}

/**
 * Cuotas de la comisión. UPFRONT: una sola, el mes de activación (se causa al
 * pagar el cliente su primera factura). MONTHLY: una por mes del primer
 * contrato, iguales en pesos enteros; la última absorbe la diferencia.
 */
export function planInstallments(total: number, mode: PayoutMode, months: number, startPeriod: string): PlannedInstallment[] {
  const amount = Math.max(0, Math.round(Number(total) || 0));
  if (mode === 'UPFRONT') {
    return [{ number: 1, period: startPeriod, amount, requiresFirstPayment: true }];
  }
  const n = Math.max(1, Math.floor(Number(months) || 1));
  const each = Math.floor(amount / n);
  return Array.from({ length: n }, (_, i) => ({
    number: i + 1,
    period: shiftPeriod(startPeriod, i),
    amount: i === n - 1 ? amount - each * (n - 1) : each,
    requiresFirstPayment: false,
  }));
}

export interface PolicyRange {
  id?: string;
  partnerId: string | null;
  validFrom: string;
  validTo: string | null;
}

export function covers(p: { validFrom: string; validTo: string | null }, period: string): boolean {
  return p.validFrom <= period && (p.validTo == null || period <= p.validTo);
}

/** ¿Dos políticas del mismo alcance (general, o el mismo socio) se cruzan en el tiempo? */
export function overlaps(a: PolicyRange, b: PolicyRange): boolean {
  if ((a.partnerId || null) !== (b.partnerId || null)) return false;
  const aEnd = a.validTo ?? '9999-12';
  const bEnd = b.validTo ?? '9999-12';
  return a.validFrom <= bEnd && b.validFrom <= aEnd;
}

/** Política que aplica a un socio en un mes: la propia del socio y, si no hay, la general. */
export function pickPolicy<T extends PolicyRange>(policies: T[], partnerId: string, period: string): T | null {
  const own = policies.find((p) => p.partnerId === partnerId && covers(p, period));
  if (own) return own;
  return policies.find((p) => !p.partnerId && covers(p, period)) ?? null;
}

export interface EligibilityInput {
  /** El paquete del contrato es facturable y tiene precio. */
  paidPackage: boolean;
  /** Otros contratos pagos de la misma cuenta que ya estuvieron activos. */
  previousPaidContracts: number;
  partnerActive: boolean;
}

/** ¿Este contrato puede dar comisión a un socio? */
export function eligibility(i: EligibilityInput): { ok: boolean; reason?: string } {
  if (!i.partnerActive) return { ok: false, reason: 'El socio comercial no está activo.' };
  if (!i.paidPackage) return { ok: false, reason: 'Solo los planes pagos dan comisión.' };
  if (i.previousPaidContracts > 0) return { ok: false, reason: 'No es el primer contrato pago del cliente.' };
  return { ok: true };
}

// ─── Fase 2: causación, cierre y liquidación ──────────────────────────────

/** Estado de la cuenta del cliente según sus contratos pagos. */
export type ClientState = 'ACTIVE' | 'SUSPENDED' | 'ENDED';

export function clientState(paidContractStatuses: string[]): ClientState {
  if (paidContractStatuses.includes('ACTIVE')) return 'ACTIVE';
  if (paidContractStatuses.includes('SUSPENDED')) return 'SUSPENDED';
  return 'ENDED';
}

export interface AccrualInput {
  installment: { period: string; status: string; requiresFirstPayment: boolean };
  /** Mes en curso (hora de Colombia). */
  currentPeriod: string;
  client: ClientState;
  /** El cliente ya pagó una factura con valor de su plan. */
  firstPaymentDone: boolean;
  /** Si la cuenta terminó: mes en que venció normalmente su último contrato pago (null = terminó antes de tiempo). */
  naturalEndPeriod: string | null;
}

export type AccrualDecision = 'ACCRUE' | 'HOLD' | 'CANCEL' | 'WAIT';

/**
 * Qué pasa hoy con una cuota programada o retenida.
 * - Pago único: se causa cuando el cliente paga su primera factura.
 * - Mensual: la cuota del mes P se causa cuando P terminó y el cliente sigue
 *   activo; suspendido, se retiene; si el contrato venció normalmente, se
 *   causan los meses que cubrió; si terminó antes de tiempo, se cancela.
 */
export function accrualDecision(i: AccrualInput): AccrualDecision {
  const q = i.installment;
  if (q.status !== 'SCHEDULED' && q.status !== 'HELD') return 'WAIT';
  if (q.requiresFirstPayment) {
    if (i.firstPaymentDone) return 'ACCRUE';
    return i.client === 'ENDED' ? 'CANCEL' : 'WAIT';
  }
  if (i.client === 'ENDED') {
    // Venció normalmente: se causan los meses que cubrió. Terminó antes de tiempo: se cancela lo que falte, también lo futuro.
    if (i.naturalEndPeriod && q.period < i.naturalEndPeriod) return q.period < i.currentPeriod ? 'ACCRUE' : 'WAIT';
    return 'CANCEL';
  }
  if (q.period >= i.currentPeriod) return 'WAIT';
  return i.client === 'ACTIVE' ? 'ACCRUE' : 'HOLD';
}

/** Estado del cliente traído según sus cuotas: sigue, se cumplió o se canceló. */
export function referralOutcome(statuses: string[]): 'ACTIVE' | 'COMPLETED' | 'CANCELLED' {
  if (statuses.some((s) => s === 'SCHEDULED' || s === 'HELD')) return 'ACTIVE';
  if (statuses.some((s) => ['ACCRUED', 'LIQUIDATED', 'PAID'].includes(s))) return 'COMPLETED';
  return 'CANCELLED';
}

/**
 * Retención en la fuente por comisiones, por defecto según el tipo de persona.
 * PENDIENTE DE VALIDAR CON EL CONTADOR: depende de si el socio declara renta
 * y de su régimen; cada socio puede tener su propio porcentaje.
 */
export const DEFAULT_RETENTION_PERCENT: Record<string, number> = { J: 11, N: 10 };

export function retentionPercentFor(personType: string, own: number | null | undefined): number {
  if (own != null && Number.isFinite(Number(own))) return Math.min(100, Math.max(0, Number(own)));
  return DEFAULT_RETENTION_PERCENT[personType === 'N' ? 'N' : 'J'];
}

/** Bruto, retención y neto de una liquidación, en pesos enteros. */
export function liquidationAmounts(gross: number, retentionPercent: number) {
  const g = Math.max(0, Math.round(Number(gross) || 0));
  const retention = Math.round((g * Math.min(100, Math.max(0, Number(retentionPercent) || 0))) / 100);
  return { gross: g, retention, net: g - retention };
}
