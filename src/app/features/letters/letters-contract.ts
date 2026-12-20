/** Wire contract of the /letters Worker routes. Mirrors worker/src/letters/contract.ts byte-for-byte (headers aside). */
export interface LetterPerson { handle: string; displayName: string }
export interface LettersSessionResponse { token: string; expiresAt: string; me: LetterPerson; canInvite: boolean }
export interface LettersMeResponse { me: LetterPerson; canInvite: boolean }
export interface Correspondence { with: LetterPerson; lastSentAt: string | null; sentCount: number; unreadCount: number }
export interface CorrespondencesResponse { correspondences: Correspondence[] }
export type LetterStatus = 'draft' | 'sent';
export interface Letter {
  id: string;
  number: number | null;
  status: LetterStatus;
  author: string;
  title: string;
  body: string;
  createdAt: string;
  updatedAt: string;
  sentAt: string | null;
  readAt: string | null;
}
export interface ThreadResponse { with: LetterPerson; me: LetterPerson; letters: Letter[] }
export interface DraftInput { title: string; body: string }
export interface LetterResponse { letter: Letter }
export type InviteKind = 'new-account' | 'add-device' | 'correspond';
export interface InviteCreateRequest { kind: InviteKind; displayName: string; handle: string }
export interface InviteCreateResponse { token: string; expiresAt: string }
export interface InvitePreviewResponse { kind: InviteKind; from: LetterPerson; displayName: string; handle: string; expiresAt: string }
export interface PasskeyOptionsResponse { challengeId: string; options: Record<string, unknown> }
export interface PasskeyVerifyRequest { challengeId: string; response: Record<string, unknown> }
export interface InviteRedeemRequest { challengeId?: string; response?: Record<string, unknown> }
export interface InviteRedeemResponse { session: LettersSessionResponse | null; with: LetterPerson | null }
