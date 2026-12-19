import type { TileStopKind, TileWay } from '@kohra/core/contracts';

export interface HighwayClassInfo {
  readonly c: TileWay['c'];
  readonly lnk: 0 | 1;
}

const HIGHWAY_CLASSES: Readonly<Record<string, HighwayClassInfo>> = {
  motorway: { c: 0, lnk: 0 },
  motorway_link: { c: 0, lnk: 1 },
  trunk: { c: 1, lnk: 0 },
  trunk_link: { c: 1, lnk: 1 },
  primary: { c: 2, lnk: 0 },
  primary_link: { c: 2, lnk: 1 },
  secondary: { c: 3, lnk: 0 },
  secondary_link: { c: 3, lnk: 1 },
  tertiary: { c: 4, lnk: 0 },
  tertiary_link: { c: 4, lnk: 1 },
  unclassified: { c: 5, lnk: 0 },
  road: { c: 5, lnk: 0 },
  residential: { c: 6, lnk: 0 },
  service: { c: 7, lnk: 0 },
  living_street: { c: 8, lnk: 0 },
  track: { c: 9, lnk: 0 },
};

export const DRIVABLE_HIGHWAY_REGEX =
  '^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|unclassified|road|residential|service|living_street|track)$';

export function classifyHighway(
  tags: Readonly<Record<string, string>> | undefined,
): HighwayClassInfo | null {
  const hw = tags?.highway;
  if (!hw) return null;
  return HIGHWAY_CLASSES[hw] ?? null;
}

export function isRoundaboutWay(tags: Readonly<Record<string, string>> | undefined): boolean {
  const j = tags?.junction;
  return j === 'roundabout' || j === 'circular';
}

export function parseOneway(tags: Readonly<Record<string, string>> | undefined): -1 | 0 | 1 {
  const raw = tags?.oneway?.trim().toLowerCase();
  if (raw === 'yes' || raw === '1' || raw === 'true') return 1;
  if (raw === '-1' || raw === 'reverse') return -1;
  if (raw === 'no' || raw === '0' || raw === 'false') return 0;
  if (isRoundaboutWay(tags) || tags?.highway === 'motorway') return 1;
  return 0;
}

export function parseLayer(tags: Readonly<Record<string, string>> | undefined): number {
  const raw = tags?.layer?.trim();
  if (!raw || !/^-?\d+$/.test(raw)) return 0;
  const parsed = Number.parseInt(raw, 10);
  return Number.isSafeInteger(parsed) ? parsed : 0;
}

export function parseBridgeFlag(tags: Readonly<Record<string, string>> | undefined): 0 | 1 {
  const raw = tags?.bridge?.trim().toLowerCase();
  if (!raw || raw === 'no' || raw === '0' || raw === 'false') return 0;
  return 1;
}

export function parseTunnelFlag(tags: Readonly<Record<string, string>> | undefined): 0 | 1 {
  const raw = tags?.tunnel?.trim().toLowerCase();
  if (!raw || raw === 'no' || raw === '0' || raw === 'false') return 0;
  return 1;
}

export function parseMaxspeedKmh(
  tags: Readonly<Record<string, string>> | undefined,
): number | null {
  const raw = tags?.maxspeed?.trim();
  if (!raw) return null;

  const bareMatch = /^(\d+(?:\.\d+)?)$/.exec(raw);
  if (bareMatch?.[1]) {
    const val = Math.round(Number(bareMatch[1]));
    return Number.isFinite(val) && val >= 0 ? val : null;
  }

  const kmhMatch = /^(\d+(?:\.\d+)?)\s*(?:km\/h|kmh|kph)$/i.exec(raw);
  if (kmhMatch?.[1]) {
    const val = Math.round(Number(kmhMatch[1]));
    return Number.isFinite(val) && val >= 0 ? val : null;
  }

  const mphMatch = /^(\d+(?:\.\d+)?)\s*mph$/i.exec(raw);
  if (mphMatch?.[1]) {
    const val = Math.round(Number(mphMatch[1]) * 1.60934);
    return Number.isFinite(val) && val >= 0 ? val : null;
  }

  return null;
}

export function parseRoadName(tags: Readonly<Record<string, string>> | undefined): string | null {
  const raw = tags?.name?.trim();
  return raw && raw.length > 0 ? raw : null;
}

export function classifyStopNode(
  tags: Readonly<Record<string, string>> | undefined,
): TileStopKind | null {
  if (!tags) return null;
  if (tags.highway === 'traffic_signals' || tags.crossing === 'traffic_signals') return 'sig';
  if (tags.highway === 'stop') return 'stop';
  if (tags.highway === 'give_way') return 'give';
  if (tags.highway === 'mini_roundabout') return 'rnd';
  if (tags.barrier === 'toll_booth') return 'toll';
  if (tags.railway === 'level_crossing' || tags.railway === 'crossing') return 'xing';
  if (
    tags.highway === 'bus_stop' ||
    tags.amenity === 'bus_station' ||
    (tags.public_transport === 'platform' && tags.bus === 'yes')
  ) {
    return 'bus';
  }
  if (tags.amenity === 'fuel') return 'fuel';
  if (tags.amenity === 'parking') return 'park';
  return null;
}

export function classifyStopArea(
  tags: Readonly<Record<string, string>> | undefined,
): TileStopKind | null {
  if (!tags) return null;
  if (tags.barrier === 'toll_booth') return 'toll';
  if (tags.amenity === 'fuel') return 'fuel';
  if (tags.amenity === 'parking') return 'park';
  if (tags.amenity === 'bus_station' || tags.highway === 'bus_stop') return 'bus';
  return null;
}
