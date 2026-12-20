import {
  VisibilityResponse,
  config,
  type VisibilityLevel,
  type VisibilityResponse as VisibilityBody,
} from '@kohra/core/contracts';
import { visibilityLevel, worseLevel } from './bands';

/** FR-SPD-07 outlook window. The 3 h span is the requirement text, not a config key. */
const WORST_WINDOW_H = 3;
const HOUR_MS = 3_600_000;

export interface HourlyPoint {
  readonly t: number;
  readonly vis: number;
}

export interface HourlyForecast {
  readonly points: readonly HourlyPoint[];
}

export interface VisibilitySlice {
  readonly now: { vis: number; level: VisibilityLevel; at: number };
  readonly outlook: { t: number; vis: number; level: VisibilityLevel }[];
  readonly worst3h: { level: VisibilityLevel; from: number; to: number };
}

function step(point: HourlyPoint): { t: number; vis: number; level: VisibilityLevel } {
  return { t: point.t, vis: point.vis, level: visibilityLevel(point.vis) };
}

function currentPoint(points: readonly HourlyPoint[], nowMs: number): HourlyPoint {
  let chosen: HourlyPoint | undefined;
  for (const point of points) {
    if (point.t <= nowMs) chosen = point;
  }
  const first = points[0];
  if (chosen !== undefined) return chosen;
  if (first !== undefined) return first;
  return { t: nowMs, vis: config.vis.defaultM };
}

function outlookPoints(points: readonly HourlyPoint[], nowMs: number): HourlyPoint[] {
  const horizon = nowMs + config.vis.outlookHours * HOUR_MS;
  return points.filter((point) => point.t >= nowMs && point.t <= horizon);
}

export function worst3h(
  now: { readonly vis: number; readonly level: VisibilityLevel; readonly at: number },
  outlook: readonly { readonly t: number; readonly vis: number; readonly level: VisibilityLevel }[],
  nowMs: number,
): { level: VisibilityLevel; from: number; to: number } {
  const windowEnd = nowMs + WORST_WINDOW_H * HOUR_MS;
  const samples = [
    { t: now.at, level: now.level },
    ...outlook
      .filter((item) => item.t <= windowEnd)
      .map((item) => ({ t: item.t, level: item.level })),
  ];
  let worst = now.level;
  for (const sample of samples) worst = worseLevel(worst, sample.level);
  const hits = samples.filter((sample) => sample.level === worst);
  const first = hits[0];
  const last = hits[hits.length - 1];
  return {
    level: worst,
    from: first?.t ?? nowMs,
    to: last?.t ?? windowEnd,
  };
}

export function sliceFromForecast(forecast: HourlyForecast, nowMs: number): VisibilitySlice {
  const current = currentPoint(forecast.points, nowMs);
  const now = {
    vis: current.vis,
    level: visibilityLevel(current.vis),
    at: current.t,
  };
  const outlook = outlookPoints(forecast.points, nowMs).map(step);
  return { now, outlook, worst3h: worst3h(now, outlook, nowMs) };
}

export function fallbackSlice(nowMs: number): VisibilitySlice {
  const vis = config.vis.defaultM;
  const level = visibilityLevel(vis);
  const windowEnd = nowMs + WORST_WINDOW_H * HOUR_MS;
  return {
    now: { vis, level, at: nowMs },
    outlook: [],
    worst3h: { level, from: nowMs, to: windowEnd },
  };
}

export function buildVisibilityBody(args: {
  readonly cell: string;
  readonly forecast: HourlyForecast;
  readonly nowMs: number;
  readonly source: string;
}): VisibilityBody {
  const slice = sliceFromForecast(args.forecast, args.nowMs);
  return VisibilityResponse.parse({
    cell: args.cell,
    now: slice.now,
    outlook: slice.outlook,
    worst3h: slice.worst3h,
    source: args.source,
  });
}

export function fallbackBody(cell: string, nowMs: number, source: string): VisibilityBody {
  const slice = fallbackSlice(nowMs);
  return VisibilityResponse.parse({
    cell,
    now: slice.now,
    outlook: slice.outlook,
    worst3h: slice.worst3h,
    source,
  });
}

export function bodyFromSlice(
  cell: string,
  slice: VisibilitySlice,
  source: string,
): VisibilityBody {
  return VisibilityResponse.parse({
    cell,
    now: slice.now,
    outlook: slice.outlook,
    worst3h: slice.worst3h,
    source,
  });
}
