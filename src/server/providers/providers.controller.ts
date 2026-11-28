import { Controller, Get, Param, Query } from '@nestjs/common';
import type { ProviderStatus } from '../../api/contract.js';
import { StatusService } from './status.service.js';

@Controller('providers')
export class ProvidersController {
  constructor(private readonly status: StatusService) {}

  @Get(':providerId/status')
  get(@Param('providerId') providerId: string, @Query('analysisId') analysisId?: unknown): Promise<ProviderStatus> {
    return this.status.get(providerId, analysisId);
  }
}
