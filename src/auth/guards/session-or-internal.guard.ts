import { ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { isInternalRequest } from '../../common/guards/internal-key.guard';

/**
 * Guarda GLOBAL de Authoriza (APP_GUARD): ninguna ruta responde sin
 * identificarse. Deja pasar:
 * - las rutas marcadas `@Public()` (login, registro, landing, PDF del contrato…);
 * - las llamadas de otros backends del ecosistema con la `x-internal-key`
 *   correcta (FactoNet, InOut, Kiri, Shotra, Magenta);
 * - cualquier petición con un JWT válido de Authoriza.
 * Lo demás responde 401. Las guardas propias de cada ruta (admin, clave
 * interna, límites de intentos) se siguen aplicando después de esta.
 */
@Injectable()
export class SessionOrInternalGuard extends AuthGuard('jwt') {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  canActivate(context: ExecutionContext) {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;
    if (context.getType() === 'http' && isInternalRequest(context.switchToHttp().getRequest())) return true;
    return super.canActivate(context);
  }
}
