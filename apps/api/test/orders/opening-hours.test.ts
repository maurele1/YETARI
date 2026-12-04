import { describe, expect, it } from 'vitest';
import { isOpenAt } from '../../src/catalogue/opening-hours';

const TZ = 'Africa/Douala'; // UTC+1, no DST
const at = (iso: string) => new Date(iso);

describe('store opening hours (§16.3)', () => {
  const hours = [
    { weekday: 1, opens: '08:00', closes: '12:00' },
    { weekday: 1, opens: '14:00', closes: '18:00' },
    { weekday: 5, opens: '18:00', closes: '02:00' },
  ];
  it('follows weekly ranges in local time', () => {
    expect(isOpenAt(hours, [], at('2026-12-07T08:30:00Z'), TZ)).toBe(true); // Monday 09:30 local
    expect(isOpenAt(hours, [], at('2026-12-07T12:30:00Z'), TZ)).toBe(false); // 13:30, lunch break
    expect(isOpenAt(hours, [], at('2026-12-08T09:00:00Z'), TZ)).toBe(false); // Tuesday
  });
  it('continues overnight ranges after midnight', () => {
    expect(isOpenAt(hours, [], at('2026-12-11T22:00:00Z'), TZ)).toBe(true); // Friday 23:00
    expect(isOpenAt(hours, [], at('2026-12-12T00:30:00Z'), TZ)).toBe(true); // Saturday 01:30
    expect(isOpenAt(hours, [], at('2026-12-12T01:30:00Z'), TZ)).toBe(false); // Saturday 02:30
  });
  it('holidays close the day and exceptional hours replace the weekly ones', () => {
    expect(isOpenAt(hours, [{ date: '2026-12-07', closed: true, opens: null, closes: null }], at('2026-12-07T08:30:00Z'), TZ)).toBe(false);
    const special = [{ date: '2026-12-08', closed: false, opens: '10:00', closes: '13:00' }];
    expect(isOpenAt(hours, special, at('2026-12-08T10:00:00Z'), TZ)).toBe(true);
  });
});
