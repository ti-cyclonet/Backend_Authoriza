import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Cron } from '@nestjs/schedule';
import { In, Repository } from 'typeorm';
import { Contract } from '../contract/entities/contract.entity';
import {
  BusinessPartner, PartnerCommissionInstallment, PartnerCommissionPolicy, PartnerReferral,
} from './entities/business-partner.entity';
import {
  ACTIVATED_CONTRACT_STATUSES, PAYOUT_MODES, PayoutMode, commissionTotal, eligibility, isPeriod,
  netContractValue, nextSequentialCode, normalizeCode, overlaps, periodOf, pickPolicy,
  planInstallments, termMonths,
} from './partner-commission-rules';

export interface PartnerInput {
  code?: string;
  name: string;
  personType?: string;
  documentType?: string;
  documentNumber: string;
  email?: string | null;
  phone?: string | null;
  userId?: string | null;
  status?: string;
  notes?: string | null;
  /** Retención en la fuente propia (%); vacío = la de su tipo de persona. */
  retentionPercent?: number | string | null;
}

export interface PolicyInput {
  partnerId?: string | null;
  validFrom: string;
  validTo?: string | null;
  ratePercent: number;
  payoutMode: PayoutMode;
  notes?: string | null;
}

export type ReferralSource = 'REGISTRO' | 'CAMBIO_PLAN' | 'ADMIN';

/** Días desde la emisión del contrato en que el administrador aún puede asignarle un socio. */
export const ADMIN_ASSIGN_DAYS = 30;

const CLOSED_CONTRACT_STATUSES = ['CANCELLED', 'DELETED'];

/**
 * Socios comerciales (fase 1): socios, políticas de comisión, captura del
 * código en el registro y programación de la comisión cuando el contrato se
 * activa. La causación mensual, la liquidación y el pago son la fase 2.
 */
@Injectable()
export class BusinessPartnersService {
  private readonly logger = new Logger(BusinessPartnersService.name);
  /** Límite de consultas del código por IP, contra quien intente adivinarlos. */
  private readonly checkHits = new Map<string, { n: number; since: number }>();

  constructor(
    @InjectRepository(BusinessPartner) private readonly partners: Repository<BusinessPartner>,
    @InjectRepository(PartnerCommissionPolicy) private readonly policies: Repository<PartnerCommissionPolicy>,
    @InjectRepository(PartnerReferral) private readonly referrals: Repository<PartnerReferral>,
    @InjectRepository(PartnerCommissionInstallment) private readonly installments: Repository<PartnerCommissionInstallment>,
    @InjectRepository(Contract) private readonly contracts: Repository<Contract>,
  ) {}

  // ─── Socios ──────────────────────────────────────────────────────────

  async listPartners() {
    const rows = await this.partners.find({ order: { createdAt: 'DESC' } });
    if (!rows.length) return [];
    const stats: { partnerId: string; status: string; n: string; total: string }[] = await this.referrals
      .createQueryBuilder('r')
      .select('r.partnerId', 'partnerId').addSelect('r.status', 'status')
      .addSelect('COUNT(*)', 'n').addSelect('COALESCE(SUM(r.commissionTotal), 0)', 'total')
      .groupBy('r.partnerId').addGroupBy('r.status')
      .getRawMany();
    return rows.map((p) => {
      const mine = stats.filter((s) => s.partnerId === p.id);
      const count = (st: string) => Number(mine.find((s) => s.status === st)?.n || 0);
      return {
        ...p,
        clients: { pending: count('PENDING'), active: count('ACTIVE'), completed: count('COMPLETED'), notEligible: count('NOT_ELIGIBLE'), cancelled: count('CANCELLED') },
        commissionTotal: mine.filter((s) => ['ACTIVE', 'COMPLETED'].includes(s.status)).reduce((a, s) => a + Number(s.total), 0),
      };
    });
  }

  async getPartner(id: string) {
    const partner = await this.partners.findOne({ where: { id } });
    if (!partner) throw new NotFoundException('Socio comercial no encontrado.');
    const refs = await this.referrals.find({ where: { partner: { id } }, relations: ['installments'], order: { createdAt: 'DESC' } });
    const contracts = refs.length ? await this.contracts.find({ where: { id: In(refs.map((r) => r.contractId)) } }) : [];
    const byId = new Map(contracts.map((c) => [c.id, c]));
    return {
      ...partner,
      referrals: refs.map((r) => this.referralView(r, byId.get(r.contractId))),
      policies: await this.policies.find({ where: { partnerId: id }, order: { validFrom: 'DESC' } }),
    };
  }

