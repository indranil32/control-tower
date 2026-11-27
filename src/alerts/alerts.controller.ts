import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { AlertsService } from './alerts.service';

@Controller('api/alerts')
export class AlertsController {
  constructor(private readonly alerts: AlertsService) {}

  @Get()
  list(@Query('state') state?: string) {
    return this.alerts.listAlerts(state);
  }

  @Get('rules')
  rules() {
    return this.alerts.listRules();
  }

  @Post('evaluate')
  async evaluate() {
    const fired = await this.alerts.evaluate();
    return { fired };
  }

  @Post(':id/acknowledge')
  acknowledge(@Param('id') id: string, @Body() body: { actor?: string }) {
    return this.alerts.acknowledge(id, body.actor ?? 'web');
  }
}
