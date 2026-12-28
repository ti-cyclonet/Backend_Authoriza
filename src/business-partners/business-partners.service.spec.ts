import { BusinessPartnersService } from './business-partners.service';

/** Repositorio en memoria, lo justo para el servicio. */
function repo<T extends { id?: string }>(rows: T[] = []) {
  let seq = 0;
  const match = (row: any, where: any): boolean => Object.entries(where || {}).every(([k, v]) =>
    v && typeof v === 'object' && !(v instanceof Date) ? match(row[k] ?? {}, v) : row[k] === v);
  return {
    rows,
    create: (x: any) => ({ ...x }),
    find: jest.fn(async (opts: any = {}) => rows.filter((r) => match(r, opts.where))),
    findOne: jest.fn(async (opts: any) => rows.find((r) => match(r, opts.where)) ?? null),
    count: jest.fn(async (opts: any) => rows.filter((r) => match(r, opts.where)).length),
    save: jest.fn(async (x: any) => {
      if (!x.id) x.id = `id-${++seq}`;
      const i = rows.findIndex((r) => r.id === x.id);
      if (i >= 0) rows[i] = x; else rows.push(x);
      return x;
    }),
    update: jest.fn(async (where: any, data: any) => {
      rows.filter((r) => match(r, where)).forEach((r) => Object.assign(r, data));
    }),
  };
}

const pkgPago = { id: 'pkg-fn', name: 'FACTONET INICIA', price: 59000, isBillable: true };
const pkgGratis = { id: 'pkg-free', name: 'CN-00 FREE', price: 0, isBillable: false };

function contrato(extra: any = {}) {
  return {
    id: 'c1', code: 'CT-0100', status: 'PENDING', value: 708000, mode: 'MONTHLY',
    startDate: '2026-12-10', endDate: '2027-12-10', freeMonthsCredit: 1,
    firstInvoiceDiscountPct: null, nextInvoiceDiscountPct: null,
    user: { id: 'u1' }, package: pkgPago, ...extra,
  };
}

function montar({ contratos = [contrato()], previos = 0, politicas = [] as any[], socios = null as any[] | null } = {}) {
  const partners = repo(socios ?? [{ id: 'p1', code: 'SC-0001', name: 'Distribuidora Caribe', status: 'ACTIVE' }]);
  const policies = repo(politicas);
  const referrals = repo<any>([]);
  const installments = repo<any>([]);
  const contracts: any = repo<any>(contratos);
  contracts.createQueryBuilder = () => {
    const qb: any = { innerJoin: () => qb, where: () => qb, andWhere: () => qb, getCount: async () => previos };
    return qb;
  };
  // findOne de referidos devuelve el socio anidado como lo haría la relación eager
  const service = new BusinessPartnersService(partners as any, policies as any, referrals as any, installments as any, contracts);
  return { service, partners, policies, referrals, contracts };
}

const general = { id: 'pol-g', partnerId: null, validFrom: '2026-01', validTo: null, ratePercent: '10.00', payoutMode: 'MONTHLY' };

