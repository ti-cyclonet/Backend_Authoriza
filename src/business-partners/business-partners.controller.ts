import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Public } from '../auth/decorators/public.decorator';
import { AdminAuthorizaGuard } from '../platform-costs/admin-authoriza.guard';
import { BusinessPartnersService, PartnerInput, PolicyInput } from './business-partners.service';

/**
 * Socios comerciales.
 * - La landing valida el código que escribe el cliente (ruta pública, limitada).
 * - El administrador de Authoriza gestiona los socios, las políticas de
 *   comisión y los clientes que trajo cada uno.
 */
@Controller('business-partners')
export class BusinessPartnersController {
  constructor(
    private readonly service: BusinessPartnersService,
    private readonly jwt: JwtService,
  ) {}

  @Public()
  @Get('check')
  check(@Query('code') code: string, @Req() req: any) {
    const ip = String(req.headers?.['x-forwarded-for'] || req.ip || 'unknown').split(',')[0].trim();
    return this.service.checkCode(code, ip);
  }

  @Get()
  @UseGuards(AdminAuthorizaGuard)
  list() {
    return this.service.listPartners();
  }

  @Post()
  @UseGuards(AdminAuthorizaGuard)
  create(@Body() body: PartnerInput, @Req() req: any) {
    return this.service.createPartner(body, this.who(req));
  }

  // Políticas (antes de ':id' para que no las tome como un socio)
  @Get('policies')
  @UseGuards(AdminAuthorizaGuard)
  policies(@Query('partnerId') partnerId?: string) {
    return this.service.listPolicies(partnerId);
  }

  @Post('policies')
  @UseGuards(AdminAuthorizaGuard)
  createPolicy(@Body() body: PolicyInput, @Req() req: any) {
    return this.service.createPolicy(body, this.who(req));
  }

  @Patch('policies/:id')
  @UseGuards(AdminAuthorizaGuard)
  updatePolicy(@Param('id', ParseUUIDPipe) id: string, @Body() body: Partial<PolicyInput>) {
    return this.service.updatePolicy(id, body);
  }

  @Delete('policies/:id')
  @UseGuards(AdminAuthorizaGuard)
  deletePolicy(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.deletePolicy(id);
  }

  // Clientes traídos por un socio
  @Get('referrals/by-contract/:contractId')
  @UseGuards(AdminAuthorizaGuard)
  byContract(@Param('contractId', ParseUUIDPipe) contractId: string) {
    return this.service.referralForContract(contractId);
  }

  @Post('referrals')
  @UseGuards(AdminAuthorizaGuard)
  assign(@Body() body: { contractId?: string; contractCode?: string; code: string; reason?: string }, @Req() req: any) {
    return this.service.assignByAdmin(body, this.who(req));
  }

  @Post('referrals/:id/reevaluate')
  @UseGuards(AdminAuthorizaGuard)
  reevaluate(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.reevaluate(id);
  }

  @Get(':id')
  @UseGuards(AdminAuthorizaGuard)
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.getPartner(id);
  }

  @Patch(':id')
  @UseGuards(AdminAuthorizaGuard)
  update(@Param('id', ParseUUIDPipe) id: string, @Body() body: Partial<PartnerInput>) {
    return this.service.updatePartner(id, body);
  }

  private who(req: any): string | null {
    try {
      const token = String(req.headers?.authorization || '').replace(/^Bearer /, '');
      const p: any = this.jwt.decode(token);
      return p?.email || p?.strUserName || p?.sub || null;
    } catch {
      return null;
    }
  }
}