  async createPartner(input: PartnerInput, who: string | null) {
    const data = this.cleanPartner(input, true);
    let code = input.code ? normalizeCode(input.code) : null;
    if (input.code && !code) throw new BadRequestException('El código debe tener de 3 a 20 letras, números o guiones, y empezar con letra o número.');
    if (!code) {
      const existing = await this.partners.find({ select: ['code'] });
      code = nextSequentialCode(existing.map((p) => p.code));
    }
    if (await this.partners.findOne({ where: { code } })) throw new ConflictException(`El código ${code} ya está en uso.`);
    return this.partners.save(this.partners.create({ ...data, code, createdBy: who }));
  }

  async updatePartner(id: string, input: Partial<PartnerInput>) {
    const partner = await this.partners.findOne({ where: { id } });
    if (!partner) throw new NotFoundException('Socio comercial no encontrado.');
    // El código no se cambia: ya pudo circular en enlaces y en registros
    if (input.code && normalizeCode(input.code) !== partner.code) throw new BadRequestException('El código de un socio no se puede cambiar.');
    Object.assign(partner, this.cleanPartner({ ...partner, ...input } as PartnerInput, false));
    return this.partners.save(partner);
  }

  private cleanPartner(i: PartnerInput, creating: boolean) {
    const name = String(i.name || '').trim();
    const documentNumber = String(i.documentNumber || '').trim();
    if (!name) throw new BadRequestException('El nombre del socio es obligatorio.');
    if (!documentNumber) throw new BadRequestException('El número de documento del socio es obligatorio.');
    const personType = i.personType === 'N' ? 'N' : 'J';
    const status = creating ? 'ACTIVE' : i.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE';
    const rawRet = i.retentionPercent;
    let retentionPercent: string | null = null;
    if (rawRet !== null && rawRet !== undefined && String(rawRet).trim() !== '') {
      const r = Number(rawRet);
      if (!Number.isFinite(r) || r < 0 || r > 100) throw new BadRequestException('La retención va de 0 a 100 %.');
      retentionPercent = String(r);
    }
    return {
      name: name.slice(0, 160),
      personType,
      documentType: String(i.documentType || (personType === 'J' ? 'NIT' : 'CC')).slice(0, 10),
      documentNumber: documentNumber.slice(0, 30),
      email: i.email ? String(i.email).trim().slice(0, 160) : null,
      phone: i.phone ? String(i.phone).trim().slice(0, 30) : null,
      userId: i.userId || null,
      status,
      notes: i.notes ? String(i.notes) : null,
      retentionPercent,
    };
  }

  /** Para la landing: ¿el código es de un socio activo? Solo dice sí o no y el nombre. */
  async checkCode(raw: string, ip = 'unknown') {
    const now = Date.now();
    const hit = this.checkHits.get(ip);
    if (hit && now - hit.since < 10 * 60_000) {
      if (++hit.n > 30) throw new HttpException('Demasiados intentos. Prueba de nuevo en unos minutos.', HttpStatus.TOO_MANY_REQUESTS);
    } else {
      this.checkHits.set(ip, { n: 1, since: now });
      if (this.checkHits.size > 5000) this.checkHits.clear();
    }
    const code = normalizeCode(raw);
    if (!code) return { valid: false };
    const partner = await this.partners.findOne({ where: { code, status: 'ACTIVE' } });
    return partner ? { valid: true, code, name: partner.name } : { valid: false };
  }

  // ─── Políticas ───────────────────────────────────────────────────────

  listPolicies(partnerId?: string) {
    return this.policies.find({
      where: partnerId ? { partnerId } : {},
      order: { validFrom: 'DESC' },
    });
  }

  async createPolicy(input: PolicyInput, who: string | null) {
    const p = await this.cleanPolicy(input);
    await this.assertNoOverlap(p);
    return this.policies.save(this.policies.create({ ...p, ratePercent: String(p.ratePercent), createdBy: who }));
  }

  async updatePolicy(id: string, input: Partial<PolicyInput>) {
    const current = await this.policies.findOne({ where: { id } });
    if (!current) throw new NotFoundException('Política no encontrada.');
    const p = await this.cleanPolicy({
      partnerId: current.partnerId,
      validFrom: input.validFrom ?? current.validFrom,
      validTo: input.validTo !== undefined ? input.validTo : current.validTo,
      ratePercent: input.ratePercent ?? Number(current.ratePercent),
      payoutMode: (input.payoutMode ?? current.payoutMode) as PayoutMode,
      notes: input.notes !== undefined ? input.notes : current.notes,
    });
    await this.assertNoOverlap({ ...p, id });
    Object.assign(current, { ...p, ratePercent: String(p.ratePercent) });
    return this.policies.save(current);
  }

