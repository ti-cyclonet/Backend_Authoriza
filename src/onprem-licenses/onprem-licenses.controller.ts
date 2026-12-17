import { Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { AdminAuthorizaGuard } from '../platform-costs/admin-authoriza.guard';
import { IssueLicenseDto, OnpremLicensesService } from './onprem-licenses.service';

@Controller('onprem-licenses')
@UseGuards(AdminAuthorizaGuard)
export class OnpremLicensesController {
  constructor(private readonly service: OnpremLicensesService) {}

  @ApiOperation({ summary: 'Emite el archivo de licencia firmado de InOut en sitio para un contrato activo (solo adminAuthoriza)' })
  @Post()
  issue(@Body() dto: IssueLicenseDto, @Req() req: any) {
    const auth = String(req.headers?.authorization || '');
    let who: string | undefined;
    try { who = JSON.parse(Buffer.from(auth.split('.')[1] || '', 'base64url').toString()).email; } catch { /* sin correo */ }
    return this.service.issue(dto, who);
  }
}
