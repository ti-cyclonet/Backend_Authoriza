import { Package } from '../package/entities/package.entity';
import { Rol } from '../roles/entities/rol.entity';
import { ConfigurationPackage } from '../configuration-package/entities/configuration-package.entity';
import { EntityCodeService } from '../entity-codes/services/entity-code.service';
import ShotraPackagesSeed from './shotra-packages.seed';

describe('ShotraPackagesSeed', () => {
  it('solo crea SHOTRA COMISIONES, con su rol: FREE y PRO no vuelven a aparecer', async () => {
    jest.spyOn(EntityCodeService.prototype, 'generateCode').mockResolvedValue('DP1');
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const saved: { entity: any; row: any }[] = [];
    const dataSource = {
      getRepository: (entity: any) => ({
        findOne: async ({ where }: any) => (entity === Rol ? { id: where.strName } : null),
        create: (row: any) => row,
        save: async (row: any) => { saved.push({ entity, row }); return row; },
      }),
    };
    await new ShotraPackagesSeed().run(dataSource as any);

    expect(saved.filter((s) => s.entity === Package).map((s) => s.row.name)).toEqual(['SHOTRA COMISIONES']);
    expect(saved.filter((s) => s.entity === ConfigurationPackage).map((s) => s.row.rol.id)).toEqual(['userShotra']);
  });
});
