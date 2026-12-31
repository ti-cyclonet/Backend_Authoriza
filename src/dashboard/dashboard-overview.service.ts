import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../users/entities/user.entity';
import { Invoice, InvoiceStatus } from '../invoices/entities/invoice.entity';
import { Contract } from '../contract/entities/contract.entity';
import { toYmd } from '../contract/payment-plan';
import { ContractStatus } from '../contract/enums/contract-status.enum';
import { LogsService } from '../logs/logs.service';
import { EXPIRING_DAYS, todayInColombia } from '../contract/contract-novelties';
import { CLIENT_ROLE, DashboardCustomersService } from './dashboard-customers.service';

/** Colombia no tiene horario de verano: UTC-5 fijo. */
const BOGOTA_OFFSET_MS = 5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Inicio (instante UTC) del mes calendario de Bogotá, desplazado `delta` meses. */
function bogotaMonthStart(now: Date, delta = 0): Date {
  const local = new Date(now.getTime() - BOGOTA_OFFSET_MS);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + delta, 1) + BOGOTA_OFFSET_MS);
}

function bogotaDayStart(now: Date, deltaDays = 0): Date {
  const local = new Date(now.getTime() - BOGOTA_OFFSET_MS);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + deltaDays) + BOGOTA_OFFSET_MS);
}

function bogotaDateKey(d: Date): string {
  return new Date(new Date(d).getTime() - BOGOTA_OFFSET_MS).toISOString().slice(0, 10);
}

const num = (v: any) => Number(v) || 0;
/** Cuántos registros recientes de cada tipo se comparan para detectar novedades. */
const NEWS_LIMIT = 10;
/** Contratos vencidos o por vencer que se traen (el panel muestra los primeros y cuenta todos). */
const ALERTS_LIMIT = 100;
/** Días de un día a otro ('YYYY-MM-DD' o la fecha que entrega la base). */
const daysFrom = (from: string, to: Date | string) => Math.round((Date.parse(toYmd(to)!) - Date.parse(from)) / DAY_MS);
const UNPAID = Object.values(InvoiceStatus).filter((s) => s !== InvoiceStatus.PAID);

/**
 * Resumen del Dashboard de Authoriza en una sola consulta (el front la repite
 * cada 30 s): indicadores del negocio con su comparación contra el mes
 * anterior, alertas accionables y series para las gráficas.
 */
@Injectable()
export class DashboardOverviewService {
  constructor(
    @InjectRepository(User) private userRepository: Repository<User>,
    @InjectRepository(Invoice) private invoiceRepository: Repository<Invoice>,
    @InjectRepository(Contract) private contractRepository: Repository<Contract>,
    private logsService: LogsService,
    private customersService: DashboardCustomersService,
  ) {}

