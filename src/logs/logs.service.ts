import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SystemLog, LogLevel, LogAction } from './entities/log.entity';

@Injectable()
export class LogsService {
  constructor(
    @InjectRepository(SystemLog)
    private readonly logRepository: Repository<SystemLog>,
  ) {}

  async log(
    level: LogLevel,
    action: LogAction,
    message: string,
    userId?: string,
    contractId?: string,
    metadata?: any
  ): Promise<SystemLog> {
    await this.cleanOldLogs();
    
    const log = this.logRepository.create({
      level,
      action,
      message,
      userId,
      contractId,
      metadata
    });

    return await this.logRepository.save(log);
  }

  async info(action: LogAction, message: string, userId?: string, contractId?: string, metadata?: any) {
    return this.log(LogLevel.INFO, action, message, userId, contractId, metadata);
  }

  async warn(action: LogAction, message: string, userId?: string, contractId?: string, metadata?: any) {
    return this.log(LogLevel.WARN, action, message, userId, contractId, metadata);
  }

  async error(action: LogAction, message: string, userId?: string, contractId?: string, metadata?: any) {
    return this.log(LogLevel.ERROR, action, message, userId, contractId, metadata);
  }

  async getRecentLogs(limit: number = 6): Promise<SystemLog[]> {
    return await this.logRepository.find({
      order: { createdAt: 'DESC' },
      take: limit
    });
  }

  async cleanOldLogs(): Promise<void> {
    const count = await this.logRepository.count();
    if (count >= 100) {
      const logsToDelete = await this.logRepository.find({
        order: { createdAt: 'ASC' },
        take: 10
      });
      await this.logRepository.remove(logsToDelete);
    }
  }
}