import { BadRequestException } from '@nestjs/common';
import { InvoicesService } from './invoices.service';

/** Factura ligada a un contrato (comisiones de Shotra y Magenta en su contrato de uso). */
describe('InvoicesService.create · contrato de la factura', () => {
  function setup(contractOwner: string | null) {
    const saved: any[] = [];
    const invoiceRepository = {
      manager: { query: jest.fn(async () => (contractOwner ? [{ userId: contractOwner }] : [])) },
      create: jest.fn((x: any) => x),
      save: jest.fn(async (x: any) => { saved.push(x); return x; }),
    };
    const codes = { generateCode: jest.fn(async () => 'DF-1') };
    const service = new InvoicesService(invoiceRepository as any, {} as any, {} as any, {} as any, codes as any, {} as any, {} as any);
    return { service, saved };
  }
  const dto = { value: 15000, issueDate: '2026-12-26', expirationDate: '2027-01-08', userId: 'u1', contractId: '6f1c2b1e-1111-4222-8333-444455556666' };

  it('guarda la factura con su contrato si es del mismo usuario', async () => {
    const { service, saved } = setup('u1');
    await service.create(dto as any);
    expect(saved[0]).toMatchObject({ contractId: dto.contractId, userId: 'u1', code: 'DF-1' });
  });

  it('rechaza un contrato de otro usuario', async () => {
    const { service, saved } = setup('u2');
    await expect(service.create(dto as any)).rejects.toBeInstanceOf(BadRequestException);
    expect(saved).toHaveLength(0);
  });

  it('rechaza un contrato que no existe', async () => {
    const { service } = setup(null);
    await expect(service.create(dto as any)).rejects.toThrow('El contrato de la factura no existe');
  });
});
