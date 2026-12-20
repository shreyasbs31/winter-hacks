import type { StageConfig } from '@kohra/core/contracts';
import {
  createIotClient,
  type ConnectOptions,
  type ConnectionStatus,
  type MessageHandler,
  type StatusHandler,
} from './client';

export {
  createIotClient,
  decodeJson,
  reconnectDelayMs,
  type ConnectOptions,
  type ConnectionStatus,
  type IotAuth,
  type IotClientDeps,
  type KohraIotClient,
  type MessageHandler,
  type StatusHandler,
} from './client';
export type { TemporaryCredentials } from './cognito';

/**
 * One shared client for an app (TD 12.4 API). Tools and the simulator that need several
 * connections call `createIotClient()` instead. Browser-safe: Node-only helpers live in
 * `@kohra/iot-client/node`.
 */
const shared = createIotClient();

export const connect = (stage: StageConfig, options?: ConnectOptions): Promise<void> =>
  shared.connect(stage, options);
export const subscribe = (filters: readonly string[]): Promise<void> => shared.subscribe(filters);
export const unsubscribe = (filters: readonly string[]): Promise<void> =>
  shared.unsubscribe(filters);
export const publish = (topic: string, payload: string): Promise<void> =>
  shared.publish(topic, payload);
export const onMessage = (handler: MessageHandler): (() => void) => shared.onMessage(handler);
export const onStatus = (handler: StatusHandler): (() => void) => shared.onStatus(handler);
export const status = (): ConnectionStatus => shared.status();
export const disconnect = (): Promise<void> => shared.disconnect();
