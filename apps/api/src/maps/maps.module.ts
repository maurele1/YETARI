import { Global, Module } from '@nestjs/common';
import type { ServerEnv } from '@yetari/config';
import { SERVER_ENV } from '../infra/tokens';
import { RulesModule } from '../rules/rules.module';
import { MAPS_PROVIDER, type MapsProvider, type RouteMode } from './maps.types';
import { MockMapsProvider } from './mock-maps.provider';
import { OsrmMapsProvider } from './osrm-maps.provider';
import { RoutingService } from './routing.service';

const MODES: readonly RouteMode[] = ['MOTO', 'CAR', 'BICYCLE'];

@Global()
@Module({
  imports: [RulesModule],
  providers: [
    {
      provide: MAPS_PROVIDER,
      inject: [SERVER_ENV],
      useFactory: (env: ServerEnv): MapsProvider | null => {
        if (env.MAPS_PROVIDER === 'none') return null;
        if (env.MAPS_PROVIDER === 'osrm') {
          const modes = env.MAPS_OSRM_MODES.split(',').map((m) => m.trim().toUpperCase()).filter((m): m is RouteMode => (MODES as readonly string[]).includes(m));
          return new OsrmMapsProvider(env.MAPS_OSRM_URL as string, modes);
        }
        return new MockMapsProvider();
      },
    },
    RoutingService,
  ],
  exports: [RoutingService, MAPS_PROVIDER],
})
export class MapsModule {}
