// A letter's title and body, encrypted together at rest. D1 holds only the sealed string.
import { decryptPayload, encryptPayload } from '../crypto/aes-gcm';

export interface LetterText {
  readonly title: string;
  readonly body: string;
}

export function sealLetter(key: string, text: LetterText): Promise<string> {
  return encryptPayload(key, JSON.stringify({ title: text.title, body: text.body }));
}

export async function openLetter(key: string, sealed: string): Promise<LetterText> {
  const parsed = JSON.parse(await decryptPayload(key, sealed)) as Partial<LetterText>;
  return { title: typeof parsed.title === 'string' ? parsed.title : '', body: typeof parsed.body === 'string' ? parsed.body : '' };
}
