import { DataSource } from 'typeorm';
import { Package } from '../package/entities/package.entity';
import { UsageLimitVariable } from '../usage-limit-variables/entities/usage-limit-variable.entity';
import { ConfigurationPackage } from '../configuration-package/entities/configuration-package.entity';
import { Rol } from '../roles/entities/rol.entity';
import { EntityCodeService } from '../entity-codes/services/entity-code.service';
import { EntityCode } from '../entity-codes/entities/entity-code.entity';

/**
 * Paquetes de SHOTRA (Short Trades) — marketplace de servicios profesionales.
 *
 * ENFOQUE DE PLANES (revisado): el negocio vive de la COMISIÓN por transacción,
 * así que el VOLUMEN de la actividad (solicitudes, propuestas, mensajería,
 * contratos) es ILIMITADO para TODOS — limitarlo mataría el corazón transaccional
 * de la app. Los planes NO se venden capando volumen, sino por "beneficios de
 * impacto" que hacen que el ofertante gane más, más rápido y con más confianza:
 *
 * - SHOTRA FREE: volumen ilimitado + funciones base. Comisión estándar (10%).
 * - SHOTRA PRO ($25.000/mes): volumen ilimitado + beneficios de impacto
 *   (perfil destacado, matching prioritario, insignia verificado, analytics,
 *   portafolio ampliado) + COMISIÓN REDUCIDA (5%). El ahorro de comisión por sí
 *   solo paga la mensualidad a partir de ~$500.000/mes facturados.
 *
 * NOTA: nSolicitudes / nPropuestas se conservan como variables informativas con
 * valor "ilimitado" (99999) en AMBOS planes. NO deben usarse como tope de
 * bloqueo en Shotra. La diferencia PRO vs FREE está en las features de impacto
 * y en la tasa de comisión (CommissionRule en el backend de Shotra).
 *
 * El acceso admin completo a Shotra para el usuario interno lo otorga el paquete
 * CYCLON PLUS [+] (cyclon-plus-package.seed.ts), no un paquete SHOTRA DEV.
 */
const RETIRED_PRO_DESCRIPTION =
  'Retirado. Shotra no tiene planes: todos usan la app completa y pagan la misma comisión por servicio completado.';
const USAGE_DESCRIPTION =
  'Contrato de uso de Shotra: la app completa, con una comisión por servicio completado. Las comisiones se acumulan y se facturan al superar el mínimo; se pagan en FactoNet.';

