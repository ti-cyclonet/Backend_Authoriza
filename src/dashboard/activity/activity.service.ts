import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { CLIENT_ROLE } from '../dashboard-customers.service';
import { ActivityEvent, ContractRow, InvoiceRow, LogRow, PlanRow, RequestRow, UserRow, buildTimeline } from './activity-timeline';

const DAY_MS = 24 * 60 * 60 * 1000;
const WINDOW_DAYS = 30;
/** Filas por consulta: alcanza para la lista sin traer el mes completo de un negocio grande. */
const LIMIT = 200;

/** Razón social, nombre y apellido, o el correo. */
const nameOf = (u: string) => `COALESCE(
  (SELECT COALESCE(le."businessName", NULLIF(TRIM(CONCAT(np."firstName", ' ', np."firstSurname")), ''))
     FROM basic_data bd
     LEFT JOIN legal_entity_data le ON le."basicDataId" = bd.id
     LEFT JOIN natural_person_data np ON np."basicDataId" = bd.id
    WHERE bd.id = ${u}."basicDataId" LIMIT 1), ${u}."strUserName")`;

export interface ActivityResult {
  timeline: ActivityEvent[];
  logins24h: number;
  activeUsers24h: number;
}

/** Actividad del inicio: sale de los datos del negocio y no solo del registro de eventos, que casi todo es inicios de sesión. */
@Injectable()
export class ActivityService {
  constructor(private readonly manager: EntityManager) {}

  async getActivity(now = new Date()): Promise<ActivityResult> {
    const from = new Date(now.getTime() - WINDOW_DAYS * DAY_MS);
    const q = <T>(sql: string, params: unknown[] = [from]): Promise<T[]> => this.manager.query(sql, params);

    const [invoices, contracts, users, plans, logs, einvoicing, onprem] = await Promise.all([
      q<InvoiceRow>(
        `SELECT i.id, i.code, i.value, i.status::text AS status, i.concept, i."createdAt", i."updatedAt",
                to_char(i."paymentDate", 'YYYY-MM-DD') AS "paidDay", COALESCE(i."paidAmount", i.value) AS "paidValue",
                ${nameOf('u')} AS who, p.name AS plan, p."targetApplication" AS application
           FROM invoices i
           JOIN "user" u ON u.id::text = i."userId"::text
           LEFT JOIN contract c ON c.id::text = i."contractId"::text
           LEFT JOIN package p ON p.id = c."packageId"
          WHERE i.status::text <> 'Unconfirmed' AND (i."updatedAt" >= $1 OR i."createdAt" >= $1)
          ORDER BY i."updatedAt" DESC LIMIT ${LIMIT}`),
      q<ContractRow>(
        `SELECT c.id, c.code, c."userId", c.status::text AS status, c."createdAt", c."clientSignedAt", c."adminSignedAt",
                ${nameOf('u')} AS who, p.name AS plan, p."targetApplication" AS application
           FROM contract c
           JOIN "user" u ON u.id = c."userId"
           LEFT JOIN package p ON p.id = c."packageId"
          WHERE c."deletedAt" IS NULL AND c.status::text <> 'DELETED' AND (c."updatedAt" >= $1 OR c."createdAt" >= $1)
          ORDER BY c."updatedAt" DESC LIMIT ${LIMIT}`),
      q<UserRow>(
        `SELECT u.id, u."strStatus" AS status, u."dtmCreateDate" AS "createdAt", ${nameOf('u')} AS who,
                (SELECT ${nameOf('pu')} FROM user_dependencies d JOIN "user" pu ON pu.id = d."principalUserId"
                  WHERE d."dependentUserId" = u.id LIMIT 1) AS business,
                EXISTS (SELECT 1 FROM user_roles ur JOIN rol r ON r.id = ur."roleId" WHERE ur."userId" = u.id AND r."strName" = $2) AS "storeClient"
           FROM "user" u
          WHERE u.deleted_at IS NULL AND u."dtmCreateDate" >= $1
          ORDER BY u."dtmCreateDate" DESC LIMIT ${LIMIT}`, [from, CLIENT_ROLE]),
      q<PlanRow>(
        `SELECT pc.id, pc.application, pc."fromPackage" AS "fromPlan", pc."toPackage" AS plan, pc."createdAt", ${nameOf('u')} AS who
           FROM contract_plan_changes pc JOIN "user" u ON u.id = pc."userId"
          WHERE pc."createdAt" >= $1 ORDER BY pc."createdAt" DESC LIMIT ${LIMIT}`),
      q<LogRow>(
        `SELECT l.id, l.action::text AS action, l."userId", l."contractId", l.message, l."createdAt",
                l.metadata->>'application' AS application, l.metadata->>'newStatus' AS status, l.metadata->>'contractCode' AS code,
                CASE WHEN u.id IS NULL THEN NULL ELSE ${nameOf('u')} END AS who
           FROM system_logs l LEFT JOIN "user" u ON u.id = l."userId"
          WHERE l."createdAt" >= $1 ORDER BY l."createdAt" DESC`),
      // Estas dos tablas pueden no existir en instalaciones sin esos módulos
      q<RequestRow>(
        `SELECT a.id, a."requestedAt" AS "createdAt", ${nameOf('u')} AS who
           FROM contract_addons a JOIN "user" u ON u.id::text = a."tenantId"
          WHERE a.code = 'EINVOICING' AND a."requestedAt" >= $1`).catch(() => []),
      q<RequestRow>(`SELECT id, "customerName" AS who, "createdAt" FROM onprem_trial_requests WHERE "createdAt" >= $1`).catch(() => []),
    ]);

    const logins = logs.filter((l) => l.action === 'LOGIN' && new Date(l.createdAt).getTime() >= now.getTime() - DAY_MS);
    return {
      timeline: buildTimeline({ invoices, contracts, users, plans, logs, einvoicing, onprem }, from),
      logins24h: logins.length,
      activeUsers24h: new Set(logins.map((l) => l.userId).filter(Boolean)).size,
    };
  }
}
