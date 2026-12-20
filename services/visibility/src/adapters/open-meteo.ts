import { config } from '@kohra/core/contracts';
import { request as httpsRequest } from 'node:https';
import { z } from 'zod';
import type { GridCell } from '../domain/cell';
import type { HourlyForecast, HourlyPoint } from '../domain/forecast';
import type { OpenMeteoClient } from '../ports';

const OPEN_METEO_HOST = 'api.open-meteo.com';
const OPEN_METEO_PATH = '/v1/forecast';
const REQUEST_TIMEOUT_MS = 8_000;

const HourlyBlock = z.object({
  time: z.array(z.string()),
  visibility: z.array(z.number().nullable()),
});

const LocationForecast = z.object({
  hourly: HourlyBlock.optional(),
  minutely_15: HourlyBlock.optional(),
});

const OpenMeteoResponse = z.union([LocationForecast, z.array(LocationForecast)]);

function parseHourUtc(iso: string): number {
  const stamped = iso.endsWith('Z') ? iso : `${iso}Z`;
  const ms = Date.parse(stamped);
  if (!Number.isFinite(ms)) throw new Error('open-meteo time');
  return ms;
}

function pointsOf(location: z.infer<typeof LocationForecast>): HourlyForecast {
  const block = location.minutely_15 ?? location.hourly;
  if (!block) throw new Error('open-meteo empty visibility');
  const points: HourlyPoint[] = [];
  const times = block.time;
  const vis = block.visibility;
  const n = Math.min(times.length, vis.length);
  for (let i = 0; i < n; i += 1) {
    const t = times[i];
    const value = vis[i];
    if (t === undefined || value === undefined || value === null) continue;
    if (value < 0) continue;
    points.push({ t: parseHourUtc(t), vis: value });
  }
  if (points.length === 0) throw new Error('open-meteo empty visibility');
  return { points };
}

export function parseOpenMeteo(raw: unknown, expected: number): HourlyForecast[] {
  const parsed = OpenMeteoResponse.parse(raw);
  const locations = Array.isArray(parsed) ? parsed : [parsed];
  if (locations.length !== expected) throw new Error('open-meteo location count');
  return locations.map(pointsOf);
}

function forecastUrl(cells: readonly GridCell[]): string {
  const lat = cells.map((cell) => cell.lat.toFixed(1)).join(',');
  const lon = cells.map((cell) => cell.lon.toFixed(1)).join(',');
  const params = new URLSearchParams({
    latitude: lat,
    longitude: lon,
    hourly: 'visibility',
    minutely_15: 'visibility',
    forecast_hours: String(config.vis.outlookHours),
    forecast_minutely_15: String(config.vis.outlookHours * 4),
    timezone: 'GMT',
  });
  return `https://${OPEN_METEO_HOST}${OPEN_METEO_PATH}?${params.toString()}`;
}

function httpsGetJson(url: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = httpsRequest(
      url,
      { method: 'GET', headers: { Accept: 'application/json', 'Accept-Encoding': 'identity' } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
        });
        res.on('end', () => {
          const status = res.statusCode ?? 0;
          const body = Buffer.concat(chunks).toString('utf8');
          if (status < 200 || status >= 300) {
            reject(new Error(`open-meteo ${String(status)}`));
            return;
          }
          try {
            const parsed: unknown = JSON.parse(body);
            resolve(parsed);
          } catch (err) {
            reject(err instanceof Error ? err : new Error('open-meteo json'));
          }
        });
      },
    );
    req.setTimeout(REQUEST_TIMEOUT_MS, () => {
      req.destroy(new Error('open-meteo timeout'));
    });
    req.on('error', reject);
    req.end();
  });
}

export function createOpenMeteoClient(
  getJson: (url: string) => Promise<unknown> = httpsGetJson,
): OpenMeteoClient {
  return {
    async fetchCells(cells: readonly GridCell[]): Promise<readonly HourlyForecast[]> {
      if (cells.length === 0) return [];
      if (cells.length > config.vis.refreshBatchCells) {
        throw new Error('open-meteo batch too large');
      }
      const raw = await getJson(forecastUrl(cells));
      return parseOpenMeteo(raw, cells.length);
    },
  };
}