  async deletePolicy(id: string) {
    const used = await this.referrals.count({ where: { policyId: id } });
    if (used) throw new BadRequestException('Esta política ya se aplicó a clientes: ciérrala con una fecha de fin en vez de borrarla.');
    await this.policies.delete({ id });
    return { deleted: true };
  }

  private async cleanPolicy(i: PolicyInput) {
    if (!isPeriod(i.validFrom)) throw new BadRequestException('validFrom debe ser un mes con formato AAAA-MM.');
    if (i.validTo != null && !isPeriod(i.validTo)) throw new BadRequestException('validTo debe ser un mes con formato AAAA-MM.');
    if (i.validTo != null && i.validTo < i.validFrom) throw new BadRequestException('El fin de la vigencia no puede ser antes del inicio.');
    const rate = Number(i.ratePercent);
    if (!Number.isFinite(rate) || rate <= 0 || rate > 100) throw new BadRequestException('El porcentaje debe ser mayor que 0 y máximo 100.');
    if (!PAYOUT_MODES.includes(i.payoutMode)) throw new BadRequestException('La modalidad debe ser UPFRONT (pago único) o MONTHLY (mensual).');
    if (i.partnerId && !(await this.partners.findOne({ where: { id: i.partnerId } }))) throw new NotFoundException('Socio comercial no encontrado.');
    return {
      partnerId: i.partnerId || null,
      validFrom: i.validFrom,
      validTo: i.validTo ?? null,
      ratePercent: Math.round(rate * 100) / 100,
      payoutMode: i.payoutMode,
      notes: i.notes ? String(i.notes) : null,
    };
  }

  private async assertNoOverlap(p: { id?: string; partnerId: string | null; validFrom: string; validTo: string | null }) {
    const same = await this.policies.find({ where: p.partnerId ? { partnerId: p.partnerId } : {} });
    const clash = same.find((o) => o.id !== p.id && overlaps({ ...o, partnerId: o.partnerId || null }, p));
    if (clash) throw new ConflictException(`Se cruza con la política vigente desde ${clash.validFrom}${clash.validTo ? ` hasta ${clash.validTo}` : ''}.`);
  }

  // ─── Clientes traídos por un socio ──────────────────────────────────

  /**
   * Registra el código de un socio en un contrato recién creado (registro o
   * cambio de plan). Nunca rompe el flujo que la llama: si el código no sirve,
   * devuelve applied: false con el motivo.
   */
  async captureReferral(rawCode: string, contractId: string, source: ReferralSource, createdBy: string | null = null) {
    const code = normalizeCode(rawCode);
    if (!code) return { applied: false, reason: 'Código de socio no válido.' };
    const partner = await this.partners.findOne({ where: { code } });
    if (!partner || partner.status !== 'ACTIVE') return { applied: false, reason: 'Código de socio no válido.' };
    const contract = await this.contracts.findOne({ where: { id: contractId } });
    if (!contract) return { applied: false, reason: 'Contrato no encontrado.' };
    const existing = await this.referrals.findOne({ where: { contractId } });
    if (existing) return { applied: existing.partner.id === partner.id, reason: existing.partner.id === partner.id ? undefined : 'El contrato ya tiene otro socio.', partnerName: existing.partner.name };

    const check = eligibility({
      partnerActive: true,
      paidPackage: this.isPaid(contract),
      previousPaidContracts: await this.previousPaidContracts(contract),
    });
    const referral = await this.referrals.save(this.referrals.create({
      partner,
      contractId,
      userId: contract.user?.id,
      source,
      status: check.ok ? 'PENDING' : 'NOT_ELIGIBLE',
      statusReason: check.ok ? 'Esperando que el contrato se active.' : check.reason,
      capturedBase: String(this.netValue(contract)),
      createdBy,
    }));
    this.logger.log(`Referral ${referral.id}: contract ${contract.code} → partner ${partner.code} (${referral.status})`);
    if (check.ok && contract.status === 'ACTIVE') await this.activate(referral, contract);
    return check.ok
      ? { applied: true, partnerName: partner.name }
      : { applied: false, reason: check.reason, partnerName: partner.name };
  }

