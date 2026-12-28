import { describe, expect, it } from 'vitest';
import { formatMinutes } from './main';

describe('formatMinutes', () => {
  it('formats 05:30 correctly', () => {
    expect(formatMinutes(330)).toBe('05:30');
  });

  it('wraps 24:00 to 00:00', () => {
    expect(formatMinutes(1440)).toBe('00:00');
  });
});
