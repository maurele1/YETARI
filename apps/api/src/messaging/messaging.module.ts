import { Controller, Get, Global, Inject, Module, NotFoundException, Query } from '@nestjs/common';
import type { ServerEnv } from '@yetari/config';
import { Public } from '../auth/decorators';
import { SERVER_ENV } from '../infra/tokens';
import { MessagingService } from './messaging.service';
import { EMAIL_PROVIDER, PUSH_PROVIDER, SMS_PROVIDER, WHATSAPP_PROVIDER } from './messaging.types';
import { MockOutbox } from './mock-outbox';

/** Development only: read the mock outbox to see codes sent to a test phone or e-mail. */
@Controller('v1/dev')
export class DevOutboxController {
  constructor(
    private readonly outbox: MockOutbox,
    @Inject(SERVER_ENV) private readonly env: ServerEnv,
  ) {}

  @Public()
  @Get('outbox')
  list(@Query('to') to?: string) {
    if (this.env.APP_ENV !== 'development') throw new NotFoundException();
    return this.outbox.list(to);
  }
}

@Global()
@Module({
  controllers: [DevOutboxController],
  providers: [
    MockOutbox,
    // Only `mock` exists until providers are contracted (step 2.x); config refuses mock in production.
    { provide: SMS_PROVIDER, useExisting: MockOutbox },
    { provide: WHATSAPP_PROVIDER, useExisting: MockOutbox },
    { provide: EMAIL_PROVIDER, useExisting: MockOutbox },
    { provide: PUSH_PROVIDER, useExisting: MockOutbox },
    MessagingService,
  ],
  exports: [MessagingService, MockOutbox, PUSH_PROVIDER],
})
export class MessagingModule {}
