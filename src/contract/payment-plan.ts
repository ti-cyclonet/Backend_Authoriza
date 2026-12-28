import { BadRequestException } from '@nestjs/common';

/**
 * Plan de pagos de un contrato: cuotas con fecha y valor que suman el valor
 * total del contrato (100 % al inicio, anticipo y saldo, cuotas iguales o a la
 * medida). Con plan, el contrato se factura por cuotas y no por la modalidad:
 * ver InvoiceGeneratorService.generateDueInstallments.
 */
export const PAYMENT_PLAN_TYPES = ['FULL', 'ADVANCE', 'INSTALLMENTS', 'CUSTOM'] as const;
export type PaymentPlanType = (typeof PAYMENT_PLAN_TYPES)[number];

export interface PaymentInstallment {
  number: number;
  /** 'YYYY-MM-DD' */
  dueDate: string;
  /** COP, antes de impuestos */
  amount: number;
}

export interface PaymentPlan {
  type: PaymentPlanType;
  installments: PaymentInstallment[];
}

export const MAX_INSTALLMENTS = 60;
/** invoices.value es decimal(10,2). */
export const MAX_INSTALLMENT_AMOUNT = 99_999_999;
/** La factura sale estos días antes de la fecha de pago. */
export const INVOICE_DAYS_BEFORE = 5;

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const cents = (n: unknown) => Math.round(Number(n) * 100);
const cop = (n: number) => `$${n.toLocaleString('es-CO')}`;

/** Fecha 'YYYY-MM-DD'. Las columnas date llegan como texto; un Date se toma en hora local. */
export function toYmd(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) {
    if (isNaN(value.getTime())) return null;
    const p = (n: number) => String(n).padStart(2, '0');
    return `${value.getFullYear()}-${p(value.getMonth() + 1)}-${p(value.getDate())}`;
  }
  return String(value).slice(0, 10);
}

