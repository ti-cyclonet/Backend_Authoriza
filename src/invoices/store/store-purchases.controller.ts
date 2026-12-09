import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { InternalOrAdminGuard } from '../../notifications/guards/internal-or-admin.guard';
import { InternalKeyGuard } from '../../common/guards/internal-key.guard';
import { Public } from '../../auth/decorators/public.decorator';
import { StorePurchasesService, StoreEventInput } from './store-purchases.service';

/**
 * Compras con la tienda del celular (App Store / Google Play).
 *  - POST events: solo otro backend del ecosistema (x-internal-key); Kiri lo
 *    llama con cada aviso de RevenueCat.
 *  - GET tenant/:id: la app las muestra a su cliente (x-internal-key o admin).
 *  - GET: control del administrador de Authoriza, con totales.
 */
@Controller('store-purchases')
export class StorePurchasesController {
  constructor(private readonly service: StorePurchasesService) {}

  @Public()
  @UseGuards(InternalKeyGuard)
  @Post('events')
  register(@Body() body: StoreEventInput) {
    return this.service.registerEvent(body);
  }

  @UseGuards(InternalOrAdminGuard)
  @Get('tenant/:tenantId')
  findForTenant(@Param('tenantId') tenantId: string, @Query('application') application?: string, @Query('limit') limit?: string) {
    return this.service.findForTenant(tenantId, application || 'Kiri', Number(limit) || 24);
  }

  @UseGuards(InternalOrAdminGuard)
  @Get()
  list(
    @Query('application') application?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('environment') environment?: string,
    @Query('store') store?: string,
  ) {
    return this.service.list({ application, from, to, environment, store });
  }
}
