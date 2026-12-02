import { DataSource } from 'typeorm';
import { Package } from '../package/entities/package.entity';
import { ConfigurationPackage } from '../configuration-package/entities/configuration-package.entity';
import { Rol } from '../roles/entities/rol.entity';
import { EntityCodeService } from '../entity-codes/services/entity-code.service';
import { EntityCode } from '../entity-codes/entities/entity-code.entity';

export const MAGENTA_COMMISSION_PACKAGE = 'MAGENTA COMISIONES';

/**
 * Paquetes de MAGENTA (Maintenance General Tasks).
 *
 * Magenta NO tiene paquete gratuito ni planes que habiliten funciones: al
 * registrarse, el técnico recibe el rol tecnicoMagenta sin contrato y usa
 * toda la app (ver auth/base-apps.ts). Magenta cobra una comisión pequeña por
 * cada OT terminada, configurada por periodo en Configuración → Comisiones.
 *
 * MAGENTA COMISIONES es el contenedor facturable de esas comisiones, igual que
 * SHOTRA COMISIONES: Magenta crea (perezosamente) un contrato de este paquete
 * por técnico cuando su acumulado del mes supera el umbral, y emite ahí la
 * factura mensual. price=0 porque el valor es variable (lo define Magenta);
 * isBillable=true para que entre al ciclo de facturas de Authoriza (payday,
 * mora, suspensión). No sale en la landing: no es un plan que se elige.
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
        description: 'Facturación mensual de las comisiones de Magenta por órdenes de trabajo terminadas.',
        price: 0,
        isBillable: true,
        showInLanding: false, // interno: no es un plan que el técnico elige
        displayOrder: 99,
        isHighlighted: false,
        ctaType: 'register',
      });
      pkg.targetApplication = 'Magenta';
      await packageRepo.save(pkg);
      console.log('✅ Paquete MAGENTA COMISIONES creado:', pkg.id);
    } else {
      console.log('⚠️ Paquete MAGENTA COMISIONES ya existe con ID:', pkg.id);
    }

    // Rol del contrato de comisiones: el mismo del acceso base (cualquier
    // técnico puede tener contrato de comisiones).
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
