import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Cron } from '@nestjs/schedule';
import { In, IsNull, MoreThan, Repository } from 'typeorm';
import { Contract } from '../contract/entities/contract.entity';
import { Invoice, InvoiceStatus } from '../invoices/entities/invoice.entity';
import {
  BusinessPartner, PartnerCommissionInstallment, PartnerLiquidation, PartnerReferral,
} from './entities/business-partner.entity';
import {
  accrualDecision, clientState, liquidationAmounts, periodOf, referralOutcome, retentionPercentFor, shiftPeriod,
} from './partner-commission-rules';

/** Lo que FactoNet necesita para contabilizar una liquidación. */
export interface LiquidationForAccounting {
  id: string;
  kind: 'CAUSACION' | 'PAGO';
  period: string;
  partner: { id: string; code: string; name: string; personType: string; documentType: string; documentNumber: string; email: string | null };
  grossAmount: number;
  retentionPercent: number;
  retentionAmount: number;
  netAmount: number;
  paidAt: string | null;
  paymentReference: string | null;
}

/**
 * Socios comerciales, fase 2: causación de las cuotas, liquidación mensual
 * con retención, pago y el puente con la contabilidad de CycloNet en FactoNet.
 */
@Injectable()
export class PartnerLiquidationsService {
  private readonly logger = new Logger(PartnerLiquidationsService.name);

  constructor(
    @InjectRepository(BusinessPartner) private readonly partners: Repository<BusinessPartner>,
    @InjectRepository(PartnerReferral) private readonly referrals: Repository<PartnerReferral>,
    @InjectRepository(PartnerCommissionInstallment) private readonly installments: Repository<PartnerCommissionInstallment>,
    @InjectRepository(PartnerLiquidation) private readonly liquidations: Repository<PartnerLiquidation>,
    @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
    @InjectRepository(Invoice) private readonly invoices: Repository<Invoice>,
  ) {}

  // ─── Causación ───────────────────────────────────────────────────────

  @Cron('0 6 * * *', { timeZone: 'America/Bogota' })
  async dailyAccruals() {
    try {
      await this.runAccruals();
    } catch (err: any) {
      this.logger.error(`Causación de comisiones: ${err?.message || err}`);
    }
  }

  /** Revisa las cuotas programadas o retenidas de los clientes que siguen generando comisión. */
  async runAccruals(now = new Date()) {
    const currentPeriod = periodOf(now);
    const active = await this.referrals.find({ where: { status: 'ACTIVE' }, relations: ['installments'] });
    const counts = { accrued: 0, held: 0, cancelled: 0, completed: 0 };
    for (const r of active) {
      const info = await this.clientInfo(r);
      for (const q of r.installments || []) {
        const d = accrualDecision({ installment: q, currentPeriod, ...info });
        if (d === 'WAIT') continue;
        if (d === 'ACCRUE') { q.status = 'ACCRUED'; q.accruedAt = now; counts.accrued++; }
        if (d === 'HOLD') { if (q.status === 'HELD') continue; q.status = 'HELD'; counts.held++; }
        if (d === 'CANCEL') { q.status = 'CANCELLED'; counts.cancelled++; }
        await this.installments.save(q);
      }
      const outcome = referralOutcome((r.installments || []).map((q) => q.status));
      if (outcome !== 'ACTIVE') {
        const reason = outcome === 'COMPLETED'
          ? ((r.installments || []).some((q) => q.status === 'CANCELLED') ? 'El contrato terminó antes de tiempo: se pagan las cuotas causadas.' : null)
          : 'El contrato terminó antes de que se causara la comisión.';
        await this.referrals.update({ id: r.id }, { status: outcome, statusReason: reason });
        counts.completed++;
      }
    }
    if (counts.accrued || counts.cancelled || counts.held) this.logger.log(`Comisiones de socios: ${JSON.stringify(counts)}`);
    return counts;
  }

