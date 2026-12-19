import {
  Ack,
  Event,
  Gh5,
  HzPayload,
  TileState,
  topics,
  type StageConfig,
} from '@kohra/core/contracts';
import { createIotClient, decodeJson } from '@kohra/iot-client';
import type { MessagingPort } from '../engine';

export function createMessagingAdapter(stage: StageConfig): MessagingPort {
  const client = createIotClient();
  return {
    connect: () => client.connect(stage),
    disconnect: () => client.disconnect(),
    subscribe: (filters) => client.subscribe(filters),
    unsubscribe: (filters) => client.unsubscribe(filters),
    status: () => client.status(),
    onStatus: (handler) => client.onStatus(handler),
    publishEvent: (topic, event) => client.publish(topic, JSON.stringify(Event.parse(event))),
    publishAck: (topic, ack) => client.publish(topic, JSON.stringify(Ack.parse(ack))),
    onMessage(handler) {
      return client.onMessage((topic, bytes) => {
        const tile = Gh5.safeParse(topic.slice(topic.lastIndexOf('/') + 1));
        if (!tile.success) return;
        const rxMs = Date.now();
        try {
          const raw = decodeJson(bytes);
          if (topic === topics.hz(stage.stage, tile.data)) {
            const payload = HzPayload.parse(raw);
            if (payload.gh5 === tile.data) handler({ kind: 'hz', topic, payload, rxMs });
          } else if (topic === topics.state(stage.stage, tile.data)) {
            const payload = TileState.parse(raw);
            if (payload.gh5 === tile.data) handler({ kind: 'state', topic, payload, rxMs });
          }
        } catch {
          // Malformed broker messages do not enter the driving engine.
        }
      });
    },
  };
}
