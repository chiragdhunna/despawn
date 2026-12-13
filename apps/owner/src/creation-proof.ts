import {
  CREATION_CHALLENGE_MAX_COUNTER,
  CREATION_CHALLENGE_PATH,
  hasCreationWork,
  parseCreationChallenge,
} from '@despawn/protocol';

type ProofResult =
  | { ok: true; token?: string }
  | { ok: false; code: 'RATE_LIMITED' | 'UNAVAILABLE' | 'CREATE_FAILED' };

/** Completes any proof of work required by the owner app's relay. */
export async function requestCreationProof(
  baseUrl: string,
  signal: AbortSignal,
): Promise<ProofResult> {
  const response = await fetch(`${baseUrl}${CREATION_CHALLENGE_PATH}`, {
    cache: 'no-store',
    signal,
  });
  if (response.status === 204 || response.status === 404) return { ok: true };
  if (response.status === 429) return { ok: false, code: 'RATE_LIMITED' };
  if (response.status === 503) return { ok: false, code: 'UNAVAILABLE' };
  if (response.status !== 200) return { ok: false, code: 'CREATE_FAILED' };
  const challenge = parseCreationChallenge(await response.json().catch(() => null));
  if (challenge === null) return { ok: false, code: 'CREATE_FAILED' };
  const deadline = performance.now() + 25_000;
  for (let counter = 0; counter <= CREATION_CHALLENGE_MAX_COUNTER; counter++) {
    signal.throwIfAborted();
    if (performance.now() >= deadline) break;
    const token = `${challenge.id}.${counter}`;
    if (await hasCreationWork(token)) return { ok: true, token };
  }
  return { ok: false, code: 'CREATE_FAILED' };
}
