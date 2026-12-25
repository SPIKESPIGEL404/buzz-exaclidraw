// One whiteboard per channel, kept as a NIP-AR artifact in that channel. The
// relay owns access, history and which revision is current; a save that lost a
// race is redone on the newer board.
import { type Board, emptyBoard, parseBoard, same, serializeBoard } from "./scene.ts";

export const KIND = 45010;
export const TYPE = "community.whiteboard";
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

export type Event = { id: string; pubkey: string; kind: number; content: string; tags: readonly (readonly string[])[] };
export type Template = { kind: number; content: string; tags: string[][] };
export type Relay = {
  read(filters: readonly Record<string, unknown>[]): Promise<readonly Event[]>;
  publish(template: Template): Promise<{ id: string }>;
};
export type Head = { revision: string | undefined; editor: string | undefined; board: Board };

const tag = (event: Event, name: string) => event.tags.find((t) => t[0] === name)?.[1];

/** The channel's board id, the same on every device: UUIDv5 of the type. */
export async function boardId(channel: string) {
  if (!UUID.test(channel)) throw new Error("This conversation can't hold a whiteboard.");
  const ns = Uint8Array.from(channel.replace(/-/g, "").match(/../g) ?? [], (h) => parseInt(h, 16));
  const input = new Uint8Array([...ns, ...new TextEncoder().encode(TYPE)]);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-1", input));
  hash[6] = (hash[6]! & 0x0f) | 0x50;
  hash[8] = (hash[8]! & 0x3f) | 0x80;
  const hex = [...hash.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export const isBoardEvent = (event: Event, channel: string) =>
  event.kind === KIND && tag(event, "h") === channel && tag(event, "type") === TYPE;

export async function loadHead(relay: Pick<Relay, "read">, channel: string): Promise<Head & { deleted: boolean }> {
  const d = await boardId(channel);
  const [event] = await relay.read([{ kinds: [KIND], "#h": [channel], "#d": [d], limit: 1, consistency: "strong" }]);
  if (!event) return { revision: undefined, editor: undefined, board: emptyBoard(), deleted: false };
  if (!isBoardEvent(event, channel) || tag(event, "d") !== d) throw new Error("The community returned something that isn't this whiteboard.");
  const deleted = tag(event, "op") === "delete";
  return { revision: event.id, editor: event.pubkey, board: deleted ? emptyBoard() : parseBoard(event.content), deleted };
}

/** Whether everything `next` changed from `before` is on the board `now`. */
function landed(before: Board, next: Board, now: Board) {
  const old = new Map(before.elements.map((el) => [el.id, el]));
  const current = new Map(now.elements.map((el) => [el.id, el]));
  const kept = new Set(next.elements.map((el) => el.id));
  return (
    next.elements.every((el) => {
      const was = old.get(el.id), is = current.get(el.id);
      return (was && same(was, el)) || (!!is && same(is, el));
    }) &&
    before.elements.every((el) => kept.has(el.id) || !current.has(el.id)) &&
    (next.question?.id === before.question?.id || next.question?.id === now.question?.id)
  );
}

const ATTEMPTS = 6;
/** Applies `change` to the current board and saves it. `change` runs again on
 * the newer board when someone saved first; returning undefined saves nothing. */
export async function commit(relay: Relay, channel: string, change: (board: Board) => Board | undefined): Promise<Head> {
  const d = await boardId(channel);
  for (let attempt = 1; ; attempt++) {
    const head = await loadHead(relay, channel);
    const next = change(head.board);
    if (!next) return head;
    const content = serializeBoard(next);
    try {
      const event = await relay.publish({
        kind: KIND,
        content,
        tags: [
          ["ar", "1"], ["d", d], ["h", channel], ["type", TYPE], ["title", "Whiteboard"],
          ["op", !head.revision ? "create" : head.deleted ? "restore" : "update"],
          ...(head.revision ? [["prev", head.revision]] : []),
        ],
      });
      return { revision: event.id, editor: undefined, board: next };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!/\bconflict\b/i.test(message)) {
        // The receipt may be lost after the relay accepted it.
        const now = await loadHead(relay, channel).catch(() => undefined);
        if (now?.revision !== head.revision && now && landed(head.board, next, now.board)) return now;
        throw error;
      }
      if (attempt >= ATTEMPTS) throw new Error("The whiteboard is changing too quickly to save. Try again in a moment.");
      await new Promise((done) => setTimeout(done, 40 * attempt + Math.random() * 80));
    }
  }
}
