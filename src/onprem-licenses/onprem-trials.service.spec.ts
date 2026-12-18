import { generateKeyPairSync } from 'crypto';
import { verifyLicense } from './license-format';
import { OnpremTrialsService, normalizeDocument, validInstallationCode } from './onprem-trials.service';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const PUB = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const PRIV = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

const CODE = '7K2M-QX9D-4HVA-R8TN';
const CODE2 = 'ZZZZ-1111-2222-3333';

/** Repositorio en memoria con los índices únicos de la tabla. */
function repo() {
  const rows: any[] = [];
  return {
    rows,
    findOne: async ({ where }: any) => rows.find((r) => where.some((w: any) => Object.entries(w).every(([k, v]) => r[k] === v))) || null,
    find: async () => [...rows].reverse(),
    insert: async (row: any) => {
      if (rows.some((r) => r.documentNumber === row.documentNumber || r.installationCode === row.installationCode)) {
        throw Object.assign(new Error('duplicate key'), { code: '23505' });
      }
      rows.push({ ...row, createdAt: new Date() });
    },
  };
}

describe('OnpremTrialsService', () => {
  const OLD = process.env.ONPREM_LICENSE_PRIVATE_KEY;
  beforeEach(() => { process.env.ONPREM_LICENSE_PRIVATE_KEY = PRIV; });
  afterAll(() => { process.env.ONPREM_LICENSE_PRIVATE_KEY = OLD; });

  it('emite 30 días, todas las funciones, sin sector y amarrada a la instalación', async () => {
    const r = repo();
    const svc = new OnpremTrialsService(r as any);
    const out = await svc.issue(
      { documentNumber: '900.123.456-7', customerName: 'Ferretería El Tornillo SAS', installationCode: '7k2m qx9d 4hva r8tn', email: 'jefe@tornillo.co' },
      { email: 'admin@cyclonet.co', userId: 'u1', ip: '1.2.3.4' },
    );
    const lic = verifyLicense(out.content, PUB);
    expect(lic.trial).toBe(true);
    expect(lic.installationCode).toBe(CODE);
    expect(lic.limits).toEqual([]); // nada definido = todo incluido y sin topes
    expect(lic.businessSector).toBe(''); // el sector lo elige el cliente
    const days = (Date.parse(lic.validUntil) - Date.parse(lic.validFrom)) / 86400000;
    expect(days).toBeGreaterThan(30);
    expect(days).toBeLessThanOrEqual(31);
    expect(out.fileName).toMatch(/^inout-prueba-ferreteria-el-tornillo-sas-\d{4}-\d{2}-\d{2}\.lic$/);
    expect(r.rows[0]).toMatchObject({ documentNumber: '900123456', installationCode: '7K2MQX9D4HVAR8TN', issuedBy: 'admin@cyclonet.co', licenseId: lic.licenseId });
  });

  it('no reutilizable: una por documento (con o sin dígito de verificación) y una por instalación', async () => {
    const r = repo();
    const svc = new OnpremTrialsService(r as any);
    await svc.issue({ documentNumber: '900123456-7', customerName: 'A', installationCode: CODE });
    await expect(svc.issue({ documentNumber: '900.123.456', customerName: 'A otra vez', installationCode: CODE2 })).rejects.toThrow('una sola por cliente');
    await expect(svc.issue({ documentNumber: '800000000', customerName: 'B', installationCode: CODE.toLowerCase() })).rejects.toThrow('una sola por instalación');
    expect(r.rows).toHaveLength(1);
  });

  it('si dos llegan a la vez, el índice único deja pasar solo una', async () => {
    const r = repo();
    const svc = new OnpremTrialsService(r as any);
    const results = await Promise.allSettled([
      svc.issue({ documentNumber: '900123456', customerName: 'A', installationCode: CODE }),
      svc.issue({ documentNumber: '900123456', customerName: 'A', installationCode: CODE }),
    ]);
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(r.rows).toHaveLength(1);
  });

  it('valida los datos y exige la clave de firma', async () => {
    const svc = new OnpremTrialsService(repo() as any);
    await expect(svc.issue({ documentNumber: '12', customerName: 'A', installationCode: CODE })).rejects.toThrow('documento');
    await expect(svc.issue({ documentNumber: '900123456', customerName: ' ', installationCode: CODE })).rejects.toThrow('razón social');
    await expect(svc.issue({ documentNumber: '900123456', customerName: 'A', installationCode: 'ABC' })).rejects.toThrow('código de instalación');
    await expect(svc.issue({ documentNumber: '900123456', customerName: 'A', installationCode: 'UUUU-UUUU-UUUU-UUUU' })).rejects.toThrow('código de instalación');
    process.env.ONPREM_LICENSE_PRIVATE_KEY = '';
    await expect(svc.issue({ documentNumber: '900123456', customerName: 'A', installationCode: CODE })).rejects.toThrow('ONPREM_LICENSE_PRIVATE_KEY');
  });

  it('entrega el enlace del instalador a un cliente nuevo y lo registra; no a quien ya usó su prueba', async () => {
    const r = repo();
    const downloads: any[] = [];
    const installers: any = {
      pickPackage: async (v?: string) => ({ version: v || '2026.12.18', fecha: '2026-12-18', archivo: 'inout/x.tar.gz', sha256: 'ab'.repeat(32), firma: 'f', bytes: 10 }),
      links: async (pkg: any) => ({ fileName: `inout-onprem-${pkg.version}.tar.gz`, url: 'https://s3/firmado', signatureUrl: 'https://s3/firma', urlExpiresAt: new Date('2026-12-19T12:00:00Z') }),
    };
    const svc = new OnpremTrialsService(r as any, installers, { insert: async (x: any) => downloads.push(x) } as any);
    const out = await svc.deliverInstaller({ documentNumber: '901.555.666-2', customerName: 'Moda Demo SAS' }, { email: 'admin@cyclonet.co' });
    expect(out).toMatchObject({ version: '2026.12.18', url: 'https://s3/firmado', fileName: 'inout-onprem-2026.12.18.tar.gz' });
    expect(downloads[0]).toMatchObject({ documentNumber: '901555666', version: '2026.12.18', requestedBy: 'admin@cyclonet.co' });

    await svc.issue({ documentNumber: '901555666', customerName: 'Moda Demo SAS', installationCode: CODE });
    await expect(svc.deliverInstaller({ documentNumber: '901555666-2', customerName: 'Moda Demo SAS' })).rejects.toThrow('ya tuvo su licencia de prueba');
    await expect(svc.deliverInstaller({ documentNumber: '12', customerName: 'X' })).rejects.toThrow('documento');
    expect(downloads).toHaveLength(1);
  });

  it('normaliza documento y código', () => {
    expect(normalizeDocument('900.123.456-7')).toBe('900123456');
    expect(normalizeDocument('cc 1.020.304')).toBe('CC1020304');
    expect(validInstallationCode('7k2m-qx9d-4hva-r8tn')).toBe('7K2MQX9D4HVAR8TN');
    expect(validInstallationCode('7K2M-QX9D-4HVA-R8T')).toBeNull();
  });
});
