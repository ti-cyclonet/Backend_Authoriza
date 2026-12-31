import { ContractRow, clientsAtRisk, conversionStats, isTrialPlan, revenueMovement, usageOf } from './ecosystem-indicators';
import { ECOSYSTEM_APPS, baseUrl, checkApp, lastDeploy } from './ecosystem-apps';
import { EcosystemService } from './ecosystem.service';
import { recordPlanChange } from './plan-changes';

const now = new Date('2026-12-31T15:00:00Z');
const today = '2026-12-31';
const row = (x: Partial<ContractRow>): ContractRow => ({
  id: 'c', code: 'DC1', userId: 'u1', email: 'uno@correo.co', client: 'Uno', status: 'ACTIVE', value: 0,
  startDate: '2026-01-01', endDate: '2027-01-01', createdAt: '2026-01-01T12:00:00Z', clientSignedAt: null,
  packageName: 'INOUT FREE', price: 0, isBillable: false, application: 'Inout', ...x,
});
const paid = (x: Partial<ContractRow>) => row({ packageName: 'INOUT PRO', price: 100000, isBillable: true, value: 1200000, ...x });

describe('De gratis a pago', () => {
  it('reconoce los planes gratis y deja fuera comisiones y DEV', () => {
    expect(['INOUT FREE', 'KIRI FREE', 'KOTIZA BASE'].every(isTrialPlan)).toBe(true);
    expect(['SHOTRA COMISIONES', 'KIRI DEV', 'CYCLON PLUS', 'INOUT PRO'].some(isTrialPlan)).toBe(false);
  });

  it('cuenta una vez por persona y app, y separa los que vencieron sin comprar', () => {
    const r = conversionStats([
      row({ id: 'f1', status: 'CANCELLED' }), paid({ id: 'p1', createdAt: '2026-12-20T00:00:00Z' }),
      row({ id: 'f2', userId: 'u2', endDate: '2026-11-01' }),
      row({ id: 'f3', userId: 'u3' }),
      row({ id: 'f4', userId: 'u4', packageName: 'KIRI FREE', application: 'Kiri', endDate: null }),
      row({ id: 's1', userId: 'u5', packageName: 'SHOTRA COMISIONES', application: 'Shotra' }),
    ], [], today, now);
    expect(r).toMatchObject({ started: 4, converted: 1, rate: 25, converted30: 1, expired: 1 });
    expect(r.byApp[0]).toEqual({ application: 'Inout', started: 3, converted: 1, expired: 1, rate: 33 });
  });

  it('un plan pago sin firmar no es una venta', () => {
    const r = conversionStats([row({}), paid({ id: 'p', status: 'PENDING', createdAt: '2026-12-20T00:00:00Z' })], [], today, now);
    expect(r.converted).toBe(0);
  });

  it('quien ya pagaba y bajó al gratis no cuenta como conversión', () => {
    const r = conversionStats([paid({ id: 'p', status: 'CANCELLED', clientSignedAt: '2025-01-01', createdAt: '2025-01-01T00:00:00Z' }), row({})], [], today, now);
    expect(r).toMatchObject({ started: 1, converted: 0 });
  });

  it('cuenta el contrato que cambió de plan sin crear otro', () => {
    const change = { userId: 'u1', application: 'Inout', fromPackage: 'INOUT FREE', toPackage: 'INOUT PRO', contractId: 'p', createdAt: '2026-12-15T00:00:00Z' };
    expect(conversionStats([paid({ id: 'p' })], [change], today, now)).toMatchObject({ started: 1, converted: 1, converted30: 1, rate: 100 });
  });

  it('sin planes gratis no inventa un porcentaje', () => {
    expect(conversionStats([paid({})], [], today, now).rate).toBeNull();
  });
});

describe('Movimiento del ingreso mensual', () => {
  const r = (userId: string, monthlyValue: number, application = 'Inout') => ({ userId, client: userId, application, monthlyValue });
  it('separa nuevo, crecimiento, reducción y pérdida', () => {
    const m = revenueMovement([r('a', 100), r('b', 100), r('c', 100), r('d', 50)], [r('a', 100), r('b', 150), r('c', 40), r('e', 30)]);
    expect(m).toMatchObject({ new: 30, expanded: 50, reduced: 60, lost: 50, net: -30 });
    expect(m.changes).toHaveLength(4);
  });
  it('los contratos gratis no son un cliente perdido', () => {
    expect(revenueMovement([r('a', 0)], []).changes).toEqual([]);
  });
});

