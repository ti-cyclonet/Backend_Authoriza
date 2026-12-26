import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Cron } from '@nestjs/schedule';
import { Between, DataSource, Repository } from 'typeorm';
import {
  PlatformCostDaily, PlatformCostSettings, PlatformRate, PlatformSnapshot, PlatformUsageDaily,
} from './entities/platform-cost.entities';
import { AWS_APP_TAG, fetchAwsDailyCosts, fetchCloudinaryUsage, fetchTrm } from './providers';

/** Aplicaciones del ecosistema (nombres como en Package.targetApplication). */
export const APPLICATIONS = ['Authoriza', 'Inout', 'FactoNet', 'Shotra', 'Kiri', 'Magenta', 'Kotiza'] as const;
export const PLATFORMS = ['AWS', 'CLOUDINARY', 'GEMINI'] as const;
/** Plataformas que ya no se usan: su historial queda en la base, pero no se muestran. */
const RETIRED_PLATFORMS = ['BELVO'];

export interface UsageEventInput {
  application: string;
  tenantId?: string | null;
  platform: string;
  metric: string;
  quantity: number;
  day?: string;
}

const DEFAULT_RATES: PlatformRate[] = [
  { platform: 'SES', metric: 'emails', label: 'Amazon SES · por correo', usdPerUnit: 0.0001 },
  // En 0 mientras se use la capa gratuita de Google AI: se mide el consumo sin inventar un costo
  { platform: 'GEMINI', metric: 'input_mtok', label: 'Gemini · por millón de tokens de entrada', usdPerUnit: 0 },
  { platform: 'GEMINI', metric: 'output_mtok', label: 'Gemini · por millón de tokens de salida', usdPerUnit: 0 },
];

/**
 * App del ecosistema a la que corresponde un valor de la etiqueta de AWS
 * (sin distinguir mayúsculas; "Kiri Finance" o "AidCash" cuentan como Kiri).
 * '-' si no hay etiqueta o no corresponde a ninguna app: costo compartido.
 */
export function appFromTag(tag: string): string {
  const t = String(tag || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (!t) return '-';
  const alias: Record<string, string> = { kirifinance: 'Kiri', aidcash: 'Kiri', cotizador: 'Kotiza' };
  return alias[t] || APPLICATIONS.find((a) => a.toLowerCase() === t) || '-';
}

/** App a la que se carga un consumo; si no se reconoce, a Authoriza (para no perder su costo). */
const usageApp = (name: string) => {
  const app = appFromTag(name);
  return app === '-' ? 'Authoriza' : app;
};

/**
 * Reparto de AWS con todas las apps. Si las apps guardadas van por partes
 * iguales (nadie lo ha ajustado), las nuevas entran al reparto igual; si ya se
 * personalizó, se respeta y las nuevas quedan en 0 hasta que se configuren.
 */
export function completeAllocation(saved: Record<string, number> | null | undefined): Record<string, number> {
  const alloc = saved || {};
  const missing = APPLICATIONS.filter((a) => alloc[a] === undefined);
  if (!missing.length) return alloc;
  const values = Object.values(alloc).map(num);
  if (values.every((v) => v === values[0])) {
    const base = Math.floor(100 / APPLICATIONS.length);
    return Object.fromEntries(APPLICATIONS.map((a, i) => [a, i === 0 ? 100 - base * (APPLICATIONS.length - 1) : base]));
  }
  return { ...alloc, ...Object.fromEntries(missing.map((a) => [a, 0])) };
}

/** Consumo y costo de un cliente en el mes. */
interface TenantUsage {
  costUsd: number;
  sesUsd: number;
  cloudinaryUsd: number;
  aiUsd: number;
  emails: number;
  uploads: number;
  uploadBytes: number;
  aiCalls: number;
  applications: Set<string>;
}

/** Clientes por criterio (costo, cada consumo, facturación) que entran al panel. */
const TOP_CLIENTS = 10;

const num = (v: any) => {
  const n = parseFloat(String(v ?? 0));
  return Number.isFinite(n) ? n : 0;
};
const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

/** Día de hoy en Colombia (UTC-5). */
const todayCo = () => new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);

function monthRange(month: string) {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new BadRequestException('Mes inválido (AAAA-MM).');
  const [y, m] = month.split('-').map(Number);
  const start = `${month}-01`;
  const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const prev = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
  return { start, last, next, daysInMonth, prev };
}