  /** Código escrito por el administrador al crear el contrato: si no sirve, se avisa antes de crearlo. */
  async assertActiveCode(rawCode: string): Promise<void> {
    const code = normalizeCode(rawCode);
    if (!code || !(await this.partners.findOne({ where: { code, status: 'ACTIVE' } }))) {
      throw new BadRequestException('El código de socio comercial no existe o está inactivo.');
    }
  }

  /** Cambió un contrato aún sin activar: la comisión se calculará sobre el valor nuevo. */
  async refreshPendingBase(contractId: string): Promise<void> {
    const r = await this.referrals.findOne({ where: { contractId } });
    if (r?.status !== 'PENDING') return;
    const contract = await this.contracts.findOne({ where: { id: contractId } });
    if (contract && contract.status !== 'ACTIVE') await this.referrals.update({ id: r.id }, { capturedBase: String(this.netValue(contract)) });
  }

  /** El administrador asigna un socio a un contrato después del registro (con plazo). */
  async assignByAdmin(input: { contractId?: string; contractCode?: string; code: string; reason?: string }, who: string | null) {
    const contract = input.contractId
      ? await this.contracts.findOne({ where: { id: input.contractId } })
      : input.contractCode ? await this.contracts.findOne({ where: { code: String(input.contractCode).trim().toUpperCase() } }) : null;
    if (!contract) throw new NotFoundException('Contrato no encontrado.');
    const since = contract.issuedAt || contract.startDate;
    const days = since ? (Date.now() - new Date(since).getTime()) / 86_400_000 : 0;
    if (days > ADMIN_ASSIGN_DAYS) throw new BadRequestException(`Solo se puede asignar un socio en los primeros ${ADMIN_ASSIGN_DAYS} días del contrato.`);
    if (!String(input.reason || '').trim()) throw new BadRequestException('Escribe por qué se asigna el socio después del registro.');
    const r = await this.captureReferral(input.code, contract.id, 'ADMIN', `${who || 'admin'} · ${String(input.reason).trim()}`);
    if (!r.applied && r.reason) throw new BadRequestException(r.reason);
    return this.referralForContract(contract.id);
  }

  async referralForContract(contractId: string) {
    const r = await this.referrals.findOne({ where: { contractId }, relations: ['installments'] });
    if (!r) return null;
    return this.referralView(r, await this.contracts.findOne({ where: { id: contractId } }));
  }

  /** Vuelve a evaluar un cliente pendiente (p. ej. después de crear la política que faltaba). */
  async reevaluate(id: string) {
    const r = await this.referrals.findOne({ where: { id } });
    if (!r) throw new NotFoundException('Registro no encontrado.');
    await this.processPending(r);
    return this.referralForContract(r.contractId);
  }

  /** Barrido: contratos con socio que ya se activaron o se cancelaron. */
  @Cron('*/15 * * * *', { timeZone: 'America/Bogota' })
  async sweepPending() {
    const pending = await this.referrals.find({ where: { status: 'PENDING' }, take: 200 });
    for (const r of pending) {
      try {
        await this.processPending(r);
      } catch (err: any) {
        this.logger.error(`Referral ${r.id}: ${err?.message || err}`);
      }
    }
  }

  private async processPending(r: PartnerReferral) {
    if (r.status !== 'PENDING') return;
    const contract = await this.contracts.findOne({ where: { id: r.contractId } });
    if (!contract || CLOSED_CONTRACT_STATUSES.includes(contract.status)) {
      await this.referrals.update({ id: r.id }, { status: 'CANCELLED', statusReason: 'El contrato se canceló antes de activarse.' });
      return;
    }
    if (contract.status === 'ACTIVE') await this.activate(r, contract);
  }

