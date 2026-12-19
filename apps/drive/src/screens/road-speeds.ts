import { config } from '@kohra/core/contracts';

export interface RoadSpeedsView {
  readonly limitKmh: number | null;
  readonly safeKmh: number | null;
}

/**
 * The mapped road limit shows whenever it is known. The fog safe speed shows only inside the
 * spoken advice range (Q15) and only when it is lower than the limit, so one number never repeats.
 */
export function roadSpeedsView(safeKmh: number, limitKmh: number | null): RoadSpeedsView {
  const showSafe = safeKmh <= config.advice.clipMaxKmh && (limitKmh === null || safeKmh < limitKmh);
  return { limitKmh, safeKmh: showSafe ? safeKmh : null };
}
