import {
  ClusterChange,
  IncidentChange,
  ResponderEvent,
  SimCommand,
  SimFrame,
  HzPayload,
  TileState,
  parseJsonPayload,
  topics,
  type ClusterChange as ClusterChangeType,
  type HzPayload as HzPayloadType,
  type IncidentChange as IncidentChangeType,
  type ResponderEvent as ResponderEventType,
  type SimCommand as SimCommandType,
  type SimFrame as SimFrameType,
  type StageConfig,
  type TileState as TileStateType,
} from '@kohra/core/contracts';
import {
  createIotClient,
  decodeJson,
  type ConnectionStatus,
  type KohraIotClient,
} from '@kohra/iot-client';

export type { ConnectionStatus };

export type ConsoleMqttMessage =
  | { readonly kind: 'clusters'; readonly payload: ClusterChangeType }
  | { readonly kind: 'incidents'; readonly payload: IncidentChangeType }
  | { readonly kind: 'sim'; readonly payload: SimFrameType }
  | { readonly kind: 'state'; readonly payload: TileStateType }
  | { readonly kind: 'hz'; readonly payload: HzPayloadType };

/** AWS IoT Core default subscriptions per connection. Exact `state/{gh5}` is required for retained first paint. */
const IOT_SUBSCRIPTIONS_PER_CONNECTION = 50;

export interface MessagingPort {
  connect(idToken: string | null): Promise<void>;
  disconnect(): Promise<void>;
  subscribeLive(): Promise<void>;
  subscribeStateTiles(
    gh5s: readonly string[],
  ): Promise<{ readonly subscribed: number; readonly dropped: number }>;
  publishResponder(event: ResponderEventType): Promise<void>;
  publishSimCommand(command: SimCommandType): Promise<void>;
  onMessage(handler: (message: ConsoleMqttMessage) => void): () => void;
  onStatus(handler: (status: ConnectionStatus) => void): () => void;
  status(): ConnectionStatus;
}

function topicKind(
  stage: StageConfig,
  topic: string,
): 'clusters' | 'incidents' | 'sim' | 'state' | 'hz' | null {
  if (topic === topics.opsClusters(stage.stage)) return 'clusters';
  if (topic === topics.opsIncidents(stage.stage)) return 'incidents';
  const prefix = topics.simFilter(stage.stage).slice(0, -1);
  if (topic.startsWith(prefix) && topic.length > prefix.length) return 'sim';
  const hzPrefix = topics.hzFilter(stage.stage).slice(0, -1);
  if (topic.startsWith(hzPrefix) && topic.length > hzPrefix.length) return 'hz';
  const statePrefix = topics.stateFilter(stage.stage).slice(0, -1);
  if (topic.startsWith(statePrefix) && topic.length > statePrefix.length) return 'state';
  return null;
}

export function createMessagingAdapter(
  stage: StageConfig,
  client: KohraIotClient = createIotClient(),
): MessagingPort {
  const liveFilters = (): string[] => {
    const filters = [
      topics.opsClusters(stage.stage),
      topics.opsIncidents(stage.stage),
      topics.hzFilter(stage.stage),
    ];
    if (stage.simulation) filters.push(topics.simFilter(stage.stage));
    return filters;
  };
  let subscribedState = new Set<string>();

  return {
    async connect(idToken) {
      if (stage.brokerUrl) {
        await client.connect(stage);
        return;
      }
      if (!idToken) {
        throw new Error('A Cognito ID token is required to connect on this stage.');
      }
      await client.connect(stage, { auth: { kind: 'userPool', idToken } });
    },
    async disconnect() {
      subscribedState = new Set();
      await client.disconnect();
    },
    async subscribeLive() {
      await client.subscribe(liveFilters());
    },
    async subscribeStateTiles(gh5s) {
      const room = Math.max(0, IOT_SUBSCRIPTIONS_PER_CONNECTION - liveFilters().length);
      const unique = [...new Set(gh5s)];
      const desired = new Set(unique.slice(0, room).map((gh5) => topics.state(stage.stage, gh5)));
      const toRemove = [...subscribedState].filter((topic) => !desired.has(topic));
      const toAdd = [...desired].filter((topic) => !subscribedState.has(topic));
      if (toRemove.length > 0) await client.unsubscribe(toRemove);
      if (toAdd.length > 0) await client.subscribe(toAdd);
      subscribedState = desired;
      return { subscribed: desired.size, dropped: Math.max(0, unique.length - desired.size) };
    },
    async publishResponder(event) {
      const payload = ResponderEvent.parse(event);
      await client.publish(topics.ruleRevt(stage.stage), JSON.stringify(payload));
    },
    async publishSimCommand(command) {
      const payload = SimCommand.parse(command);
      await client.publish(topics.simctl(stage.stage), JSON.stringify(payload));
    },
    onMessage(handler) {
      return client.onMessage((topic, bytes) => {
        const kind = topicKind(stage, topic);
        if (!kind) return;
        try {
          const raw = decodeJson(bytes);
          if (kind === 'clusters') {
            handler({ kind, payload: parseJsonPayload(ClusterChange, raw) });
          } else if (kind === 'incidents') {
            handler({ kind, payload: parseJsonPayload(IncidentChange, raw) });
          } else if (kind === 'sim') {
            handler({ kind, payload: parseJsonPayload(SimFrame, raw) });
          } else if (kind === 'hz') {
            handler({ kind, payload: parseJsonPayload(HzPayload, raw) });
          } else {
            handler({ kind: 'state', payload: parseJsonPayload(TileState, raw) });
          }
        } catch {
          // Malformed broker messages stay out of the console store.
        }
      });
    },
    onStatus: (handler) => client.onStatus(handler),
    status: () => client.status(),
  };
}