/** 'YYYY-MM-DD' (o Date) como fecha local a medianoche. */
export function toLocalDate(value: Date | string): Date {
  const [y, m, d] = toYmd(value)!.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(value: Date | string, days: number): Date {
  const d = toLocalDate(value);
  d.setDate(d.getDate() + days);
  return d;
}

function isRealDate(value: string): boolean {
  return YMD.test(value) && toYmd(toLocalDate(value)) === value;
}

export function hasPaymentPlan(contract: { paymentPlan?: PaymentPlan | null }): boolean {
  return !!contract.paymentPlan?.installments?.length;
}

/** Revisa el plan contra el contrato y lo devuelve con las cuotas numeradas. */
export function normalizePaymentPlan(
  plan: { type: string; installments: { dueDate: string; amount: number }[] },
  contract: { value: number | string; startDate?: Date | string | null; endDate?: Date | string | null },
): PaymentPlan {
  const fail = (message: string): never => { throw new BadRequestException(message); };
  const rows = plan?.installments || [];
  if (!rows.length) fail('El plan de pagos no tiene cuotas.');
  if (rows.length > MAX_INSTALLMENTS) fail(`El plan de pagos admite hasta ${MAX_INSTALLMENTS} cuotas.`);

  const start = toYmd(contract.startDate);
  const end = toYmd(contract.endDate);
  const installments = rows.map((r, i) => {
    const number = i + 1;
    const amount = cents(r.amount) / 100;
    if (!isRealDate(String(r.dueDate || ''))) fail(`La cuota ${number} no tiene una fecha válida.`);
    if (!(amount > 0)) fail(`La cuota ${number} debe tener un valor mayor que cero.`);
    if (amount > MAX_INSTALLMENT_AMOUNT) fail(`La cuota ${number} supera el máximo por factura (${cop(MAX_INSTALLMENT_AMOUNT)}): divídela en varias.`);
    if (i > 0 && r.dueDate <= rows[i - 1].dueDate) fail(`La fecha de la cuota ${number} debe ser posterior a la de la cuota ${i}.`);
    if (start && r.dueDate < start) fail(`La cuota ${number} no puede pagarse antes del inicio del contrato (${start}).`);
    if (end && r.dueDate > end) fail(`La cuota ${number} no puede pagarse después del fin del contrato (${end}).`);
    return { number, dueDate: r.dueDate, amount };
  });

  const total = installments.reduce((s, r) => s + cents(r.amount), 0);
  if (total !== cents(contract.value)) {
    fail(`Las cuotas suman ${cop(total / 100)} y el contrato vale ${cop(cents(contract.value) / 100)}: deben ser iguales.`);
  }
  return { type: plan.type as PaymentPlanType, installments };
}

/** Las cuotas que ya tienen factura no se cambian ni se quitan. */
export function assertInvoicedUnchanged(before: PaymentPlan | null | undefined, after: PaymentPlan | null, invoiced: number[]): void {
  for (const n of invoiced) {
    const old = before?.installments.find((r) => r.number === n);
    const now = after?.installments.find((r) => r.number === n);
    if (!now || (old && (now.dueDate !== old.dueDate || cents(now.amount) !== cents(old.amount)))) {
      throw new BadRequestException(`La cuota ${n} ya tiene factura: no se puede cambiar ni quitar.`);
    }
  }
}

/** Cuotas cuya factura ya debería existir: su fecha de pago está a 5 días o menos. */
export function dueInstallments(plan: PaymentPlan, today: Date, invoiced: number[]): PaymentInstallment[] {
  const limit = toYmd(addDays(today, INVOICE_DAYS_BEFORE))!;
  return plan.installments.filter((r) => r.dueDate <= limit && !invoiced.includes(r.number));
}

/** Lo que cubre cada cuota: hasta el día antes de la siguiente; la última, hasta el fin del contrato. */
export function installmentPeriod(plan: PaymentPlan, number: number, endDate?: Date | string | null): { start: Date; end: Date } {
  const i = plan.installments.findIndex((r) => r.number === number);
  const start = toLocalDate(plan.installments[i].dueDate);
  const next = plan.installments[i + 1];
  if (next) return { start, end: addDays(next.dueDate, -1) };
  if (endDate) return { start, end: toLocalDate(endDate) };
  const end = toLocalDate(plan.installments[0].dueDate);
  end.setFullYear(end.getFullYear() + 1);
  end.setDate(end.getDate() - 1);
  return { start, end: end > start ? end : start };
}

/** Meses que cubre un periodo (los usan los complementos, que se cobran por mes). */
export function monthsCovered(start: Date, end: Date): number {
  const after = addDays(end, 1);
  return Math.max(0, Math.round((after.getFullYear() - start.getFullYear()) * 12 + after.getMonth() - start.getMonth() + (after.getDate() - start.getDate()) / 30));
}

/** Cómo se llama la cuota en la factura. */
export function installmentConcept(plan: PaymentPlan, number: number): string {
  const total = plan.installments.length;
  if (total === 1) return 'Pago único del contrato';
  if (plan.type === 'ADVANCE') {
    if (number > 1) return `Saldo del contrato · cuota ${number - 1} de ${total - 1}`;
    const sum = plan.installments.reduce((s, r) => s + r.amount, 0);
    const pct = Math.round((plan.installments[0].amount / sum) * 1000) / 10;
    return `Anticipo del contrato (${String(pct).replace('.', ',')} %)`;
  }
  return `Cuota ${number} de ${total} del contrato`;
}

/** Para los correos: «Anticipo y 3 cuotas», «Pago único»… */
export function paymentPlanLabel(plan: PaymentPlan): string {
  const n = plan.installments.length;
  if (n === 1) return 'Pago único';
  if (plan.type === 'ADVANCE') return `Anticipo y ${n - 1} ${n === 2 ? 'pago' : 'pagos'}`;
  return `${n} cuotas`;
}
