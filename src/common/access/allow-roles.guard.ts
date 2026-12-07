import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../../auth/decorators/public.decorator';
import { isInternalRequest } from '../guards/internal-key.guard';
import { ALLOW_ROLES_KEY } from './roles';

/**
 * Guarda global que aplica `@AllowRoles(...)`. Corre después de
 * SessionOrInternalGuard, que ya dejó `req.user` con el JWT validado.
 */
@Injectable()
export class AllowRolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;
    const targets = [context.getHandler(), context.getClass()];
    const roles = this.reflector.getAllAndOverride<string[]>(ALLOW_ROLES_KEY, targets);
    if (!roles?.length) return true;
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;

    const req = context.switchToHttp().getRequest();
    if (isInternalRequest(req)) return true;
    const rol: string | undefined = req.user?.rol;
    if (!req.user) throw new UnauthorizedException('Se requiere autenticación.');
    if (!rol || !roles.includes(rol)) throw new ForbiddenException('No tienes permiso para esta acción.');
    return true;
  }
}
