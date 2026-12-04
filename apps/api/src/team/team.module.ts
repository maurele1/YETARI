import { Module } from '@nestjs/common';
import { RulesModule } from '../rules/rules.module';
import { AdminLegalController, InviteController, TeamController } from './team.controller';
import { TeamService } from './team.service';

@Module({
  imports: [RulesModule],
  controllers: [TeamController, InviteController, AdminLegalController],
  providers: [TeamService],
  exports: [TeamService],
})
export class TeamModule {}
