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
