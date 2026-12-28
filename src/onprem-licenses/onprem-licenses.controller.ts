import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { AdminAuthorizaGuard } from '../platform-costs/admin-authoriza.guard';
import { IssueLicenseDto, OnpremLicensesService } from './onprem-licenses.service';
import { DeliverInstallerDto, InstallerRequester, OnpremInstallersService } from './onprem-installers.service';
import { IssueTrialDto, OnpremTrialsService, TrialInstallerDto } from './onprem-trials.service';
import { ManualRequestDto, OnpremRequestsService, SendInstallerDto } from './onprem-requests.service';
import { OnpremRequestStatus } from './onprem-trial-request.entity';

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
    private readonly requests: OnpremRequestsService,
  ) {}

  @ApiOperation({ summary: 'Licencia de prueba de InOut en sitio (30 días, todas las funciones) para un cliente nuevo: una por documento y una por instalación' })
  @Post('trial')
  async issueTrial(@Body() dto: IssueTrialDto, @Req() req: any) {
    const issued = await this.trials.issue(dto, requester(req));
    await this.requests.markLicensed(dto.documentNumber);
    return issued;
  }

  // ─── Solicitudes de «InOut en mi servidor» ─────────────────────────────

  @ApiOperation({ summary: 'Solicitudes de InOut en sitio: open = esperan instalador o licencia; all = todas' })
  @Get('requests')
  listRequests(@Query('scope') scope?: string, @Query('limit') limit?: string) {
    return this.requests.list(scope === 'all' ? 'all' : 'open', Number(limit) || 100);
  }

  @ApiOperation({ summary: 'Cuántas solicitudes esperan el instalador (PENDING) y cuántas la licencia (INSTALLER_SENT)' })
  @Get('requests/counts')
  requestCounts() {
    return this.requests.counts();
  }

  @ApiOperation({ summary: 'Registra una solicitud que llegó por otro canal (WhatsApp, llamada, correo)' })
  @Post('requests')
  createRequest(@Body() dto: ManualRequestDto, @Req() req: any) {
    return this.requests.createManual(dto, requester(req));
  }

  @ApiOperation({ summary: 'Cambia el estado (p. ej. descartar o reabrir) o la nota interna de una solicitud' })
  @Patch('requests/:id')
  updateRequest(@Param('id', ParseUUIDPipe) id: string, @Body() dto: { status?: OnpremRequestStatus; notes?: string }) {
    return this.requests.update(id, dto);
  }

  @ApiOperation({ summary: 'Vista previa del correo del instalador (con enlace de ejemplo)' })
  @Post('requests/:id/preview')
  previewRequestEmail(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SendInstallerDto) {
    return this.requests.emailPreview(id, dto);
  }

  @ApiOperation({ summary: 'Genera el enlace del instalador y se lo envía al cliente con el instructivo adjunto' })
  @Post('requests/:id/send-installer')
  sendRequestInstaller(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SendInstallerDto, @Req() req: any) {
    return this.requests.sendInstaller(id, dto, requester(req));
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

  @ApiOperation({ summary: 'Emite el archivo de licencia firmado de InOut en sitio para un contrato activo, amarrado al código de su instalación (solo adminAuthoriza)' })
  @Post()
  issue(@Body() dto: IssueLicenseDto, @Req() req: any) {
    return this.service.issue(dto, requester(req).email);
  }

  @ApiOperation({ summary: 'Instalador de InOut en sitio: si el contrato puede recibirlo, versiones publicadas e historial de entregas' })
  @Get('installer/:contractId')
  installerStatus(@Param('contractId', ParseUUIDPipe) contractId: string) {
    return this.installers.status(contractId);
  }

  @ApiOperation({ summary: 'Entrega el instalador (enlace firmado de S3, 24–48 h) y, con validUntil y el código de la instalación, la licencia .lic amarrada a ese servidor; solo contratos activos y al día' })
  @Post('installer/:contractId')
  deliverInstaller(
    @Param('contractId', ParseUUIDPipe) contractId: string,
    @Body() dto: DeliverInstallerDto,
    @Req() req: any,
  ) {
    return this.installers.deliver(contractId, dto, requester(req));
  }
}
