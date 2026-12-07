import { Controller, Get } from '@nestjs/common';
import { AllowRoles, PLATFORM_ADMIN } from './common/access/roles';

@AllowRoles(...PLATFORM_ADMIN)
@Controller('test')
export class TestController {
  constructor() {
    console.log('TestController CREATED');
  }

  @Get()
  test() {
    console.log('TEST GET called');
    return { message: 'working' };
  }
}