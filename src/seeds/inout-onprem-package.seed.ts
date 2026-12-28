import { DataSource } from 'typeorm';
import { Package } from '../package/entities/package.entity';
import { UsageLimitVariable } from '../usage-limit-variables/entities/usage-limit-variable.entity';
import { ConfigurationPackage } from '../configuration-package/entities/configuration-package.entity';
import { Rol } from '../roles/entities/rol.entity';
import { EntityCodeService } from '../entity-codes/services/entity-code.service';
import { EntityCode } from '../entity-codes/entities/entity-code.entity';
import { INOUT_ONPREM_PACKAGE_NAME, onpremPackageEnabled } from '../package/custom-price';


/**
 * Paquete de InOut para instalaciones en un servidor propio (red privada / VPN),
 * todo ilimitado. No se muestra en el landing ni en los cambios de plan.
 *  - En el servidor del cliente (ONPREM_INOUT_PACKAGE=true): sin facturación, el
 *    contrato se activa al confirmar el registro.
 *  - En la nube: es el plan con el que CycloNet crea el contrato del cliente. Se
 *    factura por el valor pactado en el contrato (no tiene precio de lista).
 */
export default class InoutOnpremPackageSeed {
  async run(dataSource: DataSource): Promise<void> {
    const local = onpremPackageEnabled();

    const packageRepo = dataSource.getRepository(Package);
    const ulvRepo = dataSource.getRepository(UsageLimitVariable);
    const configRepo = dataSource.getRepository(ConfigurationPackage);
    const rolRepo = dataSource.getRepository(Rol);
    const entityCodeService = new EntityCodeService(dataSource.getRepository(EntityCode));

    let pkg = await packageRepo.findOne({ where: { name: INOUT_ONPREM_PACKAGE_NAME } });
    if (!pkg) {
      pkg = packageRepo.create({
        name: INOUT_ONPREM_PACKAGE_NAME,
        code: await entityCodeService.generateCode('Package'),
        displayName: 'InOut On-Premise',
        description: local
          ? 'Instalación de InOut en un servidor propio: todos los módulos, sin límites y sin facturación de CycloNet.'
          : 'InOut en el servidor del cliente: todos los módulos y sin límites. El valor se pacta en cada contrato.',
        price: 0,
        isBillable: !local,
        showInLanding: false,
        displayOrder: 99,
        isHighlighted: false,
      });
      pkg.targetApplication = 'Inout';
      await packageRepo.save(pkg);
      console.log('✅ Paquete INOUT ON-PREMISE creado:', pkg.id);
    }

    const roles: Array<[string, number]> = [
      ['adminInout', 999999],
      ['operatorInout', 999999],
      ['viewerInout', 999999],
      ['clienteInout', 999999],
    ];
    for (const [strName, totalAccount] of roles) {
      const rol = await rolRepo.findOne({ where: { strName } });
      if (!rol) continue;
      const existing = await configRepo.findOne({ where: { package: { id: pkg.id }, rol: { id: rol.id } } });
      if (!existing) await configRepo.save(configRepo.create({ price: 0, totalAccount, package: pkg, rol }));
    }

    // nDiasUso = 0: sin límite de tiempo; 999999 = ilimitado.
    const variables: Array<[string, string, number]> = [
      ['nDiasUso', 'Límite Temporal de Uso (días)', 0],
      ['nMateriales', 'Materiales', 999999],
      ['nMaterialesT', 'Materiales Compuestos', 999999],
      ['nProductos', 'Productos', 999999],
      ['nLotes', 'Lotes de Producción', 999999],
      ['nClientes', 'Clientes', 999999],
      ['nVentas', 'Ventas', 999999],
      ['nPedidos', 'Pedidos', 999999],
      ['nSesionesCap', 'Sesiones de Capacitación', 999999],
      ['nProveedores', 'Proveedores', 999999],
      ['nAIQueries', 'Consultas IA (CYCLON Assistant)', 999999],
      ['nAIPredictions', 'Predicciones de Demanda', 999999],
      ['nAIReports', 'Reportes Inteligentes', 999999],
    ];
    for (const [variableName, displayName, maxValue] of variables) {
      const existing = await ulvRepo.findOne({ where: { packageId: pkg.id, variableName } });
      if (!existing) {
        await ulvRepo.save(ulvRepo.create({ variableName, displayName, maxValue, targetApplication: 'Inout', limitType: 'quantity', packageId: pkg.id }));
      }
    }
  }
}
