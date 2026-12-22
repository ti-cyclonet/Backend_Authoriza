import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { CommissionScheme, CommissionTier } from './entities/commission-scheme.entity';
import {
  COMMISSION_CATALOG, TierInput, Tier, activeFor, commissionFor, covers, isFuture, isPeriod,
  normalizeTiers, periodOf, planInsertion, planRemoval,
} from './commission-rules';

export interface SchemeInput {
  application: string;
  concept: string;
  name: string;
  validFrom: string;
  validTo?: string | null;
  billingThreshold?: number;
  monthlyCap?: number | null;
  packageId?: string | null;
  notes?: string | null;
  tiers: TierInput[];
}

export type SchemeState = 'VIGENTE' | 'FUTURO' | 'HISTORICO';

export interface SchemeDto {
  id: string;
  application: string;
  concept: string;
  name: string;
  validFrom: string;
  validTo: string | null;
  billingThreshold: number;
  monthlyCap: number | null;
  packageId: string | null;
  notes: string | null;
  createdBy: string | null;
  state: SchemeState;
  editable: boolean;
  tiers: Tier[];
  updatedAt: Date;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const num = (v: string | number | null | undefined) => (v == null ? null : Number(v));

@Injectable()
export class CommissionsService {
  constructor(
    @InjectRepository(CommissionScheme) private readonly schemes: Repository<CommissionScheme>,
    private readonly dataSource: DataSource,
  ) {}

  /** Mes en curso (hora de Colombia). Separado para poder fijarlo en los tests. */
  currentPeriod(): string {
    return periodOf(new Date());
  }

  catalog() {
    return { currentPeriod: this.currentPeriod(), items: COMMISSION_CATALOG };
  }

  async list(application?: string): Promise<SchemeDto[]> {
    const where = application ? { application: application.toUpperCase() } : {};
    const rows = await this.schemes.find({ where, order: { validFrom: 'DESC' } });
    const current = this.currentPeriod();
    return rows.map((r) => this.toDto(r, current));
  }

  async create(input: SchemeInput, who?: string): Promise<SchemeDto> {
    const entry = this.catalogEntry(input?.application, input?.concept);
    const application = entry.application;
    const concept = entry.concept;
    const name = String(input.name || '').trim();
    if (!name) throw new BadRequestException('Escriba un nombre para el esquema.');
    if (!isPeriod(input.validFrom)) throw new BadRequestException('El mes de inicio debe tener el formato AAAA-MM.');
    const validTo = input.validTo == null || input.validTo === '' ? null : input.validTo;
    if (validTo != null && !isPeriod(validTo)) throw new BadRequestException('El mes final debe tener el formato AAAA-MM.');
    const { tiers, error } = normalizeTiers(input.tiers, entry.plans);
    if (error) throw new BadRequestException(error);
    const billingThreshold = this.threshold(input.billingThreshold);
    const monthlyCap = this.monthlyCap(input.monthlyCap, entry.monthlyCap);
    const packageId = this.packageId(input.packageId);

    const existing = await this.schemes.find({ where: { application, concept } });
    const current = this.currentPeriod();
    // Sin retroactividad: un esquema nuevo empieza el mes siguiente o después.
    // Solo el primero de una app puede empezar en el mes en curso.
    if (existing.length === 0 ? input.validFrom < current : input.validFrom <= current) {
      throw new BadRequestException(
        existing.length === 0
          ? `El primer esquema debe empezar en ${current} o después.`
          : `Los cambios no son retroactivos: el esquema nuevo debe empezar después de ${current}.`,
      );
    }

    const plan = planInsertion(existing, input.validFrom, validTo);
    if (plan.error) throw new BadRequestException(plan.error);

    const saved = await this.dataSource.transaction(async (m) => {
      if (plan.closePrevious) {
        await m.update(CommissionScheme, { id: plan.closePrevious.id }, { validTo: plan.closePrevious.validTo });
      }
      const scheme = m.create(CommissionScheme, {
        application, concept, name,
        validFrom: input.validFrom,
        validTo: plan.validTo ?? null,
        billingThreshold: String(billingThreshold),
        monthlyCap: monthlyCap == null ? null : String(monthlyCap),
        packageId,
        notes: input.notes ? String(input.notes).trim() || null : null,
        createdBy: who || null,
        tiers: tiers!.map((t) => this.tierEntity(m.create(CommissionTier, {}), t)),
      });
      return m.save(CommissionScheme, scheme);
    });
    return this.toDto(saved, current);
  }

