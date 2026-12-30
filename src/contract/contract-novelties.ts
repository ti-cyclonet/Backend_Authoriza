import { Contract } from './entities/contract.entity';
import { ContractStatus } from './enums/contract-status.enum';
import { Invoice, InvoiceStatus } from '../invoices/entities/invoice.entity';
import { isFreeContract } from '../package/custom-price';
import { totalFactura } from '../notifications/plantillas-facturacion';
import { toLocalDate, toYmd } from './payment-plan';

/**
 * Novedades de un contrato: lo que pide que un administrador haga algo. La
 * lista de contratos las muestra primero y resaltadas.
 * Mismos criterios que las alertas del inicio (vence en 30 días, firmas, PDF).
 */
export type ContractNoveltyType =
  | 'SUSPENDED'
  | 'OVERDUE'
  | 'EXPIRED'
  | 'PAYMENT_REVIEW'
  | 'EXPIRING'
  | 'ISSUE_PENDING'
  | 'CYCLONET_SIGNATURE'
  | 'CLIENT_SIGNATURE';

export interface ContractNovelty {
  type: ContractNoveltyType;
  /** high: servicio o cobro detenido; medium: hay algo por hacer. */
  severity: 'high' | 'medium';
  /** Días de mora, días desde que venció o días que faltan para vencer. */
  days?: number;
  /** Facturas implicadas y lo que suman (COP, con impuestos). */
  count?: number;
  amount?: number;
}

export const EXPIRING_DAYS = 30;

/** Facturas que ya salieron y no se han pagado. */
const UNPAID = [
  InvoiceStatus.ISSUED, InvoiceStatus.IN_ARREARS, InvoiceStatus.NOTIFICATION1, InvoiceStatus.NOTIFICATION2, InvoiceStatus.SUSPENDED,
];
/** Las que hay que traer de la base para calcular las novedades. */
export const NOVELTY_INVOICE_STATUSES = [...UNPAID, InvoiceStatus.PAYMENT_REPORTED];

/** Hoy en Colombia ('YYYY-MM-DD'): el servidor corre en UTC. */
export function todayInColombia(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(now);
}

function daysBetween(from: string, to: string): number {
  return Math.round((toLocalDate(to).getTime() - toLocalDate(from).getTime()) / 86_400_000);
}

/** Fecha de pago de la factura, con la misma regla del ciclo de cobro (InvoiceLifecycleCron). */
function payDateOf(invoice: Invoice, payday?: number | null): string | null {
  const due = toYmd(invoice.dueDate);
  if (due) return due;
  const period = toYmd(invoice.periodStart);
  if (!period) return toYmd(invoice.expirationDate);
  const start = toLocalDate(period);
  return toYmd(new Date(start.getFullYear(), start.getMonth() + 1, payday || 1));
}

const sum = (invoices: Invoice[]) => Math.round(invoices.reduce((s, i) => s + totalFactura(i), 0));

export function contractNovelties(contract: Contract, invoices: Invoice[], today: string): ContractNovelty[] {
  const out: ContractNovelty[] = [];
  const { status } = contract;

  if (status === ContractStatus.SUSPENDED) out.push({ type: 'SUSPENDED', severity: 'high' });

  const overdue = invoices
    .filter((i) => UNPAID.includes(i.status))
    .map((invoice) => {
      const date = payDateOf(invoice, contract.payday);
      return { invoice, days: date ? daysBetween(date, today) : 0 };
    })
    .filter((o) => o.days > 0);
  if (overdue.length) {
    out.push({
      type: 'OVERDUE',
      severity: 'high',
      count: overdue.length,
      days: Math.max(...overdue.map((o) => o.days)),
      amount: sum(overdue.map((o) => o.invoice)),
    });
  }

  const end = toYmd(contract.endDate);
  const daysLeft = end && status === ContractStatus.ACTIVE ? daysBetween(today, end) : null;
  // Ningún proceso cierra el contrato al vencer: sigue activo hasta que alguien lo renueve o lo cierre.
  if (daysLeft !== null && daysLeft < 0) out.push({ type: 'EXPIRED', severity: 'high', days: -daysLeft });

  const reported = invoices.filter((i) => i.status === InvoiceStatus.PAYMENT_REPORTED);
  if (reported.length) out.push({ type: 'PAYMENT_REVIEW', severity: 'medium', count: reported.length, amount: sum(reported) });

  if (daysLeft !== null && daysLeft >= 0 && daysLeft <= EXPIRING_DAYS) out.push({ type: 'EXPIRING', severity: 'medium', days: daysLeft });

  const signature = signatureNovelty(contract);
  if (signature) out.push({ type: signature, severity: 'medium' });

  return out;
}

/** Qué falta para formalizarlo. Los contratos sin costo no se firman. */
function signatureNovelty(contract: Contract): ContractNoveltyType | null {
  const { status } = contract;
  const open = status === ContractStatus.DRAFT || status === ContractStatus.PENDING;
  if ((!open && status !== ContractStatus.ACTIVE) || isFreeContract(contract.package, contract.value)) return null;
  // El cliente ya firmó (y con eso se activó): queda la contrafirma de CycloNet.
  if (contract.clientSignedAt) return contract.adminSignedAt ? null : 'CYCLONET_SIGNATURE';
  if (!open) return null;
  if (!contract.pdfUrl || !contract.issuedAt) return 'ISSUE_PENDING';
  // En Kiri y Shotra firma primero CycloNet (ver ContractService.isAdminFirstSigningFlow).
  const adminFirst = ['Kiri', 'Shotra'].includes(contract.package?.targetApplication as string);
  return adminFirst && !contract.adminSignedAt ? 'CYCLONET_SIGNATURE' : 'CLIENT_SIGNATURE';
}
