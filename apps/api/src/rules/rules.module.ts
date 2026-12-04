import { Module } from '@nestjs/common';
import { InterimStaffGuard } from '../auth/interim-staff.guard';
import { AdminGeoController } from '../geo/geo.controller';
import { GeoRepository } from '../geo/geo.repository';
import { AdminModulesController, PublicSwitchesController } from '../switches/switches.controller';
import { SwitchesService } from '../switches/switches.service';
import { RulesController } from './rules.controller';
import { RulesService } from './rules.service';
import { ScopeService } from './scope.service';

@Module({
  controllers: [RulesController, PublicSwitchesController, AdminModulesController, AdminGeoController],
  providers: [RulesService, ScopeService, SwitchesService, GeoRepository, InterimStaffGuard],
  exports: [RulesService, ScopeService, SwitchesService, GeoRepository],
})
export class RulesModule {}
