import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AccessRequest, hasRole, isPlatformAdmin } from './roles';

/**
 * Limita una acción a la cuenta de la sesión.
 *
 * La cuenta es el `tenantId` del JWT: el dueño del contrato con el que se
 * inició sesión (para un dependiente, su principal). Un administrador de la
 * cuenta (adminInout) gestiona su propio usuario, el del dueño y los de sus
 * dependientes; nunca los de otra cuenta. El administrador de Authoriza y los
 * otros backends (clave interna) no tienen este límite.
 *
 * Todo lo que no pasa responde 403 (o 404 si el recurso no existe), sin decir
 * a quién pertenece.
 */
@Injectable()
export class AccountScope {
  constructor(private readonly dataSource: DataSource) {}

  private deny(): never {
    throw new ForbiddenException('No tienes permiso sobre este recurso.');
  }

  /** Cuenta de la sesión: el tenantId del JWT, o el propio usuario. */
  accountOf(req: AccessRequest): string | undefined {
    return req.user?.tenantId || req.user?.id;
  }

  /** Solo el propio usuario (o administración). */
  assertSelf(req: AccessRequest, userId: string, admins?: string[]): void {
    if (this.bypass(req, admins)) return;
    if (!req.user?.id || req.user.id !== userId) this.deny();
  }

  /** El id es la cuenta de la sesión (el principal). */
  assertAccount(req: AccessRequest, principalUserId: string, admins?: string[]): void {
    if (this.bypass(req, admins)) return;
    const account = this.accountOf(req);
    if (!account || (principalUserId !== account && principalUserId !== req.user?.id)) this.deny();
  }

  /** El usuario es el de la sesión, el dueño de la cuenta o uno de sus dependientes. */
  async assertUserInAccount(req: AccessRequest, userId: string, admins?: string[]): Promise<void> {
    if (this.bypass(req, admins)) return;
    const account = this.accountOf(req);
    if (!account) this.deny();
    if (userId === req.user?.id || userId === account) return;
    const rows = await this.dataSource.query(
      `SELECT 1 FROM user_dependencies WHERE "principalUserId" = $1 AND "dependentUserId" = $2 LIMIT 1`,
      [account, userId],
    );
    if (!rows?.length) this.deny();
  }

  /** El contrato es de la cuenta de la sesión. */
  async assertContractInAccount(req: AccessRequest, contractId: string, admins?: string[]): Promise<void> {
    if (this.bypass(req, admins)) return;
    const rows: { userId: string }[] = await this.dataSource.query(
      `SELECT "userId" FROM contract WHERE id::text = $1 LIMIT 1`,
      [contractId],
    );
    if (!rows?.length) throw new NotFoundException('Contrato no encontrado.');
    const owner = rows[0].userId;
    if (owner !== this.accountOf(req) && owner !== req.user?.id) this.deny();
  }

  /** La relación de dependencia es de la cuenta de la sesión. */
  async assertDependencyInAccount(req: AccessRequest, dependencyId: string, admins?: string[]): Promise<void> {
    if (this.bypass(req, admins)) return;
    const rows: { principalUserId: string }[] = await this.dataSource.query(
      `SELECT "principalUserId" FROM user_dependencies WHERE id::text = $1 LIMIT 1`,
      [dependencyId],
    );
    if (!rows?.length) throw new NotFoundException('Dependencia no encontrada.');
    if (rows[0].principalUserId !== this.accountOf(req)) this.deny();
  }

  /** El parámetro por periodo es de la cuenta (por su cliente o por el periodo). */
  async assertCustomerParameterPeriodInAccount(req: AccessRequest, id: string, admins?: string[]): Promise<void> {
    if (this.bypass(req, admins)) return;
    const rows: { customerId: string; periodTenant: string | null }[] = await this.dataSource.query(
      `SELECT cpp.customer_id AS "customerId", p.tenant_id AS "periodTenant"
         FROM customer_parameters_periods cpp
         LEFT JOIN periods p ON p.id = cpp.period_id
        WHERE cpp.id::text = $1 LIMIT 1`,
      [id],
    );
    if (!rows?.length) throw new NotFoundException('Parámetro no encontrado.');
    const account = this.accountOf(req);
    if (!account || (rows[0].customerId !== account && rows[0].periodTenant !== account)) this.deny();
  }

  /** Clave interna, administrador de Authoriza o, si se indican, esos roles. */
  private bypass(req: AccessRequest, admins?: string[]): boolean {
    return isPlatformAdmin(req) || (!!admins && hasRole(req, admins));
  }
}
