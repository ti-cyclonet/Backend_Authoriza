import { BASE_APPS, BaseApp } from './base-apps';

/**
 * Contrato de uso de Shotra y Magenta.
 *
 * Las dos apps se usan completas, sin planes: cobran una comisión por trabajo.
 * Al registrarse (o activar la app con una cuenta CycloNet existente), el
 * usuario recibe un contrato de uso ACTIVO del paquete de comisiones de la app
 * (SHOTRA COMISIONES, MAGENTA COMISIONES), con valor 0, y su rol de la app
 * queda ligado a ese contrato. Las comisiones se acumulan en la app y, al
 * superar el mínimo del esquema, la app emite la factura en Authoriza ligada a
 * este contrato (se paga en FactoNet). Así el ciclo de impago de Authoriza
 * aplica: suspende el contrato a los 15 días del día de pago y lo cancela a
 * los 20, y con él el rol de la app.
 *
 * adminInvoices (FactoNet) va SIN contrato: aun con el contrato suspendido o
 * cancelado, el usuario puede entrar a pagar.
 *
 * El paquete es no facturable (isBillable=false) para que el generador
 * mensual de Authoriza no le cree facturas propias: las de comisión las crea
 * la app con el monto acumulado.
 *
 * Todo va por SQL directo sobre un `Queryable` (DataSource o EntityManager de
 * una transacción), para usarlo igual desde el servicio y desde el seed.
 */

export interface Queryable {
  query(sql: string, params?: any[]): Promise<any>;
}

export interface UsageContract {
  id: string;
  status: string;
}

/** Día de pago de las facturas de comisión (como el resto de CycloNet). */
export const USAGE_CONTRACT_PAYDAY = 1;

/** Contrato de uso más reciente de la app (el ACTIVO primero), o null. */
export async function findUsageContract(db: Queryable, app: BaseApp, userId: string): Promise<UsageContract | null> {
  const rows: UsageContract[] = await db.query(
    `SELECT c.id, c.status
       FROM contract c
       JOIN package p ON p.id = c."packageId"
      WHERE c."userId" = $1 AND p.name = $2 AND c."deletedAt" IS NULL
      ORDER BY (c.status = 'ACTIVE') DESC, c."createdAt" DESC
      LIMIT 1`,
    [userId, BASE_APPS[app].usagePackage],
  );
  return rows?.[0] ?? null;
}

