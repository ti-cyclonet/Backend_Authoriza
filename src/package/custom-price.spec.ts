import { DataSource, In } from 'typeorm';
import { ContractService } from '../contract/contract.service';
import { ContractStatus } from '../contract/enums/contract-status.enum';
import { PaymentMode } from '../contract/enums/payment-mode.enum';
import { SelfRegistrationService } from '../auth/self-registration.service';
import InoutOnpremPackageSeed from '../seeds/inout-onprem-package.seed';
import { INOUT_VARIABLES_IA } from '../seeds/inout-enterprise-package.seed';
import { assertSelfService, hasCustomPrice, isFreeContract } from './custom-price';

const ONPREM = { id: 'p-1', name: 'INOUT ON-PREMISE', price: '0.00', isBillable: true, targetApplication: 'Inout' };

describe('Plan INOUT ON-PREMISE con valor pactado', () => {
  it('con valor no es gratis; los planes de precio 0 siguen siéndolo', () => {
    expect(isFreeContract(ONPREM, 1200000)).toBe(false);
    expect(isFreeContract(ONPREM, 0)).toBe(false);
    expect(isFreeContract({ name: 'INOUT FREE', price: 0, isBillable: true }, 0)).toBe(true);
    expect(isFreeContract({ name: 'CN-01 PRO', price: 119900, isBillable: true }, 0)).toBe(false);
    expect(isFreeContract({ ...ONPREM, isBillable: false }, 1200000)).toBe(true);
  });

  it('en el servidor del cliente (no facturable) el registro sigue permitido', () => {
    expect(hasCustomPrice({ ...ONPREM, isBillable: false })).toBe(false);
    expect(() => assertSelfService({ ...ONPREM, isBillable: false })).not.toThrow();
  });

  describe('ContractService', () => {
    const contract: any = { id: 'c-1', package: ONPREM, value: 1200000, status: ContractStatus.PENDING, mode: PaymentMode.MONTHLY, payday: 1, user: { id: 'u-1', isVerified: true, isAuthorizedSigner: true } };
    const repo: any = { create: jest.fn((x) => x), save: jest.fn(async (x) => ({ id: 'c-1', ...x })), findOne: jest.fn(async () => ({ ...contract })) };
    const service = new ContractService(
      repo, { findOne: jest.fn(async () => ({ id: 'u-1' })) } as any, { findOne: jest.fn(async () => ONPREM) } as any, {} as any,
      { generateCode: jest.fn(async () => 'CT-1') } as any, {} as any, {} as any, { updateUserToAccountOwner: jest.fn() } as any, {} as any,
    );
    jest.spyOn(service, 'notifyAdminFactonet').mockResolvedValue(undefined);
    const dto: any = { userId: 'u-1', packageId: 'p-1', mode: PaymentMode.MONTHLY, payday: 1, startDate: '2027-01-01' };

    it('guarda el valor escrito y rechaza el contrato sin valor', async () => {
      expect((await service.create({ ...dto, value: 1500000 })).value).toBe(1500000);
      await expect(service.create({ ...dto, value: 0 })).rejects.toThrow('indica el valor anual');
    });

    it('al editar no se puede dejar en cero', async () => {
      await expect(service.update('c-1', { value: 0 } as any)).rejects.toThrow('indica el valor anual');
      await expect(service.update('c-1', { packageId: 'p-1' } as any)).rejects.toThrow('indica el valor anual');
      expect((await service.update('c-1', { value: 900000 } as any)).value).toBe(900000);
    });

    it('no se activa sin PDF ni firma', async () => {
      await expect(service.updateStatus('c-1', ContractStatus.ACTIVE)).rejects.toThrow('PDF must be generated');
    });
  });

  it('nadie lo toma por su cuenta al registrarse', async () => {
    const service: any = Object.create(SelfRegistrationService.prototype);
    Object.assign(service, { consentsService: { assertAccepted: jest.fn(), hasConsents: () => false }, packageRepository: { findOne: jest.fn(async () => ONPREM) } });
    await expect(service.register({ packageId: 'p-1', principal: { email: 'a@x.co' } })).rejects.toThrow('directamente con CycloNet');
    await expect(service.upgradePlanForUser({ id: 'u-1' }, 'p-1')).rejects.toThrow('directamente con CycloNet');
  });

  it.each([['true', false], [undefined, true]])('el seed con ONPREM_INOUT_PACKAGE=%s lo crea facturable=%s', async (env, billable) => {
    const before = process.env.ONPREM_INOUT_PACKAGE;
    if (env) process.env.ONPREM_INOUT_PACKAGE = env; else delete process.env.ONPREM_INOUT_PACKAGE;
    const saved: any[] = [];
    const repo = { findOne: jest.fn(async () => null), create: (x: any) => x, save: jest.fn(async (x: any) => { saved.push(x); return x; }), delete: jest.fn() };
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(require('../entity-codes/services/entity-code.service').EntityCodeService.prototype, 'generateCode').mockResolvedValue('PK-1');
    await new InoutOnpremPackageSeed().run({ getRepository: () => repo } as unknown as DataSource);
    expect(saved[0]).toMatchObject({ name: 'INOUT ON-PREMISE', isBillable: billable, price: 0, showInLanding: false });
    // Sin funciones de IA: se retiran las que tuviera de antes
    expect(repo.delete).toHaveBeenCalledWith(expect.objectContaining({ variableName: In(INOUT_VARIABLES_IA) }));
    if (before === undefined) delete process.env.ONPREM_INOUT_PACKAGE; else process.env.ONPREM_INOUT_PACKAGE = before;
  });
});
