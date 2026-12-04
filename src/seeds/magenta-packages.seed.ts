import { DataSource } from 'typeorm';
import { Package } from '../package/entities/package.entity';
import { ConfigurationPackage } from '../configuration-package/entities/configuration-package.entity';
import { Rol } from '../roles/entities/rol.entity';
import { EntityCodeService } from '../entity-codes/services/entity-code.service';
import { EntityCode } from '../entity-codes/entities/entity-code.entity';

export const MAGENTA_COMMISSION_PACKAGE = 'MAGENTA COMISIONES';

export const MAGENTA_USAGE_DESCRIPTION =
  'Contrato de uso de Magenta: la herramienta completa, con una comisión por orden de trabajo terminada. Las comisiones se acumulan y se facturan al superar el mínimo; se pagan en FactoNet.';

/**
 * Paquetes de MAGENTA (Maintenance General Tasks).
 *
 * Magenta no tiene planes: el técnico usa toda la app y paga una comisión
 * pequeña por cada OT terminada, configurada por periodo en Configuración →
 * Comisiones.
 *
 * MAGENTA COMISIONES es el paquete del contrato de uso, igual que SHOTRA
 * COMISIONES: cada técnico tiene uno desde que se registra, con el rol
 * tecnicoMagenta ligado a él (auth/usage-contracts.ts). Magenta acumula las
 * comisiones y, al superar el mínimo, emite la factura ligada a ese contrato.
 * price=0 porque el valor es variable; isBillable=false para que el generador
 * mensual de Authoriza no le cree facturas propias (el ciclo de impago aplica
 * igual a las de comisión). No sale en la landing: no es un plan que se elige.
 */
export default class MagentaPackagesSeed {
  async run(dataSource: DataSource): Promise<void> {
    const packageRepo = dataSource.getRepository(Package);
    const configRepo = dataSource.getRepository(ConfigurationPackage);
    const rolRepo = dataSource.getRepository(Rol);
    const entityCodeService = new EntityCodeService(dataSource.getRepository(EntityCode));

    let pkg = await packageRepo.findOne({ where: { name: MAGENTA_COMMISSION_PACKAGE } });
    if (!pkg) {
      const code = await entityCodeService.generateCode('Package');
      pkg = packageRepo.create({
        name: MAGENTA_COMMISSION_PACKAGE,
        code,
        displayName: 'MAGENTA COMISIONES',
        description: MAGENTA_USAGE_DESCRIPTION,
        price: 0,
        isBillable: false,
        showInLanding: false, // interno: no es un plan que el técnico elige
        displayOrder: 99,
        isHighlighted: false,
        ctaType: 'register',
      });
      pkg.targetApplication = 'Magenta';
      await packageRepo.save(pkg);
      console.log('✅ Paquete MAGENTA COMISIONES creado:', pkg.id);
    } else if (pkg.isBillable !== false || pkg.description !== MAGENTA_USAGE_DESCRIPTION) {
      pkg.isBillable = false;
      pkg.description = MAGENTA_USAGE_DESCRIPTION;
      await packageRepo.save(pkg);
      console.log('⚠️ Paquete MAGENTA COMISIONES pasado a contrato de uso:', pkg.id);
    }

    // Rol del contrato de uso: tecnicoMagenta.
    const tecnicoRole = await rolRepo.findOne({ where: { strName: 'tecnicoMagenta' } });
    if (!tecnicoRole) {
      console.warn('⚠️ Rol tecnicoMagenta no encontrado: MAGENTA COMISIONES queda sin rol (corre antes initial-applications).');
      return;
    }
    const existingConfig = await configRepo.findOne({
      where: { package: { id: pkg.id }, rol: { id: tecnicoRole.id } },
    });
    if (!existingConfig) {
      await configRepo.save(configRepo.create({ price: 0, totalAccount: 1, package: pkg, rol: tecnicoRole }));
      console.log('  ✅ Rol tecnicoMagenta asignado a MAGENTA COMISIONES');
    }
  }
}
