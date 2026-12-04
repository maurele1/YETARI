import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { RulesModule } from '../rules/rules.module';
import { AuthController, LegalController, MeController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { CryptoService } from './crypto';
import { LegalService } from './legal.service';
import { OtpService } from './otp.service';
import { SessionEvents } from './session-events';
import { SessionService } from './session.service';

@Global()
@Module({
  imports: [RulesModule],
  controllers: [AuthController, MeController, LegalController],
  providers: [
    CryptoService,
    OtpService,
    SessionEvents,
    SessionService,
    LegalService,
    AuthService,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [CryptoService, OtpService, SessionEvents, SessionService, LegalService, AuthService],
})
export class AuthModule {}
