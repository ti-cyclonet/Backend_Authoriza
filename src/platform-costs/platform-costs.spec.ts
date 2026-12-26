import { completeAllocation, PlatformCostsService } from './platform-costs.service';

const total = (a: Record<string, number>) => Object.values(a).reduce((x, y) => x + y, 0);

describe('completeAllocation', () => {
  it('con el reparto por defecto anterior, las apps nuevas entran por partes iguales y suma 100', () => {
    const a = completeAllocation({ Authoriza: 20, Inout: 20, FactoNet: 20, Shotra: 20, Kiri: 20 });
    expect(a.Magenta).toBe(14);
    expect(a.Kotiza).toBe(14);
    expect(total(a)).toBe(100);
  });

  it('un reparto personalizado se respeta: las apps nuevas quedan en 0', () => {
    const a = completeAllocation({ Authoriza: 10, Inout: 60, FactoNet: 10, Shotra: 10, Kiri: 10 });
    expect(a).toMatchObject({ Inout: 60, Magenta: 0, Kotiza: 0 });
  });
});

describe('dashboard', () => {
  const today = new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);
  const row = (application: string, platform: string, metric: string, quantity: number) => ({ day: today, application, tenantKey: '-', platform, metric, quantity });

  function build(rates: any[], trm: any) {
    const usage = [
      row('Kiri', 'GEMINI', 'calls', 3), row('Kiri', 'GEMINI', 'input_tokens', 2_000_000), row('Kiri', 'GEMINI', 'output_tokens', 1_000_000),
      row('Kiri', 'BELVO', 'api_calls', 9), row('Magenta', 'CLOUDINARY', 'uploads', 4), row('OtraApp', 'SES', 'emails', 5),
    ];
    const settings = { usdToCop: 4000, rates, budgets: { BELVO: 5 }, awsAllocation: { Authoriza: 20, Inout: 20, FactoNet: 20, Shotra: 20, Kiri: 20 }, cloudinaryMonthlyUsd: 0, cloudinaryUsdPerCredit: 0 };
    const query = jest.fn(async (sql: string) =>
      sql.includes("status = 'Paid'")
        ? [{ app: 'Inout', userId: 'u1', total: '50000' }, { app: 'Inout', userId: 'u2', total: '30000' }]
        : []);
    return new PlatformCostsService(
      { find: jest.fn().mockResolvedValue(usage) } as any,
      { find: jest.fn().mockResolvedValue([]) } as any,
      { findOne: jest.fn(async ({ where }: any) => (where.platform === 'TRM' ? trm : null)) } as any,
      { findOne: jest.fn().mockResolvedValue(settings) } as any,
      { query } as any,
    );
  }

  const gemini = [
    { platform: 'BELVO', metric: 'api_calls', label: 'Belvo', usdPerUnit: 1 },
    { platform: 'GEMINI', metric: 'input_mtok', label: '', usdPerUnit: 0.5 },
    { platform: 'GEMINI', metric: 'output_mtok', label: '', usdPerUnit: 2 },
  ];
  const trm = { data: { value: 3472.7, date: today, until: today } };

  it('ya no muestra Belvo y mide Gemini por millón de tokens', async () => {
    const d = await build(gemini, trm).dashboard();
    expect(d.platforms.map((p) => p.platform)).toEqual(['AWS', 'CLOUDINARY', 'GEMINI']);
    expect(d.platforms[2]).toMatchObject({ costUsd: 3, withoutRate: false });
    expect(d.byApplication.find((a) => a.application === 'Kiri')).toMatchObject({ aiUsd: 3, aiCalls: 3 });
    expect(d.usage).toMatchObject({ aiCalls: 3, aiTokens: 3_000_000, emails: 5 });
  });

  it('incluye Magenta y Kotiza', async () => {
    const d = await build([], trm).dashboard();
    expect(d.byApplication.map((a) => a.application)).toEqual(expect.arrayContaining(['Magenta', 'Kotiza']));
    expect(d.platforms[2]).toMatchObject({ costUsd: 0, withoutRate: true });
  });

  it('usa la TRM oficial y suma lo cobrado por app', async () => {
    const d = await build([], trm).dashboard();
    expect(d.exchange).toMatchObject({ value: 3472.7, source: 'TRM' });
    expect(d.totals.collectedCop).toBe(80000);
    expect(d.byApplication.find((a) => a.application === 'Inout')?.collectedCop).toBe(80000);
  });

  it('por cliente: consumo, costo, saldo por cobrar y clientes que solo tienen facturas', async () => {
    const service = build([{ platform: 'SES', metric: 'emails', label: '', usdPerUnit: 0.0001 }], trm);
    const mine = (application: string, platform: string, metric: string, quantity: number) => ({ ...row(application, platform, metric, quantity), tenantKey: 'u1' });
    const days = today.slice(0, 7);
    (service as any).usageRepo.find = jest.fn(async ({ where }: any) => (where.day.value[0].startsWith(days)
      ? [mine('Inout', 'SES', 'emails', 10), mine('Magenta', 'CLOUDINARY', 'uploads', 2), mine('Magenta', 'CLOUDINARY', 'upload_bytes', 2048), row('Inout', 'SES', 'emails', 10)]
      : [mine('Inout', 'SES', 'emails', 4)]));
    (service as any).dataSource.query = jest.fn(async (sql: string) =>
      sql.includes('NOT IN') ? [{ userId: 'u2', total: '68548', count: '1' }] : sql.includes('strUserName') ? [{ id: 'u1', name: 'Cliente uno' }] : []);
    const [a, b] = (await service.dashboard()).topTenants;
    expect(a).toMatchObject({ tenantId: 'u1', name: 'Cliente uno', applications: ['Inout', 'Magenta'], costUsd: 0.001, previousUsd: 0.0004, sesUsd: 0.001, emails: 10, uploads: 2, uploadBytes: 2048, pendingCop: 0 });
    expect(b).toMatchObject({ tenantId: 'u2', costUsd: 0, emails: 0, pendingCop: 68548, pendingInvoices: 1 });
  });

  it('sin TRM usa la tasa manual', async () => {
    const service = build([], null);
    jest.spyOn(service, 'sync').mockResolvedValue({ TRM: 'error' });
    expect((await service.dashboard()).exchange).toMatchObject({ value: 4000, source: 'manual' });
  });
});