  /** Edita un esquema futuro. La vigencia no se edita: se borra y se crea otro. */
  async update(id: string, input: Partial<SchemeInput>): Promise<SchemeDto> {
    const scheme = await this.findOrFail(id);
    const current = this.currentPeriod();
    if (!isFuture(scheme, current)) {
      throw new BadRequestException('Este esquema ya empezó a aplicarse y no se puede cambiar. Cree uno nuevo desde el mes siguiente.');
    }
    if ((input.validFrom && input.validFrom !== scheme.validFrom) || (input.validTo !== undefined && (input.validTo || null) !== scheme.validTo)) {
      throw new BadRequestException('La vigencia no se edita. Borre el esquema y créelo de nuevo con las fechas correctas.');
    }
    const entry = this.catalogEntry(scheme.application, scheme.concept);

    let tiers: Tier[] | undefined;
    if (input.tiers !== undefined) {
      const res = normalizeTiers(input.tiers, entry.plans);
      if (res.error) throw new BadRequestException(res.error);
      tiers = res.tiers;
    }
    if (input.name !== undefined) {
      const name = String(input.name || '').trim();
      if (!name) throw new BadRequestException('Escriba un nombre para el esquema.');
      scheme.name = name;
    }
    if (input.billingThreshold !== undefined) scheme.billingThreshold = String(this.threshold(input.billingThreshold));
    if (input.monthlyCap !== undefined) {
      const cap = this.monthlyCap(input.monthlyCap, entry.monthlyCap);
      scheme.monthlyCap = cap == null ? null : String(cap);
    }
    if (input.packageId !== undefined) scheme.packageId = this.packageId(input.packageId);
    if (input.notes !== undefined) scheme.notes = input.notes ? String(input.notes).trim() || null : null;

    const saved = await this.dataSource.transaction(async (m) => {
      if (tiers) {
        await m.delete(CommissionTier, { scheme: { id: scheme.id } });
        scheme.tiers = tiers.map((t) => this.tierEntity(m.create(CommissionTier, {}), t));
      }
      return m.save(CommissionScheme, scheme);
    });
    return this.toDto(saved, current);
  }

  /** Borra un esquema futuro; el anterior se estira para no dejar meses sin esquema. */
  async remove(id: string): Promise<{ deleted: true }> {
    const scheme = await this.findOrFail(id);
    if (!isFuture(scheme, this.currentPeriod())) {
      throw new BadRequestException('Este esquema ya empezó a aplicarse y no se puede borrar.');
    }
    const siblings = await this.schemes.find({ where: { application: scheme.application, concept: scheme.concept } });
    const stretch = planRemoval(siblings, scheme);
    await this.dataSource.transaction(async (m) => {
      if (stretch) await m.update(CommissionScheme, { id: stretch.id }, { validTo: stretch.validTo });
      await m.delete(CommissionScheme, { id: scheme.id });
    });
    return { deleted: true };
  }

  /** Esquema vigente de una app en un mes (ruta interna para los backends). */
  async active(application: string, period?: string, concept?: string): Promise<SchemeDto> {
    const app = String(application || '').toUpperCase();
    const entry = COMMISSION_CATALOG.find((c) => c.application === app && (!concept || c.concept === concept.toUpperCase()));
    if (!entry) throw new BadRequestException('Aplicación o concepto de comisión desconocido.');
    const p = period || this.currentPeriod();
    if (!isPeriod(p)) throw new BadRequestException('El periodo debe tener el formato AAAA-MM.');
    const rows = await this.schemes.find({ where: { application: entry.application, concept: entry.concept } });
    const scheme = activeFor(rows, p);
    if (!scheme) throw new NotFoundException(`No hay esquema de comisión vigente para ${entry.label} en ${p}.`);
    return this.toDto(scheme, this.currentPeriod());
  }

