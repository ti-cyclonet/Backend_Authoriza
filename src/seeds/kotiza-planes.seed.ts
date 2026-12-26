import { DataSource } from 'typeorm';
import { Package } from '../package/entities/package.entity';
import { UsageLimitVariable } from '../usage-limit-variables/entities/usage-limit-variable.entity';
import { ConfigurationPackage } from '../configuration-package/entities/configuration-package.entity';
import { Rol } from '../roles/entities/rol.entity';
import { EntityCodeService } from '../entity-codes/services/entity-code.service';
import { EntityCode } from '../entity-codes/entities/entity-code.entity';

/**
 * Planes pagos de KOTIZA (cotizador inteligente): BÁSICO, NEGOCIO y PRO.
 *
 * El plan Gratis es el contrato de uso KOTIZA BASE (kotiza-packages.seed): se
 * crea al registrarse y no se factura. Kotiza da 30 días del plan NEGOCIO a
 * cada cuenta nueva (lo lleva el backend de Kotiza, no Authoriza).
 *
 * Al contratar uno de estos desde Kotiza (auth/internal/upgrade-plan, con la
 * clave interna y la aceptación de Términos + datos como firma) el contrato
 * nuevo queda activo, reemplaza al de KOTIZA BASE y hereda su rol userKotiza.
 * Las facturas se pagan en FactoNet (rol adminInvoices).
 *
 * Lo que incluye cada plan va en variables de uso (targetApplication Kotiza):
 * Kotiza las lee en contracts/tenant/:id/limits y mandan sobre su copia local
 * (Backend_Cotizador/src/lib/planes.ts). Si cambias un valor aquí, cámbialo
 * también allá.
 *
 * Idempotente: crea lo que falta y corrige las variables. El precio se pone al
 * crear el paquete; en uno que ya existe solo se actualiza si sigue con el
 * precio de lista anterior (`precioAnterior`): un cambio hecho desde el panel
 * no se pisa.
 */
export const KOTIZA_ILIMITADO = 999999;

export type PlanKotiza = 'basico' | 'negocio' | 'pro';

interface DefPlan {
  plan: PlanKotiza;
  name: string;
  description: string;
  precio: { mensual: number; anual: number };
  /** Precio de lista que tenía antes: el paquete que siga con él pasa a `precio`. */
  precioAnterior: { mensual: number; anual: number };
  displayOrder: number;
  isHighlighted: boolean;
  badge: string | null;
}

export const KOTIZA_PLANES: DefPlan[] = [
  {
    plan: 'basico',
    name: 'KOTIZA BÁSICO',
    description: 'Para un negocio: 1 cotizador con tu logo y tus colores (sin la marca Kotiza), hasta 100 cotizaciones al mes, tu QR y tu enlace, y las cotizaciones directo a tu WhatsApp.',
    precio: { mensual: 49900, anual: 499000 },
    precioAnterior: { mensual: 19900, anual: 199000 },
    displayOrder: 1,
    isHighlighted: false,
    badge: null,
  },
  {
    plan: 'negocio',
    name: 'KOTIZA NEGOCIO',
    description: 'Para crecer: hasta 3 cotizadores (sedes o negocios, también de sectores distintos), 400 cotizaciones al mes entre todos y todo lo del Básico. Pruébalo 30 días gratis, sin tarjeta.',
    precio: { mensual: 99900, anual: 999000 },
    precioAnterior: { mensual: 39900, anual: 399000 },
    displayOrder: 2,
    isHighlighted: true,
    badge: 'Más elegido',
  },
  {
    plan: 'pro',
    name: 'KOTIZA PRO',
    description: 'Para varias sedes: hasta 10 cotizadores, cotizaciones sin límite, todo lo del Negocio y soporte prioritario.',
    precio: { mensual: 199900, anual: 1999000 },
    precioAnterior: { mensual: 79900, anual: 799000 },
    displayOrder: 3,
    isHighlighted: false,
    badge: null,
  },
];