describe('Clientes en riesgo', () => {
  const act = (rows: any[], app = 'inout') => new Map([[app, rows]]);
  it('paga y lleva 14 días o más sin usar la app', () => {
    const list = clientsAtRisk([
      paid({ id: 'activo' }), paid({ id: 'quieto', userId: 'u2' }), paid({ id: 'nunca', userId: 'u3' }),
      paid({ id: 'nuevo', userId: 'u4', startDate: '2026-12-28' }), row({ id: 'gratis', userId: 'u5' }),
      paid({ id: 'propio', userId: 'u6', packageName: 'INOUT ON-PREMISE' }),
    ], act([
      { userId: 'u1', lastAt: '2026-12-30T00:00:00Z' }, { userId: 'u2', lastAt: '2026-12-01T15:00:00Z' },
    ]), now);
    expect(list.map((x) => [x.contractId, x.days])).toEqual([['nunca', null], ['quieto', 30]]);
  });
  it('Kiri se cruza por correo, sin distinguir mayúsculas', () => {
    const c = paid({ application: 'Kiri', packageName: 'KIRI PLUS', email: 'Uno@Correo.co' });
    expect(clientsAtRisk([c], act([{ email: 'uno@correo.co', lastAt: '2026-12-30T00:00:00Z' }], 'kiri'), now)).toEqual([]);
  });
  it('si la app no respondió no hay alarma', () => {
    expect(clientsAtRisk([paid({})], new Map(), now)).toEqual([]);
  });
  it('uso en 7 y 30 días', () => {
    const at = (lastAt: string) => ({ lastAt, events7: 0, events30: 0 });
    expect(usageOf([at('2026-12-30T00:00:00Z'), at('2026-12-10T00:00:00Z'), at('2026-01-01T00:00:00Z')], now)).toEqual({ active7: 1, active30: 2, ever: 3 });
  });
});

describe('Salud de las apps', () => {
  const inout = ECOSYSTEM_APPS.find((a) => a.name === 'Inout')!;
  const factonet = ECOSYSTEM_APPS.find((a) => a.name === 'FactoNet')!;
  const reply = (status: number, body: any = {}) => jest.fn().mockResolvedValue({ status, ok: status < 300, json: async () => body }) as any;

  it('dirección: variable, contenedor en producción o local', () => {
    expect(baseUrl(inout, { INOUT_API_URL: 'http://x:3001/api/' } as any)).toBe('http://x:3001');
    expect(baseUrl(inout, { NODE_ENV: 'production' } as any)).toBe('http://cyclonet-inout-api:3001');
    expect(baseUrl(inout, {} as any)).toBe('http://localhost:3001');
  });
  it('con datos, sin clave, versión anterior, error y caída', async () => {
    expect(await checkApp(inout, reply(200, { activity: [{ userId: 'a', lastAt: 'x' }], metrics: { soldMonth: 5 } }))).toMatchObject({ up: true, detail: null, metrics: { soldMonth: 5 } });
    expect(await checkApp(inout, reply(401))).toMatchObject({ up: true, activity: null, detail: expect.stringContaining('clave') });
    expect(await checkApp(inout, reply(404))).toMatchObject({ up: true, activity: null });
    expect(await checkApp(inout, reply(502))).toMatchObject({ up: false });
    expect(await checkApp(inout, jest.fn().mockRejectedValue(new Error('ECONNREFUSED')) as any)).toMatchObject({ up: false, detail: 'No responde' });
  });
  it('FactoNet: basta con que conteste, y no recibe la clave interna', async () => {
    const f = reply(404);
    expect(await checkApp(factonet, f)).toMatchObject({ up: true, detail: null });
    expect(f.mock.calls[0][1].headers).toEqual({});
  });
  it('último despliegue', async () => {
    const run = (x: any) => reply(200, { workflow_runs: [{ html_url: 'u', updated_at: 't', ...x }] });
    expect(await lastDeploy(inout, run({ status: 'completed', conclusion: 'cancelled' }))).toEqual({ result: 'cancelled', at: 't', url: 'u' });
    expect((await lastDeploy(inout, run({ status: 'queued', conclusion: null })))!.result).toBe('running');
    expect(await lastDeploy(inout, reply(403))).toBeNull();
  });
});

describe('Historial', () => {
  it('la foto reemplaza la del mes (hora de Colombia) y guarda solo los activos', async () => {
    const repo = { delete: jest.fn(), insert: jest.fn() };
    const manager = {
      query: jest.fn().mockResolvedValue([paid({ id: 'a' }), paid({ id: 'b', status: 'CANCELLED' })]),
      transaction: (fn: any) => fn({ getRepository: () => repo }),
    };
    await new EcosystemService({ manager } as any, {} as any).takeSnapshot(new Date('2027-01-01T03:00:00Z'));
    expect(repo.delete).toHaveBeenCalledWith({ month: '2026-12' });
    expect(repo.insert.mock.calls[0][0]).toEqual([expect.objectContaining({ contractId: 'a', month: '2026-12', monthlyValue: 100000 })]);
  });
  it('guarda el cambio de plan y nunca lo detiene', async () => {
    const insert = jest.fn().mockRejectedValue(new Error('sin tabla'));
    const manager = { getRepository: () => ({ insert }) } as any;
    await expect(recordPlanChange(manager, 'c', 'u', { id: '1', name: 'INOUT FREE' }, { id: '2', name: 'INOUT PRO' })).resolves.toBeUndefined();
    expect(insert).toHaveBeenCalledTimes(1);
    await recordPlanChange(manager, 'c', 'u', { id: '1', name: 'INOUT FREE' }, { id: '1', name: 'INOUT FREE' });
    expect(insert).toHaveBeenCalledTimes(1);
  });
});
