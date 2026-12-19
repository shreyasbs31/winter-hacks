import { ClusterId, Gh5 } from '@kohra/core/contracts';

/** GSI name on `kohra-hazards` (TD 7). The stack creates this index; the Sweeper queries it. */
export const EXPIRY_INDEX = 'byExpiry';

export interface ExpiryHit {
  readonly home: string;
  readonly id: string;
}

export interface ExpiryPage<K> {
  readonly items: readonly Record<string, unknown>[];
  readonly lastKey?: K;
}

function fail(): never {
  throw new Error('expiry item failed schema');
}

/** Keys of one `byExpiry` row. The message stays short and carries no item (TD 17.2). */
export function readExpiryHit(item: Record<string, unknown>): ExpiryHit {
  try {
    const pk = item.PK;
    const sk = item.SK;
    if (typeof pk !== 'string' || typeof sk !== 'string') fail();
    if (!pk.startsWith('TILE#') || !sk.startsWith('CL#')) fail();
    return {
      home: Gh5.parse(pk.slice('TILE#'.length)),
      id: ClusterId.parse(sk.slice('CL#'.length)),
    };
  } catch (err) {
    if (err instanceof Error && err.message === 'expiry item failed schema') throw err;
    fail();
  }
}

/** Follow `LastEvaluatedKey` until the index page is done (TD 10.7). */
export async function eachExpiryPage<K>(
  read: (startKey: K | undefined) => Promise<ExpiryPage<K>>,
): Promise<ExpiryHit[]> {
  const hits: ExpiryHit[] = [];
  let startKey: K | undefined;
  do {
    const page = await read(startKey);
    for (const item of page.items) hits.push(readExpiryHit(item));
    startKey = page.lastKey;
  } while (startKey !== undefined);
  return hits;
}