  /**
   * El contrato quedó firmado y activo: se fija la comisión (base, tasa,
   * modalidad, fin original) y se programan sus cuotas. Desde aquí no cambia.
   */
  private async activate(r: PartnerReferral, contract: Contract) {
    const check = eligibility({
      partnerActive: true, // el código ya se validó al registrarse
      paidPackage: this.isPaid(contract),
      previousPaidContracts: await this.previousPaidContracts(contract),
    });
    if (!check.ok) {
      await this.referrals.update({ id: r.id }, { status: 'NOT_ELIGIBLE', statusReason: check.reason });
      return;
    }
    const startPeriod = periodOf(contract.startDate ? new Date(contract.startDate) : new Date());
    const all = await this.policies.find();
    const policy = pickPolicy(all.map((p) => ({ ...p, partnerId: p.partnerId || null })), r.partner.id, startPeriod);
    if (!policy) {
      await this.referrals.update({ id: r.id }, { statusReason: `No hay una política de comisión vigente en ${startPeriod}.` });
      return;
    }
    const months = termMonths(contract.startDate, contract.endDate);
    const base = r.capturedBase != null ? Number(r.capturedBase) : this.netValue(contract);
    const total = commissionTotal(base, Number(policy.ratePercent));
    const plan = planInstallments(total, policy.payoutMode as PayoutMode, months, startPeriod);

    Object.assign(r, {
      status: 'ACTIVE',
      statusReason: null,
      policyId: policy.id,
      baseValue: String(base),
      ratePercent: String(policy.ratePercent),
      commissionTotal: String(total),
      payoutMode: policy.payoutMode,
      installmentsCount: plan.length,
      startPeriod,
      originalEndDate: contract.endDate ? new Date(contract.endDate).toISOString().slice(0, 10) : null,
      activatedAt: new Date(),
      installments: plan.map((q) => this.installments.create({ ...q, amount: String(q.amount), status: 'SCHEDULED' })),
    });
    await this.referrals.save(r);
    this.logger.log(`Referral ${r.id} active: ${total} (${policy.payoutMode}, ${plan.length} cuota(s))`);
  }

  // ─── Apoyos ──────────────────────────────────────────────────────────

  /** Con cobro: también los planes sin precio de lista (InOut en sitio), cuyo valor se pacta en el contrato. */
  private isPaid(c: Contract): boolean {
    const pkg: any = c.package;
    return !!pkg && pkg.isBillable !== false && Number(c.value) > 0;
  }

  /** Otros contratos pagos de la misma cuenta que ya estuvieron activos. */
  private previousPaidContracts(c: Contract): Promise<number> {
    if (!c.user?.id) return Promise.resolve(0);
    return this.contracts.createQueryBuilder('c')
      .innerJoin('c.package', 'p')
      .where('c.userId = :userId', { userId: c.user.id })
      .andWhere('c.id <> :id', { id: c.id })
      .andWhere('c.status IN (:...st)', { st: ACTIVATED_CONTRACT_STATUSES })
      .andWhere('c.value > 0')
      .andWhere('p.isBillable <> false')
      .getCount();
  }

  private netValue(c: Contract): number {
    return netContractValue({
      value: Number(c.value),
      mode: String(c.mode),
      months: termMonths(c.startDate, c.endDate),
      freeMonthsCredit: c.freeMonthsCredit,
      firstInvoiceDiscountPct: c.firstInvoiceDiscountPct != null ? Number(c.firstInvoiceDiscountPct) : null,
      nextInvoiceDiscountPct: c.nextInvoiceDiscountPct != null ? Number(c.nextInvoiceDiscountPct) : null,
    });
  }

  private referralView(r: PartnerReferral, contract?: Contract | null) {
    const user: any = contract?.user;
    const basic = user?.basicData;
    const client = basic?.legalEntityData?.businessName
      || [basic?.naturalPersonData?.firstName, basic?.naturalPersonData?.firstSurname].filter(Boolean).join(' ')
      || user?.strUserName || null;
    return {
      id: r.id,
      partner: r.partner ? { id: r.partner.id, code: r.partner.code, name: r.partner.name } : undefined,
      contractId: r.contractId,
      contractCode: contract?.code ?? null,
      contractStatus: contract?.status ?? null,
      packageName: (contract?.package as any)?.name ?? null,
      client,
      source: r.source,
      status: r.status,
      statusReason: r.statusReason,
      capturedBase: r.capturedBase != null ? Number(r.capturedBase) : null,
      baseValue: r.baseValue != null ? Number(r.baseValue) : null,
      ratePercent: r.ratePercent != null ? Number(r.ratePercent) : null,
      commissionTotal: r.commissionTotal != null ? Number(r.commissionTotal) : null,
      payoutMode: r.payoutMode,
      installmentsCount: r.installmentsCount,
      startPeriod: r.startPeriod,
      originalEndDate: r.originalEndDate,
      activatedAt: r.activatedAt,
      createdBy: r.createdBy,
      createdAt: r.createdAt,
      installments: (r.installments || [])
        .sort((a, b) => a.number - b.number)
        .map((q) => ({ number: q.number, period: q.period, amount: Number(q.amount), status: q.status, requiresFirstPayment: q.requiresFirstPayment })),
    };
  }
}
