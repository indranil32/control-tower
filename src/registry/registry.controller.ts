import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { REGISTRY, getSystem } from './registry';

/**
 * The registry is served to the UI so the data-entry forms are generated from
 * the same definition the validators use. One source of truth, three channels.
 */
@Controller('api/registry')
export class RegistryController {
  @Get()
  all() {
    return REGISTRY.map((s) => ({
      id: s.id,
      label: s.label,
      short: s.short,
      sourceSystem: s.sourceSystem,
      sheets: s.sheets.map((sh) => ({ name: sh.name, fieldCount: sh.fields.length })),
    }));
  }

  @Get(':systemId')
  one(@Param('systemId') systemId: string) {
    const sys = getSystem(systemId);
    if (!sys) throw new NotFoundException(`Unknown system "${systemId}"`);
    return sys;
  }
}
