import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { IsNull } from 'typeorm';
import { CustomerParametersService } from './customer-parameters.service';

function setup(existing: any = null) {
  const repo: any = {
    create: jest.fn((d) => d),
    save: jest.fn(async (d) => d),
    find: jest.fn(async () => []),
    findOne: jest.fn(async () => existing),
    update: jest.fn(async () => ({ affected: 1 })),
    delete: jest.fn(async () => ({ affected: 1 })),
  };
  return { service: new CustomerParametersService(repo), repo };
}
const dto = { code: 'UVT', name: 'UVT', description: 'Valor UVT', dataType: 'number' } as any;
const cuentaA = { account: 'acc-A', platformAdmin: false };
const admin = { account: 'adm', platformAdmin: true };

describe('CustomerParametersService (catálogo por cuenta)', () => {
  it('lo que crea una cuenta queda solo para ella; la plataforma crea compartidos', async () => {
    const { service } = setup();
    await expect(service.createParameter(dto, cuentaA)).resolves.toMatchObject({ tenantId: 'acc-A' });
    await expect(service.createParameter(dto, admin)).resolves.toMatchObject({ tenantId: null });
  });

  it('una cuenta ve los compartidos y los suyos; la plataforma, todos', async () => {
    const { service, repo } = setup();
    await service.findAll(cuentaA);
    expect(repo.find.mock.calls[0][0].where).toEqual([{ tenantId: IsNull() }, { tenantId: 'acc-A' }]);
    await service.findAll(admin);
    expect(repo.find.mock.calls[1][0].where).toEqual({});
  });

  it('una cuenta cambia los suyos, pero no los compartidos ni los de otra cuenta', async () => {
    await expect(setup({ id: 'p', tenantId: 'acc-A' }).service.updateParameter('p', {} as any, cuentaA)).resolves.toBeTruthy();
    await expect(setup({ id: 'p', tenantId: null }).service.deleteParameter('p', cuentaA)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(setup({ id: 'p', tenantId: 'acc-B' }).service.deleteParameter('p', cuentaA)).rejects.toBeInstanceOf(NotFoundException);
    await expect(setup({ id: 'p', tenantId: null }).service.deleteParameter('p', admin)).resolves.toBeUndefined();
  });
});
