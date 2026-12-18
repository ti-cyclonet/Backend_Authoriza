import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { AdminAuthorizaGuard } from '../platform-costs/admin-authoriza.guard';
import { IssueLicenseDto, OnpremLicensesService } from './onprem-licenses.service';
import { InstallerRequester, OnpremInstallersService } from './onprem-installers.service';
import { IssueTrialDto, OnpremTrialsService, TrialInstallerDto } from './onprem-trials.service';

/** Quién hace la petición (el guard ya validó el token). */
function requester(req: any): InstallerRequester {
  const auth = String(req.headers?.authorization || '');
  let payload: any = {};
  try { payload = JSON.parse(Buffer.from(auth.split('.')[1] || '', 'base64url').toString()); } catch { /* sin datos */ }
  const ip = String(req.headers?.['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
  return { email: payload?.email, userId: payload?.sub, ip: ip.slice(0, 64) || undefined };
}

@Controller('onprem-licenses')
@UseGuards(AdminAuthorizaGuard)
export class OnpremLicensesController {
  constructor(
    private readonly service: OnpremLicensesService,
    private readonly installers: OnpremInstallersService,
    private readonly trials: OnpremTrialsService,
  ) {}

  @ApiOperation({ summary: 'Licencia de prueba de InOut en sitio (30 días, todas las funciones) para un cliente nuevo: una por documento y una por instalación' })
  @Post('trial')
  issueTrial(@Body() dto: IssueTrialDto, @Req() req: any) {
    return this.trials.issue(dto, requester(req));
  }

  @ApiOperation({ summary: 'Enlace del instalador (24–48 h) para un cliente en prueba, aún sin contrato; no a quien ya usó su prueba' })
  @Post('trial/installer')
  deliverTrialInstaller(@Body() dto: TrialInstallerDto, @Req() req: any) {
    return this.trials.deliverInstaller(dto, requester(req));
  }

  @ApiOperation({ summary: 'Enlaces del instalador entregados a clientes en prueba (los más recientes primero)' })
  @Get('trials/installers')
  listTrialInstallers(@Query('limit') limit?: string) {
    return this.trials.listInstallerDownloads(Number(limit) || 50);
  }

  @ApiOperation({ summary: 'Licencias de prueba emitidas (las más recientes primero)' })
  @Get('trials')
  listTrials(@Query('limit') limit?: string) {
    return this.trials.list(Number(limit) || 50);
  }

  @ApiOperation({ summary: 'Emite el archivo de licencia firmado de InOut en sitio para un contrato activo (solo adminAuthoriza)' })
  @Post()
  issue(@Body() dto: IssueLicenseDto, @Req() req: any) {
    return this.service.issue(dto, requester(req).email);
  }

  @ApiOperation({ summary: 'Instalador de InOut en sitio: si el contrato puede recibirlo, versiones publicadas e historial de entregas' })
  @Get('installer/:contractId')
  installerStatus(@Param('contractId', ParseUUIDPipe) contractId: string) {
    return this.installers.status(contractId);
  }

  @ApiOperation({ summary: 'Entrega el instalador: enlace firmado de S3 (24–48 h) + licencia .lic del contrato; solo contratos activos y al día' })
  @Post('installer/:contractId')
  deliverInstaller(
    @Param('contractId', ParseUUIDPipe) contractId: string,
    @Body() dto: { validUntil: string; version?: string },
    @Req() req: any,
  ) {
    return this.installers.deliver(contractId, dto, requester(req));
  }
}
