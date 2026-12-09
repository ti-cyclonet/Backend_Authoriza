import { InvoiceGeneratorService } from './invoice-generator.service';
import { InvoiceStatus } from './entities/invoice.entity';
import { PaymentMode } from '../contract/enums/payment-mode.enum';

/**
 * Descuento de la próxima factura (Kiri: 10% por cada amigo activo que invita
 * quien ya paga, hasta 50%). Es sobre un mes del plan y se borra al usarse.
 */
describe('InvoiceGeneratorService · descuento de la próxima factura', () => {
  const armar = () => {
    const guardadas: any[] = [];
    const actualizaciones: any[] = [];
    const invoiceRepository = {
      count: jest.fn().mockResolvedValue(1),
      create: jest.fn((x) => x),
      save: jest.fn(async (x) => { guardadas.push(x); return x; }),
    };
    const contractRepository = { update: jest.fn(async (id, data) => { actualizaciones.push({ id, data }); }) };
    const qb: any = { leftJoinAndSelect: () => qb, where: () => qb, andWhere: () => qb, getMany: async () => [] };
    const service = new InvoiceGeneratorService(
      invoiceRepository as any,
      contractRepository as any,
      {} as any,
      { createQueryBuilder: () => qb } as any,
      { generateCode: async () => 'FAC-1' } as any,
    );
    return { service, guardadas, actualizaciones };
  };
  const contrato = (extra: Record<string, unknown> = {}) => ({
    id: 'c1', value: 178800, mode: PaymentMode.MONTHLY, payday: 1,
    startDate: new Date(2026, 0, 1), user: { id: 'u1' }, freeMonthsCredit: 0, ...extra,
  });
  const generar = (s: InvoiceGeneratorService, c: any) => (s as any).createInvoiceForContract(c, new Date(2026, 9, 27));

  it('mensual con 30% → paga el 70% y el descuento se borra', async () => {
    const { service, guardadas, actualizaciones } = armar();
    await generar(service, contrato({ nextInvoiceDiscountPct: 30 }));
    expect(guardadas[0].value).toBe(10430);
    expect(guardadas[0].status).toBe(InvoiceStatus.UNCONFIRMED);
    expect(actualizaciones).toEqual([{ id: 'c1', data: { nextInvoiceDiscountPct: null } }]);
  });

  it('anual con 50% → descuenta la mitad de UN mes', async () => {
    const { service, guardadas } = armar();
    await generar(service, contrato({ mode: PaymentMode.ANNUAL, value: 139000, nextInvoiceDiscountPct: 50 }));
    expect(guardadas[0].value).toBe(Math.round((139000 - (139000 / 12) * 0.5) * 100) / 100);
  });

  it('si un mes gratis ya la deja en $0, el descuento se guarda para la siguiente', async () => {
    const { service, guardadas, actualizaciones } = armar();
    await generar(service, contrato({ freeMonthsCredit: 1, nextInvoiceDiscountPct: 20 }));
    expect(guardadas[0].value).toBe(0);
    expect(actualizaciones).toEqual([{ id: 'c1', data: { freeMonthsCredit: 0 } }]);
  });
});
