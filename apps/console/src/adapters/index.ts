import type { StageConfig } from '@kohra/core/contracts';
import { createAuthAdapter, type AuthPort } from './auth';
import { createClockAdapter, type ClockPort } from './clock';
import { createHttpAdapter, type HttpPort } from './http';
import { createMapViewFactory, type MapViewFactory } from './map-view';
import { createMessagingAdapter, type MessagingPort } from './messaging';
import { loadActiveStage } from './stage';
import { createStorageAdapter, type StoragePort } from './storage';
import { createTileAdapter, type TilePort } from './tiles';

export interface ConsoleAdapters {
  readonly stage: StageConfig;
  readonly auth: AuthPort;
  readonly http: HttpPort;
  readonly messaging: MessagingPort;
  readonly tiles: TilePort;
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly maps: MapViewFactory;
}

export function browserAdapters(): ConsoleAdapters {
  const stage = loadActiveStage();
  return {
    stage,
    auth: createAuthAdapter(stage),
    http: createHttpAdapter(stage),
    messaging: createMessagingAdapter(stage),
    tiles: createTileAdapter(),
    storage: createStorageAdapter(),
    clock: createClockAdapter(),
    maps: createMapViewFactory(stage),
  };
}

export type { AuthPort, AuthSession, SignInResult } from './auth';
export type { BBox } from './geohash';
export type { HttpPort } from './http';
export type { MapViewFactory, MapViewHandle } from './map-view';
export type { MessagingPort } from './messaging';
