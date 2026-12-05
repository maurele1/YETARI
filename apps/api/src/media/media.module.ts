import { Global, Module } from '@nestjs/common';
import type { ServerEnv } from '@yetari/config';
import { StoreAccess } from '../catalogue/store-access';
import { SERVER_ENV } from '../infra/tokens';
import { RulesModule } from '../rules/rules.module';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';
import { LocalMediaStorage, LocalPrivateStorage, MEDIA_STORAGE, PRIVATE_STORAGE, S3MediaStorage, S3PrivateStorage, type MediaStorage, type PrivateStorage } from './storage';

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
    {
      provide: PRIVATE_STORAGE,
      inject: [SERVER_ENV],
      useFactory: (env: ServerEnv): PrivateStorage =>
        env.MEDIA_STORAGE === 's3'
          ? new S3PrivateStorage(env.S3_ENDPOINT as string, env.S3_PRIVATE_BUCKET as string, { accessKeyId: env.S3_ACCESS_KEY_ID as string, secretAccessKey: env.S3_SECRET_ACCESS_KEY as string, region: env.S3_REGION })
          : new LocalPrivateStorage(env.PRIVATE_FILES_LOCAL_DIR),
    },
    MediaService,
    StoreAccess,
  ],
  exports: [MediaService, StoreAccess, MEDIA_STORAGE, PRIVATE_STORAGE],
})
export class MediaModule {}
