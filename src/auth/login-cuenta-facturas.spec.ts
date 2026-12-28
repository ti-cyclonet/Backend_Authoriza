export {}; // módulo: evita chocar con las constantes de los otros specs
process.env.JWT_SECRET = process.env.JWT_SECRET || 'secreto-solo-para-esta-prueba';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const bcrypt = require('bcrypt');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { AuthService } = require('./auth.service');

/** Con qué cuenta (tenantId) entra a FactoNet quien además depende de otros negocios. */
describe('AuthService.validateUser · cuenta para pagar facturas', () => {
  const entrar = async (strName: string, contract: any = null) => {
    const sign = jest.fn((_payload: any) => 'token');
    const svc = new AuthService(
      { sign } as any,
      { findRolesByApplicationName: jest.fn(async () => ['adminInvoices', 'adminFactonet']) } as any,
      {
        findEntityByEmail: jest.fn(async () => ({
          id: 'yo', strUserName: 'yo@x.co', strPassword: await bcrypt.hash('Clave123*', 4), strStatus: 'ACTIVE',
          userRoles: [{ status: 'ACTIVE', role: { strName }, contractId: contract ? 'c1' : null, contract }],
          principals: [{ status: 'ACTIVE', principalUserId: 'otro-negocio' }],
        })),
        isUserAuthorizedSigner: jest.fn(async () => false),
      } as any,
      { info: jest.fn() } as any,
    );
    await svc.validateUser({ email: 'yo@x.co', password: 'Clave123*', applicationName: 'FACTONET' });
    return sign.mock.calls[0][0].tenantId;
  };

  it('adminInvoices sin contrato entra con su propia cuenta', async () => {
    expect(await entrar('adminInvoices')).toBe('yo');
  });
  it('adminInvoices de un contrato entra con la cuenta del titular', async () => {
    expect(await entrar('adminInvoices', { user: { id: 'titular' } })).toBe('titular');
  });
  it('otro rol sin contrato conserva la cuenta de su titular', async () => {
    expect(await entrar('adminFactonet')).toBe('otro-negocio');
  });
});
