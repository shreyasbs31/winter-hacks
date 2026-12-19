import { IoTDataPlaneClient, PublishCommand } from '@aws-sdk/client-iot-data-plane';
import { IncidentChange, topics } from '@kohra/core/contracts';
import type { IncidentPublisher } from '../domain/incidents';

export interface IotDataPlaneClientLike {
  send(command: PublishCommand): Promise<unknown>;
}

export function createIotIncidentPublisher(args?: {
  readonly endpoint?: string;
  readonly client?: IotDataPlaneClientLike;
}): IncidentPublisher {
  const client: IotDataPlaneClientLike =
    args?.client ??
    new IoTDataPlaneClient(
      args?.endpoint !== undefined ? { endpoint: `https://${args.endpoint}` } : {},
    );
  const encoder = new TextEncoder();

  return {
    async publish(stage, change): Promise<void> {
      const payload = IncidentChange.parse(change);
      await client.send(
        new PublishCommand({
          topic: topics.opsIncidents(stage),
          qos: 1,
          retain: false,
          contentType: 'application/json',
          payloadFormatIndicator: 'UTF8_DATA',
          payload: encoder.encode(JSON.stringify(payload)),
        }),
      );
    },
  };
}
