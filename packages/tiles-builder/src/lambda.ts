import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Gh5 } from '@kohra/core/contracts';
import { serializeRoadTileJson } from './compiler';
import { compileGh5Tile, TileOutsideIndiaError } from './on-demand';

const s3 = new S3Client({});

export interface TileBuildEvent {
  readonly gh5?: string;
}

export interface TileBuildResult {
  readonly status: number;
  readonly gh5?: string;
}

export async function handler(event: TileBuildEvent): Promise<TileBuildResult> {
  const parsed = Gh5.safeParse(event.gh5);
  if (!parsed.success) return { status: 404 };
  const gh5 = parsed.data;
  const bucket = process.env['TILES_BUCKET'];
  if (!bucket) return { status: 502 };
  try {
    const tile = await compileGh5Tile(gh5);
    await s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: `tiles/v1/${gh5}.json`,
        Body: serializeRoadTileJson(tile),
        ContentType: 'application/json',
      }),
    );
    return { status: 200, gh5 };
  } catch (err) {
    if (err instanceof TileOutsideIndiaError) return { status: 404, gh5 };
    console.error('tile compile failed', gh5, err);
    return { status: 502, gh5 };
  }
}
