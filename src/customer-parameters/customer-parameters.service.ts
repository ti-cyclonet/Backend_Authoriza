import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { CustomerParameter } from './entities/customer-parameter.entity';
import { CreateCustomerParameterDto, UpdateCustomerParameterDto } from './dto/customer-parameter.dto';

/**
 * Quién pide: su cuenta (tenantId del JWT) y si es administrador de la
 * plataforma. El catálogo tiene parámetros compartidos (tenantId null, los
 * crea la plataforma) y los propios de cada cuenta, que solo ve esa cuenta.
 */
export interface ParameterScope {
  account: string | undefined;
  platformAdmin: boolean;
}

@Injectable()
export class CustomerParametersService {
  constructor(
    @InjectRepository(CustomerParameter)
    private customerParameterRepository: Repository<CustomerParameter>,
  ) {}

  /** La plataforma crea compartidos; una cuenta, solo para ella. */
  async createParameter(createDto: CreateCustomerParameterDto, scope: ParameterScope): Promise<CustomerParameter> {
    if (!scope.platformAdmin && !scope.account) throw new ForbiddenException('No tienes permiso sobre este recurso.');
    const tenantId = scope.platformAdmin ? null : scope.account!;
    const parameter = this.customerParameterRepository.create({ ...createDto, tenantId: tenantId as any });
    return await this.customerParameterRepository.save(parameter);
  }

  /** La plataforma ve todo; una cuenta, los compartidos y los suyos. */
  async findAll(scope: ParameterScope): Promise<CustomerParameter[]> {
    const where = scope.platformAdmin
      ? {}
      : scope.account
        ? [{ tenantId: IsNull() }, { tenantId: scope.account }]
        : { tenantId: IsNull() };
    return await this.customerParameterRepository.find({ where: where as any, order: { createdAt: 'DESC' } });
  }

  async updateParameter(id: string, updateDto: UpdateCustomerParameterDto, scope: ParameterScope): Promise<CustomerParameter> {
    await this.ownedOrThrow(id, scope);
    await this.customerParameterRepository.update(id, updateDto);
    return (await this.customerParameterRepository.findOne({ where: { id } }))!;
  }

  async deleteParameter(id: string, scope: ParameterScope): Promise<void> {
    await this.ownedOrThrow(id, scope);
    await this.customerParameterRepository.delete(id);
  }

  /** Un compartido solo lo cambia la plataforma; uno de cuenta, esa cuenta. Ajenos: 404. */
  private async ownedOrThrow(id: string, scope: ParameterScope): Promise<CustomerParameter> {
    const parameter = await this.customerParameterRepository.findOne({ where: { id } });
    if (!parameter) throw new NotFoundException(`Parameter with ID ${id} not found`);
    if (scope.platformAdmin) return parameter;
    if (!parameter.tenantId) throw new ForbiddenException('Los parámetros compartidos solo los cambia la administración de Authoriza.');
    if (parameter.tenantId !== scope.account) throw new NotFoundException(`Parameter with ID ${id} not found`);
    return parameter;
  }
}
