import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AllowRolesGuard } from './allow-roles.guard';
import { ALLOW_ROLES_KEY } from './roles';
import { IS_PUBLIC_KEY } from '../../auth/decorators/public.decorator';

describe('AllowRolesGuard', () => {
  const KEY = 'clave-interna-de-prueba-123';
  beforeAll(() => (process.env.INTERNAL_API_KEY = KEY));

  const ctx = (meta: Record<string, any>, req: any) => {
    const handler = () => undefined;
    Object.entries(meta).forEach(([k, v]) => Reflect.defineMetadata(k, v, handler));
    return {
      getType: () => 'http',
      getHandler: () => handler,
      getClass: () => class {},
      switchToHttp: () => ({ getRequest: () => req }),
    } as any;
  };
  const guard = new AllowRolesGuard(new Reflector());
  const roles = { [ALLOW_ROLES_KEY]: ['adminAuthoriza'] };

  it('sin @AllowRoles deja pasar a cualquier sesión', () => {
    expect(guard.canActivate(ctx({}, { headers: {}, user: { rol: 'userShotra' } }))).toBe(true);
  });
  it('con el rol pedido, pasa', () => {
    expect(guard.canActivate(ctx(roles, { headers: {}, user: { rol: 'adminAuthoriza' } }))).toBe(true);
  });
  it('con otro rol, 403', () => {
    expect(() => guard.canActivate(ctx(roles, { headers: {}, user: { rol: 'adminInout' } }))).toThrow(ForbiddenException);
  });
  it('sin sesión, 401', () => {
    expect(() => guard.canActivate(ctx(roles, { headers: {} }))).toThrow(UnauthorizedException);
  });
  it('la clave interna pasa', () => {
    expect(guard.canActivate(ctx(roles, { headers: { 'x-internal-key': KEY } }))).toBe(true);
  });
  it('una ruta @Public no exige rol', () => {
    expect(guard.canActivate(ctx({ ...roles, [IS_PUBLIC_KEY]: true }, { headers: {} }))).toBe(true);
  });
});