/**
 * Consumo y costos de plataformas externas por aplicación y cliente:
 * - Consumo medido: las apps reportan sus eventos (subidas a Cloudinary,
 *   correos, llamadas y tokens de Gemini) y Authoriza los acumula por día.
 * - Costo real: AWS Cost Explorer (por servicio, diario) y el uso del plan
 *   de Cloudinary, sincronizados una vez al día, igual que la TRM oficial.
 * El costo de AWS etiquetado con la app (etiqueta AWS_APP_TAG, p. ej. la app de
 * Amplify de cada frontend) va directo a esa app; la infraestructura compartida
 * sin etiqueta se reparte según porcentajes configurables. SES y Cloudinary
 * se reparten según su consumo medido.
 */
@Injectable()
export class PlatformCostsService {
  private readonly logger = new Logger(PlatformCostsService.name);
  private trmTriedAt = 0;

  constructor(
    @InjectRepository(PlatformUsageDaily) private readonly usageRepo: Repository<PlatformUsageDaily>,
    @InjectRepository(PlatformCostDaily) private readonly costRepo: Repository<PlatformCostDaily>,
    @InjectRepository(PlatformSnapshot) private readonly snapshotRepo: Repository<PlatformSnapshot>,
    @InjectRepository(PlatformCostSettings) private readonly settingsRepo: Repository<PlatformCostSettings>,
    private readonly dataSource: DataSource,
  ) {}

  // ═══════════════ Consumo medido ═══════════════

  /** Acumula eventos de consumo (idempotente por día/app/cliente/plataforma/métrica). */
  async recordUsage(events: UsageEventInput[]): Promise<{ recorded: number }> {
    let recorded = 0;
    for (const e of events || []) {
      const quantity = num(e.quantity);
      if (!e.application || !e.platform || !e.metric || !(quantity > 0)) continue;
      await this.dataSource.query(
        `INSERT INTO platform_usage_daily (day, application, "tenantKey", platform, metric, quantity, "updatedAt")
         VALUES ($1, $2, $3, $4, $5, $6, now())
         ON CONFLICT (day, application, "tenantKey", platform, metric)
         DO UPDATE SET quantity = platform_usage_daily.quantity + EXCLUDED.quantity, "updatedAt" = now()`,
        [
          e.day && /^\d{4}-\d{2}-\d{2}$/.test(e.day) ? e.day : todayCo(),
          String(e.application).slice(0, 30),
          (e.tenantId || '-').slice(0, 100),
          String(e.platform).toUpperCase().slice(0, 30),
          String(e.metric).slice(0, 40),
          quantity,
        ],
      );
      recorded++;
    }
    return { recorded };
  }

  /** Para uso interno de Authoriza (p. ej. correos enviados). No bloquea al llamador. */
  track(event: UsageEventInput): void {
    this.recordUsage([event]).catch((err) => this.logger.warn(`No se pudo registrar consumo: ${err.message}`));
  }

  // ═══════════════ Configuración ═══════════════

  async getSettings(): Promise<PlatformCostSettings> {
    let s = await this.settingsRepo.findOne({ where: {}, order: { createdAt: 'ASC' } });
    if (!s) {
      s = await this.settingsRepo.save(this.settingsRepo.create({
        usdToCop: 4000,
        rates: DEFAULT_RATES,
        budgets: {},
        awsAllocation: completeAllocation({}),
        cloudinaryMonthlyUsd: 0,
        cloudinaryUsdPerCredit: 0,
      }));
    }
    // Asegura que existan las tarifas por defecto nuevas
    const rates = (s.rates || []).filter((r) => !RETIRED_PLATFORMS.includes(r.platform));
    for (const d of DEFAULT_RATES) {
      if (!rates.some((r) => r.platform === d.platform && r.metric === d.metric)) rates.push(d);
    }
    s.rates = rates;
    s.awsAllocation = completeAllocation(s.awsAllocation);
    s.budgets = Object.fromEntries(Object.entries(s.budgets || {}).filter(([p]) => !RETIRED_PLATFORMS.includes(p)));
    s.usdToCop = num(s.usdToCop);
    s.cloudinaryMonthlyUsd = num(s.cloudinaryMonthlyUsd);
    s.cloudinaryUsdPerCredit = num(s.cloudinaryUsdPerCredit);
    return s;
  }

