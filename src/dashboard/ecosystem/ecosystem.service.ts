import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';
import { todayInColombia } from '../../contract/contract-novelties';
import { AppActivity, AppDeploy, AppStatus, ECOSYSTEM_APPS, checkApp, lastDeploy } from './ecosystem-apps';
import { ContractRow, RISK_DAYS, RevenueRow, appKey, clientsAtRisk, conversionStats, monthlyValue, revenueMovement, usageOf } from './ecosystem-indicators';
import { ContractMonthlySnapshot, ContractPlanChange } from './ecosystem.entities';

const APPS_TTL_MS = 5 * 60_000;
/** GitHub permite 60 consultas por hora sin credenciales: 7 apps cada 20 minutos son 21. */
const DEPLOYS_TTL_MS = 20 * 60_000;
const HISTORY_MONTHS = 12;

const prevMonthOf = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
};

/** Guarda la respuesta un rato y no repite la consulta si ya hay una en camino. */
function cached<T>(ttlMs: number, load: () => Promise<T>): () => Promise<T> {
  let value: { at: number; data: T } | null = null;
  let pending: Promise<T> | null = null;
  return () => {
    if (value && Date.now() - value.at < ttlMs) return Promise.resolve(value.data);
    pending ??= load()
      .then((data) => { value = { at: Date.now(), data }; return data; })
      .finally(() => { pending = null; });
    return pending;
  };
}

/**
 * Indicadores del ecosistema en el inicio de Authoriza: uso real y salud de
 * cada app, clientes que pagan y no la usan, paso de gratis a pago y
 * movimiento del ingreso mensual.
 */
@Injectable()
export class EcosystemService implements OnApplicationBootstrap {
  private readonly logger = new Logger(EcosystemService.name);
  private readonly apps = cached<AppStatus[]>(APPS_TTL_MS, () => Promise.all(ECOSYSTEM_APPS.map((a) => checkApp(a))));
  private readonly deploys = cached<(AppDeploy | null)[]>(DEPLOYS_TTL_MS, () => Promise.all(ECOSYSTEM_APPS.map((a) => lastDeploy(a))));

  constructor(
    @InjectRepository(ContractMonthlySnapshot) private snapshots: Repository<ContractMonthlySnapshot>,
    @InjectRepository(ContractPlanChange) private planChanges: Repository<ContractPlanChange>,
  ) {}

  /** La primera foto se toma al desplegar: el historial empieza ese mismo día. */
  onApplicationBootstrap() {
    this.takeSnapshot().catch((err) => this.logger.warn(`No se guardó la foto de contratos: ${err.message}`));
  }

  @Cron('55 23 * * *', { timeZone: 'America/Bogota' })
  async nightlySnapshot() {
    await this.takeSnapshot().catch((err) => this.logger.error(`No se guardó la foto de contratos: ${err.message}`));
  }

  async takeSnapshot(now = new Date()): Promise<void> {
    const month = todayInColombia(now).slice(0, 7);
    const active = (await this.contracts()).filter((c) => c.status === 'ACTIVE');
    await this.snapshots.manager.transaction(async (m) => {
      const repo = m.getRepository(ContractMonthlySnapshot);
      await repo.delete({ month });
      if (!active.length) return;
      await repo.insert(active.map((c) => ({
        month, contractId: c.id, userId: c.userId, client: c.client, application: c.application || '',
        packageName: c.packageName, monthlyValue: Math.round(monthlyValue(c) * 100) / 100,
      })));
    });
  }

  async getIndicators(now = new Date()) {
    const today = todayInColombia(now);
    const month = today.slice(0, 7);
    const prevMonth = prevMonthOf(month);

    const [apps, deploys, contracts, changes, before, history] = await Promise.all([
      this.apps(),
      this.deploys(),
      this.contracts(),
      this.planChanges.find(),
      this.snapshots.find({ where: { month: prevMonth } }),
      this.snapshots.createQueryBuilder('s')
        .select('s.month', 'month').addSelect('SUM(s.monthlyValue)', 'value')
        .where({ month: LessThan(month) })
        .groupBy('s.month').orderBy('s.month', 'DESC').limit(HISTORY_MONTHS - 1).getRawMany<{ month: string; value: string }>(),
    ]);

    const current: RevenueRow[] = contracts
      .filter((c) => c.status === 'ACTIVE')
      .map((c) => ({ userId: c.userId, client: c.client, application: c.application || '', monthlyValue: monthlyValue(c) }));
    const mrr = Math.round(current.reduce((s, r) => s + r.monthlyValue, 0));

    const activity = new Map<string, AppActivity[]>();
    for (const a of apps) if (a.activity) activity.set(appKey(a.application), a.activity);
    const risk = clientsAtRisk(contracts, activity, now);

    return {
      generatedAt: now.toISOString(),
      apps: apps.map(({ activity: rows, ...a }, i) => ({ ...a, usage: rows ? usageOf(rows, now) : null, deploy: deploys[i] })),
      risk: { days: RISK_DAYS, count: risk.length, monthly: risk.reduce((s, r) => s + r.monthly, 0), clients: risk.slice(0, 10) },
      conversion: conversionStats(contracts, changes, today, now),
      revenue: {
        mrr,
        month,
        prevMonth,
        /** null hasta que haya un mes anterior guardado con qué comparar. */
        movement: before.length
          ? revenueMovement(before.map((b) => ({ userId: b.userId, client: b.client, application: b.application, monthlyValue: Number(b.monthlyValue) || 0 })), current)
          : null,
        history: [...history.reverse().map((h) => ({ month: h.month, value: Math.round(Number(h.value) || 0) })), { month, value: mrr }],
      },
    };
  }

  private contracts(): Promise<ContractRow[]> {
    return this.snapshots.manager.query(
      `SELECT c.id, c.code, c."userId", u."strUserName" AS email, c.status::text AS status, c.value,
              to_char(c."startDate", 'YYYY-MM-DD') AS "startDate", to_char(c."endDate", 'YYYY-MM-DD') AS "endDate",
              c."createdAt", c."clientSignedAt",
              COALESCE(le."businessName", NULLIF(TRIM(CONCAT(np."firstName", ' ', np."firstSurname")), ''), u."strUserName") AS client,
              p.name AS "packageName", p.price, p."isBillable", p."targetApplication" AS application
         FROM contract c
         JOIN "user" u ON u.id = c."userId"
         JOIN package p ON p.id = c."packageId"
         LEFT JOIN basic_data bd ON bd.id = u."basicDataId"
         LEFT JOIN legal_entity_data le ON le."basicDataId" = bd.id
         LEFT JOIN natural_person_data np ON np."basicDataId" = bd.id
        WHERE c."deletedAt" IS NULL AND c.status::text <> 'DELETED'`,
    );
  }
}
