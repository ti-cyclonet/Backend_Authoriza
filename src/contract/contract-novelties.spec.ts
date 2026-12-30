import { contractNovelties, todayInColombia } from './contract-novelties';
import { ContractService } from './contract.service';

const HOY = '2026-12-30';
const contrato = (extra: any = {}): any => ({
  id: 'c1', status: 'ACTIVE', value: 1_020_000, payday: 1, endDate: '2027-12-07', pdfUrl: 'x', issuedAt: new Date(),
  clientSignedAt: new Date(), adminSignedAt: new Date(), package: { name: 'CN-01 PRO', price: 85000, targetApplication: 'InOut' }, ...extra,
});
const factura = (extra: any = {}): any => ({ status: 'Issued', value: 100_000, contractId: 'c1', dueDate: null, periodStart: '2026-11-01', ...extra });
const tipos = (c: any, f: any[] = []) => contractNovelties(c, f, HOY).map((n) => n.type);

describe('contractNovelties', () => {
  it('un contrato firmado, vigente y al día no tiene novedades', () => {
    expect(tipos(contrato(), [factura({ periodStart: '2026-12-01' })])).toEqual([]); // se paga el 1 de enero
  });

  it('factura en mora: cuenta desde la fecha de pago, no desde la emisión', () => {
    expect(contractNovelties(contrato(), [factura(), factura({ periodStart: '2026-10-01', status: 'Notification2' })], HOY))
      .toEqual([{ type: 'OVERDUE', severity: 'high', count: 2, days: 59, amount: 200_000 }]);
  });

  it('la cuota del plan usa su propia fecha; el mismo día aún no es mora', () => {
    expect(tipos(contrato(), [factura({ dueDate: '2026-12-30' })])).toEqual([]);
    expect(tipos(contrato(), [factura({ dueDate: '2026-12-29' })])).toEqual(['OVERDUE']);
  });

  it('suspendido por mora: las dos novedades, sin pedir firmas', () => {
    expect(tipos(contrato({ status: 'SUSPENDED', adminSignedAt: null }), [factura({ status: 'Suspended' })])).toEqual(['SUSPENDED', 'OVERDUE']);
  });

  it('pago reportado: por verificar, no en mora', () => {
    expect(tipos(contrato(), [factura({ status: 'Payment Reported' })])).toEqual(['PAYMENT_REVIEW']);
  });

  it.each([
    ['2026-12-29', 'EXPIRED', 1], ['2026-12-30', 'EXPIRING', 0], ['2027-01-29', 'EXPIRING', 30], ['2027-01-30', undefined, undefined],
  ])('fin %s → %s', (endDate, type, days) => {
    const [n] = contractNovelties(contrato({ endDate }), [], HOY);
    expect([n?.type, n?.days]).toEqual([type, days]);
  });

  it.each([
    [{ pdfUrl: null, issuedAt: null }, 'ISSUE_PENDING'],
    [{}, 'CLIENT_SIGNATURE'],
    [{ package: { price: 14900, targetApplication: 'Kiri' } }, 'CYCLONET_SIGNATURE'],
    [{ adminSignedAt: new Date(), package: { price: 14900, targetApplication: 'Kiri' } }, 'CLIENT_SIGNATURE'],
  ])('pendiente %#', (extra, type) => {
    expect(tipos(contrato({ status: 'PENDING', clientSignedAt: null, adminSignedAt: null, ...extra }))).toEqual([type]);
  });

  it('activo sin contrafirma de CycloNet; los contratos sin costo no se firman', () => {
    expect(tipos(contrato({ adminSignedAt: null }))).toEqual(['CYCLONET_SIGNATURE']);
    expect(tipos(contrato({ value: 0, endDate: null, adminSignedAt: null, package: { price: 0, isBillable: false } }))).toEqual([]);
  });

  it('hoy es el día de Colombia aunque el servidor vaya en UTC', () => {
    expect(todayInColombia(new Date('2026-12-31T03:00:00Z'))).toBe('2026-12-30');
  });
});

describe('ContractService.findAll', () => {
  it('cada contrato lleva las novedades de sus propias facturas', async () => {
    const find = jest.fn(async () => [factura({ contractId: 'c2', periodStart: '2020-01-01' })]);
    const svc = Object.create(ContractService.prototype) as any;
    svc.contractRepository = {
      findAndCount: async () => [[contrato({ endDate: null }), contrato({ id: 'c2', endDate: null })], 2],
      manager: { getRepository: () => ({ find }) },
    };
    const { data } = await svc.findAll({});
    expect(data.map((c: any) => c.novelties.map((n: any) => n.type))).toEqual([[], ['OVERDUE']]);
  });
});
