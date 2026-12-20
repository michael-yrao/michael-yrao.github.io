import { describe, expect, it } from 'vitest';
import { decryptPayload, encryptPayload } from './aes-gcm';

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(3)));
const OTHER_KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(4)));

describe('aes-gcm', () => {
  it('round-trips, with a fresh IV each time', async () => {
    const one = await encryptPayload(KEY, 'hello');
    const two = await encryptPayload(KEY, 'hello');
    expect(one).not.toBe(two);
    expect(await decryptPayload(KEY, one)).toBe('hello');
  });

  it('rejects the wrong key, a tampered payload and a short key', async () => {
    const sealed = await encryptPayload(KEY, 'hello');
    await expect(decryptPayload(OTHER_KEY, sealed)).rejects.toThrow();
    const parsed = JSON.parse(sealed) as { ct: string };
    const first = parsed.ct.startsWith('A') ? 'B' : 'A';
    const flipped = JSON.stringify({ ...parsed, ct: `${first}${parsed.ct.slice(1)}` });
    await expect(decryptPayload(KEY, flipped)).rejects.toThrow();
    await expect(encryptPayload(btoa('short'), 'x')).rejects.toThrow(/32 bytes/);
  });
});
