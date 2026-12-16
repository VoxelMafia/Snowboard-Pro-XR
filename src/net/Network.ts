/**
 * The little a room needs from whatever connects the players. PeerNetwork does it with PeerJS;
 * another provider (or the tests' in-memory one) only has to offer the same three things.
 */
export interface Wire {
  /** Address of the player at the other end. */
  readonly peer: string;
  /** Small messages that may arrive out of order. Dropped when the line is backed up and `late` is useless. */
  send(data: string | Uint8Array<ArrayBuffer>, late?: boolean): void;
  close(): void;
  onMessage: ((data: string | ArrayBuffer) => void) | null;
  onClose: (() => void) | null;
}

export interface Station {
  readonly address: string;
  /** Rejects with a NetworkError: 'missing' (nobody has that address) or 'blocked' (no way through). */
  connect(address: string, hello: string): Promise<Wire>;
  /** Somebody connected to us, with what they said on the way in. */
  onWire: ((wire: Wire, hello: string) => void) | null;
  /** The address is gone for good (taken by somebody else after a long outage). */
  onLost: (() => void) | null;
  close(): void;
}

export interface Network {
  /** Be reachable at `address`, or at one of the network's choosing. Rejects with 'taken' or 'offline'. */
  open(address?: string): Promise<Station>;
}

export type NetworkProblem = 'taken' | 'missing' | 'blocked' | 'offline';
export class NetworkError extends Error {
  constructor(readonly problem: NetworkProblem) { super(problem); }
}
