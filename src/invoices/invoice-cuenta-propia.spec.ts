import { InvoicesService } from './invoices.service';

/** DF00004: el cliente dependía de cinco negocios y se consultaban las facturas de uno de ellos. */
describe('InvoicesService.findAll · cuenta del cliente', () => {
  const consultar = async (tieneContrato: boolean, principales: string[]) => {
    const qb: any = { andWhere: jest.fn(), getMany: jest.fn(async () => []) };
    qb.leftJoinAndSelect = qb.orderBy = jest.fn(() => qb);
    const svc = Object.create(InvoicesService.prototype) as any;
    svc.logger = { log: jest.fn() };
    svc.getLateFeeConfig = jest.fn(async () => null);
    svc.invoiceRepository = { createQueryBuilder: () => qb, manager: { query: jest.fn(async () => (tieneContrato ? [{}] : [])) } };
    svc.userDependencyRepository = { find: jest.fn(async () => principales.map((principalUserId) => ({ principalUserId }))) };
    await svc.findAll('yo');
    return qb.andWhere.mock.calls[0][1].principalId;
  };

  it('con contrato propio ve las suyas aunque dependa de otros negocios', async () => {
    expect(await consultar(true, ['a', 'b'])).toBe('yo');
  });
  it('un operador sin contrato ve las de su único titular', async () => {
    expect(await consultar(false, ['a'])).toBe('a');
  });
  it('con varios titulares y sin contrato no adivina', async () => {
    expect(await consultar(false, ['a', 'b'])).toBe('yo');
  });
});
