import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, FindOptionsWhere, Repository } from 'typeorm';
import { StorePurchase } from './store-purchase.entity';

/** Aviso de la tienda ya normalizado por la app (Kiri lo arma con el evento de RevenueCat). */
export interface StoreEventInput {
  tenantId: string;
  email?: string | null;
  application: string;
  event: {
    type: string;
    store?: string | null;
    environment?: string | null;
    productId?: string | null;
    kind?: 'subscription' | 'consumable' | null;
    description?: string | null;
    periodType?: string | null;
    transactionId?: string | null;
    originalTransactionId?: string | null;
    price?: number | null;
    currency?: string | null;
    priceUsd?: number | null;
    takehomeRate?: number | null;
    countryCode?: string | null;
    purchasedAt?: string | null;
    expiresAt?: string | null;
    cancelReason?: string | null;
  };
}

/** Eventos que son un cobro nuevo (una fila cada uno) */
const COBROS = new Set(['INITIAL_PURCHASE', 'RENEWAL', 'NON_RENEWING_PURCHASE']);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function num(v: unknown): string | null {
  const n = Number(v);
  return v === null || v === undefined || v === '' || !Number.isFinite(n) ? null : String(n);
}
function fecha(v: unknown): Date | null {
  if (!v) return null;
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}
function corto(v: unknown, max: number): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}

/**
 * Compras con la tienda del celular (App Store / Google Play). Solo las
 * registra un backend del ecosistema (x-internal-key); el administrador de
 * Authoriza las consulta. No generan facturas: Apple o Google ya facturan.
 *
 * Solo se llevan las suscripciones a los planes: las monedas de Kiri ya no se
 * venden con dinero, así que un consumible que llegue se omite.
 */
@Injectable()
export class StorePurchasesService {
  private readonly logger = new Logger(StorePurchasesService.name);

  constructor(@InjectRepository(StorePurchase) private readonly repo: Repository<StorePurchase>) {}

  async registerEvent(input: StoreEventInput): Promise<{ ok: true; action: string; id?: string }> {
    const ev = input?.event;
    if (!input?.tenantId || !UUID.test(input.tenantId)) throw new BadRequestException('tenantId inválido.');
    if (!input.application || !ev?.type) throw new BadRequestException('Faltan la aplicación o el tipo de evento.');
    const application = corto(input.application, 30)!;
    const type = String(ev.type).toUpperCase();
    if (ev.kind === 'consumable') return { ok: true, action: 'ignored' };

    if (COBROS.has(type)) {
      const transactionId = corto(ev.transactionId, 120);
      const productId = corto(ev.productId, 80);
      if (!transactionId || !productId) throw new BadRequestException('Falta el id del cobro o del producto.');
      const kind = 'subscription' as const;
      const original = corto(ev.originalTransactionId, 120);
      const datos: Partial<StorePurchase> = {
        userId: input.tenantId,
        email: corto(input.email, 255),
        application,
        store: corto(ev.store, 20) || 'UNKNOWN',
        environment: corto(ev.environment, 12)?.toUpperCase() || 'PRODUCTION',
        productId,
        kind,
        description: corto(ev.description, 80),
        eventType: type,
        periodType: corto(ev.periodType, 12)?.toUpperCase() ?? null,
        transactionId,
        originalTransactionId: original,
        price: num(ev.price),
        currency: corto(ev.currency, 3)?.toUpperCase() ?? null,
        priceUsd: num(ev.priceUsd),
        takehomeRate: num(ev.takehomeRate),
        countryCode: corto(ev.countryCode, 3)?.toUpperCase() ?? null,
        purchasedAt: fecha(ev.purchasedAt) ?? new Date(),
        expiresAt: fecha(ev.expiresAt),
        renewal: kind === 'subscription' ? 'active' : null,
      };
      const existente = await this.repo.findOne({ where: { transactionId } });
      // Las renovaciones anteriores de la misma suscripción ya no son el periodo vigente
      if (kind === 'subscription' && original) {
        await this.repo.createQueryBuilder().update(StorePurchase)
          .set({ renewal: 'renewed' })
          .where('"originalTransactionId" = :original AND "transactionId" <> :transactionId AND renewal IN (:...estados)', { original, transactionId, estados: ['active', 'cancelled'] })
          .execute();
      }
      if (existente) {
        // Aviso repetido (la tienda o RevenueCat reintentan): se actualiza sin tocar un reembolso
        await this.repo.update(existente.id, { ...datos, status: existente.status, refundedAt: existente.refundedAt });
        return { ok: true, action: 'updated', id: existente.id };
      }
      const guardada = await this.repo.save(this.repo.create({ ...datos, status: 'paid' }));
      this.logger.log(`${application} ${datos.store} ${datos.environment}: ${type} ${productId} para ${input.tenantId}`);
      return { ok: true, action: 'created', id: guardada.id };
    }

    // Eventos sobre un cobro o una suscripción que ya existen
    const fila = await this.ultimaFila(input.tenantId, application, corto(ev.transactionId, 120), corto(ev.originalTransactionId, 120));
    if (!fila) return { ok: true, action: 'ignored' };

    if (type === 'CANCELLATION') {
      if (String(ev.cancelReason || '').toUpperCase() === 'CUSTOMER_SUPPORT') {
        await this.repo.update(fila.id, { status: 'refunded', refundedAt: new Date() });
        return { ok: true, action: 'refunded', id: fila.id };
      }
      if (fila.kind === 'subscription') await this.repo.update(fila.id, { renewal: 'cancelled' });
      return { ok: true, action: 'cancelled', id: fila.id };
    }
    if (type === 'UNCANCELLATION' && fila.kind === 'subscription') {
      await this.repo.update(fila.id, { renewal: 'active' });
      return { ok: true, action: 'reactivated', id: fila.id };
    }
    if (type === 'EXPIRATION' && fila.kind === 'subscription') {
      await this.repo.update(fila.id, { renewal: 'expired' });
      return { ok: true, action: 'expired', id: fila.id };
    }
    if (type === 'REFUND_REVERSED') {
      await this.repo.update(fila.id, { status: 'paid', refundedAt: null });
      return { ok: true, action: 'refund_reversed', id: fila.id };
    }
    return { ok: true, action: 'ignored' };
  }

