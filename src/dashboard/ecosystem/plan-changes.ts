import { Logger } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { ContractPlanChange } from './ecosystem.entities';

type PackageLike = { id?: string; name?: string; targetApplication?: string } | null | undefined;

/** Deja constancia del cambio. Es solo para indicadores: si falla, el cambio de plan sigue. */
export async function recordPlanChange(
  manager: EntityManager | undefined,
  contractId: string,
  userId: string | undefined,
  from: PackageLike,
  to: PackageLike,
): Promise<void> {
  if (!manager || !userId || !from?.name || !to?.name || from.id === to.id) return;
  try {
    await manager.getRepository(ContractPlanChange).insert({
      contractId, userId, application: to.targetApplication || from.targetApplication || '', fromPackage: from.name, toPackage: to.name,
    });
  } catch (err) {
    new Logger('PlanChanges').warn(`No se guardó el cambio de plan de ${contractId}: ${(err as Error).message}`);
  }
}