/** Fecha de hoy en Colombia (UTC-5), 'YYYY-MM-DD'. */
export function todayBogota(now: Date = new Date()): string {
  return new Date(now.getTime() - 5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** Crea el contrato de uso ACTIVO (valor 0, mensual, día de pago 1). */
export async function createUsageContract(
  db: Queryable,
  app: BaseApp,
  userId: string,
  code: string,
  now: Date = new Date(),
): Promise<UsageContract> {
  const rows: UsageContract[] = await db.query(
    `INSERT INTO contract (code, "userId", "packageId", value, mode, payday, "startDate", status, "issuedAt", "businessSector")
     SELECT $1, $2, p.id, 0, 'MONTHLY', $3, $4, 'ACTIVE', now(), 'general'
       FROM package p WHERE p.name = $5
     RETURNING id, status`,
    [code, userId, USAGE_CONTRACT_PAYDAY, todayBogota(now), BASE_APPS[app].usagePackage],
  );
  if (!rows?.[0]) throw new Error(`No existe el paquete ${BASE_APPS[app].usagePackage}`);
  return rows[0];
}

/**
 * Liga el rol de la app al contrato de uso: si el usuario tenía el rol sin
 * contrato (acceso base anterior), esa fila pasa al contrato, con su estado;
 * si no lo tenía, se crea ACTIVO. Asegura adminInvoices sin contrato.
 */
export async function linkUsageRoles(db: Queryable, app: BaseApp, userId: string, contractId: string): Promise<void> {
  const baseRole = BASE_APPS[app].baseRole;
  const linked = await db.query(
    `SELECT ur.id FROM user_roles ur JOIN rol r ON r.id = ur."roleId"
      WHERE ur."userId" = $1 AND r."strName" = $2 AND ur."contractId" = $3`,
    [userId, baseRole, contractId],
  );
  if (!linked?.length) {
    const moved = await db.query(
      `UPDATE user_roles ur SET "contractId" = $3
         FROM rol r
        WHERE r.id = ur."roleId" AND ur."userId" = $1 AND r."strName" = $2 AND ur."contractId" IS NULL
        RETURNING ur.id`,
      [userId, baseRole, contractId],
    );
    if (!rowsOf(moved).length) {
      await db.query(
        `INSERT INTO user_roles (id, "userId", "roleId", "contractId", status)
         SELECT gen_random_uuid(), $1, r.id, $3, 'ACTIVE' FROM rol r WHERE r."strName" = $2`,
        [userId, baseRole, contractId],
      );
    }
  }

  await db.query(
    `INSERT INTO user_roles (id, "userId", "roleId", "contractId", status)
     SELECT gen_random_uuid(), $1, r.id, NULL, 'ACTIVE' FROM rol r
      WHERE r."strName" = 'adminInvoices'
        AND NOT EXISTS (SELECT 1 FROM user_roles ur WHERE ur."userId" = $1 AND ur."roleId" = r.id AND ur."contractId" IS NULL)`,
    [userId],
  );
}

/** TypeORM devuelve [filas, n] en UPDATE ... RETURNING con postgres. */
export function rowsOf(result: any): any[] {
  if (Array.isArray(result) && Array.isArray(result[0])) return result[0];
  return Array.isArray(result) ? result : [];
}

/** Estado del acceso a la app según el contrato de uso y el rol ligado a él. */
export async function usageAccessState(
  db: Queryable,
  app: BaseApp,
  userId: string,
): Promise<{ state: 'none' | 'active' | 'blocked'; contract: UsageContract | null }> {
  const cfg = BASE_APPS[app];
  const contract = await findUsageContract(db, app, userId);
  if (contract) {
    if (contract.status !== 'ACTIVE' && contract.status !== 'PENDING') return { state: 'blocked', contract };
    const roles: { status: string }[] = await db.query(
      `SELECT ur.status FROM user_roles ur JOIN rol r ON r.id = ur."roleId"
        WHERE ur."userId" = $1 AND r."strName" = $2 AND (ur."contractId" = $3 OR ur."contractId" IS NULL)`,
      [userId, cfg.baseRole, contract.id],
    );
    if (roles?.some((r) => r.status === 'ACTIVE')) return { state: contract.status === 'ACTIVE' ? 'active' : 'none', contract };
    return { state: roles?.length ? 'blocked' : 'none', contract };
  }

  // Sin contrato de uso todavía: acceso base anterior (rol sin contrato) o
  // contrato SHOTRA FREE antiguo. Un administrador que los desactivó bloquea.
  const roles: { status: string; contractId: string | null; contractStatus: string | null; packageName: string | null }[] =
    await db.query(
      `SELECT ur.status, ur."contractId", c.status AS "contractStatus", p.name AS "packageName"
         FROM user_roles ur
         JOIN rol r ON r.id = ur."roleId"
         LEFT JOIN contract c ON c.id = ur."contractId"
         LEFT JOIN package p ON p.id = c."packageId"
        WHERE ur."userId" = $1 AND r."strName" = $2`,
      [userId, cfg.baseRole],
    );
  const base = (roles ?? []).filter((r) => !r.contractId || (!!cfg.legacyFreePackage && r.packageName === cfg.legacyFreePackage));
  const usable = (r: (typeof base)[number]) => r.status === 'ACTIVE' && (!r.contractId || r.contractStatus === 'ACTIVE');
  if (base.length && !base.some(usable)) return { state: 'blocked', contract: null };

  if (cfg.legacyFreePackage) {
    const legacy: { status: string }[] = await db.query(
      `SELECT c.status FROM contract c JOIN package p ON p.id = c."packageId"
        WHERE c."userId" = $1 AND p.name = $2 AND c."deletedAt" IS NULL`,
      [userId, cfg.legacyFreePackage],
    );
    if (!base.length && legacy?.length && !legacy.some((c) => c.status === 'ACTIVE')) return { state: 'blocked', contract: null };
  }
  return { state: 'none', contract: null };
}
