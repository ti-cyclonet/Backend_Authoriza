import { Controller, Get, Post, Body, Param, NotFoundException, Req } from '@nestjs/common';
import { AccountScope } from '../common/access/account-scope.service';
import { BasicDataService } from './basic-data.service';
import { CreateBasicDataDto } from './dto/create-basic-data.dto';
import { ApiTags, ApiOperation } from '@nestjs/swagger';

@ApiTags('Basic Data')
@Controller('basic-data')
export class BasicDataController {
  constructor(
    private readonly basicDataService: BasicDataService,
    private readonly scope: AccountScope,
  ) {}

  @ApiOperation({ summary: 'Create basic data for a user' })
  @Post(':userId')
  async create(@Param('userId') userId: string, @Body() dto: CreateBasicDataDto, @Req() req: any) {
    this.scope.assertSelf(req, userId);
    return this.basicDataService.create(userId, dto);
  }

  @ApiOperation({ summary: 'Get basic data by user ID' })
  @Get(':userId')
  async findByUser(@Param('userId') userId: string, @Req() req: any) {
    this.scope.assertSelf(req, userId);
    const data = await this.basicDataService.findByUser(userId);
    if (!data) throw new NotFoundException('Basic data not found for user');
    return data;
  }
}