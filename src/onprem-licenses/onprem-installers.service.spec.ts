import { generateKeyPairSync } from 'crypto';
import { verifyLicense } from './license-format';
import { OnpremLicensesService } from './onprem-licenses.service';
import {
  InstallerCatalog,
  OnpremInstallersService,
  S3InstallerStore,
  installerUrlSeconds,
} from './onprem-installers.service';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const PUB = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const PRIV = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

const future = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);

const CODE = '7K2M-QX9D-4HVA-R8TN';

function contract(over: any = {}) {
  return {
    id: '11111111-1111-4111-8111-111111111111', code: 'CT-0001', status: 'ACTIVE', businessSector: 'restaurant',
    endDate: null,
    user: { id: 'u1', strUserName: 'a@b.co', basicData: { legalEntityData: { businessName: 'Panadería Sol SAS' } } },
    package: {
      name: 'INOUT PRO', targetApplication: 'Inout',
      usageLimitVariables: [{ variableName: 'nProductos', displayName: 'Productos', maxValue: 500, limitType: 'quantity', targetApplication: 'Inout' }],
    },
    ...over,
  };
}

const catalog: InstallerCatalog = {
  ultima: '1.1.0',
  versiones: [
    { version: '1.1.0', fecha: '2026-12-01T00:00:00Z', notas: 'Nueva', archivo: 'inout/1.1.0/inout-onprem-1.1.0.tar.gz', firmaArchivo: 'inout/1.1.0/inout-onprem-1.1.0.tar.gz.firma', sha256: 'a'.repeat(64), firma: 'f1', bytes: 10 },
    { version: '1.0.0', fecha: '2026-11-01T00:00:00Z', archivo: 'inout/1.0.0/inout-onprem-1.0.0.tar.gz', sha256: 'b'.repeat(64), firma: 'f0', bytes: 9 },
  ],
};

function build(c: any, opts: { arrears?: number; overdue?: number; paidPeriodEnd?: string } = {}) {
  const saved: any[] = [];
  const contracts = { findOne: async () => c } as any;
  const invoices = {
    count: async ({ where }: any) => (typeof where.status === 'string' ? opts.overdue || 0 : opts.arrears || 0),
    find: async () => (opts.paidPeriodEnd ? [{ periodEnd: opts.paidPeriodEnd }] : []),
  } as any;
  const downloads = {
    create: (x: any) => x,
    save: async (x: any) => { saved.push(x); return x; },
    find: async () => saved,
  } as any;
  const signed: any[] = [];
  const store = {
    catalog: async () => catalog,
    signedUrl: async (key: string, seconds: number, name: string) => { signed.push({ key, seconds, name }); return `https://s3.example/${key}?exp=${seconds}`; },
  };
  const licenses = new OnpremLicensesService({ findOne: async () => c, update: async (_id: string, p: any) => Object.assign(c, p) } as any);
  const svc = new OnpremInstallersService(contracts, invoices, downloads, licenses, store);
  return { svc, saved, signed };
}

