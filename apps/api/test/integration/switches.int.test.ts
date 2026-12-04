import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MODULES, moduleById } from '../../src/rules/registry';
import { RulesService } from '../../src/rules/rules.service';
import { SwitchesService, type SwitchesSnapshot } from '../../src/switches/switches.service';
import { bootApp, createTestCountry, removeTestCountry } from './support/app';
import { staffSession } from './support/auth';
import { CORE_JOURNEYS } from './support/journeys';

const CODE = 'XS';
const ACTOR = { id: 'tester-switch' };

/**
 * "Switch matrix" (§16.52): for every module, switch it off (and separately
 * switch off its dependencies) at a test country, then check that
 *  - the module and everything depending on it become unavailable,
 *  - every other module keeps exactly its previous availability,
 *  - the core journeys still pass.
 * New modules are covered automatically because the matrix reads the registry.
 */
describe('module switches and switch matrix (§16.52)', () => {
  let app: INestApplication;
  let switches: SwitchesService;
  let rules: RulesService;
  let baseline: SwitchesSnapshot['modules'];
  let t: { code: string; cityId: string; zoneId: string };

  const snapshot = async () => (await switches.snapshot({ countryCode: CODE })).modules;
  const set = (moduleId: string, state: 'ON' | 'OFF' | 'DRAIN' | null) =>
    rules.change(
      { key: `module.${moduleId}`, scopeLevel: 'COUNTRY', scopeId: CODE, value: state, reason: `matrix ${moduleId} ${state}` },
      ACTOR,
    );

  beforeAll(async () => {
    app = await bootApp();
    switches = app.get(SwitchesService);
    rules = app.get(RulesService);
    t = await createTestCountry(app, CODE);
    baseline = await snapshot();
  });
  afterAll(async () => {
    await removeTestCountry(app, CODE);
    await app.close();
  });

  it('baseline matches the pilot defaults', () => {
    for (const m of MODULES) expect(baseline[m.id]?.state, m.id).toBe(m.pilotDefault);
    expect(baseline.restaurantDelivery?.available).toBe(true);
    expect(baseline.hotels?.available).toBe(false);
  });

  describe.each(MODULES.map((m) => [m.id] as const))('module %s', (id) => {
    const expectIsolation = (after: SwitchesSnapshot['modules'], off: string[]) => {
      const affected = new Set([...off, ...off.flatMap((o) => switches.dependentsOf(o))]);
      for (const m of MODULES) {
        if (affected.has(m.id)) {
          // Off modules and their dependents are unavailable — unless an any-of group still has an alternative.
          if (off.includes(m.id)) expect(after[m.id]?.available, `${m.id} should be off`).toBe(false);
        } else {
          expect(after[m.id]?.available, `${m.id} must keep working when ${off.join(', ')} is off`).toBe(baseline[m.id]?.available);
        }
      }
    };

    it('switching it off affects only itself and its dependents; core journeys still pass', async () => {
      await set(id, 'OFF');
      const after = await snapshot();
      expectIsolation(after, [id]);
      for (const dep of switches.dependentsOf(id)) {
        const def = moduleById.get(dep)!;
        if (def.dependsOn.includes(id)) expect(after[dep]?.available, `${dep} depends on ${id}`).toBe(false);
      }
      for (const journey of CORE_JOURNEYS) await journey.run(app, { countryCode: CODE });
      await set(id, null);
      expect(await snapshot()).toEqual(baseline);
    });

    const def = moduleById.get(id)!;
    if (def.dependsOn.length > 0) {
      it('switching off a dependency makes it unavailable and leaves unrelated modules alone', async () => {
        const dep = def.dependsOn[0]!;
        await set(dep, 'OFF');
        const after = await snapshot();
        expect(after[id]?.available).toBe(false);
        if (baseline[id]?.state === 'ON') expect(after[id]?.blockedBy).toContain(dep);
        expectIsolation(after, [dep]);
        await set(dep, null);
        expect(await snapshot()).toEqual(baseline);
      });
    }
  });

  it('blocks switching on a module whose dependency is off, with a clear message', async () => {
    await expect(
      switches.setModule({ moduleId: 'pharmacy', scopeLevel: 'COUNTRY', scopeId: CODE, state: 'ON', reason: 'try' }, ACTOR),
    ).resolves.toBeDefined(); // privateFiles + orderingCore are on
    await switches.setModule({ moduleId: 'pharmacy', scopeLevel: 'COUNTRY', scopeId: CODE, state: null, reason: 'reset' }, ACTOR);
    await expect(
      switches.setModule({ moduleId: 'gas', scopeLevel: 'COUNTRY', scopeId: CODE, state: 'ON', reason: 'try' }, ACTOR),
    ).rejects.toThrow(/deposits/);
    await expect(
      switches.setModule({ moduleId: 'linkedTransport', scopeLevel: 'COUNTRY', scopeId: CODE, state: 'ON', reason: 'try' }, ACTOR),
    ).rejects.toThrow(/ridesDispatch/);
  });

  it('warns which dependents become unavailable when switching off', async () => {
    const res = await switches.setModule(
      { moduleId: 'orderingCore', scopeLevel: 'COUNTRY', scopeId: CODE, state: 'OFF', reason: 'drill' },
      ACTOR,
    );
    expect(res.affectedDependents).toEqual(expect.arrayContaining(['restaurantDelivery', 'grocery', 'shops', 'pickup', 'webOrdering']));
    expect(res.affectedDependents).not.toContain('payMtnMomo');
    await set('orderingCore', null);
  });

  it('DRAIN stops new work but marks the module as draining', async () => {
    await set('parcels', 'DRAIN');
    const s = await snapshot();
    expect(s.parcels).toMatchObject({ state: 'DRAIN', available: false, draining: true });
    expect(s.sellerCod?.available).toBe(false);
    expect(s.restaurantDelivery?.available).toBe(true);
    await set('parcels', null);
  });

  it('a zone can be switched off without affecting the rest of the city (kill switch)', async () => {
    await rules.change(
      { key: 'module.restaurantDelivery', scopeLevel: 'ZONE', scopeId: t.zoneId, value: 'OFF', reason: 'flooding' },
      ACTOR,
    );
    expect((await switches.snapshot({ zoneId: t.zoneId })).modules.restaurantDelivery?.available).toBe(false);
    expect((await switches.snapshot({ cityId: t.cityId })).modules.restaurantDelivery?.available).toBe(true);
    await rules.change(
      { key: 'module.restaurantDelivery', scopeLevel: 'ZONE', scopeId: t.zoneId, value: null, reason: 'water gone' },
      ACTOR,
    );
  });

  it('app maintenance: the app is unavailable and shows the notice', async () => {
    await rules.change(
      {
        key: 'app.rider.maintenanceNotice',
        scopeLevel: 'COUNTRY',
        scopeId: CODE,
        value: { messageFr: 'Maintenance en cours', messageEn: 'Maintenance in progress', expectedEndAt: '2026-12-05T08:00:00Z' },
        reason: 'planned maintenance',
      },
      ACTOR,
    );
    await set('appRider', 'OFF');
    const snap = await switches.snapshot({ countryCode: CODE });
    expect(snap.apps.rider).toEqual({
      available: false,
      notice: { messageFr: 'Maintenance en cours', messageEn: 'Maintenance in progress', expectedEndAt: '2026-12-05T08:00:00Z' },
    });
    expect(snap.apps.customer.available).toBe(true);
    expect(snap.apps.customer.notice).toBeNull();
    await set('appRider', null);
  });

  it('public endpoint serves the snapshot without authentication; admin endpoint requires it', async () => {
    const res = await request(app.getHttpServer()).get(`/v1/config/switches?country=${CODE}`).expect(200);
    expect(res.headers['cache-control']).toContain('max-age=60');
    expect(res.body.modules.restaurantDelivery.available).toBe(true);
    expect(res.body.flags.cashOnDelivery).toBe(false);
    await request(app.getHttpServer()).get('/v1/config/switches?country=cameroon').expect(400);
    await request(app.getHttpServer()).get('/v1/admin/modules').expect(401);
    const admin = await request(app.getHttpServer())
      .post('/v1/admin/modules/gas')
      .set((await staffSession(app, { position: 'owner' })).auth)
      .send({ scopeLevel: 'COUNTRY', scopeId: CODE, state: 'ON', reason: 'try via http' });
    expect(admin.status).toBe(409);
    expect(admin.body.missingDependencies).toEqual(['deposits']);
  });
});
