import { join } from 'node:path';
import { PUBLIC_AUDIO, readManifest, writeManifest, writeTones } from './manifest';

const tones = writeTones(join(PUBLIC_AUDIO, 'tones'));
writeManifest({ ...readManifest(), tones });
console.log(`Wrote ${tones.length} tones to apps/drive/public/audio/tones`);