export const KOTIZA_VARIABLES: { variableName: string; displayName: string; limitType: 'feature' | 'quantity'; valores: Record<PlanKotiza, number> }[] = [
  { variableName: 'kotizaCotizadores', displayName: 'cotizadores (negocios o sedes)', limitType: 'quantity', valores: { basico: 1, negocio: 3, pro: 10 } },
  { variableName: 'kotizaCotizacionesMes', displayName: 'cotizaciones al mes', limitType: 'quantity', valores: { basico: 100, negocio: 400, pro: KOTIZA_ILIMITADO } },
  { variableName: 'kotizaSinMarca', displayName: 'Cotizador sin la marca Kotiza', limitType: 'feature', valores: { basico: 1, negocio: 1, pro: 1 } },
  { variableName: 'kotizaSoportePrioritario', displayName: 'Soporte prioritario', limitType: 'feature', valores: { basico: 0, negocio: 0, pro: 1 } },
];

export default class KotizaPlanesSeed {
  async run(dataSource: DataSource): Promise<void> {
    const packageRepo = dataSource.getRepository(Package);
    const ulvRepo = dataSource.getRepository(UsageLimitVariable);
    const configRepo = dataSource.getRepository(ConfigurationPackage);
    const rolRepo = dataSource.getRepository(Rol);
    const entityCodeService = new EntityCodeService(dataSource.getRepository(EntityCode));
    const rol = await rolRepo.findOne({ where: { strName: 'userKotiza' } });

    for (const def of KOTIZA_PLANES) {
      let pkg = await packageRepo.findOne({ where: { name: def.name } });
      if (!pkg) {
        pkg = packageRepo.create({
          name: def.name,
          code: await entityCodeService.generateCode('Package'),
          displayName: def.name,
          description: def.description,
          price: def.precio.mensual,
          annualPrice: def.precio.anual,
          isBillable: true,
          showInLanding: true,
          displayOrder: def.displayOrder,
          isHighlighted: def.isHighlighted,
          badge: def.badge,
          ctaLabel: 'Elegir plan',
          ctaType: 'register',
        });
        pkg.targetApplication = 'Kotiza';
        await packageRepo.save(pkg);
        console.log(`✅ Paquete ${def.name} creado:`, pkg.id);
      } else if (Number(pkg.price) === def.precioAnterior.mensual && Number(pkg.annualPrice) === def.precioAnterior.anual) {
        pkg.price = def.precio.mensual;
        pkg.annualPrice = def.precio.anual;
        await packageRepo.save(pkg);
        console.log(`✅ Paquete ${def.name}: precio actualizado a ${def.precio.mensual} / ${def.precio.anual}`);
      }

      for (const v of KOTIZA_VARIABLES) {
        const valor = { variableName: v.variableName, displayName: v.displayName, limitType: v.limitType, maxValue: v.valores[def.plan], targetApplication: 'Kotiza' };
        const existing = await ulvRepo.findOne({ where: { packageId: pkg.id, variableName: v.variableName } });
        if (!existing) {
          await ulvRepo.save(ulvRepo.create({ ...valor, packageId: pkg.id }));
        } else if (existing.limitType !== valor.limitType || existing.maxValue !== valor.maxValue || existing.displayName !== valor.displayName) {
          Object.assign(existing, valor);
          await ulvRepo.save(existing);
        }
      }

      if (!rol) {
        console.warn(`⚠️ Rol userKotiza no encontrado: ${def.name} queda sin rol (corre antes initial-applications).`);
        continue;
      }
      const config = await configRepo.findOne({ where: { package: { id: pkg.id }, rol: { id: rol.id } } });
      if (!config) {
        await configRepo.save(configRepo.create({ price: 0, totalAccount: 1, package: pkg, rol }));
        console.log(`  ✅ Rol userKotiza asignado a ${def.name}`);
      }
    }
  }
}
