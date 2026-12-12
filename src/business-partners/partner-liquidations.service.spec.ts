import { PartnerLiquidationsService } from './partner-liquidations.service';
import { planInstallments } from './partner-commission-rules';

/** Repositorio en memoria (entiende IsNull de TypeORM). */
function repo<T extends { id?: string }>(rows: T[] = []) {
  let seq = 0;
  const op = (v: any) => v && typeof v === 'object' && '_type' in v;
  const match = (row: any, where: any): boolean => Object.entries(where || {}).every(([k, v]: [string, any]) => {
    if (op(v)) return v._type === 'isNull' ? row[k] == null : true;
    if (v && typeof v === 'object' && !(v instanceof Date)) return match(row[k] ?? {}, v);
    return row[k] === v;
  });
  return {
    rows,
    create: (x: any) => ({ ...x }),
    find: jest.fn(async (opts: any = {}) => rows.filter((r) => match(r, opts.where))),
    findOne: jest.fn(async (opts: any) => rows.find((r) => match(r, opts.where)) ?? null),
    count: jest.fn(async () => 0),
    save: jest.fn(async (x: any) => {
      if (!x.id) x.id = `id-${++seq}`;
      const i = rows.findIndex((r) => r.id === x.id);
      if (i >= 0) rows[i] = x; else rows.push(x);
      return x;
    }),
    update: jest.fn(async (where: any, data: any) => { rows.filter((r) => match(r, where)).forEach((r) => Object.assign(r, data)); }),
  };
}

const socio = { id: 'p1', code: 'SC-0001', name: 'Distribuidora Caribe', personType: 'J', documentType: 'NIT', documentNumber: '900111222', email: 'socio@caribe.co', retentionPercent: null };

function montar({ modo = 'MONTHLY' as 'MONTHLY' | 'UPFRONT', contratos = [{ id: 'c1', status: 'ACTIVE', endDate: '2027-12-10' }], pagadas = 0 } = {}) {
  const cuotas = repo<any>([]);
  const plan = planInstallments(64900, modo, 12, '2026-12');
  const referral: any = { id: 'r1', partner: socio, contractId: 'c1', userId: 'u1', status: 'ACTIVE', installments: [] };
  for (const q of plan) {
    const row = { id: `q${q.number}`, ...q, amount: String(q.amount), status: 'SCHEDULED', liquidationId: null, accruedAt: null, referral };
    cuotas.rows.push(row);
    referral.installments.push(row);
  }
  const referrals = repo<any>([referral]);
  const liquidations = repo<any>([]);
  const contracts: any = repo<any>([{ id: 'c1', code: 'CT-0100' }]);
  contracts.createQueryBuilder = () => {
    const qb: any = { innerJoin: () => qb, select: () => qb, where: () => qb, andWhere: () => qb, getMany: async () => contratos };
    return qb;
  };
  const invoices: any = repo<any>([]);
  invoices.count = jest.fn(async () => pagadas);
  const service = new PartnerLiquidationsService(repo([socio as any]) as any, referrals as any, cuotas as any, liquidations as any, contracts, invoices);
  return { service, cuotas, referral, liquidations, contratos, invoices };
}

const estados = (rows: any[]) => rows.map((q) => q.status);