  async updateSettings(dto: Partial<PlatformCostSettings>) {
    const s = await this.getSettings();
    if (dto.usdToCop !== undefined) s.usdToCop = Math.max(1, num(dto.usdToCop));
    if (dto.rates) {
      s.rates = dto.rates
        .filter((r) => r && r.platform && r.metric)
        .map((r) => ({ platform: String(r.platform).toUpperCase(), metric: String(r.metric), label: String(r.label || ''), usdPerUnit: Math.max(0, num(r.usdPerUnit)) }));
    }
    if (dto.budgets) s.budgets = Object.fromEntries(Object.entries(dto.budgets).map(([k, v]) => [k, Math.max(0, num(v))]));
    if (dto.awsAllocation) {
      const alloc = Object.fromEntries(Object.entries(dto.awsAllocation).map(([k, v]) => [k, Math.max(0, num(v))]));
      const total = Object.values(alloc).reduce((a, b) => a + b, 0);
      if (total <= 0) throw new BadRequestException('El reparto de AWS debe sumar más de 0 %.');
      s.awsAllocation = alloc;
    }
    if (dto.cloudinaryMonthlyUsd !== undefined) s.cloudinaryMonthlyUsd = Math.max(0, num(dto.cloudinaryMonthlyUsd));
    if (dto.cloudinaryUsdPerCredit !== undefined) s.cloudinaryUsdPerCredit = Math.max(0, num(dto.cloudinaryUsdPerCredit));
    return this.settingsRepo.save(s);
  }

  // ═══════════════ Sincronización de costos reales ═══════════════

  /**
   * Todos los días a las 6:00 a. m. (hora de Colombia). AWS Cost Explorer
   * cobra ~USD 0,01 por página consultada; Cloudinary y la TRM no cuestan.
   */
  @Cron('0 6 * * *', { timeZone: 'America/Bogota' })
  async dailySync() {
    const result = await this.sync();
    this.logger.log(`Sincronización diaria de plataformas: ${JSON.stringify(result)}`);
  }

  async sync(opts: { aws?: boolean; cloudinary?: boolean; trm?: boolean } = { aws: true, cloudinary: true, trm: true }) {
    const result: Record<string, string> = {};
    const today = todayCo();
    const { start, prev } = monthRange(today.slice(0, 7));
    // La primera semana del mes AWS aún ajusta días del mes anterior: se refresca
    // también. Si el mes anterior no tiene datos
    // (p. ej. la primera sincronización), también se trae: es la misma consulta.
    let from = Number(today.slice(8, 10)) <= 7 ? `${prev}-01` : start;

    if (opts.aws && process.env.AWS_COST_ACCESS_KEY_ID) {
      try {
        if (from === start) {
          const prevRange = monthRange(prev);
          const prevRows = await this.costRepo.count({ where: { platform: 'AWS', day: Between(prevRange.start, prevRange.last) } });
          if (!prevRows) from = prevRange.start;
        }
        // Fin exclusivo = hoy: el día en curso aún no está consolidado
        const rows = await fetchAwsDailyCosts(from, today);
        // Se reemplaza el rango completo: así no quedan filas de un reparto
        // anterior (p. ej. de antes de etiquetar un recurso). Varias etiquetas
        // pueden caer en la misma app ("shotra" y "Shotra"): se suman.
        await this.dataSource.transaction(async (m) => {
          await m.query(`DELETE FROM platform_cost_daily WHERE platform = 'AWS' AND day >= $1 AND day < $2`, [from, today]);
          for (const r of rows) {
            await m.query(
              `INSERT INTO platform_cost_daily (day, platform, service, application, "amountUsd", "updatedAt")
               VALUES ($1, 'AWS', $2, $3, $4, now())
               ON CONFLICT (day, platform, service, application)
               DO UPDATE SET "amountUsd" = platform_cost_daily."amountUsd" + EXCLUDED."amountUsd", "updatedAt" = now()`,
              [r.day, r.service.slice(0, 150), appFromTag(r.tag), r.amountUsd],
            );
          }
        });
        await this.saveSnapshot('AWS', { lastSync: new Date().toISOString(), rows: rows.length, from, to: today }, null);
        result.AWS = `ok (${rows.length} registros)`;
      } catch (err) {
        await this.saveSnapshot('AWS', { lastSync: new Date().toISOString() }, (err as Error).message);
        result.AWS = `error: ${(err as Error).message}`;
      }
    } else if (opts.aws) {
      result.AWS = 'sin credenciales (AWS_COST_ACCESS_KEY_ID)';
    }

    if (opts.cloudinary) {
      try {
        const usage = await fetchCloudinaryUsage();
        await this.saveSnapshot('CLOUDINARY', usage, null);
        result.CLOUDINARY = 'ok';
      } catch (err) {
        await this.saveSnapshot('CLOUDINARY', {}, (err as Error).message);
        result.CLOUDINARY = `error: ${(err as Error).message}`;
      }
    }

    if (opts.trm) {
      this.trmTriedAt = Date.now();
      try {
        const trm = await fetchTrm(today);
        await this.saveSnapshot('TRM', trm, null);
        result.TRM = `ok (${trm.value})`;
      } catch (err) {
        await this.saveSnapshot('TRM', {}, (err as Error).message);
        result.TRM = `error: ${(err as Error).message}`;
      }
    }
    return result;
  }

