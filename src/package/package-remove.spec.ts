import { ConflictException } from '@nestjs/common';
import { PackageService } from './package.service';

describe('PackageService.remove', () => {
  function build(contracts: number) {
    const packageRepository = {
      findOne: jest.fn().mockResolvedValue({ id: 'p1', name: 'SHOTRA PRO', images: [] }),
      remove: jest.fn(),
    };
    const contractRepository = { count: jest.fn().mockResolvedValue(contracts) };
    const service = new PackageService(
      packageRepository as any, {} as any, {} as any, {} as any, {} as any, contractRepository as any, {} as any, {} as any,
    );
    return { service, packageRepository, contractRepository };
  }

  it('con contratos de cualquier estado no elimina el plan', async () => {
    const { service, packageRepository, contractRepository } = build(2);
    await expect(service.remove('p1')).rejects.toThrow(ConflictException);
    // Sin filtro de estado y contando los eliminados
    expect(contractRepository.count).toHaveBeenCalledWith({ where: { package: { id: 'p1' } }, withDeleted: true });
    expect(packageRepository.remove).not.toHaveBeenCalled();
  });

  it('sin contratos lo elimina', async () => {
    const { service, packageRepository } = build(0);
    await service.remove('p1');
    expect(packageRepository.remove).toHaveBeenCalledTimes(1);
  });
});
