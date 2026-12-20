import { describe, expect, it } from 'vitest';
import { formatVisibilityDisplay, weatherPending } from '../src/screens/visibility-display';

describe('visibility display', () => {
  it('FR-SPD-01 fog-range visibility stays in metres', () => {
    expect(formatVisibilityDisplay(80, 'm', 'km')).toBe('80 m');
    expect(formatVisibilityDisplay(500, 'm', 'km')).toBe('500 m');
    expect(formatVisibilityDisplay(999, 'm', 'km')).toBe('999 m');
  });

  it('FR-SPD-01 Auto waits in a checking state before the first forecast', () => {
    expect(weatherPending({ visibilityPending: true })).toBe(true);
    expect(weatherPending({ visibilityPending: false })).toBe(false);
  });

  it('FR-SPD-01 clear-sky forecast visibility is shown in kilometres', () => {
    expect(formatVisibilityDisplay(1000, 'm', 'km')).toBe('1 km');
    expect(formatVisibilityDisplay(4860, 'm', 'km')).toBe('4.9 km');
    expect(formatVisibilityDisplay(10800, 'm', 'km')).toBe('11 km');
    expect(formatVisibilityDisplay(11080, 'm', 'km')).toBe('11 km');
  });
});
