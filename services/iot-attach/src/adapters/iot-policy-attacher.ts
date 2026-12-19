import { AttachPolicyCommand, IoTClient } from '@aws-sdk/client-iot';

export interface IotPolicyAttacher {
  attachPolicy(args: { readonly policyName: string; readonly target: string }): Promise<void>;
}

export interface IotClientLike {
  send(command: AttachPolicyCommand): Promise<unknown>;
}

function isAlreadyExists(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    Reflect.get(err, 'name') === 'ResourceAlreadyExistsException'
  );
}

export function createIotPolicyAttacher(args?: {
  readonly client?: IotClientLike;
}): IotPolicyAttacher {
  const client: IotClientLike = args?.client ?? new IoTClient({});

  return {
    async attachPolicy({ policyName, target }): Promise<void> {
      try {
        await client.send(
          new AttachPolicyCommand({
            policyName,
            target,
          }),
        );
      } catch (err) {
        if (isAlreadyExists(err)) return;
        throw err;
      }
    },
  };
}
