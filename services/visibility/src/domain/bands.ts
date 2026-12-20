import { config, type VisibilityLevel } from '@kohra/core/contracts';

const LEVEL_RANK: Record<VisibilityLevel, number> = {
  CLEAR: 0,
  SHALLOW: 1,
  MODERATE: 2,
  DENSE: 3,
  VERY_DENSE: 4,
};

/**
 * IMD visibility bands (FR-SPD-07). CLEAR is over `fog.onM`; each fog band is over the
 * matching `vis.*M` threshold.
 */
export function visibilityLevel(visM: number): VisibilityLevel {
  if (visM > config.fog.onM) return 'CLEAR';
  if (visM > config.vis.shallowM) return 'SHALLOW';
  if (visM > config.vis.moderateM) return 'MODERATE';
  if (visM > config.vis.denseM) return 'DENSE';
  return 'VERY_DENSE';
}

export function worseLevel(a: VisibilityLevel, b: VisibilityLevel): VisibilityLevel {
  return LEVEL_RANK[a] >= LEVEL_RANK[b] ? a : b;
}