  private async ultimaFila(userId: string, application: string, transactionId: string | null, original: string | null): Promise<StorePurchase | null> {
    if (transactionId) {
      const f = await this.repo.findOne({ where: { transactionId, userId } });
      if (f) return f;
    }
    if (original) {
      const f = await this.repo.findOne({ where: { originalTransactionId: original, userId }, order: { purchasedAt: 'DESC' } });
      if (f) return f;
      // La primera compra de la suscripción: su transactionId es el original
      return this.repo.findOne({ where: { transactionId: original, userId, application } });
    }
    return null;
  }

  /** Compras de una cuenta en una app, de la más reciente a la más antigua */
  async findForTenant(tenantId: string, application: string, limit = 24): Promise<StorePurchase[]> {
    if (!UUID.test(tenantId)) return [];
    return this.repo.find({
      where: { userId: tenantId, application },
      order: { purchasedAt: 'DESC' },
      take: Math.min(Math.max(Number(limit) || 24, 1), 100),
    });
  }

  /**
   * Control para el administrador: compras en un rango, con totales por moneda
   * (lo pagado por los clientes y lo que le queda a CycloNet después de la
   * comisión de la tienda). Las de SANDBOX y las reembolsadas no suman.
   */
  async list(filters: { application?: string; from?: string; to?: string; environment?: string; store?: string }) {
    const where: FindOptionsWhere<StorePurchase> = {};
    if (filters.application) where.application = filters.application;
    if (filters.store) where.store = filters.store.toUpperCase();
    if (filters.environment) where.environment = filters.environment.toUpperCase();
    const desde = fecha(filters.from), hasta = fecha(filters.to);
    if (desde || hasta) where.purchasedAt = Between(desde ?? new Date(0), hasta ?? new Date('2999-12-31'));
    const items = await this.repo.find({ where, order: { purchasedAt: 'DESC' }, take: 1000 });

    const totals: Record<string, { gross: number; net: number; count: number }> = {};
    let refunded = 0, sandbox = 0;
    const activas = new Set<string>();
    for (const p of items) {
      if (p.environment !== 'PRODUCTION') { sandbox++; continue; }
      if (p.status === 'refunded') { refunded++; continue; }
      const moneda = p.currency || 'N/A';
      const bruto = Number(p.price) || 0;
      const neto = p.takehomeRate != null ? bruto * Number(p.takehomeRate) : bruto;
      totals[moneda] ??= { gross: 0, net: 0, count: 0 };
      totals[moneda].gross += bruto;
      totals[moneda].net += neto;
      totals[moneda].count++;
      if (p.kind === 'subscription' && (p.renewal === 'active' || p.renewal === 'cancelled') && (!p.expiresAt || p.expiresAt > new Date())) activas.add(p.originalTransactionId || p.transactionId);
    }
    for (const t of Object.values(totals)) { t.gross = Math.round(t.gross * 100) / 100; t.net = Math.round(t.net * 100) / 100; }
    return { items, totals, refunded, sandbox, activeSubscriptions: activas.size };
  }
}
