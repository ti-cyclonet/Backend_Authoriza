import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { InvoiceGeneratorService } from './invoice-generator.service';
import { InvoicesService } from './invoices.service';
import { InvoiceNumberingService } from './numbering/invoice-numbering.service';
import { Invoice } from './entities/invoice.entity';
import { Contract } from '../contract/entities/contract.entity';
import { GlobalParametersPeriods } from '../global-parameters-periods/entities/global-parameters-periods.entity';
import { GlobalParametersForInvoices } from '../global-parameters-invoices/entities/global-parameters-for-invoices.entity';
import { EntityCodeService } from '../entity-codes/services/entity-code.service';
import { PaymentMode } from '../contract/enums/payment-mode.enum';

/** Las cuotas de un plan de pagos salen emitidas; el cobro recurrente espera confirmación. */
describe('InvoiceGeneratorService · cuotas emitidas solas', () => {
  const armar = async (updateStatus: jest.Mock) => {
    const guardadas: any[] = [];
    const qb: any = { leftJoinAndSelect: () => qb, where: () => qb, andWhere: () => qb, getMany: async () => [] };
    const module = await Test.createTestingModule({
      providers: [
        InvoiceGeneratorService,
        { provide: InvoicesService, useValue: { updateStatus } },
        { provide: InvoiceNumberingService, useValue: { nextCode: async () => ({ code: `DF${guardadas.length + 1}`, numbering: null }) } },
        { provide: EntityCodeService, useValue: {} },
        { provide: getRepositoryToken(Contract), useValue: { update: jest.fn() } },
        { provide: getRepositoryToken(GlobalParametersPeriods), useValue: {} },
        { provide: getRepositoryToken(GlobalParametersForInvoices), useValue: { createQueryBuilder: () => qb } },
        {
          provide: getRepositoryToken(Invoice),
          useValue: {
            find: async () => guardadas,
            count: async () => 0,
            create: (x: any) => x,
            save: async (x: any) => { const f = { id: guardadas.length + 1, ...x }; guardadas.push(f); return f; },
          },
        },
      ],
    }).compile();
    return { service: module.get(InvoiceGeneratorService), guardadas };
  };
  const contrato: any = {
    id: 'c1', value: 2400000, mode: PaymentMode.ANNUAL, startDate: '2027-01-15', endDate: '2028-01-14', user: { id: 'u1' },
    paymentPlan: { type: 'ADVANCE', installments: [
      { number: 1, dueDate: '2027-01-15', amount: 1200000 },
      { number: 2, dueDate: '2027-02-15', amount: 1200000 },
    ] },
  };
  const emitir = () => jest.fn(async (id: number, status: string) => ({ id, status }));

  it('emite cada cuota una sola vez, 5 días antes de su fecha', async () => {
    const updateStatus = emitir();
    const { service, guardadas } = await armar(updateStatus);
    expect(await service.generateDueInstallments(contrato, new Date(2027, 0, 9))).toHaveLength(0);
    const [f] = await service.generateDueInstallments(contrato, new Date(2027, 0, 10));
    expect(f.status).toBe('Issued');
    await service.generateDueInstallments(contrato, new Date(2027, 0, 11));
    expect(updateStatus.mock.calls).toEqual([[1, 'Issued']]);
    expect(guardadas).toHaveLength(1);
  });

  it('si no se puede emitir una, queda sin confirmar y sigue con las demás', async () => {
    const updateStatus = emitir().mockRejectedValueOnce(new Error('falla'));
    const { service } = await armar(updateStatus);
    const out = await service.generateDueInstallments(contrato, new Date(2027, 1, 12));
    expect(out.map((i) => i.status)).toEqual(['Unconfirmed', 'Issued']);
  });

  it('el cobro recurrente no se emite solo', async () => {
    const updateStatus = emitir();
    const { service, guardadas } = await armar(updateStatus);
    await (service as any).createInvoiceForContract({ ...contrato, paymentPlan: null, mode: PaymentMode.MONTHLY, payday: 1 }, new Date(2027, 1, 24));
    expect(guardadas[0].status).toBe('Unconfirmed');
    expect(updateStatus).not.toHaveBeenCalled();
  });
});
