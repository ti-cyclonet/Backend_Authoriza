import { SetMetadata } from '@nestjs/common';
import { isInternalRequest } from '../guards/internal-key.guard';

/**
 * Permisos por rol de Authoriza (fase 3 de la seguridad).
 *
 * La guarda global SessionOrInternalGuard exige sesión o clave interna en toda
 * ruta no @Public(). Encima de eso, `@AllowRoles(...)` limita una ruta (o un
 * controlador) a los roles indicados, leídos del claim `rol` del JWT: el rol
 * con el que el usuario inició sesión. Las peticiones de otros backends del
 * ecosistema (x-internal-key) pasan siempre: cada app aplica sus propios
 * permisos antes de llamar a Authoriza.
 *
 * Una ruta sin `@AllowRoles` admite a cualquier usuario con sesión; las que
 * tocan datos de una cuenta concreta además lo comprueban con AccountScope.
 */
export const ALLOW_ROLES_KEY = 'cyclonet:allowRoles';
export const AllowRoles = (...roles: string[]) => SetMetadata(ALLOW_ROLES_KEY, roles);

/** Administración de la plataforma: catálogo de apps, roles, paquetes, usuarios. */
export const PLATFORM_ADMIN = ['adminAuthoriza'];

/** Contratos, periodos y parámetros de facturación: también el administrador de FactoNet. */
export const BILLING_ADMINS = ['adminAuthoriza', 'adminFactonet'];

/**
 * Administran los usuarios de SU cuenta (crear dependientes, asignarles roles).
 * Hoy lo hace el administrador de cada cliente desde InOut. Siempre junto con
 * AccountScope, que limita la acción a la cuenta de la sesión.
 */
export const ACCOUNT_ADMINS = ['adminAuthoriza', 'adminInout'];

export interface SessionUser {
  id: string;
  tenantId?: string;
  rol?: string;
}

export interface AccessRequest {
  headers: Record<string, any>;
  user?: SessionUser;
}

/** Otro backend del ecosistema, o un usuario con uno de los roles dados. */
export function hasRole(req: AccessRequest, roles: string[]): boolean {
  return isInternalRequest(req) || (!!req.user?.rol && roles.includes(req.user.rol));
}

/** Otro backend del ecosistema o el administrador de Authoriza. */
export function isPlatformAdmin(req: AccessRequest): boolean {
  return hasRole(req, PLATFORM_ADMIN);
}
