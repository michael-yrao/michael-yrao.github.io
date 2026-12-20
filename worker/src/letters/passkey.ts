// Passkeys (WebAuthn) through SimpleWebAuthn. The handler sees only this narrow interface, so its
// specs can stand in a fake ceremony; the cryptography itself is the library's, not ours.
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { fromBase64Url, toBase64Url } from './encoding';

const RP_NAME = 'Progressive Overflow letters';

export interface Ceremony {
  readonly challenge: string;
  readonly options: Record<string, unknown>;
}

export interface NewPasskey {
  readonly credentialId: string;
  /** base64url of the COSE public key. */
  readonly publicKey: string;
  readonly counter: number;
  readonly transports: readonly string[];
}

export interface StoredPasskey {
  readonly credentialId: string;
  readonly publicKey: string;
  readonly counter: number;
  readonly transports: readonly string[];
}

/** Where a ceremony is valid: the page's origin and the host it belongs to. */
export interface Relying {
  readonly origin: string;
  readonly rpId: string;
}

export interface Passkeys {
  registrationOptions(
    relying: Relying,
    user: { id: string; name: string; displayName: string },
    exclude: readonly string[],
  ): Promise<Ceremony>;
  verifyRegistration(relying: Relying, challenge: string, response: unknown): Promise<NewPasskey | null>;
  authenticationOptions(relying: Relying): Promise<Ceremony>;
  /** The credential id a sign-in response names, read before the stored key is looked up. */
  credentialIdOf(response: unknown): string | null;
  verifyAuthentication(
    relying: Relying,
    challenge: string,
    response: unknown,
    passkey: StoredPasskey,
  ): Promise<{ newCounter: number } | null>;
}

function credentialIdOf(response: unknown): string | null {
  if (typeof response !== 'object' || response === null) return null;
  const id = (response as { id?: unknown }).id;
  return typeof id === 'string' && id !== '' ? id : null;
}

/** The real ceremonies: discoverable credentials, user verification required, no attestation. */
export const webAuthnPasskeys: Passkeys = {
  async registrationOptions(relying, user, exclude) {
    const options = await generateRegistrationOptions({
      rpName: RP_NAME,
      rpID: relying.rpId,
      userName: user.name,
      userDisplayName: user.displayName,
      userID: new Uint8Array(new TextEncoder().encode(user.id)),
      attestationType: 'none',
      excludeCredentials: exclude.map((id) => ({ id })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    return { challenge: options.challenge, options: options as unknown as Record<string, unknown> };
  },

  async verifyRegistration(relying, challenge, response) {
    try {
      const result = await verifyRegistrationResponse({
        response: response as RegistrationResponseJSON,
        expectedChallenge: challenge,
        expectedOrigin: relying.origin,
        expectedRPID: relying.rpId,
        requireUserVerification: true,
      });
      if (!result.verified) return null;
      const { credential } = result.registrationInfo;
      return {
        credentialId: credential.id,
        publicKey: toBase64Url(credential.publicKey),
        counter: credential.counter,
        transports: credential.transports ?? [],
      };
    } catch {
      return null;
    }
  },

  async authenticationOptions(relying) {
    const options = await generateAuthenticationOptions({ rpID: relying.rpId, userVerification: 'required' });
    return { challenge: options.challenge, options: options as unknown as Record<string, unknown> };
  },

  credentialIdOf,

  async verifyAuthentication(relying, challenge, response, passkey) {
    try {
      const result = await verifyAuthenticationResponse({
        response: response as AuthenticationResponseJSON,
        expectedChallenge: challenge,
        expectedOrigin: relying.origin,
        expectedRPID: relying.rpId,
        requireUserVerification: true,
        credential: {
          id: passkey.credentialId,
          publicKey: fromBase64Url(passkey.publicKey),
          counter: passkey.counter,
          transports: passkey.transports as AuthenticatorTransport[],
        },
      });
      return result.verified ? { newCounter: result.authenticationInfo.newCounter } : null;
    } catch {
      return null;
    }
  },
};
