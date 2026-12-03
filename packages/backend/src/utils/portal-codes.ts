import crypto from 'crypto';
import { PORTAL_CODE_LENGTH, PORTAL_CODE_TTL_MS } from '@ts6/common';

// One-time sign-in codes of the self-service portal. A sign-in request always gets a request id back,
// whether the identity exists, is online, may use the portal or not (his decision 3: one neutral answer);
// only a request the lookup attached an identity to can ever be verified. Codes live in memory as their
// SHA-256 only - a restart ends the open sign-ins, which is fine for a 10-minute code.

/** No 0/O, 1/I/L: the code is typed off a chat window. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const PORTAL_CODE_TRIES = 5;
export const PORTAL_CODES_PER_UID = 3;
export const PORTAL_UID_WINDOW_MS = 15 * 60_000;
const PENDING_MAX = 5000;

export interface PortalIdentity {
  uid: string;
  cldbid: number;
  nickname: string;
}

interface Pending {
  configId: number;
  sid: number;
  codeHash: Buffer;
  expiresAt: number;
  tries: number;
  identity: PortalIdentity | null;
}

const hash = (code: string) => crypto.createHash('sha256').update(code.trim().toUpperCase().replace(/[\s-]/g, '')).digest();

export function newPortalCode(): string {
  let code = '';
  for (let i = 0; i < PORTAL_CODE_LENGTH; i++) code += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return code;
}

export class PortalCodes {
  private pending = new Map<string, Pending>();
  private sentPerUid = new Map<string, number[]>();

  /** Starts a sign-in: a request id for the caller and the code to send (if the lookup finds someone). */
  open(configId: number, sid: number, now = Date.now()): { requestId: string; code: string } {
    this.prune(now);
    const code = newPortalCode();
    const requestId = crypto.randomBytes(18).toString('base64url');
    this.pending.set(requestId, { configId, sid, codeHash: hash(code), expiresAt: now + PORTAL_CODE_TTL_MS, tries: 0, identity: null });
    // Oldest first out when someone floods the store from many addresses.
    while (this.pending.size > PENDING_MAX) this.pending.delete(this.pending.keys().next().value!);
    return { requestId, code };
  }

  /**
   * Ties the request to the identity the lookup found. False (nothing may be sent) once the identity
   * has had PORTAL_CODES_PER_UID codes within the window - the request then stays unverifiable.
   */
  attach(requestId: string, identity: PortalIdentity, now = Date.now()): boolean {
    const p = this.pending.get(requestId);
    if (!p) return false;
    const key = `${p.configId}/${p.sid}/${identity.uid}`;
    const recent = (this.sentPerUid.get(key) ?? []).filter((t) => now - t < PORTAL_UID_WINDOW_MS);
    if (recent.length >= PORTAL_CODES_PER_UID) return false;
    recent.push(now);
    this.sentPerUid.set(key, recent);
    p.identity = identity;
    return true;
  }

  /** The identity on a correct, unexpired, unused code; null otherwise. A request takes PORTAL_CODE_TRIES tries. */
  verify(requestId: string, code: string, now = Date.now()): { configId: number; sid: number; identity: PortalIdentity } | null {
    const p = this.pending.get(requestId);
    if (!p) return null;
    if (now >= p.expiresAt) { this.pending.delete(requestId); return null; }
    const ok = crypto.timingSafeEqual(p.codeHash, hash(String(code ?? '')));
    if (ok && p.identity) {
      this.pending.delete(requestId);
      return { configId: p.configId, sid: p.sid, identity: p.identity };
    }
    if (++p.tries >= PORTAL_CODE_TRIES) this.pending.delete(requestId);
    return null;
  }

  private prune(now: number): void {
    for (const [id, p] of this.pending) if (now >= p.expiresAt) this.pending.delete(id);
    for (const [key, times] of this.sentPerUid) if (times.every((t) => now - t >= PORTAL_UID_WINDOW_MS)) this.sentPerUid.delete(key);
  }
}
