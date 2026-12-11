import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { SelfRegistrationService } from './self-registration.service';

/**
 * Activar una app base (Shotra, Magenta, Kotiza) con una cuenta CycloNet sin
 * verificar: antes solo respondía "verifica tu correo" y la persona no tenía
 * cómo recibir el enlace (p. ej. una cuenta creada por un administrador).
 * Ahora se manda un enlace nuevo y el acceso lo da la verificación.
 * Responde 400 { code: 'VERIFICATION_RESENT' }: Shotra y Magenta ingresan
 * apenas la activación responde 200, y así muestran el aviso.
 */

/** Ejecuta y devuelve el cuerpo del 400 (falla si no es un 400). */
async function cuerpo400(p: Promise<unknown>): Promise<any> {
  const err = await p.then(() => null, (e) => e);
  expect(err).toBeInstanceOf(BadRequestException);
  return (err as BadRequestException).getResponse();
}
describe('SelfRegistrationService · activar con la cuenta sin verificar', () => {
  const PASSWORD = 'clave-correcta-123';
  const consents = { acceptTerms: true, acceptHabeasData: true, termsVersion: 't1', habeasDataVersion: 'h1' };
  let hash: string;

  beforeAll(async () => { hash = await bcrypt.hash(PASSWORD, 4); });

  const unverifiedUser = (extra: any = {}) => ({
    id: 'u1', strUserName: 'ana@x.co', strPassword: hash, isVerified: false, strStatus: 'UNCONFIRMED',
    verificationCode: '111111', verificationExpires: new Date(2000, 0, 1),
    basicData: { naturalPersonData: { firstName: 'Ana' } },
    ...extra,
  });

  function setup(user: any, roles: { status: string; contractId: string | null }[] = []) {
    const userRepository = { findOne: jest.fn(async () => user), save: jest.fn(async (u: any) => u) };
    const dataSource = {
      query: jest.fn(async (sql: string) => {
        if (sql.includes('FROM user_roles ur')) return roles.map((r) => ({ contractStatus: null, packageName: null, ...r }));
        return [];
      }),
      transaction: jest.fn(),
    };
    const consentsService = {
      assertAccepted: jest.fn((c: any) => { if (!c?.acceptTerms || !c?.acceptHabeasData) throw new Error('CONSENT_REQUIRED'); }),
      record: jest.fn(async () => undefined),
    };
    const service = new SelfRegistrationService(
      userRepository as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
      dataSource as any, {} as any, {} as any, {} as any, consentsService as any,
    );
    const send = jest.spyOn(service as any, 'sendBaseAppVerificationEmail').mockResolvedValue(undefined);
    return { service, userRepository, dataSource, consentsService, send };
  }

  it('Kotiza: manda un enlace nuevo (código nuevo, 24 h), registra los términos y no da acceso todavía', async () => {
    const user = unverifiedUser();
    const { service, userRepository, dataSource, consentsService, send } = setup(user);
    const antes = Date.now();

    const r = await cuerpo400(service.activateKotizaForExistingUser({ email: 'ana@x.co', password: PASSWORD, ...consents }));

    expect(r).toEqual({
      code: 'VERIFICATION_RESENT',
      message: 'Tu correo aún no está verificado. Te enviamos un enlace nuevo: ábrelo y vuelve a ingresar.',
    });
    expect(user.verificationCode).toMatch(/^\d{6}$/);
    expect(user.verificationCode).not.toBe('111111');
    const vence = user.verificationExpires.getTime() - antes;
    expect(vence).toBeGreaterThan(23.9 * 3600_000);
    expect(vence).toBeLessThanOrEqual(24 * 3600_000 + 5_000);
    expect(userRepository.save).toHaveBeenCalledWith(user);
    expect(send).toHaveBeenCalledWith('Kotiza', 'ana@x.co', 'Ana', user.verificationCode);
    expect(consentsService.record).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', application: 'Kotiza', source: 'KOTIZA_ACTIVATE' }));
    // El contrato de uso y el rol los crea la verificación, no la activación
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('Magenta: el mismo reenvío, con trato de usted', async () => {
    const { service, send } = setup(unverifiedUser({ basicData: null }));
    const r = await cuerpo400(service.activateMagentaForExistingUser({ email: 'ana@x.co', password: PASSWORD, ...consents }));
    expect(r.code).toBe('VERIFICATION_RESENT');
    expect(r.message).toBe('Su correo aún no está verificado. Le enviamos un enlace nuevo: ábralo y vuelva a ingresar.');
    // Sin datos básicos: el correo sale sin nombre
    expect(send).toHaveBeenCalledWith('Magenta', 'ana@x.co', '', expect.stringMatching(/^\d{6}$/));
  });

  it('contraseña errada → 401 y no manda nada (no revela que la cuenta existe)', async () => {
    const { service, send, userRepository } = setup(unverifiedUser());
    await expect(service.activateKotizaForExistingUser({ email: 'ana@x.co', password: 'otra', ...consents }))
      .rejects.toBeInstanceOf(UnauthorizedException);
    expect(send).not.toHaveBeenCalled();
    expect(userRepository.save).not.toHaveBeenCalled();
  });

  it('cuenta desactivada → 403 y no manda nada', async () => {
    const { service, send } = setup(unverifiedUser({ strStatus: 'INACTIVE' }));
    await expect(service.activateKotizaForExistingUser({ email: 'ana@x.co', password: PASSWORD, ...consents }))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(send).not.toHaveBeenCalled();
  });

  it('acceso suspendido por un administrador → 403 y no manda nada', async () => {
    const { service, send } = setup(unverifiedUser(), [{ status: 'INACTIVE', contractId: null }]);
    await expect(service.activateShotraForExistingUser({ email: 'ana@x.co', password: PASSWORD, ...consents }))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(send).not.toHaveBeenCalled();
  });
});
