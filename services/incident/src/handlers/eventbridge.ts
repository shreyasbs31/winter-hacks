import { StageName } from '@kohra/core/contracts';
import type { Context } from 'aws-lambda';
import { createDynamoIncidentRepository } from '../adapters/dynamodb-incidents';
import { createIotIncidentPublisher } from '../adapters/iot-publisher';
import { createServiceLogger, type ServiceLogger } from '../adapters/logger';
import {
  processDomainEvent,
  type IncidentPublisher,
  type IncidentRepository,
  type ProcessDomainEventResult,
} from '../domain/incidents';

export interface EventBridgeHandlerDeps {
  readonly stage: StageName;
  readonly repo: IncidentRepository;
  readonly publisher: IncidentPublisher;
  readonly logger?: ServiceLogger;
}

function safeDetailType(raw: unknown): string | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const val: unknown = Reflect.get(raw, 'detail-type');
  return typeof val === 'string' ? val : undefined;
}

function safeErrorName(err: unknown): string {
  return err instanceof Error ? err.name : 'UnknownError';
}

export function createEventBridgeHandler(
  deps: EventBridgeHandlerDeps,
): (event: unknown, context?: Pick<Context, 'awsRequestId'>) => Promise<ProcessDomainEventResult> {
  const logger = deps.logger ?? createServiceLogger();

  return async (event, context) => {
    const requestId = context?.awsRequestId;
    try {
      const result = await processDomainEvent(event, {
        stage: deps.stage,
        repo: deps.repo,
        publisher: deps.publisher,
      });
      for (const change of result.published) {
        logger.info({
          msg: 'incident.published',
          stage: deps.stage,
          ...(requestId !== undefined ? { requestId } : {}),
          eventType: result.eventType,
          incidentId: change.id,
          clusterId: change.clusterId,
          home: result.home,
          status: change.status,
        });
      }
      if (result.published.length === 0) {
        logger.info({
          msg: 'incident.noop',
          stage: deps.stage,
          ...(requestId !== undefined ? { requestId } : {}),
          eventType: result.eventType,
          clusterId: result.clusterId,
          home: result.home,
        });
      }
      return result;
    } catch (err) {
      const eventType = safeDetailType(event);
      logger.error({
        msg: 'incident.failed',
        stage: deps.stage,
        ...(requestId !== undefined ? { requestId } : {}),
        ...(eventType !== undefined ? { eventType } : {}),
        errorName: safeErrorName(err),
      });
      throw err;
    }
  };
}

let cachedHandler:
  | ((event: unknown, context?: Pick<Context, 'awsRequestId'>) => Promise<ProcessDomainEventResult>)
  | undefined;

export async function handler(
  event: unknown,
  context?: Pick<Context, 'awsRequestId'>,
): Promise<ProcessDomainEventResult> {
  if (!cachedHandler) {
    const stage = StageName.parse(process.env['STAGE'] ?? 'dev');
    const tableName = process.env['INCIDENTS_TABLE'] ?? `kohra-incidents-${stage}`;
    const iotEndpoint = process.env['IOT_ENDPOINT'];
    cachedHandler = createEventBridgeHandler({
      stage,
      repo: createDynamoIncidentRepository({ tableName }),
      publisher: createIotIncidentPublisher(iotEndpoint ? { endpoint: iotEndpoint } : undefined),
    });
  }
  return cachedHandler(event, context);
}
