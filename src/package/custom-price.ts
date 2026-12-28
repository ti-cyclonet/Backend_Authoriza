import { BadRequestException } from '@nestjs/common';

/** InOut en un servidor del cliente. En la nube es el plan de esos contratos. */
export const INOUT_ONPREM_PACKAGE_NAME = 'INOUT ON-PREMISE';

/** Solo en instalaciones on-premise de InOut (Backend_Inout/onprem): ONPREM_INOUT_PACKAGE=true. */
export function onpremPackageEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return String(env.ONPREM_INOUT_PACKAGE || '').toLowerCase() === 'true';
}

type PackageLike = { name?: string; price?: number | string | null; isBillable?: boolean } | null | undefined;

/** Plan facturable sin precio de lista: el valor se pacta en cada contrato. */
export function hasCustomPrice(pkg: PackageLike): boolean {
  return pkg?.name === INOUT_ONPREM_PACKAGE_NAME && pkg.isBillable !== false;
}

/** Contrato sin cobro: paquete no facturable, o de precio 0 sin un valor pactado. */
export function isFreeContract(pkg: PackageLike, value?: number | string | null): boolean {
  return pkg?.isBillable === false || (Number(pkg?.price) === 0 && !(Number(value) > 0) && !hasCustomPrice(pkg));
}

export function assertCustomValue(pkg: PackageLike, value?: number | string | null): void {
  if (hasCustomPrice(pkg) && !(Number(value) > 0)) {
    throw new BadRequestException(`El plan ${pkg!.name} no tiene precio fijo: indica el valor anual del contrato.`);
  }
}

/** Esos contratos los crea CycloNet: nadie los toma por su cuenta (quedarían en $0). */
export function assertSelfService(pkg: PackageLike): void {
  if (hasCustomPrice(pkg)) {
    throw new BadRequestException('Ese plan se contrata directamente con CycloNet. Escríbenos y te ayudamos.');
  }
}
