import { IncidentId, IncidentStatus, type LatLon } from '@kohra/core/contracts';
import { DomainHttpError, formatValidationIssues } from './problem';
import type { BBox, MetricsWindow } from './types';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const DEFAULT_WINDOW_MINUTES = 15;
const MAX_WINDOW_MINUTES = 24 * 60;

function badRequest(detail: string, instance?: string): DomainHttpError {
  return new DomainHttpError({
    status: 400,
    detail,
    ...(instance !== undefined ? { instance } : {}),
  });
}

export function parseBBox(raw: string, instance?: string): BBox {
  const parts = raw.split(',').map((part) => part.trim());
  if (parts.length !== 4 || parts.some((part) => part.length === 0)) {
    throw badRequest(
      'bbox must be four comma-separated numbers: minLon,minLat,maxLon,maxLat',
      instance,
    );
  }
  const nums = parts.map(Number);
  const [minLon, minLat, maxLon, maxLat] = nums;
  if (
    minLon === undefined ||
    minLat === undefined ||
    maxLon === undefined ||
    maxLat === undefined ||
    !nums.every(Number.isFinite)
  ) {
    throw badRequest('bbox coordinates must be finite numbers', instance);
  }
  if (minLon < -180 || maxLon > 180 || minLon > maxLon) {
    throw badRequest(
      'bbox longitude bounds must satisfy -180 <= minLon <= maxLon <= 180',
      instance,
    );
  }
  if (minLat < -90 || maxLat > 90 || minLat > maxLat) {
    throw badRequest('bbox latitude bounds must satisfy -90 <= minLat <= maxLat <= 90', instance);
  }
  return { minLon, minLat, maxLon, maxLat };
}

export function parseRequiredBBox(raw: string | undefined, instance?: string): BBox {
  if (raw === undefined || raw.trim().length === 0) {
    throw badRequest('Query parameter "bbox" is required', instance);
  }
  return parseBBox(raw, instance);
}

export function parseOptionalBBox(raw: string | undefined, instance?: string): BBox | undefined {
  if (raw === undefined || raw.trim().length === 0) return undefined;
  return parseBBox(raw, instance);
}

export function isPointInBBox(pos: LatLon, bbox: BBox): boolean {
  return (
    pos.lon >= bbox.minLon &&
    pos.lon <= bbox.maxLon &&
    pos.lat >= bbox.minLat &&
    pos.lat <= bbox.maxLat
  );
}

export function parseOptionalIncidentStatus(
  raw: string | undefined,
  instance?: string,
): IncidentStatus | undefined {
  if (raw === undefined || raw.trim().length === 0) return undefined;
  const parsed = IncidentStatus.safeParse(raw);
  if (!parsed.success) {
    throw badRequest(formatValidationIssues(parsed.error.issues), instance);
  }
  return parsed.data;
}

export function parseIncidentIdParam(raw: string | undefined, instance?: string): IncidentId {
  if (raw === undefined || raw.trim().length === 0) {
    throw badRequest('Path parameter "id" is required', instance);
  }
  const parsed = IncidentId.safeParse(raw);
  if (!parsed.success) {
    throw badRequest(formatValidationIssues(parsed.error.issues), instance);
  }
  return parsed.data;
}

export function parsePaginationLimit(raw: string | undefined, instance?: string): number {
  if (raw === undefined || raw.trim().length === 0) return DEFAULT_LIMIT;
  if (!/^\d+$/.test(raw.trim())) {
    throw badRequest('limit must be a positive integer', instance);
  }
  const n = Number(raw.trim());
  if (!Number.isInteger(n) || n < 1 || n > MAX_LIMIT) {
    throw badRequest(`limit must be between 1 and ${MAX_LIMIT}`, instance);
  }
  return n;
}

export function parseMetricsWindow(raw: string | undefined, instance?: string): MetricsWindow {
  if (raw === undefined || raw.trim().length === 0) {
    return { label: `${DEFAULT_WINDOW_MINUTES}m`, seconds: DEFAULT_WINDOW_MINUTES * 60 };
  }
  const match = /^(\d+)([mh])$/.exec(raw.trim());
  if (!match?.[1] || !match[2]) {
    throw badRequest('window must match <count>m or <count>h (for example 15m or 1h)', instance);
  }
  const count = Number(match[1]);
  const unit = match[2];
  const minutes = unit === 'h' ? count * 60 : count;
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_WINDOW_MINUTES) {
    throw badRequest(`window must be between 1m and ${MAX_WINDOW_MINUTES / 60}h`, instance);
  }
  return { label: `${count}${unit}`, seconds: minutes * 60 };
}
