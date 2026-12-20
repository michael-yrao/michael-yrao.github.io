import { describe, expect, it } from 'vitest';
import { webAuthnPasskeys } from './passkey';

const RELYING = { origin: 'https://progressiveoverflow.com', rpId: 'progressiveoverflow.com' };

describe('webAuthnPasskeys (the real library)', () => {
  it('asks for a discoverable, user-verified passkey with no attestation', async () => {
    const ceremony = await webAuthnPasskeys.registrationOptions(RELYING, { id: 'acct', name: 'alice', displayName: 'Alice' }, ['old']);
    expect(ceremony.options).toMatchObject({
      rp: { id: 'progressiveoverflow.com' },
      attestation: 'none',
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      excludeCredentials: [{ id: 'old' }],
    });
    expect(ceremony.challenge).toBe((ceremony.options as { challenge: string }).challenge);
  });

  it('rejects a malformed registration or sign-in answer instead of throwing', async () => {
    expect(await webAuthnPasskeys.verifyRegistration(RELYING, 'c', { id: 'x' })).toBeNull();
    const stored = { credentialId: 'x', publicKey: 'AAAA', counter: 0, transports: [] };
    expect(await webAuthnPasskeys.verifyAuthentication(RELYING, 'c', { id: 'x' }, stored)).toBeNull();
    expect(webAuthnPasskeys.credentialIdOf({ id: 'abc' })).toBe('abc');
    expect(webAuthnPasskeys.credentialIdOf(null)).toBeNull();
  });
});