  /**
   * Tasa para mostrar en pesos: la TRM oficial. Si la guardada no cubre hoy, se
   * vuelve a consultar (máximo cada 10 min); si nunca se ha podido leer, se
   * usa la tasa manual de la configuración.
   */
  private async exchangeRate(settings: PlatformCostSettings): Promise<{ value: number; source: 'TRM' | 'manual'; date: string | null }> {
    let snap = await this.snapshotRepo.findOne({ where: { platform: 'TRM' } });
    const covers = (s: PlatformSnapshot | null) => String(s?.data?.until || '') >= todayCo();
    if (!covers(snap) && Date.now() - this.trmTriedAt > 10 * 60_000) {
      await this.sync({ trm: true });
      snap = await this.snapshotRepo.findOne({ where: { platform: 'TRM' } });
    }
    const value = num(snap?.data?.value);
    return value > 0 ? { value, source: 'TRM', date: snap?.data?.date || null } : { value: settings.usdToCop, source: 'manual', date: null };
  }

  private async saveSnapshot(platform: string, data: any, error: string | null) {
    const existing = await this.snapshotRepo.findOne({ where: { platform } });
    const snap = existing || this.snapshotRepo.create({ platform });
    if (!error || !existing) snap.data = data;
    snap.error = error;
    await this.snapshotRepo.save(snap);
  }

  // ═══════════════ Dashboard ═══════════════

  private async computeMonth(month: string, settings: PlatformCostSettings) {
    const { start, last, next } = monthRange(month);
    const rate = (platform: string, metric: string) =>
      num(settings.rates.find((r) => r.platform === platform && r.metric === metric)?.usdPerUnit);

    const [costs, usage] = await Promise.all([
      this.costRepo.find({ where: { day: Between(start, last) } }),
      this.usageRepo.find({ where: { day: Between(start, last) } }),
    ]);

    // ── AWS (real) ──
    const awsByService = new Map<string, number>();
    costs.filter((c) => c.platform === 'AWS').forEach((c) => awsByService.set(c.service, (awsByService.get(c.service) || 0) + num(c.amountUsd)));
    const awsTotal = [...awsByService.values()].reduce((a, b) => a + b, 0);
    const isSes = (s: string) => /simple email service|\bses\b/i.test(s);
    const sesReal = [...awsByService.entries()].filter(([k]) => isSes(k)).reduce((a, [, v]) => a + v, 0);
    const hasAws = costs.some((c) => c.platform === 'AWS');
    // Costo etiquetado con una app (SES no: se reparte por correos enviados)
    const awsDirect = new Map<string, number>();
    costs.filter((c) => c.platform === 'AWS' && c.application && c.application !== '-' && !isSes(c.service))
      .forEach((c) => awsDirect.set(c.application, (awsDirect.get(c.application) || 0) + num(c.amountUsd)));
    const awsDirectTotal = [...awsDirect.values()].reduce((a, b) => a + b, 0);
    // Infraestructura compartida (sin etiqueta), la que se reparte por porcentajes
    const awsShared = hasAws ? Math.max(0, awsTotal - sesReal - awsDirectTotal) : 0;
    // Último día con costo de AWS (el día en curso aún no está consolidado)
    const awsLastDay = costs.filter((c) => c.platform === 'AWS').reduce((m, c) => (String(c.day) > m ? String(c.day) : m), '');

    // ── Consumo medido ──
    const sumBy = (platform: string, metric: string, key: 'application' | 'tenantKey') => {
      const m = new Map<string, number>();
      usage.filter((u) => u.platform === platform && u.metric === metric)
        .forEach((u) => {
          const k = key === 'application' ? usageApp(u.application) : u.tenantKey;
          m.set(k, (m.get(k) || 0) + num(u.quantity));
        });
      return m;
    };
    const total = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);
    const emailsByApp = sumBy('SES', 'emails', 'application');
    const bytesByApp = sumBy('CLOUDINARY', 'upload_bytes', 'application');
    const uploadsByApp = sumBy('CLOUDINARY', 'uploads', 'application');
    const aiCallsByApp = sumBy('GEMINI', 'calls', 'application');
    const aiInByApp = sumBy('GEMINI', 'input_tokens', 'application');
    const aiOutByApp = sumBy('GEMINI', 'output_tokens', 'application');
    // Tarifas por millón de tokens
    const aiInRate = rate('GEMINI', 'input_mtok') / 1e6;
    const aiOutRate = rate('GEMINI', 'output_mtok') / 1e6;

