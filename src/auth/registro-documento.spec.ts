import { SelfRegistrationService } from './self-registration.service';

/**
 * El documento es único (UQ_basic_data_document). Un registro sin documento
 * debe guardar null y no '': con '' el segundo registro chocaba.
 */
describe('SelfRegistrationService · documento al registrarse en una app base', () => {
  const datos = {
    email: 'ana@x.co', password: 'clave-larga-1', firstName: 'Ana', firstSurname: 'Ruiz', phone: '3001234567', birthdate: '1990-05-10',
    acceptTerms: true, acceptHabeasData: true, termsVersion: 't1', habeasDataVersion: 'h1',
  };

  async function registrar(extra: Record<string, string>) {
    const creados: any[] = [];
    const manager = {
      create: jest.fn((_: unknown, d: any) => { creados.push(d); return { id: `id${creados.length}`, ...d }; }),
      save: jest.fn(async (...a: any[]) => a[a.length - 1]),
      query: jest.fn(async () => []),
    };
    const dataSource = { query: jest.fn(async () => []), transaction: jest.fn(async (fn: any) => fn(manager)) };
    const service = new SelfRegistrationService(
      {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
      dataSource as any, {} as any, {} as any, {} as any, { assertAccepted: jest.fn(), record: jest.fn(async () => undefined) } as any,
    );
    Object.assign(service as any, {
      userRepository: { findOne: jest.fn(async () => null) },
      documentTypeRepository: { findOne: jest.fn(async () => ({ id: 'cc' })) },
      basicDataRepository: { findOne: jest.fn(async () => null) },
      entityCodeService: { generateCode: jest.fn(async () => 'U1') },
    });
    jest.spyOn(service as any, 'sendBaseAppVerificationEmail').mockResolvedValue(undefined);
    await service.registerKotizaUser({ ...datos, ...extra } as any);
    return creados;
  }

  it('sin documento guarda null', async () => {
    const basic = (await registrar({})).find((d) => 'documentNumber' in d);
    expect(basic.documentNumber).toBeNull();
  });

  it('guarda el documento y los demás datos personales', async () => {
    const creados = await registrar({ documentType: 'CC', documentNumber: '1144123456', secondName: 'María', secondSurname: 'Gómez', gender: 'F', civilStatus: 'S' });
    expect(creados.find((d) => 'documentNumber' in d)).toMatchObject({ documentTypeId: 'cc', documentNumber: '1144123456' });
    expect(creados.find((d) => 'secondSurname' in d)).toMatchObject({ secondName: 'María', secondSurname: 'Gómez', sex: 'F', maritalStatus: 'S' });
  });
});
