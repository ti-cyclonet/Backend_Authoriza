import { DataSource } from 'typeorm';
import { EntityCodeService } from '../entity-codes/services/entity-code.service';
import { EntityCode } from '../entity-codes/entities/entity-code.entity';
import { BASE_APPS, BaseApp } from '../auth/base-apps';
import { createUsageContract, findUsageContract, linkUsageRoles, rowsOf, usageAccessState } from '../auth/usage-contracts';

/**
 * Migra a los usuarios de Shotra y Magenta al contrato de uso (ver
 * auth/usage-contracts.ts). Idempotente: corre en cada arranque.
 *
 * 1. SHOTRA PRO se retira: sus contratos vivos se cancelan y su rol
 *    (adminShotra) se desactiva. El usuario sigue en Shotra con su contrato de
 *    uso y la comisión única.
 * 2. Quien tiene el rol de la app sin contrato (acceso base anterior) o ligado
 *    a un contrato SHOTRA FREE recibe su contrato de uso, y el rol pasa a él.
 *    El SHOTRA FREE activo se cancela. A quien un administrador bloqueó (rol
 *    desactivado o SHOTRA FREE suspendido) no se le crea nada.
 */
export default class UsageContractsSeed {
  async run(dataSource: DataSource): Promise<void> {
    const codes = new EntityCodeService(dataSource.getRepository(EntityCode));
    const newCode = () => codes.generateCode('Contract');

    // 1. SHOTRA PRO
    const pro = rowsOf(
      await dataSource.query(
        `UPDATE contract c SET status = 'CANCELLED'
           FROM package p
          WHERE p.id = c."packageId" AND p.name = 'SHOTRA PRO' AND c."deletedAt" IS NULL
            AND c.status IN ('DRAFT', 'PENDING', 'ACTIVE', 'SUSPENDED')
          RETURNING c.id, c."userId"`,
      ),
    ) as { id: string; userId: string }[];
    if (pro.length) {
      const ids = pro.map((c) => c.id);
      await dataSource.query(`UPDATE user_roles SET status = 'INACTIVE' WHERE "contractId"::text = ANY($1::text[])`, [ids]);
      const unpaid = await dataSource.query(
        `SELECT count(*)::int AS n FROM invoices WHERE "contractId"::text = ANY($1::text[]) AND status <> 'Paid'`,
        [ids],
      );
      console.log(`✅ SHOTRA PRO retirado: ${pro.length} contrato(s) cancelado(s); ${unpaid?.[0]?.n ?? 0} factura(s) PRO sin pagar quedan para revisar en FactoNet`);
    }

    // 2. Contratos de uso
    for (const app of Object.keys(BASE_APPS) as BaseApp[]) {
      const cfg = BASE_APPS[app];
      const users: { userId: string }[] = await dataSource.query(
        `SELECT DISTINCT ur."userId"
           FROM user_roles ur
           JOIN rol r ON r.id = ur."roleId"
           LEFT JOIN contract c ON c.id = ur."contractId"
           LEFT JOIN package p ON p.id = c."packageId"
          WHERE r."strName" = $1 AND (ur."contractId" IS NULL OR p.name = $2)`,
        [cfg.baseRole, cfg.legacyFreePackage ?? ''],
      );
      // Y los que salen de SHOTRA PRO sin otro acceso a Shotra.
      if (app === 'Shotra') {
        for (const c of pro) if (!users.some((u) => u.userId === c.userId)) users.push({ userId: c.userId });
      }

      let created = 0;
      let skipped = 0;
      for (const { userId } of users) {
        if (await findUsageContract(dataSource, app, userId)) continue;
        const { state } = await usageAccessState(dataSource, app, userId);
        if (state === 'blocked') {
          skipped++;
          continue;
        }
        const code = await newCode();
        await dataSource.transaction(async (m) => {
          const usage = await createUsageContract(m, app, userId, code);
          if (cfg.legacyFreePackage) {
            // El rol ligado al SHOTRA FREE pasa al contrato de uso; el FREE se cancela.
            await m.query(
              `UPDATE user_roles ur SET "contractId" = $3
                 FROM rol r, contract c, package p
                WHERE r.id = ur."roleId" AND c.id = ur."contractId" AND p.id = c."packageId"
                  AND ur."userId" = $1 AND r."strName" = $2 AND p.name = $4`,
              [userId, cfg.baseRole, usage.id, cfg.legacyFreePackage],
            );
            await m.query(
              `UPDATE contract c SET status = 'CANCELLED' FROM package p
                WHERE p.id = c."packageId" AND c."userId" = $1 AND p.name = $2 AND c.status = 'ACTIVE'`,
              [userId, cfg.legacyFreePackage],
            );
          }
          await linkUsageRoles(m, app, userId, usage.id);
        });
        created++;
      }
      if (created || skipped) {
        console.log(`✅ Contratos de uso de ${app}: ${created} creado(s); ${skipped} usuario(s) bloqueado(s) sin cambios`);
      }
    }
  }
}
