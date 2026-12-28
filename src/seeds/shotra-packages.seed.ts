import { DataSource } from 'typeorm';
import { Package } from '../package/entities/package.entity';
import { ConfigurationPackage } from '../configuration-package/entities/configuration-package.entity';
import { Rol } from '../roles/entities/rol.entity';
import { EntityCodeService } from '../entity-codes/services/entity-code.service';
import { EntityCode } from '../entity-codes/entities/entity-code.entity';

/**
 * Paquete de SHOTRA (Short Trades), marketplace de servicios profesionales.
 *
 * Shotra no tiene planes: todos usan la app completa y pagan la misma comisión
 * por servicio completado. SHOTRA FREE y SHOTRA PRO se eliminaron el
 * 2026-12-28 y este seed ya no los crea.
 *
 * El acceso admin completo a Shotra para el usuario interno lo otorga el paquete
 * CYCLON PLUS [+] (cyclon-plus-package.seed.ts), no un paquete SHOTRA DEV.
 */
const USAGE_DESCRIPTION =
  'Contrato de uso de Shotra: la app completa, con una comisión por servicio completado. Las comisiones se acumulan y se facturan al superar el mínimo; se pagan en FactoNet.';

export default class ShotraPackagesSeed {
  async run(dataSource: DataSource): Promise<void> {
    const packageRepo = dataSource.getRepository(Package);
    const configRepo = dataSource.getRepository(ConfigurationPackage);
    const rolRepo = dataSource.getRepository(Rol);
    const entityCodeRepo = dataSource.getRepository(EntityCode);
    const entityCodeService = new EntityCodeService(entityCodeRepo);

    const userShotraRole = await rolRepo.findOne({ where: { strName: 'userShotra' } });

    // ================================================================
    // SHOTRA COMISIONES (contrato de uso)
    // Cada ofertante tiene un contrato de uso de este paquete desde que se
    // registra, con el rol userShotra ligado a él (auth/usage-contracts.ts).
    // Shotra acumula las comisiones y, al superar el mínimo del esquema, emite
    // la factura ligada a ese contrato. price=0 porque el valor es variable.
    // isBillable=false para que el generador mensual de Authoriza no le cree
    // facturas propias; el ciclo de impago aplica igual a las de comisión.
    // ================================================================
    const commissionPackageName = 'SHOTRA COMISIONES';
    let commissionPkg = await packageRepo.findOne({ where: { name: commissionPackageName } });

    if (!commissionPkg) {
      const code = await entityCodeService.generateCode('Package');
      commissionPkg = packageRepo.create({
        name: commissionPackageName,
        code,
        displayName: 'SHOTRA COMISIONES',
        description: USAGE_DESCRIPTION,
        price: 0,
        isBillable: false,
        showInLanding: false, // no es un plan que el usuario elige, es interno
        displayOrder: 99,
        isHighlighted: false,
        ctaType: 'register',
      });
      commissionPkg.targetApplication = 'Shotra';
      await packageRepo.save(commissionPkg);
      console.log('✅ Paquete SHOTRA COMISIONES creado:', commissionPkg.id);
    } else if (commissionPkg.isBillable !== false || commissionPkg.description !== USAGE_DESCRIPTION) {
      commissionPkg.isBillable = false;
      commissionPkg.description = USAGE_DESCRIPTION;
      await packageRepo.save(commissionPkg);
      console.log('⚠️ Paquete SHOTRA COMISIONES pasado a contrato de uso:', commissionPkg.id);
    }

    // Rol del contrato de uso: userShotra
    if (userShotraRole) {
      const existingConfig = await configRepo.findOne({
        where: { package: { id: commissionPkg.id }, rol: { id: userShotraRole.id } },
      });
      if (!existingConfig) {
        await configRepo.save(configRepo.create({ price: 0, totalAccount: 1, package: commissionPkg, rol: userShotraRole }));
        console.log('  ✅ Rol userShotra asignado a SHOTRA COMISIONES');
      }
    }

    console.log('✅ Paquete SHOTRA configurado');
  }
}
