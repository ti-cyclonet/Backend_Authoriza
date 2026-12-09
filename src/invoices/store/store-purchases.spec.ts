import { StorePurchasesService } from './store-purchases.service';

/**
 * Compras con la tienda del celular: una fila por cobro, avisos repetidos sin
 * duplicar, reembolsos, cancelaciones y totales (sin sandbox ni reembolsos).
 */
describe('StorePurchasesService', () => {
  const U = '11111111-2222-3333-4444-555555555555';
  const armar = () => {
    const filas: any[] = [];
    let n = 0;
    const coincide = (f: any, where: any) => Object.entries(where).every(([k, v]) => f[k] === v);
    const repo: any = {
      create: (x: any) => ({ ...x }),
      save: async (x: any) => { const f = { id: `p${++n}`, refundedAt: null, ...x }; filas.push(f); return f; },
      findOne: async ({ where, order }: any) => {
        const r = filas.filter(f => coincide(f, where));
        if (order?.purchasedAt === 'DESC') r.sort((a, b) => b.purchasedAt - a.purchasedAt);
        return r[0] ?? null;
      },
      find: async ({ where }: any) => filas.filter(f => Object.entries(where || {}).every(([k, v]) => typeof v !== 'object' || v === null ? f[k] === v : true)),
      update: async (id: string, data: any) => { Object.assign(filas.find(f => f.id === id), data); },
      createQueryBuilder: () => {
        let set: any = {}, params: any = {};
        const qb: any = {
          update: () => qb, set: (s: any) => { set = s; return qb; },
          where: (_: string, p: any) => { params = p; return qb; },
          execute: async () => {
            filas.filter(f => f.originalTransactionId === params.original && f.transactionId !== params.transactionId && params.estados.includes(f.renewal))
              .forEach(f => Object.assign(f, set));
          },
        };
        return qb;
      },
    };
    return { service: new StorePurchasesService(repo), filas };
  };
  const compra = (extra: Record<string, unknown> = {}) => ({
    tenantId: U, email: 'ana@ejemplo.co', application: 'Kiri',
    event: {
      type: 'INITIAL_PURCHASE', store: 'APP_STORE', environment: 'PRODUCTION', productId: 'kiri_plus_mensual', kind: 'subscription' as const,
      description: 'KIRI PLUS', periodType: 'INTRO', transactionId: 't1', originalTransactionId: 't1', price: 7900, currency: 'COP',
      takehomeRate: 0.85, purchasedAt: '2026-12-01T10:00:00Z', expiresAt: '2027-01-01T10:00:00Z', ...extra,
    },
  });

  it('crea una fila por cobro y no duplica avisos repetidos', async () => {
    const { service, filas } = armar();
    expect((await service.registerEvent(compra())).action).toBe('created');
    expect((await service.registerEvent(compra())).action).toBe('updated');
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ status: 'paid', renewal: 'active', price: '7900', currency: 'COP', store: 'APP_STORE' });
  });

  it('la renovación es otra fila y la anterior queda como renovada', async () => {
    const { service, filas } = armar();
    await service.registerEvent(compra());
    await service.registerEvent(compra({ type: 'RENEWAL', transactionId: 't2', periodType: 'NORMAL', price: 14900, purchasedAt: '2027-01-01T10:00:00Z' }));
    expect(filas.map(f => [f.transactionId, f.renewal])).toEqual([['t1', 'renewed'], ['t2', 'active']]);
  });

  it('reembolso, cancelación y vencimiento cambian la última fila', async () => {
    const { service, filas } = armar();
    await service.registerEvent(compra());
    await service.registerEvent(compra({ type: 'CANCELLATION', cancelReason: 'UNSUBSCRIBE' }));
    expect(filas[0].renewal).toBe('cancelled');
    await service.registerEvent(compra({ type: 'EXPIRATION' }));
    expect(filas[0].renewal).toBe('expired');
    await service.registerEvent(compra({ type: 'CANCELLATION', cancelReason: 'CUSTOMER_SUPPORT' }));
    expect(filas[0].status).toBe('refunded');
    await service.registerEvent(compra({ type: 'REFUND_REVERSED' }));
    expect(filas[0].status).toBe('paid');
  });

  it('las monedas ya no se venden: un consumible se omite', async () => {
    const { service, filas } = armar();
    const r = await service.registerEvent(compra({ type: 'NON_RENEWING_PURCHASE', productId: 'kiri_monedas_600', kind: 'consumable', transactionId: 'm1', originalTransactionId: null, price: 4900 }));
    expect(r.action).toBe('ignored');
    expect(filas).toHaveLength(0);
  });

  it('rechaza un tenant inválido y omite eventos de cobros desconocidos', async () => {
    const { service } = armar();
    await expect(service.registerEvent({ ...compra(), tenantId: 'x' })).rejects.toThrow();
    expect((await service.registerEvent(compra({ type: 'EXPIRATION', transactionId: 'zz', originalTransactionId: 'zz' }))).action).toBe('ignored');
  });

  it('los totales no suman sandbox ni reembolsos y calculan lo que le queda a CycloNet', async () => {
    const { service } = armar();
    await service.registerEvent(compra());
    await service.registerEvent(compra({ transactionId: 's1', originalTransactionId: 's1', environment: 'SANDBOX' }));
    await service.registerEvent(compra({ transactionId: 'r1', originalTransactionId: 'r1' }));
    await service.registerEvent(compra({ type: 'CANCELLATION', cancelReason: 'CUSTOMER_SUPPORT', transactionId: 'r1', originalTransactionId: 'r1' }));
    const r = await service.list({});
    expect(r.totals.COP).toEqual({ gross: 7900, net: 6715, count: 1 });
    expect(r.sandbox).toBe(1);
    expect(r.refunded).toBe(1);
  });
});
