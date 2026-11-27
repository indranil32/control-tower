import { Controller, Get, Param, Query } from '@nestjs/common';
import { SystemsService } from './systems.service';

@Controller('api/systems')
export class SystemsController {
  constructor(private readonly systems: SystemsService) {}

  /** Live rows for one sheet — backs the Data Sources inspector. */
  @Get(':systemId/sheets/:sheetName/rows')
  rows(@Param('systemId') systemId: string, @Param('sheetName') sheetName: string) {
    return this.systems.sheetRows(systemId, decodeURIComponent(sheetName));
  }

  @Get('batches')
  batches(@Query('systemId') systemId?: string) {
    return this.systems.batches(systemId);
  }
}
