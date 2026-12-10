import { DataSource } from 'typeorm';
import { Package } from '../package/entities/package.entity';
import { ConfigurationPackage } from '../configuration-package/entities/configuration-package.entity';
import { Rol } from '../roles/entities/rol.entity';
import { EntityCodeService } from '../entity-codes/services/entity-code.service';
import { EntityCode } from '../entity-codes/entities/entity-code.entity';

export const KOTIZA_BASE_PACKAGE = 'KOTIZA BASE';

export const KOTIZA_USAGE_DESCRIPTION =
  'Contrato de uso de Kotiza: el cotizador para tu negocio (catálogo con precios, cotizaciones de tus clientes y chat para cerrar el trato). Las facturas de Kotiza van ligadas a este contrato y se pagan en FactoNet.';

/**
 * Paquetes de KOTIZA (cotizador inteligente).
 *
 * KOTIZA BASE es el paquete del contrato de uso, igual que SHOTRA y MAGENTA
 * COMISIONES: cada negocio tiene uno desde que se registra, con el rol
 * userKotiza ligado a él (auth/usage-contracts.ts). Si se cancela o suspende
 * por impago, el negocio pierde el acceso; adminInvoices sigue para pagar en
 * FactoNet.
 *
 * price=0 e isBillable=false: hoy Kotiza no cobra. Los planes de Kotiza, cuando
 * se definan, serán paquetes propios y sus facturas irán ligadas al contrato.
 * No sale en la landing: no es un plan que se elige.
 */
export default class KotizaPackagesSeed {
  async run(dataSource: DataSource): Promise<void> {
    const packageRepo = dataSource.getRepository(Package);
    const configRepo = dataSource.getRepository(ConfigurationPackage);
    const rolRepo = dataSource.getRepository(Rol);
    const entityCodeService = new EntityCodeService(dataSource.getRepository(EntityCode));

    let pkg = await packageRepo.findOne({ where: { name: KOTIZA_BASE_PACKAGE } });
    if (!pkg) {
      const code = await entityCodeService.generateCode('Package');
      pkg = packageRepo.create({
        name: KOTIZA_BASE_PACKAGE,
        code,
        displayName: 'KOTIZA BASE',
        description: KOTIZA_USAGE_DESCRIPTION,
        price: 0,
        isBillable: false,
        showInLanding: false,
        displayOrder: 99,
        isHighlighted: false,
        ctaType: 'register',
      });
      pkg.targetApplication = 'Kotiza';
      await packageRepo.save(pkg);
      console.log('✅ Paquete KOTIZA BASE creado:', pkg.id);
    }

    const userRole = await rolRepo.findOne({ where: { strName: 'userKotiza' } });
    if (!userRole) {
      console.warn('⚠️ Rol userKotiza no encontrado: KOTIZA BASE queda sin rol (corre antes initial-applications).');
      return;
    }
    const existingConfig = await configRepo.findOne({
      where: { package: { id: pkg.id }, rol: { id: userRole.id } },
    });
    if (!existingConfig) {
      await configRepo.save(configRepo.create({ price: 0, totalAccount: 1, package: pkg, rol: userRole }));
      console.log('  ✅ Rol userKotiza asignado a KOTIZA BASE');
    }
  }
}
