import { describe, expect, it, vi } from 'vitest';
import type { SwitchesSnapshot } from '@yetari/shared-types';
import { appGate, createApiClient, moduleAvailable } from '../src/index';

function snapshot(apps: Partial<SwitchesSnapshot['apps']> = {}): SwitchesSnapshot {
  const open = { available: true, notice: null };
  return {
    scope: { countryCode: 'CM', chain: [] },
    generatedAt: '2026-12-04T12:00:00.000Z',
    modules: {
      groceries: { state: 'ON', available: true, draining: false, blockedBy: [] },
      rides: { state: 'OFF', available: false, draining: false, blockedBy: [] },
    },
    flags: {},
    apps: { customer: open, rider: open, driver: open, partner: open, ...apps },
  };
}

describe('appGate', () => {
  it('opens the app when it is available', () => {
    expect(appGate(snapshot(), 'customer', 'fr')).toEqual({ kind: 'open' });
  });

  it('opens the app when the switches could not be loaded (weak network)', () => {
    expect(appGate(null, 'rider', 'fr')).toEqual({ kind: 'open' });
  });

  it('shows the maintenance notice in the user language', () => {
    const s = snapshot({
      driver: {
        available: false,
        notice: {
          messageFr: 'Maintenance',
          messageEn: 'Maintenance EN',
          expectedEndAt: '2026-12-04T14:00:00.000Z',
        },
      },
    });
    expect(appGate(s, 'driver', 'en')).toEqual({
      kind: 'maintenance',
      message: 'Maintenance EN',
      expectedEndAt: '2026-12-04T14:00:00.000Z',
    });
    expect(appGate(s, 'driver', 'fr')).toMatchObject({ message: 'Maintenance' });
  });

  it('says unavailable when switched off without a notice', () => {
    expect(
      appGate(snapshot({ partner: { available: false, notice: null } }), 'partner', 'fr'),
    ).toEqual({
      kind: 'unavailable',
    });
  });
});

describe('moduleAvailable', () => {
  it('reads availability and treats unknown or missing as unavailable', () => {
    const s = snapshot();
    expect(moduleAvailable(s, 'groceries')).toBe(true);
    expect(moduleAvailable(s, 'rides')).toBe(false);
    expect(moduleAvailable(s, 'nope')).toBe(false);
    expect(moduleAvailable(null, 'groceries')).toBe(false);
  });
});

describe('getSwitches', () => {
  it('calls the public switches endpoint with the scope', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(snapshot()), { status: 200 }));
    const api = createApiClient({
      baseUrl: 'http://api.test/',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    await api.getSwitches({ country: 'CM', city: undefined });
    expect(fetchImpl).toHaveBeenCalledWith(
      'http://api.test/v1/config/switches?country=CM',
      expect.anything(),
    );
  });
});
