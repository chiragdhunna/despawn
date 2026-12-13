import { base64urlEncode, randomBytes } from '@despawn/crypto';
import {
  CREATION_CHALLENGE_DIFFICULTY,
  creationProofId,
  hasCreationWork,
  type CreationChallenge,
} from '@despawn/protocol';

const LIFETIME_MS = 30_000;
const MAX_OUTSTANDING = 512;
const MAX_PER_CLIENT = 4;

/** Holds short-lived creation challenges for one relay admission process. */
export class CreationChallenges {
  private readonly issued = new Map<string, { client: string; until: number }>();
  private readonly counts = new Map<string, number>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Issues a public puzzle when both client and relay have outstanding capacity. */
  issue(client: string): CreationChallenge | null {
    const now = this.now();
    for (const [id, entry] of this.issued) {
      if (entry.until > now) break;
      this.remove(id, entry.client);
    }
    const count = this.counts.get(client) ?? 0;
    if (count >= MAX_PER_CLIENT || this.issued.size >= MAX_OUTSTANDING) return null;
    const id = base64urlEncode(randomBytes(16));
    this.issued.set(id, { client, until: now + LIFETIME_MS });
    this.counts.set(client, count + 1);
    return { id, difficulty: CREATION_CHALLENGE_DIFFICULTY };
  }

  /** Consumes a puzzle issued to this client before doing any asynchronous verification. */
  async verify(client: string, token: string | undefined): Promise<boolean> {
    if (token === undefined) return false;
    const id = creationProofId(token);
    if (id === null) return false;
    const entry = this.issued.get(id);
    if (entry === undefined || entry.client !== client) return false;
    this.remove(id, client);
    return entry.until > this.now() && (await hasCreationWork(token));
  }

  private remove(id: string, client: string): void {
    this.issued.delete(id);
    const count = this.counts.get(client) ?? 0;
    if (count <= 1) this.counts.delete(client);
    else this.counts.set(client, count - 1);
  }
}
