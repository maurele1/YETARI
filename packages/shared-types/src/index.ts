export type AppEnv = 'development' | 'staging' | 'production';

export type DependencyStatus = 'up' | 'down';

/** GET /health response. */
export interface HealthResponse {
  status: 'ok' | 'degraded';
  service: 'yetari-api';
  version: string;
  environment: AppEnv;
  uptimeSeconds: number;
  checks: {
    database: DependencyStatus;
    postgis: DependencyStatus;
    redis: DependencyStatus;
  };
}

/** The four mobile apps, each switchable on its own (§16.52). */
export type AppName = 'customer' | 'rider' | 'driver' | 'partner';

export type ModuleState = 'ON' | 'OFF' | 'DRAIN';

/** Bilingual maintenance notice set in the Rules center (`app.<app>.maintenanceNotice`). */
export interface MaintenanceNotice {
  messageFr: string;
  messageEn: string;
  expectedEndAt: string | null;
}

/** GET /v1/config/switches — server-driven switches read by every app (§16.52). */
export interface SwitchesSnapshot {
  scope: { countryCode: string | null; chain: { level: string; id: string }[] };
  generatedAt: string;
  modules: Record<
    string,
    { state: ModuleState; available: boolean; draining: boolean; blockedBy: string[] }
  >;
  flags: Record<string, boolean>;
  apps: Record<AppName, { available: boolean; notice: MaintenanceNotice | null }>;
}
