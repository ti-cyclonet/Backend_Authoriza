export {};
// auth.constants exige JWT_SECRET al importar: se define antes de cargar el controlador
process.env.JWT_SECRET = process.env.JWT_SECRET || 'secreto-solo-para-esta-prueba';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { AuthController } = require('./auth.controller');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { SelfRegistrationService } = require('./self-registration.service');

/**
 * Código del socio comercial en el cambio de plan de la landing: el
 * controlador lo pasa al servicio y el servicio lo registra en el contrato
 * nuevo. Si el registro del código falla, el cambio de plan sigue.
 */
describe('Código de socio comercial en /auth/upgrade-plan', () => {
  it('el controlador pasa el código al servicio', async () => {
    let recibido: any;
    const selfRegistration = { upgradePlan: jest.fn(async (...args: any[]) => { recibido = args[7]; return { success: true }; }) };
    const controller = new AuthController({} as any, selfRegistration as any, {} as any, {} as any);
    await controller.upgradePlan({ email: 'a@b.co', password: 'x', packageId: 'p', partnerCode: 'SC-0001' } as any, { headers: {}, ip: '1.1.1.1', socket: {} } as any);
    expect(recibido).toBe('SC-0001');
  });

  function servicio(capture: jest.Mock) {
    const service = Object.create(SelfRegistrationService.prototype);
    service.logger = { warn: jest.fn(), log: jest.fn() };
    service.userRepository = { findOne: jest.fn(async () => ({ id: 'u1', strPassword: 'hash' })) };
    service.contractRepository = { findOne: jest.fn(async () => ({ id: 'c-nuevo' })) };
    service.upgradePlanForUser = jest.fn(async () => ({ success: true, contractCode: 'CT-0200' }));
    service.businessPartners = { captureReferral: capture };
    return service;
  }

  it('registra el código en el contrato nuevo del cambio de plan', async () => {
    jest.spyOn(require('bcrypt'), 'compare').mockResolvedValue(true as never);
    const capture = jest.fn(async () => ({ applied: true, partnerName: 'Distribuidora Caribe' }));
    const s = servicio(capture);
    const r = await s.upgradePlan('a@b.co', 'x', 'p', {}, {}, 'monthly', 0, 'SC-0001');
    expect(capture).toHaveBeenCalledWith('SC-0001', 'c-nuevo', 'CAMBIO_PLAN');
    expect(r.partner).toEqual({ applied: true, partnerName: 'Distribuidora Caribe' });
  });

  it('si el registro del código falla, el cambio de plan sigue', async () => {
    jest.spyOn(require('bcrypt'), 'compare').mockResolvedValue(true as never);
    const s = servicio(jest.fn(async () => { throw new Error('base caída'); }));
    const r = await s.upgradePlan('a@b.co', 'x', 'p', {}, {}, 'monthly', 0, 'SC-0001');
    expect(r.success).toBe(true);
    expect(r.partner).toEqual({ applied: false, reason: 'No se pudo registrar el código del socio.' });
  });

  it('sin código no toca los socios', async () => {
    jest.spyOn(require('bcrypt'), 'compare').mockResolvedValue(true as never);
    const capture = jest.fn();
    const s = servicio(capture);
    await s.upgradePlan('a@b.co', 'x', 'p', {}, {}, 'monthly', 0);
    expect(capture).not.toHaveBeenCalled();
  });
});
