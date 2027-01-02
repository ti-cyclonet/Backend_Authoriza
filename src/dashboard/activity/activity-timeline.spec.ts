import { ActivitySources, buildTimeline } from './activity-timeline';

const from = new Date('2026-12-03T00:00:00Z');
const src = (extra: Partial<ActivitySources>): ActivitySources => ({ invoices: [], contracts: [], users: [], plans: [], logs: [], einvoicing: [], onprem: [], ...extra });
const inv = (id: number, extra = {}) => ({
  id, code: `DF${id}`, value: '1000', status: 'Issued', who: `Cliente ${id}`, plan: 'PRO', application: 'Inout', concept: null,
  createdAt: '2026-12-26T12:00:00Z', updatedAt: '2026-12-26T12:00:00Z', paidDay: null, paidValue: '1000', ...extra,
});
const contract = (extra = {}) => ({
  id: 'c1', code: 'DC1', userId: 'u1', status: 'ACTIVE', who: 'Ferretería', plan: 'PRO', application: 'Inout',
  createdAt: '2026-12-20T15:00:00Z', clientSignedAt: '2026-12-20T15:02:00Z', adminSignedAt: null, ...extra,
});
const user = (id: string, extra = {}) => ({ id, who: id, status: 'ACTIVE', createdAt: '2026-12-20T14:58:00Z', business: null, storeClient: false, ...extra });
const log = (id: string, action: string, extra = {}) => ({
  id, action, userId: 'u1', contractId: null, who: 'Ana', message: 'User logged in: ana@x.co', application: 'Inout', status: null, code: null, createdAt: '2026-12-31T15:00:00Z', ...extra,
});

describe('línea de tiempo del inicio', () => {
  it('resume la facturación del día y deja sueltas las facturas aisladas', () => {
    const t = buildTimeline(src({ invoices: [inv(1), inv(2), inv(3), inv(4, { createdAt: '2026-12-28T12:00:00Z' })] }), from);
    expect(t.map((e) => [e.id, e.count, e.value])).toEqual([['invoice:4', undefined, 1000], ['invoices:2026-12-26', 3, 3000]]);
  });

  it('un pago registrado otro día conserva su fecha y no inventa la hora', () => {
    const [same, before] = buildTimeline(src({ invoices: [
      inv(1, { status: 'Paid', createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-12-30T02:00:00Z', paidDay: '2026-12-29' }),
      inv(2, { status: 'Paid', createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-12-30T15:00:00Z', paidDay: '2026-12-27' }),
    ] }), from);
    expect(same).toMatchObject({ kind: 'payment', day: '2026-12-29', dateOnly: false });
    expect(before).toMatchObject({ day: '2026-12-27', dateOnly: true });
  });

  it('un pago antiguo que solo se editó hace poco no aparece', () => {
    expect(buildTimeline(src({ invoices: [inv(1, { status: 'Paid', createdAt: '2026-08-01T00:00:00Z', paidDay: '2026-08-05' })] }), from)).toEqual([]);
  });

  it('registro, contrato, firma y activación de corrido son una sola línea', () => {
    const t = buildTimeline(src({
      users: [user('u1')], contracts: [contract()],
      logs: [log('l1', 'CONTRACT_ACTIVATED', { contractId: 'c1', createdAt: '2026-12-20T15:03:00Z' })],
    }), from);
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ kind: 'contract', newClient: true, pending: null });
  });

  it('dice qué firma falta y separa la firma posterior', () => {
    expect(buildTimeline(src({ contracts: [contract({ status: 'PENDING', clientSignedAt: null })] }), from)[0].pending).toBe('client-sign');
    const t = buildTimeline(src({ contracts: [contract({ status: 'PENDING', clientSignedAt: '2026-12-22T15:00:00Z' })] }), from);
    expect(t.map((e) => [e.kind, e.pending])).toEqual([['signed', 'admin-sign'], ['contract', 'admin-sign']]);
  });

  it('agrupa los clientes de una misma tienda y los accesos por persona y día', () => {
    const t = buildTimeline(src({
      users: [user('a', { storeClient: true, business: 'Tienda' }), user('b', { storeClient: true, business: 'Tienda' }), user('c', { business: 'Tienda' })],
      logs: [log('1', 'LOGIN'), log('2', 'LOGIN', { application: 'Kiri', createdAt: '2026-12-31T16:00:00Z' }), log('3', 'LOGIN', { createdAt: '2026-12-30T16:00:00Z' })],
    }), from);
    expect(t.filter((e) => e.kind === 'user').map((e) => e.count).sort()).toEqual([2, undefined]);
    expect(t.filter((e) => e.kind === 'access').map((e) => [e.day, e.count, e.apps])).toEqual([['2026-12-31', 2, ['Inout', 'Kiri']], ['2026-12-30', 1, ['Inout']]]);
  });

  it('muchos accesos no desplazan lo importante', () => {
    const logs = Array.from({ length: 200 }, (_, i) => log(String(i), 'LOGIN', { userId: `u${i}` }));
    const t = buildTimeline(src({ logs, contracts: [contract()] }), from);
    expect(t.filter((e) => e.kind === 'access')).toHaveLength(30);
    expect(t.some((e) => e.kind === 'contract')).toBe(true);
  });
});
