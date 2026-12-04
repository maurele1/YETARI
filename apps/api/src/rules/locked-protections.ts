/**
 * Locked protections (§16.39): never configurable, no admin control. They can
 * change only through code review and a release. Tests assert that none of
 * them appears in the rule registry and that security rules stay within floors.
 */
export const LOCKED_PROTECTIONS = [
  'serverSidePermissionChecks',
  'tenantScopeIsolation',
  'paymentVerifiedOnBackend',
  'paymentAmountCurrencyReferenceChecks',
  'webhookSignatureVerification',
  'moneyIdempotency',
  'appendOnlyLedger',
  'closedAccountingDaysStayClosed',
  'deliveryCodesHiddenFromPartners',
  'secureCodeGeneration',
  'atomicStockAndAssignment',
  'governmentEligibilityRulesNotWaivable',
  'regulatedServiceLaunchChecklist',
  'separationOfDuties',
  'staffTwoStepVerification',
  'lastOwnerProtection',
  'auditLogging',
  'sensitiveDataEncryption',
  'secretsNeverInDashboard',
] as const;

/**
 * Security floors: the registry's allowed range for these rules may be tightened
 * by a release but must never be loosened past these values.
 */
export const SECURITY_FLOORS: Record<string, { maxAllowed?: number; minAllowed?: number }> = {
  /** OTP expiry can never exceed 10 minutes. */
  'security.otp.expiry': { maxAllowed: 600 },
  /** At most 10 attempts per code. */
  'security.otp.maxAttempts': { maxAllowed: 10, minAllowed: 1 },
  /** PIN lockout cannot be turned off: at least 1, at most 10 attempts. */
  'security.pin.lockoutAttempts': { maxAllowed: 10, minAllowed: 1 },
  /** A code can never be resent faster than every 30 seconds. */
  'security.otp.resendCooldown': { minAllowed: 30 },
  /** Access tokens never live longer than an hour (revocation is still immediate). */
  'security.session.accessTtl': { maxAllowed: 3600 },
  /** Staff must repeat two-step verification at least weekly. */
  'security.session.staffRefreshTtl': { maxAllowed: 604800 },
};
