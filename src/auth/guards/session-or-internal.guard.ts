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
 *   correcta (FactoNet, InOut, Kiri, Shotra, Magenta, Kotiza);
 * - cualquier petición con un JWT válido de Authoriza.
 * Lo demás responde 401. Las guardas propias de cada ruta (admin, clave
 * interna, límites de intentos) se siguen aplicando después de esta.
 *
 * Una llamada interna que además reenvía el token del usuario (FactoNet al
 * subir el PDF o firmar un contrato) pasa por la clave, pero el token se lee
 * igual: las rutas que necesitan saber quién actúa usan `req.user`. Si el
 * token no es válido, la clave interna basta y `req.user` queda vacío.
 */
@Injectable()
export class SessionOrInternalGuard extends AuthGuard('jwt') {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;
    if (context.getType() === 'http') {
      const req = context.switchToHttp().getRequest();
      if (isInternalRequest(req)) {
        if (req.headers?.authorization) {
          try {
            await super.canActivate(context);
          } catch {
            // Token ausente o vencido: la clave interna ya autoriza la llamada.
          }
        }
        return true;
      }
    }
    return (await super.canActivate(context)) as boolean;
  }
}
