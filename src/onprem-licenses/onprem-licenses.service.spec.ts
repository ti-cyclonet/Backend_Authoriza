import { generateKeyPairSync } from 'crypto';
import { verifyLicense } from './license-format';
import { OnpremLicensesService } from './onprem-licenses.service';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const PUB = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const PRIV = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

function contract(over: any = {}) {
  return {
    id: 'c1', code: 'CT-0001', status: 'ACTIVE', businessSector: 'restaurant',
    user: { id: 'u1', strUserName: 'a@b.co', basicData: { legalEntityData: { businessName: 'Panadería Sol SAS' } } },
    package: {
      name: 'INOUT EN SITIO', targetApplication: 'Inout',
      usageLimitVariables: [
        { variableName: 'fLotes', displayName: 'Lotes', maxValue: 1, limitType: 'feature', targetApplication: 'Inout' },
        { variableName: 'nProductos', displayName: 'Productos', maxValue: 500, limitType: 'quantity', targetApplication: 'Inout' },
        { variableName: 'nDiasUso', displayName: 'Días', maxValue: 30, limitType: 'quantity', targetApplication: 'Inout' },
      ],
    },
    ...over,
  };
}

describe('OnpremLicensesService', () => {
  const OLD = process.env.ONPREM_LICENSE_PRIVATE_KEY;
  afterAll(() => { process.env.ONPREM_LICENSE_PRIVATE_KEY = OLD; });
  const CODE = '7K2M-QX9D-4HVA-R8TN';
  const OTHER = 'AAAA-BBBB-CCCC-DDDD';
  const svc = (c: any) =>
    new OnpremLicensesService({ findOne: async () => c, update: async (_id: string, p: any) => Object.assign(c, p) } as any);
  const future = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);

  it('emite una licencia firmada con el plan del contrato', async () => {
    process.env.ONPREM_LICENSE_PRIVATE_KEY = PRIV.replace(/\n/g, '\\n'); // como viene en .env
    const r = await svc(contract()).issue({ contractId: 'c1', validUntil: future, installationCode: CODE });
    const lic = verifyLicense(r.content, PUB);
    expect(lic.contractCode).toBe('CT-0001');
    expect(lic.tenantId).toBe('u1');
    expect(lic.customerName).toBe('Panadería Sol SAS');
    expect(lic.businessSector).toBe('restaurant');
    expect(lic.limits.map((l) => l.variableName)).toEqual(['fLotes', 'nProductos']);
    expect(lic.validUntil.startsWith(future) || lic.validUntil > `${future}T`).toBe(true);
    expect(r.fileName).toBe(`inout-panaderia-sol-sas-${future}.lic`);
  });

  it('rechaza contratos no activos, de otra app o sin clave', async () => {
    process.env.ONPREM_LICENSE_PRIVATE_KEY = PRIV;
    await expect(svc(contract({ status: 'SUSPENDED' })).issue({ contractId: 'c1', validUntil: future, installationCode: CODE })).rejects.toThrow('SUSPENDED');
    await expect(svc(contract({ package: { name: 'X', targetApplication: 'Kiri' } })).issue({ contractId: 'c1', validUntil: future, installationCode: CODE })).rejects.toThrow('no es de InOut');
    await expect(svc(contract()).issue({ contractId: 'c1', validUntil: '2020-01-01', installationCode: CODE })).rejects.toThrow('vigencia');
    process.env.ONPREM_LICENSE_PRIVATE_KEY = '';
    await expect(svc(contract()).issue({ contractId: 'c1', validUntil: future, installationCode: CODE })).rejects.toThrow('ONPREM_LICENSE_PRIVATE_KEY');
  });

  it('amarra la licencia al código y lo recuerda para la renovación', async () => {
    process.env.ONPREM_LICENSE_PRIVATE_KEY = PRIV;
    const c: any = contract();
    const first = await svc(c).issue({ contractId: 'c1', validUntil: future, installationCode: '7k2m qx9d 4hva r8tn' });
    expect(verifyLicense(first.content, PUB).installationCode).toBe(CODE);
    expect(c.onpremInstallationCode).toBe('7K2MQX9D4HVAR8TN');
    const renewal = await svc(c).issue({ contractId: 'c1', validUntil: future });
    expect(verifyLicense(renewal.content, PUB).installationCode).toBe(CODE);
  });

  it('no emite sin código, ni con un código inválido', async () => {
    process.env.ONPREM_LICENSE_PRIVATE_KEY = PRIV;
    const c: any = contract();
    await expect(svc(c).issue({ contractId: 'c1', validUntil: future })).rejects.toThrow('Falta el código');
    await expect(svc(c).issue({ contractId: 'c1', validUntil: future, installationCode: '7K2M' })).rejects.toThrow('no es válido');
    expect(c.onpremInstallationCode).toBeUndefined();
  });

  it('cambiar de servidor exige confirmarlo', async () => {
    process.env.ONPREM_LICENSE_PRIVATE_KEY = PRIV;
    const c: any = contract({ onpremInstallationCode: '7K2MQX9D4HVAR8TN' });
    await expect(svc(c).issue({ contractId: 'c1', validUntil: future, installationCode: OTHER })).rejects.toMatchObject({ status: 409 });
    expect(c.onpremInstallationCode).toBe('7K2MQX9D4HVAR8TN');
    const r = await svc(c).issue({ contractId: 'c1', validUntil: future, installationCode: OTHER, changeInstallation: true });
    expect(r.license.installationCode).toBe(OTHER);
    expect(c.onpremInstallationCode).toBe('AAAABBBBCCCCDDDD');
  });
});