    // SES: real si AWS lo reporta; si no, estimado por correo
    const sesEstimated = total(emailsByApp) * rate('SES', 'emails');
    const sesCost = hasAws ? sesReal : sesEstimated;

    // Cloudinary: plan fijo mensual o créditos × valor por crédito
    const cloudSnap = await this.snapshotRepo.findOne({ where: { platform: 'CLOUDINARY' } });
    const credits = num(cloudSnap?.data?.credits?.usage);
    const cloudinaryCost = settings.cloudinaryMonthlyUsd > 0 ? settings.cloudinaryMonthlyUsd : credits * settings.cloudinaryUsdPerCredit;

    const aiCost = total(aiInByApp) * aiInRate + total(aiOutByApp) * aiOutRate;

    // ── Reparto por aplicación ──
    const allocTotal = Object.values(settings.awsAllocation || {}).reduce((a, b) => a + num(b), 0) || 1;
    const share = (m: Map<string, number>, app: string) => {
      const t = total(m);
      return t > 0 ? (m.get(app) || 0) / t : 0;
    };
    const cloudBasis = total(bytesByApp) > 0 ? bytesByApp : uploadsByApp;
    const byApplication = APPLICATIONS.map((app) => {
      const awsDirectUsd = awsDirect.get(app) || 0;
      const awsSharedUsd = awsShared * (num(settings.awsAllocation?.[app]) / allocTotal);
      const aws = awsDirectUsd + awsSharedUsd;
      const ses = sesCost * share(emailsByApp, app);
      const cloud = cloudinaryCost * share(cloudBasis, app);
      const ai = (aiInByApp.get(app) || 0) * aiInRate + (aiOutByApp.get(app) || 0) * aiOutRate;
      return { application: app, awsUsd: round(aws), awsDirectUsd: round(awsDirectUsd), awsSharedUsd: round(awsSharedUsd), sesUsd: round(ses), cloudinaryUsd: round(cloud), aiUsd: round(ai), aiCalls: aiCallsByApp.get(app) || 0, totalUsd: round(aws + ses + cloud + ai) };
    });

