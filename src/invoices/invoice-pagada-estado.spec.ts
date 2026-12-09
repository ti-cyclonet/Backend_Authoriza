import { BadRequestException } from '@nestjs/common';
import { InvoicesService } from './invoices.service';
import { InvoiceStatus } from './entities/invoice.entity';

/** Una factura pagada no cambia de estado a mano. */
describe('InvoicesService.updateStatus con factura pagada', () => {
  const crear = (status: InvoiceStatus) => {
    const svc = Object.create(InvoicesService.prototype) as any;
    svc.findOne = jest.fn(async () => ({ id: 1, status }));
    svc.invoiceRepository = { update: jest.fn() };
    return svc;
  };

  it('rechaza pasar una factura pagada a otro estado', async () => {
    const svc = crear(InvoiceStatus.PAID);
    await expect(svc.updateStatus(1, InvoiceStatus.ISSUED)).rejects.toBeInstanceOf(BadRequestException);
    expect(svc.invoiceRepository.update).not.toHaveBeenCalled();
  });

  it('una factura no pagada sí cambia de estado', async () => {
    const svc = crear(InvoiceStatus.ISSUED);
    await svc.updateStatus(1, InvoiceStatus.PAID);
    expect(svc.invoiceRepository.update).toHaveBeenCalledWith(1, { status: InvoiceStatus.PAID });
  });
});
