import { Reflector } from '@nestjs/core';
import { SessionOrInternalGuard } from './session-or-internal.guard';

/** La guarda global: @Public, clave interna o JWT; lo demás pasa a passport-jwt (401). */
describe('SessionOrInternalGuard (guarda global)', () => {
  const KEY = 'clave-interna-de-prueba-123';
  const ctx = (headers: Record<string, string> = {}) => ({
    getHandler: () => ({}),
    getClass: () => ({}),
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => ({ headers }) }),
  }) as any;

  let jwt: jest.SpyInstance;
  beforeEach(() => {
    process.env.INTERNAL_API_KEY = KEY;
    jwt = jest.spyOn(Object.getPrototypeOf(SessionOrInternalGuard.prototype), 'canActivate').mockReturnValue('jwt' as any);
  });
  afterEach(() => jwt.mockRestore());

  const guard = (isPublic: boolean) => new SessionOrInternalGuard({ getAllAndOverride: () => isPublic } as unknown as Reflector);

  it('una ruta @Public pasa sin nada', () => {
    expect(guard(true).canActivate(ctx())).toBe(true);
    expect(jwt).not.toHaveBeenCalled();
  });

  it('otro backend con la clave interna correcta pasa sin JWT', () => {
    expect(guard(false).canActivate(ctx({ 'x-internal-key': KEY }))).toBe(true);
    expect(jwt).not.toHaveBeenCalled();
  });

  it('una clave interna equivocada no basta: se exige el JWT', () => {
    expect(guard(false).canActivate(ctx({ 'x-internal-key': 'otra-clave-cualquiera-1234' }))).toBe('jwt');
    expect(jwt).toHaveBeenCalledTimes(1);
  });

  it('sin nada, se exige el JWT (passport responde 401 si falta o no es válido)', () => {
    expect(guard(false).canActivate(ctx())).toBe('jwt');
    expect(jwt).toHaveBeenCalledTimes(1);
  });

  it('sin INTERNAL_API_KEY configurada, la cabecera vacía no abre nada', () => {
    process.env.INTERNAL_API_KEY = '';
    expect(guard(false).canActivate(ctx({ 'x-internal-key': '' }))).toBe('jwt');
  });
});
