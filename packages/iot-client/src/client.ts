import { MQTT_MAX_FILTERS_PER_SUBSCRIBE, config, type StageConfig } from '@kohra/core/contracts';
import { connect as mqttConnect, type IClientOptions, type MqttClient } from 'mqtt';

export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

/** Payload bytes as received; decode with `decodeJson`, then parse with the contract schema. */
export type MessageHandler = (topic: string, payload: Uint8Array) => void;
export type StatusHandler = (status: ConnectionStatus) => void;

export interface ConnectOptions {
  /** Local mode only. The AWS mode (S-05) always uses the Cognito identity id. */
  clientId?: string;
}

/** The `@kohra/iot-client` API (TD 12.4), for the browser and Node. */
export interface KohraIotClient {
  /**
   * Connects to the stage's broker and subscribes any filters already added.
   * Resolves on CONNACK; rejects if the first attempt fails. Later drops reconnect with backoff.
   */
  connect(stage: StageConfig, options?: ConnectOptions): Promise<void>;
  /** Adds filters at QoS 1, at most 8 per SUBSCRIBE; resolves on SUBACK, rejects if one is refused. */
  subscribe(filters: readonly string[]): Promise<void>;
  unsubscribe(filters: readonly string[]): Promise<void>;
  /** QoS 1 publish of a JSON string; resolves on PUBACK. */
  publish(topic: string, payload: string): Promise<void>;
  /** Returns a function that removes the handler. */
  onMessage(handler: MessageHandler): () => void;
  onStatus(handler: StatusHandler): () => void;
  status(): ConnectionStatus;
  /** Closes the connection and forgets every filter. */
  disconnect(): Promise<void>;
}

export function decodeJson(payload: Uint8Array): unknown {
  return JSON.parse(new TextDecoder().decode(payload));
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Delay before reconnect attempt `n` (0-based): 1, 2, 4, 8, then 15 s, each ± jitter (TD 12.4, Q16). */
export function reconnectDelayMs(attempt: number, random: () => number = Math.random): number {
  const steps = config.reconnect.backoffS;
  const base = steps[Math.min(attempt, steps.length - 1)] ?? 0;
  return Math.round(base * 1000 * (1 + config.reconnect.jitter * (2 * random() - 1)));
}

export function createIotClient(): KohraIotClient {
  let client: MqttClient | undefined;
  let current: ConnectionStatus = 'disconnected';
  let wanted = false;
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const filters = new Set<string>();
  const messageHandlers = new Set<MessageHandler>();
  const statusHandlers = new Set<StatusHandler>();

  const setStatus = (next: ConnectionStatus): void => {
    if (next === current) return;
    current = next;
    for (const handler of statusHandlers) handler(next);
  };

  const sendSubscribe = async (mqtt: MqttClient, list: readonly string[]): Promise<void> => {
    for (const batch of chunk(list, MQTT_MAX_FILTERS_PER_SUBSCRIBE)) {
      await new Promise<void>((resolve, reject) => {
        mqtt.subscribe(batch, { qos: 1 }, (err, granted) => {
          if (err) return reject(err);
          const refused = (granted ?? []).filter((g) => g.qos === 128).map((g) => g.topic);
          if (refused.length > 0)
            return reject(new Error(`subscribe refused: ${refused.join(', ')}`));
          resolve();
        });
      });
    }
  };

  const sendUnsubscribe = async (mqtt: MqttClient, list: readonly string[]): Promise<void> => {
    for (const batch of chunk(list, MQTT_MAX_FILTERS_PER_SUBSCRIBE)) {
      await new Promise<void>((resolve, reject) => {
        mqtt.unsubscribe(batch, (err) => (err ? reject(err) : resolve()));
      });
    }
  };

  /** Re-subscribing after a reconnect makes the broker send retained tile state again (TD 12.4). */
  const resubscribe = (mqtt: MqttClient): void => {
    sendSubscribe(mqtt, [...filters]).catch(() => {
      if (client === mqtt) mqtt.end(true);
    });
  };

  const scheduleReconnect = (mqtt: MqttClient): void => {
    if (!wanted || client !== mqtt || timer !== undefined) return;
    setStatus('reconnecting');
    timer = setTimeout(() => {
      timer = undefined;
      if (wanted && client === mqtt) mqtt.reconnect();
    }, reconnectDelayMs(attempt));
    attempt += 1;
  };

  const close = async (): Promise<void> => {
    wanted = false;
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    const mqtt = client;
    client = undefined;
    if (mqtt) await new Promise<void>((resolve) => mqtt.end(false, {}, () => resolve()));
    setStatus('disconnected');
  };

  return {
    async connect(stage, options) {
      await close();
      const url = stage.brokerUrl;
      if (!url) {
        throw new Error(
          `@kohra/iot-client: stage "${stage.stage}" has no brokerUrl; the AWS mode arrives in S-05 (TD 12.4)`,
        );
      }

      const opts: IClientOptions = {
        protocolVersion: 4,
        clientId:
          options?.clientId ?? `kohra-${stage.stage}-${Math.random().toString(36).slice(2, 12)}`,
        keepalive: config.reconnect.keepAliveS,
        clean: false,
        reconnectPeriod: 0,
      };
      wanted = true;
      attempt = 0;
      setStatus('connecting');
      const mqtt = mqttConnect(url, opts);
      client = mqtt;
      mqtt.on('message', (topic, payload) => {
        for (const handler of messageHandlers) handler(topic, payload);
      });
      mqtt.on('error', () => undefined);

      await new Promise<void>((resolve, reject) => {
        const onConnect = (): void => {
          mqtt.off('close', onFirstClose);
          resolve();
        };
        const onFirstClose = (): void => {
          mqtt.off('connect', onConnect);
          wanted = false;
          client = undefined;
          mqtt.end(true);
          setStatus('disconnected');
          reject(new Error(`@kohra/iot-client: could not connect to ${url}`));
        };
        mqtt.once('connect', onConnect);
        mqtt.once('close', onFirstClose);
      });

      mqtt.on('connect', () => {
        attempt = 0;
        setStatus('connected');
        resubscribe(mqtt);
      });
      mqtt.on('close', () => scheduleReconnect(mqtt));
      setStatus('connected');
      if (filters.size > 0) await sendSubscribe(mqtt, [...filters]);
    },

    async subscribe(list) {
      const added = [...new Set(list)].filter((f) => !filters.has(f));
      for (const f of added) filters.add(f);
      if (client?.connected && added.length > 0) await sendSubscribe(client, added);
    },

    async unsubscribe(list) {
      const removed = [...new Set(list)].filter((f) => filters.has(f));
      for (const f of removed) filters.delete(f);
      if (client?.connected && removed.length > 0) await sendUnsubscribe(client, removed);
    },

    async publish(topic, payload) {
      const mqtt = client;
      if (!mqtt) throw new Error('@kohra/iot-client: connect() first');
      if (/[+#]/.test(topic))
        throw new Error(`@kohra/iot-client: cannot publish to a filter: ${topic}`);
      await new Promise<void>((resolve, reject) => {
        mqtt.publish(topic, payload, { qos: 1 }, (err) => (err ? reject(err) : resolve()));
      });
    },

    onMessage(handler) {
      messageHandlers.add(handler);
      return () => {
        messageHandlers.delete(handler);
      };
    },

    onStatus(handler) {
      statusHandlers.add(handler);
      return () => {
        statusHandlers.delete(handler);
      };
    },

    status() {
      return current;
    },

    async disconnect() {
      await close();
      filters.clear();
    },
  };
}
