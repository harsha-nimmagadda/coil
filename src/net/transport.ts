/** Minimal message pipe; PeerJS connections and the in-memory test transport both implement it. */
export interface Transport {
  send(data: unknown): void;
  close(): void;
  onMessage: ((data: unknown) => void) | null;
  onClose: (() => void) | null;
  /** Non-fatal problem (e.g. PeerJS "message too big"); the transport stays usable. */
  onError?: ((err: unknown) => void) | null;
  /** Connection metadata supplied by the opener (PeerJS `metadata`); used to recognise the snapshot channel. */
  meta?: unknown;
}

/** PeerJS's JSON channel refuses messages >= 16300 bytes (emits an error); the memory pipe models that. */
export const WIRE_LIMIT_BYTES = 16_300;

export interface MemoryPairOptions {
  /** Metadata visible on the host-side end (like PeerJS `conn.metadata`). */
  meta?: unknown;
  /** Per-message delivery delay in ms (called with a running message index); lets tests reorder messages. */
  delay?: (n: number) => number;
}

class MemoryEnd implements Transport {
  onMessage: ((data: unknown) => void) | null = null;
  onClose: (() => void) | null = null;
  onError: ((err: unknown) => void) | null = null;
  meta?: unknown;
  peer!: MemoryEnd;
  closed = false;
  private n = 0;
  constructor(private delay?: (n: number) => number) {}

  send(data: unknown): void {
    if (this.closed) return;
    // Round-trip through JSON like a real wire, delivered asynchronously.
    const json = JSON.stringify(data);
    if (json.length >= WIRE_LIMIT_BYTES) {
      const err = Object.assign(new Error('Message too big for JSON channel'), { type: 'message-too-big' });
      queueMicrotask(() => this.onError?.(err));
      return;
    }
    const copy = JSON.parse(json);
    const deliver = () => {
      if (!this.peer.closed) this.peer.onMessage?.(copy);
    };
    const d = this.delay?.(this.n++) ?? 0;
    if (d > 0) setTimeout(deliver, d);
    else queueMicrotask(deliver);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    queueMicrotask(() => {
      const other = this.peer;
      if (!other.closed) {
        other.closed = true;
        other.onClose?.();
      }
      this.onClose?.();
    });
  }
}

/** Two connected in-memory transports (for tests). `a` is the host side, `b` the guest side. */
export function createMemoryPair(opts: MemoryPairOptions = {}): [Transport, Transport] {
  const a = new MemoryEnd(opts.delay); // host -> guest direction uses a.delay
  const b = new MemoryEnd();
  a.peer = b;
  b.peer = a;
  a.meta = opts.meta;
  return [a, b];
}
