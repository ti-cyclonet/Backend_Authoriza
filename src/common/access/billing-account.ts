import { EntityManager } from 'typeorm';

/**
 * Cuenta a la que CycloNet le factura (facturas y datos de facturación) para el
 * tenant de una sesión. Quien tiene contrato propio paga lo suyo, aunque además
 * sea cliente u operador de otros negocios. Solo quien no tiene contrato usa su
 * titular, y si depende de varios no se adivina: elegir uno cualquiera le
 * mostraría (o le dejaría cambiar) los datos de otra empresa.
 */
export async function billingAccountId(manager: Pick<EntityManager, 'query'>, tenantId: string): Promise<string> {
  const own = await manager.query(`SELECT 1 FROM contract WHERE "userId" = $1 LIMIT 1`, [tenantId]);
  if (own.length) return tenantId;
  const principals: Array<{ principalUserId: string }> = await manager.query(
    `SELECT DISTINCT "principalUserId" FROM user_dependencies WHERE "dependentUserId" = $1 AND status = 'ACTIVE'`,
    [tenantId],
  );
  return principals.length === 1 ? principals[0].principalUserId : tenantId;
}
