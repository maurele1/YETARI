import { Pool } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * Smoke test that the CI/dev database really is PostGIS with SRID 4326
 * geography support (§11.1). Zone-membership tests via the GeoRepository
 * arrive in step 1.2.
 */
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
afterAll(async () => {
  await pool.end();
});

describe('PostGIS', () => {
  it('is installed', async () => {
    const { rows } = await pool.query<{ v: string }>('SELECT PostGIS_Lib_Version() AS v');
    expect(rows[0]?.v).toMatch(/^3\./);
  });

  it('ST_Covers finds a point inside a Douala-sized polygon (geography, SRID 4326)', async () => {
    // Rough box around Akwa, Douala — test data only, not a real zone.
    const area = 'MULTIPOLYGON(((9.69 4.04, 9.71 4.04, 9.71 4.06, 9.69 4.06, 9.69 4.04)))';
    const { rows } = await pool.query<{ inside: boolean; outside: boolean }>(
      `SELECT
         ST_Covers(ST_GeogFromText('SRID=4326;' || $1), ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography) AS inside,
         ST_Covers(ST_GeogFromText('SRID=4326;' || $1), ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography) AS outside`,
      [area, 9.7, 4.05, 9.8, 4.05],
    );
    expect(rows[0]).toEqual({ inside: true, outside: false });
  });

  it('ST_DWithin measures metres on geography', async () => {
    const { rows } = await pool.query<{ near: boolean }>(
      `SELECT ST_DWithin(
         ST_SetSRID(ST_MakePoint(9.700, 4.050), 4326)::geography,
         ST_SetSRID(ST_MakePoint(9.705, 4.050), 4326)::geography,
         600) AS near`,
    );
    expect(rows[0]?.near).toBe(true);
  });
});
