import { Global, Module } from '@nestjs/common';
import type { ServerEnv } from '@yetari/config';
import { StoreAccess } from '../catalogue/store-access';
import { SERVER_ENV } from '../infra/tokens';
import { RulesModule } from '../rules/rules.module';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';
import { LocalMediaStorage, MEDIA_STORAGE, S3MediaStorage, type MediaStorage } from './storage';

@Global()
@Module({
  imports: [RulesModule],
  controllers: [MediaController],
  providers: [
    {
      provide: MEDIA_STORAGE,
      inject: [SERVER_ENV],
      useFactory: (env: ServerEnv): MediaStorage =>
        env.MEDIA_STORAGE === 's3'
          ? new S3MediaStorage(
              env.S3_ENDPOINT as string,
              env.S3_PUBLIC_BUCKET as string,
              { accessKeyId: env.S3_ACCESS_KEY_ID as string, secretAccessKey: env.S3_SECRET_ACCESS_KEY as string, region: env.S3_REGION },
              env.MEDIA_PUBLIC_URL as string,
            )
          : new LocalMediaStorage(env.MEDIA_LOCAL_DIR, env.MEDIA_PUBLIC_URL ?? `http://localhost:${env.API_PORT}/v1/media/files`),
    },
    MediaService,
    StoreAccess,
  ],
  exports: [MediaService, StoreAccess, MEDIA_STORAGE],
})
export class MediaModule {}
