import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AdminAuthorizaGuard } from '../platform-costs/admin-authoriza.guard';
import { InternalKeyGuard } from '../common/guards/internal-key.guard';
import { PartnerLiquidationsService } from './partner-liquidations.service';

/**
 * Liquidaciones de comisiones de los socios comerciales.
 * - El administrador de Authoriza las revisa, ajusta la retención y registra el pago.
 * - FactoNet lee por la ruta interna lo que falta contabilizar y avisa cuando lo hizo.
 */
@Controller('partner-liquidations')
export class PartnerLiquidationsController {
  constructor(
    private readonly service: PartnerLiquidationsService,
    private readonly jwt: JwtService,
  ) {}

  // FactoNet (x-internal-key)
  @Get('internal/pending-accounting')
  @UseGuards(InternalKeyGuard)
  pendingAccounting() {
    return this.service.pendingAccounting();
  }

  @Post('internal/:id/accounted')
  @UseGuards(InternalKeyGuard)
  accounted(@Param('id', ParseUUIDPipe) id: string, @Body() body: { kind: 'CAUSACION' | 'PAGO'; voucher: string }) {
    return this.service.markAccounted(id, body?.kind, body?.voucher);
  }

  // Administrador
  @Get()
  @UseGuards(AdminAuthorizaGuard)
  list(@Query('status') status?: string, @Query('partnerId') partnerId?: string) {
    return this.service.list(status, partnerId);
  }

  /** Causa y liquida ya (lo mismo que hace el cron el día 1). */
  @Post('run')
  @UseGuards(AdminAuthorizaGuard)
  async run(@Body() body: { period?: string }) {
    const accruals = await this.service.runAccruals();
    const liquidations = await this.service.runLiquidations(body?.period || undefined);
    return { accruals, ...liquidations };
  }

  @Get(':id')
  @UseGuards(AdminAuthorizaGuard)
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id);
  }

  @Patch(':id/retention')
  @UseGuards(AdminAuthorizaGuard)
  retention(@Param('id', ParseUUIDPipe) id: string, @Body() body: { retentionPercent: number }) {
    return this.service.setRetention(id, body?.retentionPercent);
  }

  @Post(':id/pay')
  @UseGuards(AdminAuthorizaGuard)
  pay(@Param('id', ParseUUIDPipe) id: string, @Body() body: { paidAt?: string; reference?: string; notes?: string }, @Req() req: any) {
    return this.service.pay(id, body || {}, this.who(req));
  }

  private who(req: any): string | null {
    try {
      const p: any = this.jwt.decode(String(req.headers?.authorization || '').replace(/^Bearer /, ''));
      return p?.email || p?.strUserName || p?.sub || null;
    } catch {
      return null;
    }
  }
}
