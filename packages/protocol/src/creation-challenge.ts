import { checkObjectKeys, isB16, isPlainObject } from './check.js';

export const CREATION_CHALLENGE_PATH = '/v1/challenge';
export const CREATION_CHALLENGE_DIFFICULTY = 12;
export const CREATION_CHALLENGE_MAX_COUNTER = 65_535;

export interface CreationChallenge {
  readonly id: string;
  readonly difficulty: typeof CREATION_CHALLENGE_DIFFICULTY;
}

/** Validates the optional challenge returned before creating a session. */
export function parseCreationChallenge(value: unknown): CreationChallenge | null {
  if (
    !isPlainObject(value) ||
    !checkObjectKeys(value, ['id', 'difficulty']) ||
    !isB16(value.id) ||
    value.difficulty !== CREATION_CHALLENGE_DIFFICULTY
  )
    return null;
  return { id: value.id, difficulty: value.difficulty };
}

/** Extracts an issued challenge ID from a canonical candidate proof. */
export function creationProofId(token: string | undefined): string | null {
  const parts = /^([A-Za-z0-9_-]{22})\.(0|[1-9][0-9]{0,4})$/.exec(token ?? '');
  const id = parts?.[1];
  const counter = parts?.[2];
  return parts?.[0] === token &&
    isB16(id) &&
    counter !== undefined &&
    Number(counter) <= CREATION_CHALLENGE_MAX_COUNTER
    ? id
    : null;
}

/** Tests a candidate against the protocol's SHA-256 leading-zero target. */
export async function hasCreationWork(token: string): Promise<boolean> {
  const bytes = new TextEncoder().encode(token);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return hash[0] === 0 && ((hash[1] ?? 255) & 0xf0) === 0;
}