  /** Estado de la cuenta del cliente: sus contratos pagos y si ya pagó una factura con valor. */
  private async clientInfo(r: PartnerReferral) {
    const paid = await this.contracts.createQueryBuilder('c')
      .innerJoin('c.package', 'p')
      .select(['c.id', 'c.status', 'c.endDate'])
      .where('c.userId = :userId', { userId: r.userId })
      .andWhere('c.value > 0').andWhere('p.price > 0').andWhere('p.isBillable <> false')
      .getMany();
    const ended = paid.filter((c) => c.status === 'EXPIRED' || c.status === 'RENEWED').map((c) => c.endDate).filter(Boolean) as Date[];
    const lastNaturalEnd = ended.length ? new Date(Math.max(...ended.map((d) => new Date(d).getTime()))) : null;
    const needsPayment = (r.installments || []).some((q) => q.requiresFirstPayment && (q.status === 'SCHEDULED' || q.status === 'HELD'));
    const firstPaymentDone = needsPayment && paid.length
      ? (await this.invoices.count({ where: { userId: r.userId, status: InvoiceStatus.PAID, value: MoreThan(0), contractId: In(paid.map((c) => c.id)) } })) > 0
      : false;
    return {
      client: clientState(paid.map((c) => String(c.status))),
      firstPaymentDone,
      naturalEndPeriod: lastNaturalEnd ? periodOf(lastNaturalEnd) : null,
    };
  }

  // ─── Liquidación ─────────────────────────────────────────────────────

  @Cron('30 6 1 * *', { timeZone: 'America/Bogota' })
  async monthlyLiquidations() {
    try {
      await this.runAccruals();
      await this.runLiquidations();
    } catch (err: any) {
      this.logger.error(`Liquidación de comisiones: ${err?.message || err}`);
    }
  }

  /** Una liquidación por socio con sus cuotas causadas sin liquidar. Por defecto, el mes anterior. */
  async runLiquidations(period = shiftPeriod(periodOf(new Date()), -1)) {
    const pending = await this.installments.find({
      where: { status: 'ACCRUED', liquidationId: IsNull() },
      relations: ['referral', 'referral.partner'],
    });
    const byPartner = new Map<string, PartnerCommissionInstallment[]>();
    for (const q of pending) {
      const id = q.referral?.partner?.id;
      if (!id) continue;
      byPartner.set(id, [...(byPartner.get(id) || []), q]);
    }
    const created: string[] = [];
    for (const [partnerId, items] of byPartner) {
      const partner = items[0].referral.partner;
      let liq = await this.liquidations.findOne({ where: { partner: { id: partnerId }, period } });
      if (liq && (liq.status !== 'PENDING' || liq.accountingVoucher)) {
        // Ya pagada o contabilizada: lo nuevo espera a la liquidación del mes siguiente
        continue;
      }
      if (!liq) {
        liq = this.liquidations.create({
          partner, period, grossAmount: '0', retentionAmount: '0', netAmount: '0', status: 'PENDING',
          retentionPercent: String(retentionPercentFor(partner.personType, partner.retentionPercent != null ? Number(partner.retentionPercent) : null)),
        });
        liq = await this.liquidations.save(liq);
      }
      for (const q of items) {
        q.status = 'LIQUIDATED';
        q.liquidationId = liq.id;
        await this.installments.save(q);
      }
      await this.recalc(liq);
      created.push(liq.id);
    }
    if (created.length) this.logger.log(`Liquidaciones de socios ${period}: ${created.length}`);
    return { period, liquidations: created.length };
  }

  private async recalc(liq: PartnerLiquidation) {
    const items = await this.installments.find({ where: { liquidationId: liq.id } });
    const a = liquidationAmounts(items.reduce((s, q) => s + Number(q.amount), 0), Number(liq.retentionPercent));
    liq.grossAmount = String(a.gross);
    liq.retentionAmount = String(a.retention);
    liq.netAmount = String(a.net);
    return this.liquidations.save(liq);
  }

  async list(status?: string, partnerId?: string) {
    const where: any = {};
    if (status) where.status = status;
    if (partnerId) where.partner = { id: partnerId };
    const rows = await this.liquidations.find({
      where,
      order: { period: 'DESC', createdAt: 'DESC' },
      take: 200,
    });
    return rows.map((l) => this.view(l));
  }

  async get(id: string) {
    const liq = await this.liquidations.findOne({ where: { id } });
    if (!liq) throw new NotFoundException('Liquidación no encontrada.');
    const items = await this.installments.find({ where: { liquidationId: id }, relations: ['referral'], order: { period: 'ASC' } });
    const contracts = items.length ? await this.contracts.find({ where: { id: In([...new Set(items.map((q) => q.referral.contractId))]) } }) : [];
    const code = new Map(contracts.map((c) => [c.id, c.code]));
    return {
      ...this.view(liq),
      items: items.map((q) => ({ contractCode: code.get(q.referral.contractId) ?? null, number: q.number, period: q.period, amount: Number(q.amount), status: q.status })),
    };
  }

