import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { InternalKeyGuard } from '../common/guards/internal-key.guard';
import { BillingProfileService } from './billing-profile.service';

/**
 * Datos con los que CycloNet le factura a un tenant. Solo servidor a
 * servidor (x-internal-key): el tenant llega desde su app (InOut), que ya
 * validó su sesión y su rol y filtró su tenantId.
 */
@ApiTags('Billing profile')
@Controller('billing-profile')
@UseGuards(InternalKeyGuard)
export class BillingProfileController {
  constructor(private readonly service: BillingProfileService) {}

  @Get('tenants/:tenantId')
  get(@Param('tenantId') tenantId: string) {
    return this.service.get(tenantId);
  }

  @Put('tenants/:tenantId')
  save(@Param('tenantId') tenantId: string, @Body() body: any) {
    return this.service.save(tenantId, body);
  }
}
