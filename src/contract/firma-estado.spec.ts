import { ContractService } from './contract.service';
import { ContractStatus } from './enums/contract-status.enum';

/** Firmar activa el contrato: uno cancelado (DC00017) no debe revivir por el botón "Firmar". */
describe('ContractService.signAsClient · estado del contrato', () => {
  const firmar = (status: ContractStatus) => {
    const svc = Object.create(ContractService.prototype) as any;
    svc.findOne = jest.fn(async () => ({ id: 'c1', status, pdfUrl: 'x', issuedAt: new Date(), adminSignedAt: new Date() }));
    svc.assertClientSigner = jest.fn();
    svc.contractRepository = { save: jest.fn(async (c: any) => c) };
    svc.activateIfClientSigned = jest.fn(async (c: any) => c);
    return { svc, promesa: svc.signAsClient('c1', 'Ana', '1.1.1.1', 'u1') };
  };

  it.each([ContractStatus.CANCELLED, ContractStatus.SUSPENDED, ContractStatus.EXPIRED])('rechaza firmar uno %s', async (estado) => {
    const { svc, promesa } = firmar(estado);
    await expect(promesa).rejects.toThrow(/no está vigente/);
    expect(svc.contractRepository.save).not.toHaveBeenCalled();
  });

  it('uno pendiente se firma y se activa', async () => {
    const { svc, promesa } = firmar(ContractStatus.PENDING);
    await promesa;
    expect(svc.activateIfClientSigned).toHaveBeenCalledWith(expect.objectContaining({ clientSignedByUserId: 'u1' }));
  });
});