export default class ShotraPackagesSeed {
  async run(dataSource: DataSource): Promise<void> {
    const packageRepo = dataSource.getRepository(Package);
    const ulvRepo = dataSource.getRepository(UsageLimitVariable);
    const configRepo = dataSource.getRepository(ConfigurationPackage);
    const rolRepo = dataSource.getRepository(Rol);
    const entityCodeRepo = dataSource.getRepository(EntityCode);
    const entityCodeService = new EntityCodeService(entityCodeRepo);

    // ================================================================
    // PAQUETE 1: SHOTRA FREE (RETIRADO)
    // Shotra ya no usa paquete gratuito: al registrarse el usuario recibe el
    // rol userShotra SIN contrato, usa toda la app y paga comisión desde el
    // primer servicio (ver auth/base-apps.ts). El paquete se conserva solo por
    // los contratos que ya existen; no sale en la landing ni se ofrece.
    // ================================================================
    const freePackageName = 'SHOTRA FREE';
    let freePkg = await packageRepo.findOne({ where: { name: freePackageName } });

    if (!freePkg) {
      const code = await entityCodeService.generateCode('Package');
      freePkg = packageRepo.create({
        name: freePackageName,
        code,
        displayName: 'SHOTRA FREE',
        description:
          'Retirado. Shotra no usa paquete gratuito: el acceso base (toda la app, comisión estándar por servicio completado) se da al registrarse, sin contrato. Se conserva por los contratos existentes.',
        price: 0,
        isBillable: false,
        showInLanding: false,
        displayOrder: 1,
        isHighlighted: false,
      });
      freePkg.targetApplication = 'Shotra';
      await packageRepo.save(freePkg);
      console.log('✅ Paquete SHOTRA FREE creado:', freePkg.id);
    } else {
      // Ya existe: se retira (fuera de la landing y sin botón de registro).
      freePkg.description =
        'Retirado. Shotra no usa paquete gratuito: el acceso base (toda la app, comisión estándar por servicio completado) se da al registrarse, sin contrato. Se conserva por los contratos existentes.';
      freePkg.price = 0;
      freePkg.isBillable = false;
      freePkg.showInLanding = false;
      freePkg.ctaLabel = null as any;
      freePkg.ctaType = null as any;
      await packageRepo.save(freePkg);
      console.log('⚠️ Paquete SHOTRA FREE retirado (solo contratos existentes):', freePkg.id);
    }

    // Variables del plan FREE
    // VOLUMEN ILIMITADO para todos (el negocio vive de la comisión por
    // transacción; no se capa la actividad). Solo cambian los beneficios de
    // impacto y la comisión.
    const freeVariables = [
      // Volumen: ilimitado (informativo, NO usar como tope de bloqueo)
      { variableName: 'nSolicitudes', displayName: 'Solicitudes ilimitadas', maxValue: 99999, limitType: 'quantity' },
      { variableName: 'nPropuestas', displayName: 'Propuestas ilimitadas', maxValue: 99999, limitType: 'quantity' },
      // Features base (incluidas para todos)
      { variableName: 'basicMessaging', displayName: 'Mensajería', maxValue: 1, limitType: 'feature' },
      { variableName: 'basicProfile', displayName: 'Perfil profesional', maxValue: 1, limitType: 'feature' },
      { variableName: 'ratings', displayName: 'Evaluaciones', maxValue: 1, limitType: 'feature' },
      { variableName: 'unlimitedProposals', displayName: 'Propuestas ilimitadas', maxValue: 1, limitType: 'feature' },
      // Beneficios de impacto (exclusivos de PRO → deshabilitados en FREE)
      { variableName: 'priorityMatching', displayName: 'Matching prioritario', maxValue: 0, limitType: 'feature' },
      { variableName: 'featuredProvider', displayName: 'Perfil destacado', maxValue: 0, limitType: 'feature' },
      { variableName: 'analytics', displayName: 'Analytics de rendimiento', maxValue: 0, limitType: 'feature' },
      { variableName: 'verifiedBadge', displayName: 'Insignia verificado', maxValue: 0, limitType: 'feature' },
      { variableName: 'portfolioShowcase', displayName: 'Portafolio ampliado', maxValue: 0, limitType: 'feature' },
      { variableName: 'reducedCommission', displayName: 'Comisión reducida (5%)', maxValue: 0, limitType: 'feature' },
    ];

    for (const varData of freeVariables) {
      const existing = await ulvRepo.findOne({ where: { packageId: freePkg.id, variableName: varData.variableName } });
      if (!existing) {
        await ulvRepo.save(ulvRepo.create({ ...varData, targetApplication: 'Shotra', packageId: freePkg.id }));
      } else if (existing.limitType !== varData.limitType || existing.maxValue !== varData.maxValue) {
        existing.limitType = varData.limitType;
        existing.maxValue = varData.maxValue;
        existing.displayName = varData.displayName;
        await ulvRepo.save(existing);
      }
    }
    console.log('  ✅ Variables SHOTRA FREE configuradas');

    // Rol para SHOTRA FREE
    const userShotraRole = await rolRepo.findOne({ where: { strName: 'userShotra' } });
    if (userShotraRole) {
      const existingConfig = await configRepo.findOne({
        where: { package: { id: freePkg.id }, rol: { id: userShotraRole.id } },
      });
      if (!existingConfig) {
        await configRepo.save(configRepo.create({ price: 0, totalAccount: 1, package: freePkg, rol: userShotraRole }));
        console.log('  ✅ Rol userShotra asignado a SHOTRA FREE');
      }
    }

    // ================================================================
    // PAQUETE 2: SHOTRA PRO (RETIRADO)
    // Shotra no tiene planes: todos usan la app completa y pagan la misma
    // comisión. El paquete se conserva por los contratos que existieron; el
    // seed de contratos de uso (usage-contracts.seed.ts) cancela los activos.
    // ================================================================
    const proPackageName = 'SHOTRA PRO';
    let proPkg = await packageRepo.findOne({ where: { name: proPackageName } });

    if (!proPkg) {
      const code = await entityCodeService.generateCode('Package');
      proPkg = packageRepo.create({
        name: proPackageName,
        code,
        displayName: 'SHOTRA PRO',
        description: RETIRED_PRO_DESCRIPTION,
        price: 25000,
        isBillable: true,
        showInLanding: false,
        displayOrder: 2,
        isHighlighted: false,
        ctaType: 'register',
      });
      proPkg.targetApplication = 'Shotra';
      await packageRepo.save(proPkg);
      console.log('✅ Paquete SHOTRA PRO creado:', proPkg.id);
    } else {
      // Ya existe: se retira (no sale en la landing ni se ofrece).
      proPkg.description = RETIRED_PRO_DESCRIPTION;
      proPkg.showInLanding = false;
      proPkg.isHighlighted = false;
      (proPkg as any).ctaLabel = null;
      await packageRepo.save(proPkg);
      console.log('⚠️ Paquete SHOTRA PRO retirado:', proPkg.id);
    }

    // Variables del plan PRO. VOLUMEN ilimitado (igual que FREE: no se capa la
    // actividad). La diferencia real de PRO son los BENEFICIOS DE IMPACTO
    // (todos habilitados) y la comisión reducida.
    const proVariables = [
      // Volumen: ilimitado (igual que FREE)
      { variableName: 'nSolicitudes', displayName: 'Solicitudes ilimitadas', maxValue: 99999, limitType: 'quantity' },
      { variableName: 'nPropuestas', displayName: 'Propuestas ilimitadas', maxValue: 99999, limitType: 'quantity' },
      // Features base
      { variableName: 'basicMessaging', displayName: 'Mensajería', maxValue: 1, limitType: 'feature' },
      { variableName: 'basicProfile', displayName: 'Perfil profesional', maxValue: 1, limitType: 'feature' },
      { variableName: 'ratings', displayName: 'Evaluaciones', maxValue: 1, limitType: 'feature' },
      { variableName: 'unlimitedProposals', displayName: 'Propuestas ilimitadas', maxValue: 1, limitType: 'feature' },
      // Beneficios de impacto (exclusivos de PRO)
      { variableName: 'priorityMatching', displayName: 'Matching prioritario', maxValue: 1, limitType: 'feature' },
      { variableName: 'featuredProvider', displayName: 'Perfil destacado', maxValue: 1, limitType: 'feature' },
      { variableName: 'analytics', displayName: 'Analytics de rendimiento', maxValue: 1, limitType: 'feature' },
      { variableName: 'verifiedBadge', displayName: 'Insignia verificado', maxValue: 1, limitType: 'feature' },
      { variableName: 'portfolioShowcase', displayName: 'Portafolio ampliado', maxValue: 1, limitType: 'feature' },
      { variableName: 'reducedCommission', displayName: 'Comisión reducida (5%)', maxValue: 1, limitType: 'feature' },
    ];

    for (const varData of proVariables) {
      const existing = await ulvRepo.findOne({ where: { packageId: proPkg.id, variableName: varData.variableName } });
      if (!existing) {
        await ulvRepo.save(ulvRepo.create({ ...varData, targetApplication: 'Shotra', packageId: proPkg.id }));
      } else if (existing.limitType !== varData.limitType || existing.maxValue !== varData.maxValue) {
        existing.limitType = varData.limitType;
        existing.maxValue = varData.maxValue;
        existing.displayName = varData.displayName;
        await ulvRepo.save(existing);
      }
    }
    console.log('  ✅ Variables SHOTRA PRO configuradas');

    // Rol para SHOTRA PRO
    const adminShotraRole = await rolRepo.findOne({ where: { strName: 'adminShotra' } });
    if (adminShotraRole) {
      const existingConfig = await configRepo.findOne({
        where: { package: { id: proPkg.id }, rol: { id: adminShotraRole.id } },
      });
      if (!existingConfig) {
        await configRepo.save(configRepo.create({ price: 0, totalAccount: 1, package: proPkg, rol: adminShotraRole }));
        console.log('  ✅ Rol adminShotra asignado a SHOTRA PRO');
      }
    }

    // ================================================================
    // PAQUETE 3: SHOTRA COMISIONES (contrato de uso)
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

    console.log('✅ Paquetes SHOTRA configurados');
  }
}
