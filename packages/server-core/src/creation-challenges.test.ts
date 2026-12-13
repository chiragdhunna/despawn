import { describe, expect, it } from 'vitest';
import {
  CREATION_CHALLENGE_MAX_COUNTER,
  hasCreationWork,
  parseCreationChallenge,
  type CreationChallenge,
} from '@despawn/protocol';
import { CreationChallenges } from './creation-challenges.js';

async function solve(challenge: CreationChallenge): Promise<string> {
  for (let counter = 0; counter <= CREATION_CHALLENGE_MAX_COUNTER; counter++) {
    const token = `${challenge.id}.${counter}`;
    if (await hasCreationWork(token)) return token;
  }
  throw new Error('Test challenge had no solution');
}

describe('session creation challenge', () => {
  it('requires twelve zero bits and validates the wire response', async () => {
    const id = 'AAAAAAAAAAAAAAAAAAAAAA';
    expect(parseCreationChallenge({ id, difficulty: 12 })).toEqual({ id, difficulty: 12 });
    expect(parseCreationChallenge({ id, difficulty: 13 })).toBeNull();
    expect(parseCreationChallenge({ id, difficulty: 12, extra: true })).toBeNull();
    expect(parseCreationChallenge({ id: `${id}!`, difficulty: 12 })).toBeNull();
    expect(await hasCreationWork(`${id}.3911`)).toBe(true);
    expect(await hasCreationWork(`${id}.3910`)).toBe(false);
  });

  it('binds a proof to its client and consumes it before concurrent verification', async () => {
    const challenges = new CreationChallenges(() => 0);
    const challenge = challenges.issue('client')!;
    const proof = await solve(challenge);
    expect(await challenges.verify('other client', proof)).toBe(false);
    expect(await challenges.verify('client', `${proof}00x`)).toBe(false);
    const results = await Promise.all([
      challenges.verify('client', proof),
      challenges.verify('client', proof),
    ]);
    expect(results).toEqual([true, false]);
  });

  it('rejects tampered and expired proofs and expires outstanding capacity', async () => {
    let now = 0;
    const challenges = new CreationChallenges(() => now);
    const challenge = challenges.issue('client')!;
    const proof = await solve(challenge);
    expect(await challenges.verify('client', `${proof.slice(0, -1)}x`)).toBe(false);
    expect(
      await challenges.verify(
        'client',
        proof.replace(/^./, (ch) => (ch === 'A' ? 'B' : 'A')),
      ),
    ).toBe(false);
    for (let i = 0; i < 3; i++) expect(challenges.issue('client')).not.toBeNull();
    expect(challenges.issue('client')).toBeNull();
    now = 30_000;
    expect(await challenges.verify('client', proof)).toBe(false);
    expect(challenges.issue('client')).not.toBeNull();
  });

  it('bounds issuance across clients', () => {
    const challenges = new CreationChallenges(() => 0);
    for (let i = 0; i < 512; i++) expect(challenges.issue(`client ${i}`)).not.toBeNull();
    expect(challenges.issue('next client')).toBeNull();
  });
});