    // ── Por cliente (solo lo atribuible por consumo medido) ──
    const tenants = new Map<string, TenantUsage>();
    const tenantRows = usage.filter((u) => u.tenantKey !== '-' && !RETIRED_PLATFORMS.includes(u.platform));
    for (const u of tenantRows) {
      const t = tenants.get(u.tenantKey)
        || { costUsd: 0, sesUsd: 0, cloudinaryUsd: 0, aiUsd: 0, emails: 0, uploads: 0, uploadBytes: 0, aiCalls: 0, applications: new Set<string>() };
      const q = num(u.quantity);
      if (u.platform === 'SES' && u.metric === 'emails') t.emails += q;
      if (u.platform === 'CLOUDINARY' && u.metric === 'uploads') t.uploads += q;
      if (u.platform === 'CLOUDINARY' && u.metric === 'upload_bytes') t.uploadBytes += q;
      if (u.platform === 'GEMINI' && u.metric === 'calls') t.aiCalls += q;
      t.applications.add(usageApp(u.application));
      tenants.set(u.tenantKey, t);
    }
    const addTenant = (platform: string, metric: string, unitCost: number, part: 'sesUsd' | 'cloudinaryUsd' | 'aiUsd') => {
      tenantRows.filter((u) => u.platform === platform && u.metric === metric).forEach((u) => {
        const t = tenants.get(u.tenantKey)!;
        t[part] += num(u.quantity) * unitCost;
        t.costUsd += num(u.quantity) * unitCost;
      });
    };
    const emailsTotal = total(emailsByApp);
    addTenant('SES', 'emails', emailsTotal > 0 ? sesCost / emailsTotal : 0, 'sesUsd');
    const cloudBasisMetric = total(bytesByApp) > 0 ? 'upload_bytes' : 'uploads';
    const cloudBasisTotal = total(cloudBasis);
    addTenant('CLOUDINARY', cloudBasisMetric, cloudBasisTotal > 0 ? cloudinaryCost / cloudBasisTotal : 0, 'cloudinaryUsd');
    addTenant('GEMINI', 'input_tokens', aiInRate, 'aiUsd');
    addTenant('GEMINI', 'output_tokens', aiOutRate, 'aiUsd');

