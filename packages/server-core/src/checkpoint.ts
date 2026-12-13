import type { SessionModel, ShopToRelayHello, TerminalReason, TimerName } from '@despawn/protocol';
import type { ShopMeta } from './ports.js';

export type SessionTimer =
  TimerName | 'watchdog' | 'flush' | 'close' | `hello:${string}` | `reject:${string}`;

export interface ShopCheckpoint {
  readonly reqId: string;
  readonly socketId: string;
  readonly meta: ShopMeta;
  readonly hello: ShopToRelayHello | null;
  readonly helloAt: number;
  readonly badFrames: number;
}

/** Persistent relay metadata. Owner authentication uses a verifier, never the issued bearer token. */
export interface RelayCheckpoint {
  readonly v: 1;
  readonly id: string;
  readonly model: SessionModel;
  readonly ownerVerifier: string;
  readonly blobBytes: number;
  readonly ownerSocketId: string | null;
  readonly ownerBadFrames: number;
  readonly shops: readonly ShopCheckpoint[];
  readonly deadlines: readonly (readonly [SessionTimer, number])[];
  readonly blobToken: string | null;
  readonly expiresBlobTokenAt: number;
  readonly lastShopHb: number;
  readonly lastOwnerSeen: number;
  readonly destroyedPending: { readonly reason: TerminalReason; readonly at: number } | null;
  readonly finished: boolean;
}
