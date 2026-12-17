import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LogsService } from './logs.service';
import { SystemLog } from './entities/log.entity';

@Module({
  imports: [TypeOrmModule.forFeature([SystemLog])],
  providers: [LogsService],
  exports: [LogsService],
})
export class LogsModule {}