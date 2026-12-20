import { z } from 'zod';
import { createTimeApiHandler } from './api';

const TimerOrHttp = z.unknown();

let cached: ReturnType<typeof createTimeApiHandler> | undefined;

/** Public HTTP API: server time in ms (TD 6, TD 8.8). */
export async function handler(event: unknown): Promise<{
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}> {
  TimerOrHttp.parse(event);
  cached ??= createTimeApiHandler();
  return cached(event);
}