describe('OnpremInstallersService', () => {
  const OLD = { ...process.env };
  beforeEach(() => { process.env.ONPREM_LICENSE_PRIVATE_KEY = PRIV; delete process.env.ONPREM_INSTALLERS_URL_HOURS; });
  afterAll(() => { process.env = OLD; });

  it('entrega enlace firmado de la última versión + licencia, y lo registra', async () => {
    const { svc, saved, signed } = build(contract());
    const r = await svc.deliver(contract().id, { validUntil: future, installationCode: CODE }, { email: 'admin@cyclonet.co', userId: 'u9', ip: '1.2.3.4' });

    expect(r.version).toBe('1.1.0');
    expect(r.url).toContain('inout/1.1.0/inout-onprem-1.1.0.tar.gz');
    expect(r.signatureUrl).toContain('.firma');
    expect(signed[0]).toEqual({ key: catalog.versiones[0].archivo, seconds: 24 * 3600, name: 'inout-onprem-1.1.0.tar.gz' });
    expect(verifyLicense(r.license!.content, PUB).contractCode).toBe('CT-0001');

    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      contractCode: 'CT-0001', version: '1.1.0', sha256: 'a'.repeat(64),
      requestedBy: 'admin@cyclonet.co', requestedByUserId: 'u9', ip: '1.2.3.4',
    });
    expect(saved[0].installationCode).toBe('7K2MQX9D4HVAR8TN');
    expect(r.license!.installationCode).toBe(CODE);
    expect(saved[0].licenseId).toBe(verifyLicense(r.license!.content, PUB).licenseId);
  });

  it('permite elegir una versión anterior y rechaza una que no está publicada', async () => {
    const { svc } = build(contract());
    expect((await svc.deliver(contract().id, { validUntil: future, installationCode: CODE, version: '1.0.0' })).signatureUrl).toBeNull();
    await expect(svc.deliver(contract().id, { validUntil: future, installationCode: CODE, version: '9.9.9' })).rejects.toThrow('no está publicada');
  });

  it('no entrega a contratos en mora, con facturas vencidas, no activos o de otra app', async () => {
    const cases: [any, any, string][] = [
      [contract(), { arrears: 1 }, 'mora'],
      [contract(), { overdue: 2 }, 'vencida'],
      [contract({ status: 'CANCELLED' }), {}, 'CANCELLED'],
      [contract({ status: 'SUSPENDED' }), {}, 'SUSPENDED'],
      [contract({ package: { name: 'K', targetApplication: 'Kiri' } }), {}, 'no es de InOut'],
    ];
    for (const [c, o, msg] of cases) {
      const { svc, saved, signed } = build(c, o);
      await expect(svc.deliver(c.id, { validUntil: future, installationCode: CODE })).rejects.toThrow(msg);
      expect(saved).toHaveLength(0);
      expect(signed).toHaveLength(0);
      const st = await svc.status(c.id);
      expect(st.available).toBe(false);
      expect(st.reason).toContain(msg);
    }
  });

  it('no da enlace si la licencia no se puede emitir (fecha inválida)', async () => {
    const { svc, saved, signed } = build(contract());
    await expect(svc.deliver(contract().id, { validUntil: '2020-01-01', installationCode: CODE })).rejects.toThrow('vigencia');
    expect(saved).toHaveLength(0);
    expect(signed).toHaveLength(0);
  });

  it('entrega solo el instalador cuando aún no hay código, y lo registra sin licencia', async () => {
    const { svc, saved } = build(contract());
    const r = await svc.deliver(contract().id, {});
    expect(r.url).toContain('inout-onprem-1.1.0');
    expect(r.license).toBeNull();
    expect(saved[0]).toMatchObject({ licenseId: null, licenseValidUntil: null, installationCode: null });
  });

  it('con vigencia pero sin código no entrega nada', async () => {
    const { svc, saved, signed } = build(contract());
    await expect(svc.deliver(contract().id, { validUntil: future })).rejects.toThrow('Falta el código');
    await expect(svc.deliver(contract().id, { installationCode: CODE })).rejects.toThrow('hasta cuándo');
    expect(saved).toHaveLength(0);
    expect(signed).toHaveLength(0);
  });

  it('el estado muestra el servidor autorizado', async () => {
    expect((await build(contract()).svc.status(contract().id)).installationCode).toBeNull();
    const c = contract({ onpremInstallationCode: '7K2MQX9D4HVAR8TN' });
    expect((await build(c).svc.status(c.id)).installationCode).toBe(CODE);
  });

  it('estado: versiones, vigencia sugerida por el último periodo pagado', async () => {
    const { svc } = build(contract(), { paidPeriodEnd: future });
    const st = await svc.status(contract().id);
    expect(st.available).toBe(true);
    expect(st.latest).toBe('1.1.0');
    expect(st.versions.map((v) => v.version)).toEqual(['1.1.0', '1.0.0']);
    expect(st.suggestedValidUntil).toBe(future);
  });

  it('el enlace dura entre 24 y 48 horas', () => {
    expect(installerUrlSeconds({})).toBe(24 * 3600);
    expect(installerUrlSeconds({ ONPREM_INSTALLERS_URL_HOURS: '36' })).toBe(36 * 3600);
    expect(installerUrlSeconds({ ONPREM_INSTALLERS_URL_HOURS: '200' })).toBe(48 * 3600);
    expect(installerUrlSeconds({ ONPREM_INSTALLERS_URL_HOURS: '1' })).toBe(24 * 3600);
  });

  it('S3: firma un enlace GET del bucket privado sin llamar a AWS', async () => {
    Object.assign(process.env, {
      ONPREM_INSTALLERS_BUCKET: 'cyclonet-instaladores',
      ONPREM_INSTALLERS_REGION: 'us-east-1',
      ONPREM_INSTALLERS_AWS_ACCESS_KEY_ID: 'AKIAEXAMPLE',
      ONPREM_INSTALLERS_AWS_SECRET_ACCESS_KEY: 'secret',
    });
    const url = await new S3InstallerStore().signedUrl('inout/1.1.0/inout-onprem-1.1.0.tar.gz', 86400, 'inout-onprem-1.1.0.tar.gz');
    expect(url).toContain('cyclonet-instaladores');
    expect(url).toContain('inout/1.1.0/inout-onprem-1.1.0.tar.gz');
    expect(url).toContain('X-Amz-Expires=86400');
    expect(decodeURIComponent(url)).toContain('attachment; filename="inout-onprem-1.1.0.tar.gz"');
  });
});
