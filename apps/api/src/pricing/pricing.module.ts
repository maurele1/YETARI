import { Module } from '@nestjs/common';
import { RulesModule } from '../rules/rules.module';
import { MatrixService } from './matrix.service';
import { PriceScopeService } from './price-scope';
import { PricingController } from './pricing.controller';
import { PricingService } from './pricing.service';
import { SimulatorService } from './simulator.service';

@Module({
  imports: [RulesModule],
  controllers: [PricingController],
  providers: [PriceScopeService, PricingService, MatrixService, SimulatorService],
  exports: [PricingService, MatrixService, PriceScopeService],
})
export class PricingModule {}