  /** Cambia la retención antes de contabilizar (p. ej. el contador indica otro porcentaje). */
  async setRetention(id: string, percent: number) {
    const liq = await this.liquidations.findOne({ where: { id } });
    if (!liq) throw new NotFoundException('Liquidación no encontrada.');
    if (liq.status !== 'PENDING' || liq.accountingVoucher) throw new BadRequestException('Esta liquidación ya se contabilizó: la retención no se puede cambiar.');
    const p = Number(percent);
    if (!Number.isFinite(p) || p < 0 || p > 100) throw new BadRequestException('La retención va de 0 a 100 %.');
    liq.retentionPercent = String(p);
    return this.view(await this.recalc(liq));
  }

  /** Registra el pago al socio: la liquidación y sus cuotas quedan pagadas. */
  async pay(id: string, input: { paidAt?: string; reference?: string; notes?: string }, who: string | null) {
    const liq = await this.liquidations.findOne({ where: { id } });
    if (!liq) throw new NotFoundException('Liquidación no encontrada.');
    if (liq.status === 'PAID') throw new BadRequestException('Esta liquidación ya está pagada.');
    const paidAt = String(input.paidAt || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paidAt)) throw new BadRequestException('La fecha de pago debe tener formato AAAA-MM-DD.');
    if (!String(input.reference || '').trim()) throw new BadRequestException('Escribe la referencia del pago (número de transferencia o comprobante).');
    Object.assign(liq, {
      status: 'PAID', paidAt, paymentReference: String(input.reference).trim().slice(0, 120),
      paidBy: who, notes: input.notes ? String(input.notes) : liq.notes,
    });
    await this.liquidations.save(liq);
    await this.installments.update({ liquidationId: id }, { status: 'PAID' });
    return this.view(liq);
  }

  // ─── Puente con FactoNet ─────────────────────────────────────────────

  /** Liquidaciones que FactoNet aún no contabiliza: la causación y, si ya se pagó, el egreso. */
  async pendingAccounting(): Promise<LiquidationForAccounting[]> {
    const rows = await this.liquidations.find({ order: { createdAt: 'ASC' }, take: 500 });
    const out: LiquidationForAccounting[] = [];
    for (const l of rows) {
      if (!l.accountingVoucher) out.push(this.forAccounting(l, 'CAUSACION'));
      else if (l.status === 'PAID' && !l.paymentVoucher) out.push(this.forAccounting(l, 'PAGO'));
    }
    return out;
  }

  async markAccounted(id: string, kind: 'CAUSACION' | 'PAGO', voucher: string) {
    const liq = await this.liquidations.findOne({ where: { id } });
    if (!liq) throw new NotFoundException('Liquidación no encontrada.');
    const v = String(voucher || '').trim().slice(0, 60);
    if (!v) throw new BadRequestException('Falta el comprobante.');
    if (kind === 'CAUSACION') liq.accountingVoucher = v;
    else if (kind === 'PAGO') {
      if (liq.status !== 'PAID') throw new BadRequestException('La liquidación aún no está pagada.');
      liq.paymentVoucher = v;
    } else throw new BadRequestException('kind debe ser CAUSACION o PAGO.');
    await this.liquidations.save(liq);
    return { ok: true };
  }

  private forAccounting(l: PartnerLiquidation, kind: 'CAUSACION' | 'PAGO'): LiquidationForAccounting {
    const p = l.partner;
    return {
      id: l.id, kind, period: l.period,
      partner: { id: p.id, code: p.code, name: p.name, personType: p.personType, documentType: p.documentType, documentNumber: p.documentNumber, email: p.email },
      grossAmount: Number(l.grossAmount), retentionPercent: Number(l.retentionPercent),
      retentionAmount: Number(l.retentionAmount), netAmount: Number(l.netAmount),
      paidAt: l.paidAt, paymentReference: l.paymentReference,
    };
  }

  private view(l: PartnerLiquidation) {
    return {
      id: l.id,
      partner: l.partner ? { id: l.partner.id, code: l.partner.code, name: l.partner.name } : null,
      period: l.period,
      grossAmount: Number(l.grossAmount),
      retentionPercent: Number(l.retentionPercent),
      retentionAmount: Number(l.retentionAmount),
      netAmount: Number(l.netAmount),
      status: l.status,
      paidAt: l.paidAt,
      paymentReference: l.paymentReference,
      paidBy: l.paidBy,
      accountingVoucher: l.accountingVoucher,
      paymentVoucher: l.paymentVoucher,
      notes: l.notes,
      createdAt: l.createdAt,
    };
  }
}