    return {
      range: { start, last, next },
      awsDaysCovered: awsLastDay ? Number(awsLastDay.slice(8, 10)) : 0,
      platforms: {
        AWS: { costUsd: round(hasAws ? awsTotal : sesEstimated), estimated: !hasAws, taggedUsd: round(awsDirectTotal), sharedUsd: round(awsShared), services: [...awsByService.entries()].map(([service, usd]) => ({ service, usd: round(usd) })).sort((a, b) => b.usd - a.usd) },
        CLOUDINARY: { costUsd: round(cloudinaryCost), estimated: settings.cloudinaryMonthlyUsd <= 0, credits },
        GEMINI: { costUsd: round(aiCost), estimated: true, withoutRate: !(aiInRate > 0 || aiOutRate > 0) },
      },
      byApplication,
      tenants,
      usage: {
        emails: emailsTotal,
        uploads: total(uploadsByApp),
        uploadBytes: total(bytesByApp),
        aiCalls: total(aiCallsByApp),
        aiTokens: total(aiInByApp) + total(aiOutByApp),
      },
    };
  }

  /**
   * Ingresos del mes (COP) por aplicación y por cliente: lo facturado (por
   * fecha de emisión) y lo cobrado (facturas pagadas, por fecha de pago).
   */
  private async revenue(start: string, last: string) {
    const byApp: any[] = await this.dataSource.query(
      `SELECT COALESCE(p."targetApplication", 'Authoriza') AS app, COALESCE(SUM(i.value), 0) AS total
         FROM invoices i
         LEFT JOIN contract c ON c.id = i."contractId"
         LEFT JOIN package p ON p.id = c."packageId"
        WHERE i."issueDate" BETWEEN $1 AND $2 AND i.status <> 'Unconfirmed'
        GROUP BY 1`,
      [start, last],
    ).catch(() => []);
    const byUser: any[] = await this.dataSource.query(
      `SELECT i."userId" AS "userId", COALESCE(SUM(i.value), 0) AS total
         FROM invoices i
        WHERE i."issueDate" BETWEEN $1 AND $2 AND i.status <> 'Unconfirmed'
        GROUP BY 1`,
      [start, last],
    ).catch(() => []);
    const paid: any[] = await this.dataSource.query(
      `SELECT COALESCE(p."targetApplication", 'Authoriza') AS app, i."userId" AS "userId",
              SUM(COALESCE(i."paidAmount", i.value)) AS total
         FROM invoices i
         LEFT JOIN contract c ON c.id = i."contractId"
         LEFT JOIN package p ON p.id = c."packageId"
        WHERE i.status = 'Paid' AND COALESCE(i."paymentDate", i."updatedAt"::date) BETWEEN $1 AND $2
        GROUP BY 1, 2`,
      [start, last],
    ).catch((err) => { this.logger.warn(`No se pudo leer lo cobrado: ${err.message}`); return []; });
    const collectedByApp = new Map<string, number>();
    const collectedByUser = new Map<string, number>();
    for (const r of paid) {
      const app = String(r.app).toLowerCase();
      collectedByApp.set(app, (collectedByApp.get(app) || 0) + num(r.total));
      collectedByUser.set(r.userId, (collectedByUser.get(r.userId) || 0) + num(r.total));
    }
    return {
      collectedByApp,
      collectedByUser,
      byApp: new Map(byApp.map((r) => [String(r.app).toLowerCase(), num(r.total)])),
      byUser: new Map(byUser.map((r) => [r.userId, num(r.total)])),
    };
  }

  /** Saldo por cobrar de cada cliente a hoy: todas sus facturas emitidas sin pagar, de cualquier mes. */
  private async pendingByUser(): Promise<Map<string, { total: number; count: number }>> {
    const rows: any[] = await this.dataSource.query(
      `SELECT i."userId" AS "userId", SUM(i.value) AS total, COUNT(*) AS count
         FROM invoices i
        WHERE i.status NOT IN ('Unconfirmed', 'Paid')
        GROUP BY 1`,
    ).catch((err) => { this.logger.warn(`No se pudo leer lo pendiente por cobrar: ${err.message}`); return []; });
    return new Map(rows.map((r) => [r.userId, { total: num(r.total), count: num(r.count) }]));
  }

  private async tenantNames(ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const rows: any[] = await this.dataSource.query(
      `SELECT u.id, u."strUserName" AS email,
              COALESCE(le."businessName", NULLIF(TRIM(CONCAT(np."firstName", ' ', np."firstSurname")), '')) AS name
         FROM "user" u
         LEFT JOIN basic_data bd ON bd.id = u."basicDataId"
         LEFT JOIN legal_entity_data le ON le."basicDataId" = bd.id
         LEFT JOIN natural_person_data np ON np."basicDataId" = bd.id
        WHERE u.id = ANY($1)`,
      [ids],
    ).catch(() => []);
    return new Map(rows.map((r) => [r.id, r.name || r.email]));
  }

  async dashboard(month?: string) {
    const settings = await this.getSettings();
    const today = todayCo();
    const m = month || today.slice(0, 7);
    const { daysInMonth, prev } = monthRange(m);
    const isCurrent = m === today.slice(0, 7);
    const daysElapsed = isCurrent ? Number(today.slice(8, 10)) : daysInMonth;

    const [cur, previous] = await Promise.all([this.computeMonth(m, settings), this.computeMonth(prev, settings)]);
    const rev = await this.revenue(cur.range.start, cur.range.last);
    const exchange = await this.exchangeRate(settings);
    const fx = exchange.value;

    // Plan fijo (Cloudinary) no se proyecta; lo variable sí
    // AWS se proyecta sobre los días que ya trae Cost Explorer, no sobre los transcurridos
    const projection = (platform: string, usd: number) => {
      if (!isCurrent) return usd;
      if (platform === 'CLOUDINARY' && settings.cloudinaryMonthlyUsd > 0) return usd;
      const days = platform === 'AWS' && cur.platforms.AWS.estimated === false ? cur.awsDaysCovered : daysElapsed;
      return round((usd / Math.max(1, days)) * daysInMonth);
    };

    const platforms = (Object.keys(cur.platforms) as (keyof typeof cur.platforms)[]).map((p) => {
      const c: any = cur.platforms[p];
      const projectedUsd = projection(p, c.costUsd);
      const budgetUsd = num(settings.budgets?.[p]);
      return {
        platform: p,
        costUsd: c.costUsd,
        costCop: round(c.costUsd * fx, 0),
        previousUsd: (previous.platforms as any)[p].costUsd,
        projectedUsd,
        budgetUsd,
        budgetPct: budgetUsd > 0 ? round((projectedUsd / budgetUsd) * 100, 1) : null,
        alert: budgetUsd > 0 && projectedUsd >= budgetUsd * 0.8,
        estimated: c.estimated,
        services: c.services || undefined,
        taggedUsd: c.taggedUsd ?? undefined,
        sharedUsd: c.sharedUsd ?? undefined,
        credits: c.credits ?? undefined,
        withoutRate: c.withoutRate ?? undefined,
      };
    });

    const byApplication = cur.byApplication.map((a) => {
      const revenueCop = rev.byApp.get(a.application.toLowerCase()) || 0;
      const costCop = round(a.totalUsd * fx, 0);
      const collectedCop = rev.collectedByApp.get(a.application.toLowerCase()) || 0;
      return { ...a, costCop, revenueCop, collectedCop, marginCop: round(revenueCop - costCop, 0), marginPct: revenueCop > 0 ? round(((revenueCop - costCop) / revenueCop) * 100, 1) : null };
    });

    // Los primeros de cada criterio, para que el panel pueda ordenar por cualquiera
    const pending = await this.pendingByUser();
    const top = (entries: [string, number][]) =>
      entries.filter(([id, v]) => id && v > 0).sort((a, b) => b[1] - a[1]).slice(0, TOP_CLIENTS).map(([id]) => id);
    const usageTop = (key: 'costUsd' | 'emails' | 'uploads' | 'uploadBytes' | 'aiCalls') =>
      top([...cur.tenants.entries()].map(([id, t]): [string, number] => [id, t[key]]));
    const topIds = [...new Set([
      ...usageTop('costUsd'), ...usageTop('emails'), ...usageTop('uploads'), ...usageTop('uploadBytes'), ...usageTop('aiCalls'),
      ...top([...rev.byUser.entries()]), ...top([...rev.collectedByUser.entries()]),
      ...top([...pending.entries()].map(([id, p]): [string, number] => [id, p.total])),
    ])];
    const names = await this.tenantNames(topIds);
    const topTenants = topIds.map((id) => {
      const t = cur.tenants.get(id);
      const costUsd = round(t?.costUsd || 0, 6);
      const revenueCop = rev.byUser.get(id) || 0;
      const collectedCop = rev.collectedByUser.get(id) || 0;
      return {
        tenantId: id,
        name: names.get(id) || id,
        applications: t ? APPLICATIONS.filter((a) => t.applications.has(a)) : [],
        costUsd,
        costCop: round(costUsd * fx, 0),
        previousUsd: round(previous.tenants.get(id)?.costUsd || 0, 6),
        sesUsd: round(t?.sesUsd || 0, 6),
        cloudinaryUsd: round(t?.cloudinaryUsd || 0, 6),
        aiUsd: round(t?.aiUsd || 0, 6),
        emails: t?.emails || 0,
        uploads: t?.uploads || 0,
        uploadBytes: t?.uploadBytes || 0,
        aiCalls: t?.aiCalls || 0,
        revenueCop,
        collectedCop,
        pendingCop: pending.get(id)?.total || 0,
        pendingInvoices: pending.get(id)?.count || 0,
        marginCop: round(revenueCop - costUsd * fx, 0),
      };
    }).sort((a, b) => b.costUsd - a.costUsd || b.revenueCop - a.revenueCop);

    const [awsSnap, cloudSnap] = await Promise.all([
      this.snapshotRepo.findOne({ where: { platform: 'AWS' } }),
      this.snapshotRepo.findOne({ where: { platform: 'CLOUDINARY' } }),
    ]);
    const totalUsd = round(platforms.reduce((s, p) => s + p.costUsd, 0));

    return {
      month: m,
      isCurrent,
      daysElapsed,
      daysInMonth,
      usdToCop: fx,
      exchange,
      totals: {
        costUsd: totalUsd,
        costCop: round(totalUsd * fx, 0),
        previousUsd: round(platforms.reduce((s, p) => s + p.previousUsd, 0)),
        projectedUsd: round(platforms.reduce((s, p) => s + p.projectedUsd, 0)),
        revenueCop: round([...rev.byApp.values()].reduce((a, b) => a + b, 0), 0),
        collectedCop: round([...rev.collectedByApp.values()].reduce((a, b) => a + b, 0), 0),
      },
      platforms,
      byApplication,
      topTenants,
      usage: cur.usage,
      cloudinary: cloudSnap?.data?.credits
        ? { creditsUsed: num(cloudSnap.data.credits.usage), creditsLimit: num(cloudSnap.data.credits.limit), usedPercent: num(cloudSnap.data.credits.used_percent), plan: cloudSnap.data.plan || null }
        : null,
      sources: {
        aws: { configured: !!process.env.AWS_COST_ACCESS_KEY_ID, appTag: AWS_APP_TAG(), lastSync: awsSnap?.capturedAt || null, error: awsSnap?.error || null },
        cloudinary: { lastSync: cloudSnap?.capturedAt || null, error: cloudSnap?.error || null },
      },
    };
  }
}