describe('Socios comerciales: causación', () => {
  it('mensual: causa los meses que ya terminaron con el cliente activo', async () => {
    const { service, cuotas } = montar();
    const r = await service.runAccruals(new Date('2027-02-05T15:00:00Z'));
    expect(r.accrued).toBe(2);
    expect(estados(cuotas.rows).slice(0, 3)).toEqual(['ACCRUED', 'ACCRUED', 'SCHEDULED']);
  });

  it('mensual: suspendido retiene y al reactivarse causa', async () => {
    const m = montar({ contratos: [{ id: 'c1', status: 'SUSPENDED', endDate: '2027-12-10' }] });
    await m.service.runAccruals(new Date('2027-01-10T15:00:00Z'));
    expect(m.cuotas.rows[0].status).toBe('HELD');
    m.contratos[0].status = 'ACTIVE';
    await m.service.runAccruals(new Date('2027-01-20T15:00:00Z'));
    expect(m.cuotas.rows[0].status).toBe('ACCRUED');
  });

  it('terminado antes de tiempo: cancela lo que falta y se cumple con lo causado', async () => {
    const m = montar();
    await m.service.runAccruals(new Date('2027-02-05T15:00:00Z'));
    m.contratos[0].status = 'CANCELLED';
    await m.service.runAccruals(new Date('2027-03-05T15:00:00Z'));
    expect(estados(m.cuotas.rows).filter((s) => s === 'ACCRUED')).toHaveLength(2);
    expect(estados(m.cuotas.rows).filter((s) => s === 'CANCELLED')).toHaveLength(10);
    expect(m.referral.status).toBe('COMPLETED');
  });

  it('vencido normalmente: causa hasta el último mes cubierto y se cumple', async () => {
    const m = montar({ contratos: [{ id: 'c1', status: 'EXPIRED', endDate: '2027-12-10' }] });
    await m.service.runAccruals(new Date('2027-12-15T15:00:00Z'));
    expect(estados(m.cuotas.rows).every((s) => s === 'ACCRUED')).toBe(true);
    expect(m.referral.status).toBe('COMPLETED');
  });

  it('pago único: espera el primer pago del cliente', async () => {
    const m = montar({ modo: 'UPFRONT' });
    await m.service.runAccruals(new Date('2026-12-20T15:00:00Z'));
    expect(m.cuotas.rows[0].status).toBe('SCHEDULED');
    m.invoices.count.mockResolvedValue(1);
    await m.service.runAccruals(new Date('2026-12-21T15:00:00Z'));
    expect(m.cuotas.rows[0].status).toBe('ACCRUED');
    expect(m.referral.status).toBe('COMPLETED');
  });
});

describe('Socios comerciales: liquidación y pago', () => {
  it('liquida las cuotas causadas con la retención del socio y no duplica', async () => {
    const m = montar();
    await m.service.runAccruals(new Date('2027-02-05T15:00:00Z'));
    const r = await m.service.runLiquidations('2027-01');
    expect(r.liquidations).toBe(1);
    const liq = m.liquidations.rows[0];
    // 2 cuotas de 5.408 = 10.816; retención 11 % (persona jurídica) = 1.190
    expect(liq).toEqual(expect.objectContaining({ period: '2027-01', grossAmount: '10816', retentionPercent: '11', retentionAmount: '1190', netAmount: '9626', status: 'PENDING' }));
    expect(estados(m.cuotas.rows).slice(0, 2)).toEqual(['LIQUIDATED', 'LIQUIDATED']);
    await m.service.runLiquidations('2027-01');
    expect(m.liquidations.rows).toHaveLength(1);
  });

  it('FactoNet contabiliza la causación, y el egreso solo cuando se paga', async () => {
    const m = montar();
    await m.service.runAccruals(new Date('2027-02-05T15:00:00Z'));
    await m.service.runLiquidations('2027-01');
    const id = m.liquidations.rows[0].id;

    let pend = await m.service.pendingAccounting();
    expect(pend).toEqual([expect.objectContaining({ id, kind: 'CAUSACION', netAmount: 9626, partner: expect.objectContaining({ documentNumber: '900111222' }) })]);
    await m.service.markAccounted(id, 'CAUSACION', 'NC-14');
    expect(await m.service.pendingAccounting()).toEqual([]);
    await expect(m.service.setRetention(id, 4)).rejects.toThrow('ya se contabilizó');

    await expect(m.service.pay(id, { paidAt: '2027-02-10' }, 'admin')).rejects.toThrow('referencia');
    await m.service.pay(id, { paidAt: '2027-02-10', reference: 'TRF-889' }, 'admin');
    expect(m.liquidations.rows[0]).toEqual(expect.objectContaining({ status: 'PAID', paidAt: '2027-02-10', paymentReference: 'TRF-889' }));
    expect(estados(m.cuotas.rows).slice(0, 2)).toEqual(['PAID', 'PAID']);

    pend = await m.service.pendingAccounting();
    expect(pend).toEqual([expect.objectContaining({ id, kind: 'PAGO', paymentReference: 'TRF-889' })]);
    await m.service.markAccounted(id, 'PAGO', 'CE-22');
    expect(await m.service.pendingAccounting()).toEqual([]);
  });

  it('la retención se puede ajustar antes de contabilizar', async () => {
    const m = montar();
    await m.service.runAccruals(new Date('2027-02-05T15:00:00Z'));
    await m.service.runLiquidations('2027-01');
    const v = await m.service.setRetention(m.liquidations.rows[0].id, 4);
    expect(v).toEqual(expect.objectContaining({ retentionPercent: 4, retentionAmount: 433, netAmount: 10383 }));
  });
});
