import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AdminAuthorizaGuard } from '../platform-costs/admin-authoriza.guard';
import { InternalKeyGuard } from '../common/guards/internal-key.guard';
import { CommissionsService, SchemeInput } from './commissions.service';

/**
 * Comisiones del ecosistema por periodo.
 * - El administrador de Authoriza configura los esquemas (app + concepto + vigencia + tramos).
 * - Shotra, Magenta e InOut leen el esquema vigente por la ruta interna (x-internal-key).
 */
@Controller('commission-schemes')
export class CommissionsController {
  constructor(
    private readonly service: CommissionsService,
    private readonly jwt: JwtService,
  ) {}

  /** Para los backends del ecosistema: esquema vigente de una app en un mes. */
  @Get('internal/active')
  @UseGuards(InternalKeyGuard)
  active(
    @Query('application') application: string,
    @Query('period') period?: string,
    @Query('concept') concept?: string,
  ) {
    return this.service.active(application, period, concept);
  }

  @Get('catalog')
  @UseGuards(AdminAuthorizaGuard)
  catalog() {
    return this.service.catalog();
  }

  @Get()
  @UseGuards(AdminAuthorizaGuard)
  list(@Query('application') application?: string) {
    return this.service.list(application);
  }

  @Post('simulate')
  @UseGuards(AdminAuthorizaGuard)
  simulate(@Body() body: { amount: number; plan?: string; period?: string }) {
    return this.service.simulate(body?.amount, body?.plan, body?.period);
  }

  @Post()
  @UseGuards(AdminAuthorizaGuard)
  create(@Body() body: SchemeInput, @Req() req: any) {
    return this.service.create(body, this.who(req));
  }

  @Patch(':id')
  @UseGuards(AdminAuthorizaGuard)
  update(@Param('id') id: string, @Body() body: Partial<SchemeInput>) {
    return this.service.update(id, body);
  }

  @Delete(':id')
  @UseGuards(AdminAuthorizaGuard)
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }

  /** Correo del administrador (el guard ya verificó el token). */
  private who(req: any): string | undefined {
    const auth = String(req?.headers?.authorization || '');
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    try {
      return (this.jwt.decode(token) as any)?.email;
    } catch {
      return undefined;
    }
  }
}
