import { DurableObject } from 'cloudflare:workers';
import { base64urlEncode, randomBytes } from '@despawn/crypto';
import { CreationChallenges } from '@despawn/server-core';
import type { Env } from './platform.js';

const MINUTE = 60_000;
const DAY = 86_400_000;

function limit(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/** Applies per-client and global limits across independently scheduled session objects. */
export class Admission extends DurableObject<Env> {
  private readonly sql = this.ctx.storage.sql;
  private readonly challenges = new CreationChallenges();
  private salt = '';

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => {
      const stored = await ctx.storage.get<string>('salt');
      this.salt = stored ?? base64urlEncode(randomBytes(16));
      if (stored === undefined) await ctx.storage.put('salt', this.salt);
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, until INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS session_expiry ON sessions (until);
        CREATE TABLE IF NOT EXISTS sockets (id TEXT PRIMARY KEY, session TEXT NOT NULL, ip TEXT NOT NULL, until INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS socket_expiry ON sockets (until);
        CREATE INDEX IF NOT EXISTS socket_ip ON sockets (ip);
        CREATE INDEX IF NOT EXISTS socket_session ON sockets (session);
        CREATE TABLE IF NOT EXISTS rate (ip TEXT PRIMARY KEY, count INTEGER NOT NULL, until INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS rate_expiry ON rate (until);
        CREATE TABLE IF NOT EXISTS total (day INTEGER PRIMARY KEY, count INTEGER NOT NULL);
      `);
    });
  }

  private async hash(address: string, scope: string): Promise<string> {
    const bytes = new TextEncoder().encode(`${this.salt}:${scope}:${address}`);
    return base64urlEncode(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
  }

  async issueChallenge(address: string) {
    return this.challenges.issue(await this.hash(address, 'challenge'));
  }

  async reserveSession(
    id: string,
    address: string,
    lifetimeMs: number,
    proof?: string,
  ): Promise<number> {
    if (this.env.REQUIRE_CREATION_CHALLENGE === 'true') {
      if (
        proof === undefined ||
        !(await this.challenges.verify(await this.hash(address, 'challenge'), proof))
      ) {
        return 403;
      }
    }
    const now = Date.now();
    const day = Math.floor(now / DAY);
    const ip = await this.hash(address, String(day));
    const result = this.ctx.storage.transactionSync(() => {
      this.trim(now);
      const rate = this.sql
        .exec<{ count: number }>('SELECT count FROM rate WHERE ip = ?', ip)
        .toArray()[0];
      const total = this.sql
        .exec<{ count: number }>('SELECT count FROM total WHERE day = ?', day)
        .toArray()[0];
      if (
        (rate?.count ?? 0) >= limit(this.env.CREATES_PER_MINUTE_PER_IP, 20) ||
        (total?.count ?? 0) >= limit(this.env.MAX_SESSIONS_PER_DAY, 100)
      )
        return 429;
      const active = this.sql
        .exec<{ count: number }>('SELECT COUNT(*) AS count FROM sessions')
        .one();
      if (active.count >= limit(this.env.MAX_ACTIVE_SESSIONS, 25)) return 503;
      this.sql.exec('INSERT INTO sessions VALUES (?, ?)', id, now + lifetimeMs);
      this.sql.exec(
        'INSERT INTO rate VALUES (?, 1, ?) ON CONFLICT(ip) DO UPDATE SET count = count + 1',
        ip,
        now + MINUTE,
      );
      this.sql.exec(
        'INSERT INTO total VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET count = count + 1',
        day,
      );
      return 201;
    });
    if (result === 201) await this.armExpiry();
    return result;
  }

  async reserveSocket(id: string, session: string, address: string): Promise<number> {
    const ip = await this.hash(address, 'sockets');
    const now = Date.now();
    const result = this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM sockets WHERE until <= ?', now);
      const row = this.sql
        .exec<{ until: number }>(
          'SELECT until FROM sessions WHERE id = ? AND until > ?',
          session,
          now,
        )
        .toArray()[0];
      if (row === undefined) return 404;
      const count = this.sql
        .exec<{ count: number }>('SELECT COUNT(*) AS count FROM sockets WHERE ip = ?', ip)
        .one().count;
      if (count >= limit(this.env.MAX_SOCKETS_PER_IP, 40)) return 429;
      this.sql.exec('INSERT INTO sockets VALUES (?, ?, ?, ?)', id, session, ip, row.until);
      return 101;
    });
    if (result === 101) await this.armExpiry();
    return result;
  }

  async releaseSocket(id: string): Promise<void> {
    this.sql.exec('DELETE FROM sockets WHERE id = ?', id);
  }

  async releaseSession(id: string): Promise<void> {
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM sockets WHERE session = ?', id);
      this.sql.exec('DELETE FROM sessions WHERE id = ?', id);
    });
  }

  override async alarm(): Promise<void> {
    this.ctx.storage.transactionSync(() => this.trim(Date.now()));
    await this.armExpiry();
  }

  private trim(now: number): void {
    this.sql.exec('DELETE FROM sessions WHERE until <= ?', now);
    this.sql.exec('DELETE FROM sockets WHERE until <= ?', now);
    this.sql.exec('DELETE FROM rate WHERE until <= ?', now);
    this.sql.exec('DELETE FROM total WHERE day < ?', Math.floor(now / DAY));
  }

  private async armExpiry(): Promise<void> {
    const current = await this.ctx.storage.getAlarm();
    const { next } = this.sql
      .exec<{ next: number | null }>(
        `
      SELECT MIN(at) AS next FROM (
        SELECT MIN(until) AS at FROM sessions
        UNION ALL SELECT MIN(until) FROM sockets
        UNION ALL SELECT MIN(until) FROM rate
        UNION ALL SELECT (MIN(day) + 1) * ? FROM total
      )
    `,
        DAY,
      )
      .one();
    if (next === null && current !== null) await this.ctx.storage.deleteAlarm();
    if (next !== null && next !== current) await this.ctx.storage.setAlarm(next);
  }
}