  async getOverview() {
    const now = new Date();
    const monthStart = bogotaMonthStart(now);
    const prevMonthStart = bogotaMonthStart(now, -1);
    const sixMonthsStart = bogotaMonthStart(now, -5);
    const todayStart = bogotaDayStart(now);
    const weekStart = bogotaDayStart(now, -6);
    const signupsStart = bogotaDayStart(now, -13);
    const today = todayInColombia(now);
    const last24h = new Date(now.getTime() - DAY_MS);

    const inv = () => this.invoiceRepository.createQueryBuilder('i');
    const collected = (from: Date, to: Date) =>
      inv()
        .select('COALESCE(SUM(COALESCE(i.paidAmount, i.value)), 0)', 'v')
        .addSelect('COUNT(i.id)', 'n')
        .where('i.status = :paid', { paid: InvoiceStatus.PAID })
        .andWhere('COALESCE(i.paymentDate, i.updatedAt) >= :from AND COALESCE(i.paymentDate, i.updatedAt) < :to', { from, to })
        .getRawOne();

    const [
      collectedMonth, collectedPrev,
      billedMonth, billedPrev,
      receivables, overdue, paymentReported,
      contractsAgg, newContractsMonth, newContractsPrev, pendingSignature,
      expiringList, overdueList,
      usersAgg, signupsRaw, customers,
      billedSeriesRaw, collectedSeriesRaw,
      recentLogs, einvoicingRaw,
      newsContracts, newsInvoices, newsUsers, newsPayments,
      onpremRaw, expiredList,
    ] = await Promise.all([
      collected(monthStart, now),
      collected(prevMonthStart, monthStart),
      inv().select('COALESCE(SUM(i.value), 0)', 'v').addSelect('COUNT(i.id)', 'n')
        .addSelect(`COUNT(i.id) FILTER (WHERE i.status = '${InvoiceStatus.PAID}')`, 'paid')
        .where('i.issueDate >= :from', { from: monthStart }).getRawOne(),
      inv().select('COALESCE(SUM(i.value), 0)', 'v').where('i.issueDate >= :from AND i.issueDate < :to', { from: prevMonthStart, to: monthStart }).getRawOne(),
      inv().select('COALESCE(SUM(i.value - COALESCE(i.paidAmount, 0)), 0)', 'v').addSelect('COUNT(i.id)', 'n')
        .where('i.status IN (:...unpaid)', { unpaid: UNPAID }).getRawOne(),
      inv().select('COALESCE(SUM(i.value - COALESCE(i.paidAmount, 0)), 0)', 'v').addSelect('COUNT(i.id)', 'n')
        .where('i.status IN (:...unpaid)', { unpaid: UNPAID }).andWhere('i.expirationDate < :now', { now }).getRawOne(),
      this.invoiceRepository.count({ where: { status: InvoiceStatus.PAYMENT_REPORTED } }),
      this.contractRepository.createQueryBuilder('c')
        .select('COUNT(c.id)', 'active')
        .addSelect('COALESCE(SUM(c.value), 0)', 'annual')
        .addSelect('COUNT(DISTINCT c."userId")', 'clients')
        .where('c.status = :s', { s: ContractStatus.ACTIVE }).getRawOne(),
      this.contractRepository.createQueryBuilder('c').where('c.createdAt >= :from', { from: monthStart }).getCount(),
      this.contractRepository.createQueryBuilder('c').where('c.createdAt >= :from AND c.createdAt < :to', { from: prevMonthStart, to: monthStart }).getCount(),
      this.contractRepository.createQueryBuilder('c')
        .where('c.status IN (:...st)', { st: [ContractStatus.DRAFT, ContractStatus.PENDING] })
        .andWhere('(c.clientSignedAt IS NULL OR c.adminSignedAt IS NULL)').getCount(),
      this.contractRepository.createQueryBuilder('c')
        .leftJoin('c.user', 'u').leftJoin('c.package', 'p')
        .select(['c.id AS id', 'c.code AS code', 'c.endDate AS "endDate"', 'u.strUserName AS client', 'p.name AS package'])
        .where('c.status = :s', { s: ContractStatus.ACTIVE })
        .andWhere('c.endDate BETWEEN CAST(:today AS date) AND CAST(:today AS date) + CAST(:days AS int)', { today, days: EXPIRING_DAYS })
        .orderBy('c.endDate', 'ASC').limit(ALERTS_LIMIT).getRawMany(),
      inv().leftJoin('i.user', 'u')
        .select(['i.id AS id', 'i.code AS code', 'i.value AS value', 'i.expirationDate AS "expirationDate"', 'u.strUserName AS client'])
        .where('i.status IN (:...unpaid)', { unpaid: UNPAID }).andWhere('i.expirationDate < :now', { now })
        .orderBy('i.expirationDate', 'ASC').limit(5).getRawMany(),
      this.userRepository.createQueryBuilder('u')
        .select('COUNT(u.id)', 'total')
        .addSelect(`COUNT(u.id) FILTER (WHERE u.strStatus = 'ACTIVE')`, 'active')
        .addSelect(`COUNT(u.id) FILTER (WHERE u.strStatus = 'UNCONFIRMED')`, 'unconfirmed')
        .addSelect('COUNT(u.id) FILTER (WHERE u.dtmCreateDate >= :today)', 'today')
        .addSelect('COUNT(u.id) FILTER (WHERE u.dtmCreateDate >= :week)', 'week')
        .setParameters({ today: todayStart, week: weekStart })
        .where('u.deletedAt IS NULL').getRawOne(),
      // Registros por tipo: clientes de las tiendas online (rol clienteInout) y negocios o sus equipos
      this.userRepository.createQueryBuilder('u')
        .select('u.dtmCreateDate', 'd')
        .addSelect(`EXISTS (SELECT 1 FROM user_roles ur JOIN rol r ON r.id = ur."roleId" WHERE ur."userId" = u.id AND r."strName" = :clientRole)`, 'client')
        .where('u.deletedAt IS NULL AND u.dtmCreateDate >= :from', { from: signupsStart, clientRole: CLIENT_ROLE }).getRawMany(),
      this.customersService.getCustomerStats(now),
      inv().select('i.issueDate', 'd').addSelect('i.value', 'v').where('i.issueDate >= :from', { from: sixMonthsStart }).getRawMany(),
      inv().select('COALESCE(i.paymentDate, i.updatedAt)', 'd').addSelect('COALESCE(i.paidAmount, i.value)', 'v')
        .where('i.status = :paid', { paid: InvoiceStatus.PAID })
        .andWhere('COALESCE(i.paymentDate, i.updatedAt) >= :from', { from: sixMonthsStart }).getRawMany(),
      this.logsService.getRecentLogs(12),
      // Solicitudes de facturación electrónica pendientes de activar y su avance
      this.userRepository.manager.query(
        `SELECT a.id, a.tier, a."requestedAt", a."requestedBy", u."strUserName" AS email,
                COALESCE(le."businessName", NULLIF(TRIM(CONCAT(np."firstName", ' ', np."firstSurname")), ''), u."strUserName") AS client,
                i.status AS "issuerStatus",
                EXISTS (SELECT 1 FROM einvoice_resolutions r WHERE r."issuerId" = i.id AND r.active AND r."docType" IN ('FACTURA','POS')) AS numbering
           FROM contract_addons a
           JOIN "user" u ON u.id::text = a."tenantId"
           LEFT JOIN basic_data bd ON bd.id = u."basicDataId"
           LEFT JOIN legal_entity_data le ON le."basicDataId" = bd.id
           LEFT JOIN natural_person_data np ON np."basicDataId" = bd.id
           LEFT JOIN einvoice_issuers i ON i."tenantId" = a."tenantId"
          WHERE a.code = 'EINVOICING' AND a.status = 'SOLICITADO'
          ORDER BY a."requestedAt" ASC LIMIT 20`,
      ).catch(() => []),
      // Novedades: lo último de cada tipo. El panel compara con la consulta
      // anterior y avisa con una burbuja sonora de lo que llegó.
      this.contractRepository.createQueryBuilder('c')
        .leftJoin('c.user', 'u').leftJoin('c.package', 'p')
        .select(['c.id AS id', 'c.code AS code', 'c.status AS status', 'c.value AS value', 'u.strUserName AS client', 'p.name AS package'])
        .where('c.status <> :deleted', { deleted: ContractStatus.DELETED })
        .orderBy('c.createdAt', 'DESC').limit(NEWS_LIMIT).getRawMany(),
      inv().leftJoin('i.user', 'u')
        .select(['i.id AS id', 'i.code AS code', 'i.value AS value', 'i.status AS status', 'u.strUserName AS client'])
        .where('i.status <> :draft', { draft: InvoiceStatus.UNCONFIRMED })
        .orderBy('i.createdAt', 'DESC').addOrderBy('i.id', 'DESC').limit(NEWS_LIMIT).getRawMany(),
      this.userRepository.createQueryBuilder('u')
        .select(['u.id AS id', 'u.strUserName AS name'])
        .where('u.deletedAt IS NULL')
        .orderBy('u.dtmCreateDate', 'DESC').limit(NEWS_LIMIT).getRawMany(),
      inv().leftJoin('i.user', 'u')
        .select(['i.id AS id', 'i.code AS code', 'i.status AS status', 'COALESCE(i.paidAmount, i.value) AS value', 'u.strUserName AS client'])
        .where('i.status IN (:...st)', { st: [InvoiceStatus.PAID, InvoiceStatus.PAYMENT_REPORTED] })
        .orderBy('COALESCE(i.paymentDate, i.updatedAt)', 'DESC').limit(NEWS_LIMIT).getRawMany(),
      // Solicitudes de «InOut en mi servidor» que esperan el instalador o la licencia
      this.userRepository.manager.query(
        `SELECT id, "customerName" AS client, "documentNumber" AS document, email, status, "createdAt"
           FROM onprem_trial_requests
          WHERE status IN ('PENDING', 'INSTALLER_SENT')
          ORDER BY "createdAt" DESC LIMIT 20`,
      ).catch(() => []),
      // Ya pasó su fecha de fin y siguen activos: nadie los cierra ni los renueva solos
      this.contractRepository.createQueryBuilder('c')
        .leftJoin('c.user', 'u').leftJoin('c.package', 'p')
        .select(['c.id AS id', 'c.code AS code', 'c.endDate AS "endDate"', 'u.strUserName AS client', 'p.name AS package'])
        .where('c.status = :s', { s: ContractStatus.ACTIVE })
        .andWhere('c.endDate < CAST(:today AS date)', { today })
        .orderBy('c.endDate', 'ASC').limit(ALERTS_LIMIT).getRawMany(),
    ]);

    // Series: últimos 6 meses (facturado vs recaudado) y registros de 14 días
    const months: { key: string; label: string; billed: number; collected: number }[] = [];
    for (let k = 5; k >= 0; k--) {
      const start = bogotaMonthStart(now, -k);
      const key = bogotaDateKey(start).slice(0, 7);
      const label = new Intl.DateTimeFormat('es-CO', { month: 'short', timeZone: 'America/Bogota' }).format(start).replace('.', '');
      months.push({ key, label, billed: 0, collected: 0 });
    }
    const byMonth = new Map(months.map((m) => [m.key, m]));
    for (const r of billedSeriesRaw) { const m = byMonth.get(bogotaDateKey(r.d).slice(0, 7)); if (m) m.billed += num(r.v); }
    for (const r of collectedSeriesRaw) { const m = byMonth.get(bogotaDateKey(r.d).slice(0, 7)); if (m) m.collected += num(r.v); }

    const days: { date: string; count: number; clients: number; others: number }[] = [];
    for (let k = 13; k >= 0; k--) days.push({ date: bogotaDateKey(bogotaDayStart(now, -k)), count: 0, clients: 0, others: 0 });
    const byDay = new Map(days.map((d) => [d.date, d]));
    for (const r of signupsRaw) {
      const d = byDay.get(bogotaDateKey(r.d));
      if (!d) continue;
      d.count++;
      if (r.client === true || r.client === 't') d.clients++;
      else d.others++;
    }

    // Accesos: el registro de actividad guarda los últimos ~100 eventos, así que
    // es una muestra reciente (suficiente para "quién está entrando ahora").
    const logins24 = recentLogs.filter((l) => l.action === 'LOGIN' && new Date(l.createdAt) >= last24h);
    const billedCount = num(billedMonth?.n);

    return {
      generatedAt: now.toISOString(),
      revenue: {
        collectedMonth: num(collectedMonth?.v),
        collectedPrevMonth: num(collectedPrev?.v),
        paymentsMonth: num(collectedMonth?.n),
        billedMonth: num(billedMonth?.v),
        billedPrevMonth: num(billedPrev?.v),
        invoicesMonth: billedCount,
        collectionRate: billedCount ? Math.round((num(billedMonth?.paid) / billedCount) * 100) : null,
        mrr: Math.round(num(contractsAgg?.annual) / 12),
      },
      receivables: {
        pendingValue: num(receivables?.v),
        pendingCount: num(receivables?.n),
        overdueValue: num(overdue?.v),
        overdueCount: num(overdue?.n),
        paymentReported,
      },
      clients: {
        active: num(contractsAgg?.clients),
        activeContracts: num(contractsAgg?.active),
        newContractsMonth,
        newContractsPrevMonth: newContractsPrev,
        pendingSignature,
      },
      users: {
        total: num(usersAgg?.total),
        active: num(usersAgg?.active),
        unconfirmed: num(usersAgg?.unconfirmed),
        newToday: num(usersAgg?.today),
        newWeek: num(usersAgg?.week),
        logins24h: logins24.length,
        activeUsers24h: new Set(logins24.map((l) => l.userId).filter(Boolean)).size,
      },
      alerts: {
        expiringContracts: expiringList.map((c) => ({ ...c, daysLeft: daysFrom(today, c.endDate) })),
        expiredContracts: expiredList.map((c) => ({ ...c, daysExpired: -daysFrom(today, c.endDate) })),
        overdueInvoices: overdueList.map((i) => ({ ...i, value: num(i.value), daysOverdue: Math.floor((now.getTime() - new Date(i.expirationDate).getTime()) / DAY_MS) })),
        // Negocios que pidieron la facturación electrónica: datos fiscales y numeración listos o pendientes
        einvoicingRequests: einvoicingRaw.map((r: any) => ({
          id: r.id,
          client: r.client,
          email: r.email,
          tier: r.tier,
          requestedAt: r.requestedAt,
          daysWaiting: Math.max(0, Math.floor((now.getTime() - new Date(r.requestedAt).getTime()) / DAY_MS)),
          dataReady: !!r.issuerStatus && r.issuerStatus !== 'DATOS_INCOMPLETOS',
          numberingReady: r.numbering === true || r.numbering === 't',
        })),
        // InOut en sitio: PENDING = falta enviar el instalador; INSTALLER_SENT = falta la licencia
        onpremRequests: onpremRaw.map((r: any) => ({
          id: r.id,
          client: r.client,
          document: r.document,
          email: r.email,
          status: r.status,
          requestedAt: r.createdAt,
          daysWaiting: Math.max(0, Math.floor((now.getTime() - new Date(r.createdAt).getTime()) / DAY_MS)),
        })),
      },
      series: { months, signups: days },
      customers,
      activity: recentLogs.map((l) => ({ id: l.id, level: l.level, action: l.action, message: l.message, createdAt: l.createdAt })),
      news: {
        contracts: newsContracts.map((c) => ({ id: c.id, code: c.code, status: c.status, monthly: Math.round(num(c.value) / 12), client: c.client, package: c.package })),
        invoices: newsInvoices.map((i) => ({ id: i.id, code: i.code, value: num(i.value), status: i.status, client: i.client })),
        users: newsUsers.map((u) => ({ id: u.id, name: u.name })),
        // La clave incluye el estado: "pago reportado" y luego "pagada" son dos novedades
        payments: newsPayments.map((p) => ({ key: `${p.id}:${p.status}`, id: p.id, code: p.code, value: num(p.value), status: p.status, client: p.client })),
        onpremRequests: onpremRaw.filter((r: any) => r.status === 'PENDING').map((r: any) => ({ id: r.id, client: r.client })),
      },
    };
  }
}
