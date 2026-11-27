import type { GuestSession, HostSession } from './api';
import { NetError } from './errors';
import { GuestCore, HostCore, NetOptions } from './session';
import { connectToHost, createHostRoom } from './peer';
import { normalizeCode, generateCode } from './roomCode';
import { createMemoryPair } from './transport';
import type { Transport } from './transport';

export * from './api';
export { NetError, describeNetError } from './errors';
export type { NetErrorKind } from './errors';
export { createVoice } from './voice';
export type { Voice, VoicePeer, VoicePeerStatus } from './voice';
export type { NetOptions } from './session';
export { normalizeCode, shareLink, codeFromHash } from './roomCode';
export { MAX_CHAT_LENGTH, PROTOCOL_VERSION, DEFAULT_SETTINGS } from './protocol';

/** Open a room on the PeerJS broker and host it. */
export async function hostGame(name: string, opts: NetOptions): Promise<HostSession> {
  let core: HostCore | null = null;
  const room = await createHostRoom((t) => core?.accept(t));
  core = new HostCore(room.code, name, opts, room, () => room.destroy());
  return core;
}

/** Join a room by code. Rejects with a NetError (message says why, e.g. room full / match in progress). */
export async function joinGame(code: string, name: string, opts: NetOptions): Promise<GuestSession> {
  const norm = normalizeCode(code);
  if (!norm) throw new NetError('unknown-code');
  const link = await connectToHost(norm);
  return GuestCore.connect(norm, link.transport, name, opts, link, () => link.destroy(), link.getPeer()?.id, (token) => link.openSnapChannel(token));
}

/** Test knobs for the in-memory snapshot channel. */
export interface MemoryOptions {
  /** Never open the second channel (guests keep using the main one). */
  noSnapChannel?: boolean;
  /** Delivery delay (ms) for each host->guest message on the snapshot channel, by message index; use it to reorder. */
  snapDelay?: (n: number) => number;
}

/** Both ends of one in-memory link: `[hostSide, guestSide]`. Tests may spy on / close these. */
export interface MemoryLink {
  main: [Transport, Transport];
  snap: [Transport, Transport] | null;
}

export interface MemoryHub {
  host(name: string): Promise<HostSession>;
  join(code: string, name: string): Promise<GuestSession>;
  /** One entry per successful join, in join order. */
  readonly links: MemoryLink[];
}

/** In-memory hub for tests: same session classes, transports are in-process pipes. */
export function createMemoryHub(opts: NetOptions, mem: MemoryOptions = {}): MemoryHub {
  const rooms = new Map<string, HostCore>();
  let n = 0;
  const links: MemoryLink[] = [];
  return {
    links,
    async host(name) {
      let code = generateCode();
      while (rooms.has(code)) code = generateCode();
      const core = new HostCore(code, name, opts, null, () => rooms.delete(code));
      rooms.set(code, core);
      return core;
    },
    async join(code, name) {
      const norm = normalizeCode(code);
      const room = norm ? rooms.get(norm) : undefined;
      if (!norm || !room) throw new NetError('unknown-code');
      const [a, b] = createMemoryPair();
      const link: MemoryLink = { main: [a, b], snap: null };
      room.accept(a);
      const opener = mem.noSnapChannel
        ? undefined
        : async (token: string): Promise<Transport | null> => {
            const [sa, sb] = createMemoryPair({ meta: { snap: true, token }, delay: mem.snapDelay });
            link.snap = [sa, sb];
            room.accept(sa);
            return sb;
          };
      const g = await GuestCore.connect(norm, b, name, opts, null, () => undefined, `mem-${++n}`, opener);
      links.push(link);
      return g;
    },
  };
}
