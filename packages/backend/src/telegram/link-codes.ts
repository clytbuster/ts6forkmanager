import crypto from 'crypto';
import { TELEGRAM_LINK_CODE_LENGTH, TELEGRAM_LINK_CODE_TTL_MS } from '@ts6/common';

// One-time codes that link a Telegram account to a manager user (his decision 3). The user makes one
// in their own settings and sends it to the bot. Codes live in memory as their SHA-256 only: a restart
// ends the open ones, which is fine for a 10-minute code. Same idea as the portal's sign-in codes.

/** No 0/O, 1/I/L: the code may be typed off the screen. Only characters a t.me ?start= link allows. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** Codes a user may make per window (the web side), wrong codes a Telegram account may send per window (the bot side). */
export const LINK_CODES_PER_USER = 5;
export const LINK_TRIES_PER_TELEGRAM_USER = 5;
export const LINK_WINDOW_MS = 15 * 60_000;

const hash = (code: string) => crypto.createHash('sha256').update(code.trim().toUpperCase()).digest('hex');

export class TelegramLinkCodes {
  /** code hash -> the user it links and when it ends. One open code per user: a new one replaces the old. */
  private codes = new Map<string, { userId: number; expiresAt: number }>();
  private issued = new Map<number, number[]>();
  private failures = new Map<string, number[]>();

  /** A new code for the user, or null when they made LINK_CODES_PER_USER within the window. */
  issue(userId: number, now = Date.now()): { code: string; expiresAt: number } | null {
    this.prune(now);
    const recent = (this.issued.get(userId) ?? []).filter((t) => now - t < LINK_WINDOW_MS);
    if (recent.length >= LINK_CODES_PER_USER) return null;
    recent.push(now);
    this.issued.set(userId, recent);
    for (const [h, c] of this.codes) if (c.userId === userId) this.codes.delete(h);
    let code = '';
    for (let i = 0; i < TELEGRAM_LINK_CODE_LENGTH; i++) code += ALPHABET[crypto.randomInt(ALPHABET.length)];
    const expiresAt = now + TELEGRAM_LINK_CODE_TTL_MS;
    this.codes.set(hash(code), { userId, expiresAt });
    return { code, expiresAt };
  }

  /**
   * The user a correct, unexpired code belongs to (the code is used up), else null.
   * 'limited' once the Telegram account sent too many wrong codes - then even a right code is not checked.
   */
  consume(code: string, telegramUserId: string, now = Date.now()): number | null | 'limited' {
    this.prune(now);
    const fails = (this.failures.get(telegramUserId) ?? []).filter((t) => now - t < LINK_WINDOW_MS);
    if (fails.length >= LINK_TRIES_PER_TELEGRAM_USER) return 'limited';
    const h = hash(code);
    const entry = this.codes.get(h);
    if (entry && now < entry.expiresAt) {
      this.codes.delete(h);
      return entry.userId;
    }
    fails.push(now);
    this.failures.set(telegramUserId, fails);
    return null;
  }

  /** Drops the user's open code (they unlinked, or were deleted). */
  revoke(userId: number): void {
    for (const [h, c] of this.codes) if (c.userId === userId) this.codes.delete(h);
  }

  private prune(now: number): void {
    for (const [h, c] of this.codes) if (now >= c.expiresAt) this.codes.delete(h);
    for (const map of [this.issued, this.failures] as Map<unknown, number[]>[]) {
      for (const [k, times] of map) if (times.every((t) => now - t >= LINK_WINDOW_MS)) map.delete(k);
    }
  }
}
