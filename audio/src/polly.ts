import { PollyClient, SynthesizeSpeechCommand } from '@aws-sdk/client-polly';
import { spokenText, type Locale } from './clips';
import { pollyLanguage, type VoiceChoice } from './voices';

export const SAMPLE_RATE = 24000;

const clients = new Map<string, PollyClient>();

function client(region: string): PollyClient {
  let existing = clients.get(region);
  if (!existing) {
    existing = new PollyClient({ region });
    clients.set(region, existing);
  }
  return existing;
}

/** Credentials come from the AWS profile in the environment (AWS_PROFILE=kohra). */
export async function synthesize(
  choice: VoiceChoice,
  locale: Locale,
  text: string,
): Promise<Uint8Array> {
  const languageCode = pollyLanguage(choice, locale);
  const response = await client(choice.region).send(
    new SynthesizeSpeechCommand({
      Engine: choice.engine,
      VoiceId: choice.voice,
      OutputFormat: 'mp3',
      SampleRate: String(SAMPLE_RATE),
      TextType: 'text',
      Text: spokenText(locale, text),
      ...(languageCode ? { LanguageCode: languageCode } : {}),
    }),
  );
  if (!response.AudioStream) throw new Error(`Polly returned no audio for "${text}"`);
  return response.AudioStream.transformToByteArray();
}

export function parseFlags(argv: readonly string[]): Map<string, string> {
  const flags = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg?.startsWith('--')) continue;
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      flags.set(arg.slice(2), next);
      i += 1;
    } else {
      flags.set(arg.slice(2), 'true');
    }
  }
  return flags;
}