describe('Socios comerciales: captura y activación', () => {
  it('registra el código en el primer contrato pago, con el valor neto de los descuentos', async () => {
    const { service, referrals } = montar();
    const r = await service.captureReferral(' sc-0001 ', 'c1', 'REGISTRO');
    expect(r).toEqual({ applied: true, partnerName: 'Distribuidora Caribe' });
    expect(referrals.rows[0]).toEqual(expect.objectContaining({
      contractId: 'c1', userId: 'u1', source: 'REGISTRO', status: 'PENDING', capturedBase: '649000',
    }));
  });

  it('un código desconocido o de un socio inactivo no se registra', async () => {
    const { service, referrals } = montar({ socios: [{ id: 'p1', code: 'SC-0001', name: 'X', status: 'INACTIVE' }] });
    expect(await service.captureReferral('SC-0001', 'c1', 'REGISTRO')).toEqual({ applied: false, reason: 'Código de socio no válido.' });
    expect(await service.captureReferral('??', 'c1', 'REGISTRO')).toEqual({ applied: false, reason: 'Código de socio no válido.' });
    expect(referrals.rows).toHaveLength(0);
  });

  it('si el cliente ya tuvo un contrato pago, queda como no elegible', async () => {
    const { service, referrals } = montar({ previos: 1 });
    const r = await service.captureReferral('SC-0001', 'c1', 'CAMBIO_PLAN');
    expect(r.applied).toBe(false);
    expect(referrals.rows[0]).toEqual(expect.objectContaining({ status: 'NOT_ELIGIBLE', statusReason: 'No es el primer contrato pago del cliente.' }));
  });

  it('un plan gratis no da comisión', async () => {
    const { service, referrals } = montar({ contratos: [contrato({ package: pkgGratis, value: 0 })] });
    expect((await service.captureReferral('SC-0001', 'c1', 'REGISTRO')).applied).toBe(false);
    expect(referrals.rows[0].status).toBe('NOT_ELIGIBLE');
  });

  it('InOut en sitio, sin precio de lista: la comisión sale del valor pactado, también si se corrige antes de activar', async () => {
    const onprem = { id: 'onp', name: 'INOUT ON-PREMISE', price: 0, isBillable: true };
    const c = contrato({ package: onprem, value: 2400000, mode: 'ANNUAL', freeMonthsCredit: 0 });
    const { service, referrals } = montar({ contratos: [c], politicas: [general] });
    expect((await service.captureReferral('SC-0001', 'c1', 'ADMIN')).applied).toBe(true);
    c.value = 3000000;
    await service.refreshPendingBase('c1');
    c.status = 'ACTIVE';
    await service.sweepPending();
    expect(referrals.rows[0]).toEqual(expect.objectContaining({ status: 'ACTIVE', baseValue: '3000000', commissionTotal: '300000' }));
    c.value = 1;
    await service.refreshPendingBase('c1');
    expect(referrals.rows[0].capturedBase).toBe('3000000');
  });

  it('el código del administrador se revisa antes de crear el contrato', async () => {
    const { service } = montar();
    await expect(service.assertActiveCode(' sc-0001')).resolves.toBeUndefined();
    await expect(service.assertActiveCode('SC-9999')).rejects.toThrow('no existe o está inactivo');
  });

  it('al activarse el contrato fija la comisión y programa las cuotas mensuales', async () => {
    const { service, referrals, contracts } = montar({ politicas: [general] });
    await service.captureReferral('SC-0001', 'c1', 'REGISTRO');
    contracts.rows[0].status = 'ACTIVE';
    // Después de activarse, la facturación consume el mes gratis: la base no cambia
    contracts.rows[0].freeMonthsCredit = 0;
    await service.sweepPending();
    const r = referrals.rows[0];
    expect(r).toEqual(expect.objectContaining({
      status: 'ACTIVE', policyId: 'pol-g', baseValue: '649000', ratePercent: '10.00',
      commissionTotal: '64900', payoutMode: 'MONTHLY', installmentsCount: 12,
      startPeriod: '2026-12', originalEndDate: '2027-12-10',
    }));
    expect(r.installments).toHaveLength(12);
    expect(r.installments.reduce((s: number, q: any) => s + Number(q.amount), 0)).toBe(64900);
    expect(r.installments[11]).toEqual(expect.objectContaining({ period: '2027-11', status: 'SCHEDULED' }));
  });

  it('la política propia del socio manda; pago único en una cuota', async () => {
    const propia = { id: 'pol-p', partnerId: 'p1', validFrom: '2026-12', validTo: null, ratePercent: '20.00', payoutMode: 'UPFRONT' };
    const { service, referrals } = montar({ politicas: [general, propia], contratos: [contrato({ status: 'ACTIVE', freeMonthsCredit: 0 })] });
    await service.captureReferral('SC-0001', 'c1', 'REGISTRO');
    const r = referrals.rows[0];
    expect(r).toEqual(expect.objectContaining({ status: 'ACTIVE', policyId: 'pol-p', commissionTotal: '141600', payoutMode: 'UPFRONT', installmentsCount: 1 }));
    expect(r.installments[0]).toEqual(expect.objectContaining({ amount: '141600', requiresFirstPayment: true }));
  });

  it('sin política vigente queda pendiente con el motivo, y se activa al crearla', async () => {
    const { service, referrals, contracts, policies } = montar();
    await service.captureReferral('SC-0001', 'c1', 'REGISTRO');
    contracts.rows[0].status = 'ACTIVE';
    await service.sweepPending();
    expect(referrals.rows[0]).toEqual(expect.objectContaining({ status: 'PENDING', statusReason: 'No hay una política de comisión vigente en 2026-12.' }));
    policies.rows.push(general as any);
    await service.sweepPending();
    expect(referrals.rows[0].status).toBe('ACTIVE');
  });

  it('si el contrato se cancela antes de activarse, se cancela', async () => {
    const { service, referrals, contracts } = montar({ politicas: [general] });
    await service.captureReferral('SC-0001', 'c1', 'REGISTRO');
    contracts.rows[0].status = 'CANCELLED';
    await service.sweepPending();
    expect(referrals.rows[0]).toEqual(expect.objectContaining({ status: 'CANCELLED' }));
  });

  it('un contrato ya con socio no cambia de socio', async () => {
    const { service, partners } = montar();
    partners.rows.push({ id: 'p2', code: 'SC-0002', name: 'Otro', status: 'ACTIVE' } as any);
    await service.captureReferral('SC-0001', 'c1', 'REGISTRO');
    const r = await service.captureReferral('SC-0002', 'c1', 'REGISTRO');
    expect(r).toEqual(expect.objectContaining({ applied: false, reason: 'El contrato ya tiene otro socio.' }));
  });
});