  /**
   * Vista previa: cuánto cobra cada app por un trabajo de ese valor, y la
   * suma Shotra + Magenta (el doble cobro de un trabajo conseguido por Shotra).
   */
  async simulate(amount: number, plan = 'BASE', period?: string) {
    const value = Number(amount);
    if (!(value > 0)) throw new BadRequestException('Escriba un valor mayor que cero.');
    const p = period || this.currentPeriod();
    if (!isPeriod(p)) throw new BadRequestException('El periodo debe tener el formato AAAA-MM.');
    const all = await this.schemes.find();
    const current = this.currentPeriod();

    const items = COMMISSION_CATALOG.map((entry) => {
      const scheme = activeFor(all.filter((s) => s.application === entry.application && s.concept === entry.concept), p);
      // El plan pedido si la app lo tiene; si no, el primero de la app (BASE o DEFAULT).
      const planKey = (entry.plans as readonly string[]).includes(plan.toUpperCase()) ? plan.toUpperCase() : entry.plans[0];
      const calc = scheme ? commissionFor(this.toDto(scheme, current).tiers, planKey, value) : null;
      return {
        application: entry.application,
        concept: entry.concept,
        label: entry.label,
        schemeId: scheme?.id ?? null,
        schemeName: scheme?.name ?? null,
        planKey,
        ratePercent: calc?.ratePercent ?? null,
        commission: calc?.commission ?? 0,
      };
    });
    const shotra = items.find((i) => i.application === 'SHOTRA')?.commission ?? 0;
    const magenta = items.find((i) => i.application === 'MAGENTA')?.commission ?? 0;
    return {
      amount: value,
      period: p,
      plan: plan.toUpperCase(),
      items,
      shotraPlusMagenta: { total: shotra + magenta, percent: Math.round(((shotra + magenta) / value) * 10000) / 100 },
    };
  }

  // ── auxiliares ──

  private catalogEntry(application?: string, concept?: string) {
    const entry = COMMISSION_CATALOG.find(
      (c) => c.application === String(application || '').toUpperCase() && c.concept === String(concept || '').toUpperCase(),
    );
    if (!entry) throw new BadRequestException('Aplicación o concepto de comisión desconocido.');
    return entry;
  }

  private threshold(v: unknown): number {
    const n = v == null || v === '' ? 0 : Number(v);
    if (!Number.isFinite(n) || n < 0) throw new BadRequestException('El umbral de facturación no puede ser negativo.');
    return Math.round(n * 100) / 100;
  }

  /** Vacío = sin tope. Cero no se acepta: sería no cobrar nada. */
  private monthlyCap(v: unknown, allowed: boolean): number | null {
    if (v == null || v === '') return null;
    if (!allowed) throw new BadRequestException('Esta comisión no tiene tope mensual por técnico.');
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) throw new BadRequestException('El tope mensual debe ser mayor que cero. Déjelo vacío si no hay tope.');
    return Math.round(n);
  }

  private packageId(v: unknown): string | null {
    if (v == null || v === '') return null;
    if (typeof v !== 'string' || !UUID_RE.test(v)) throw new BadRequestException('El paquete no es válido.');
    return v;
  }

  private async findOrFail(id: string) {
    if (!UUID_RE.test(String(id))) throw new NotFoundException('Esquema no encontrado.');
    const scheme = await this.schemes.findOne({ where: { id } });
    if (!scheme) throw new NotFoundException('Esquema no encontrado.');
    return scheme;
  }

  private tierEntity(e: CommissionTier, t: Tier): CommissionTier {
    e.planKey = t.planKey;
    e.minAmount = String(t.minAmount);
    e.maxAmount = t.maxAmount == null ? null : String(t.maxAmount);
    e.ratePercent = String(t.ratePercent);
    e.minFee = String(t.minFee);
    e.maxFee = t.maxFee == null ? null : String(t.maxFee);
    e.priority = t.priority;
    return e;
  }

  private toDto(s: CommissionScheme, current: string): SchemeDto {
    const state: SchemeState = isFuture(s, current) ? 'FUTURO' : covers(s, current) ? 'VIGENTE' : 'HISTORICO';
    return {
      id: s.id,
      application: s.application,
      concept: s.concept,
      name: s.name,
      validFrom: s.validFrom,
      validTo: s.validTo,
      billingThreshold: Number(s.billingThreshold),
      monthlyCap: num(s.monthlyCap),
      packageId: s.packageId,
      notes: s.notes,
      createdBy: s.createdBy,
      state,
      editable: state === 'FUTURO',
      tiers: (s.tiers || [])
        .map((t) => ({
          planKey: t.planKey,
          minAmount: Number(t.minAmount),
          maxAmount: num(t.maxAmount),
          ratePercent: Number(t.ratePercent),
          minFee: Number(t.minFee),
          maxFee: num(t.maxFee),
          priority: t.priority,
        }))
        .sort((a, b) => (a.planKey === b.planKey ? a.minAmount - b.minAmount : a.planKey < b.planKey ? -1 : 1)),
      updatedAt: s.updatedAt,
    };
  }
}
