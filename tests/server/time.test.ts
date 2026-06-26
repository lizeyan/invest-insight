import { describe, expect, it } from 'vitest';
import { localDateString, localTimestampString } from '../../src/server/time';

describe('server local time helpers', () => {
  it('formats local dates and positive timezone offsets', () => {
    const date = new Date(2026, 5, 20, 4, 5, 6, 7);

    expect(localDateString(date)).toBe('2026-06-20');
    expect(localTimestampString(date)).toMatch(/^2026-06-20T04:05:06\.007[+-]\d{2}:\d{2}$/);
  });

  it('formats negative timezone offsets', () => {
    const fakeDate = {
      getFullYear: () => 2026,
      getMonth: () => 0,
      getDate: () => 2,
      getHours: () => 3,
      getMinutes: () => 4,
      getSeconds: () => 5,
      getMilliseconds: () => 6,
      getTimezoneOffset: () => 300
    } as unknown as Date;

    expect(localTimestampString(fakeDate)).toBe('2026-01-02T03:04:05.006-05:00');
  });
});
