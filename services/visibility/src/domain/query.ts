import { Lat, Lon } from '@kohra/core/contracts';
import { z } from 'zod';
import { DomainHttpError, formatValidationIssues } from './problem';

const CoordQuery = z.strictObject({
  lat: z.string().trim().min(1),
  lon: z.string().trim().min(1),
});

function parseCoord(raw: string, schema: z.ZodType<number>, name: string): number {
  const value = Number(raw);
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new DomainHttpError({
      status: 400,
      detail: `${name}: ${formatValidationIssues(parsed.error.issues)}`,
    });
  }
  return parsed.data;
}

/** `GET /api/v1/visibility?lat=&lon=` query (TD 6). */
export function parseVisibilityQuery(
  query: Record<string, string | undefined> | null | undefined,
  instance?: string,
): { readonly lat: number; readonly lon: number } {
  const lat = query?.lat;
  const lon = query?.lon;
  const parsed = CoordQuery.safeParse({ lat: lat ?? '', lon: lon ?? '' });
  if (!parsed.success) {
    throw new DomainHttpError({
      status: 400,
      detail: formatValidationIssues(parsed.error.issues),
      ...(instance !== undefined ? { instance } : {}),
    });
  }
  try {
    return {
      lat: parseCoord(parsed.data.lat, Lat, 'lat'),
      lon: parseCoord(parsed.data.lon, Lon, 'lon'),
    };
  } catch (err) {
    if (err instanceof DomainHttpError && instance !== undefined) {
      throw new DomainHttpError({ status: 400, detail: err.problem.detail, instance });
    }
    throw err;
  }
}
