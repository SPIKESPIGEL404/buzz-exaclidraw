import { test } from "node:test";
import assert from "node:assert/strict";
import { type Board, describe, type El, markOwn, merge3, parseBoard, sameElements, serializeBoard, stamp } from "../src/scene.ts";
import { layout } from "../src/marks.ts";
import { boardId, commit, type Event, loadHead, type Relay, type Template } from "../src/store.ts";

const CHANNEL = "00000001-1111-4111-8111-111111111111";
const el = (id: string, version = 1, more: Partial<El> = {}): El => ({
  id, type: "rectangle", x: 0, y: 0, width: 100, height: 50, version, versionNonce: version * 7, ...more,
});
const ids = (list: readonly El[]) => list.map((e) => e.id).sort();

test("both sides' new drawings survive a merge", () => {
  const base = [el("a")];
  const m = merge3(base, [el("a"), el("mine")], [el("a"), el("theirs")]);
  assert.deepEqual(ids(m.elements), ["a", "mine", "theirs"]);
  assert.deepEqual(m.clashes, []);
});
test("an untouched element takes the other side's change or erasure", () => {
  const base = [el("a"), el("b")];
  const m = merge3(base, [el("a"), el("b")], [el("a", 2)]);
  assert.deepEqual(m.elements.map((e) => [e.id, e.version]), [["a", 2]]);
  assert.deepEqual(ids(merge3(base, [el("a")], base).elements), ["a"]);
});
test("erasing never discards a change made meanwhile", () => {
  assert.equal(merge3([el("a")], [], [el("a", 3)]).elements[0]?.version, 3);
  assert.equal(merge3([el("a")], [el("a", 3)], []).elements[0]?.version, 3);
});
test("a clash keeps the later version, the same one on both sides, and says so", () => {
  const one = el("a", 2), two = el("a", 3);
  assert.deepEqual(merge3([el("a")], [one], [two]), { elements: [two], clashes: ["a"] });
  assert.deepEqual(merge3([el("a")], [two], [one]), { elements: [two], clashes: ["a"] });
});
test("authorship follows the drawing, not the editor or a copy", () => {
  const base = [el("a", 1, { customData: { author: "carl", kind: "agent" } })];
  const [moved, copy] = stamp([{ ...base[0]!, version: 2, x: 9 }, { ...base[0]!, id: "copy" }], base, "me", "person");
  assert.equal(moved?.customData?.author, "carl");
  assert.equal(copy?.customData?.author, "me");
});
test("saved boards drop what can't be trusted", () => {
  const board = parseBoard(JSON.stringify({ version: 1, elements: [el("a", 1, { link: "javascript:alert(1)" }), el("a"), { id: "bad" }, el("page", 1, { type: "embeddable" }), el("nan", 1, { x: null as never })], question: { id: 1 } }));
  assert.deepEqual(ids(board.elements), ["a"]);
  assert.equal(board.elements[0]?.link, null);
  assert.equal(board.question, null);
  assert.throws(() => parseBoard('{"version":2}'));
  assert.throws(() => serializeBoard({ elements: [el("a", 1, { text: "x".repeat(300_000) })], question: null }), /full/);
});
test("an agent can only fade or erase its own drawing, label included", () => {
  const board: Board = { question: null, elements: [
    el("mine", 1, { customData: { author: "carl", kind: "agent" } }),
    el("label", 1, { type: "text", text: "hi", containerId: "mine", customData: { author: "carl", kind: "agent" } }),
    el("theirs", 1, { customData: { author: "me", kind: "person" } }),
  ] };
  assert.throws(() => markOwn(board, "carl", ["theirs"], "erase", () => 1), /not yours/);
  assert.throws(() => markOwn(board, "carl", ["gone"], "fade", () => 1), /Look again/);
  assert.deepEqual(ids(markOwn(board, "carl", ["mine"], "erase", () => 1).elements), ["theirs"]);
  const faded = markOwn(board, "carl", ["mine"], "fade", () => 1);
  assert.deepEqual(faded.elements.map((e) => e.opacity), [30, 30, undefined]);
  assert.deepEqual(describe(faded.elements, "carl").map((r) => [r.id, r.by, r.text, r.faded]), [["mine", "you", "hi", true], ["theirs", "person", undefined, undefined]]);
});

let n = 0;
const newId = () => `n${++n}`;
test("marks are placed relative to what is there, and to each other", () => {
  const { skeletons, ids: made } = layout([
    { kind: "box", key: "q", text: "Queue", near: "a", side: "right", gap: 40, width: 120, height: 50 },
    { kind: "arrow", from: "a", to: "q" },
    { kind: "circle", around: ["a", "q"] },
  ], [el("a")], "carl", newId);
  assert.deepEqual([skeletons[0]?.x, skeletons[0]?.y], [140, 0]);
  const arrow = skeletons[1] as unknown as { x: number; y: number; points: number[][]; startId?: string; endId?: string };
  assert.ok(arrow.x > 100 && arrow.x + arrow.points[1]![0]! < 140);
  assert.equal(arrow.startId, undefined, "someone else's box is never bound");
  assert.equal(arrow.endId, made[0]?.id);
  const ring = skeletons[2] as unknown as { x: number; width: number };
  assert.ok(ring.x < 0 && ring.x + ring.width > 260);
});
test("unplaced marks go below the drawing, and bad marks explain themselves", () => {
  assert.ok(layout([{ kind: "text", text: "note" }], [el("a")], "carl", newId).skeletons[0]!.y >= 110);
  assert.throws(() => layout([{ kind: "box", near: "zzz" }], [], "carl", newId), /whiteboard_look/);
  assert.throws(() => layout(Array(13).fill({ kind: "text", text: "x" }), [], "carl", newId), /At most 12/);
  assert.throws(() => layout([{ kind: "box", x: Infinity, y: 0 }], [], "carl", newId));
});

/** A relay that checks `prev`, as NIP-AR does. */
function fakeRelay(hooks: { before?: () => Promise<void> | void; after?: () => void } = {}) {
  let head: Event | undefined, count = 0;
  const put = (t: Template): Event => {
    const prev = t.tags.find((x) => x[0] === "prev")?.[1];
    if (prev !== head?.id) throw new Error("conflict: stale revision");
    head = { id: `rev${++count}`, pubkey: "p", ...t };
    return head;
  };
  const relay: Relay = {
    async read() { return head ? [head] : []; },
    async publish(t) { await hooks.before?.(); const e = put(t); hooks.after?.(); return e; },
  };
  return { relay, put, head: () => head, count: () => count };
}
const add = (id: string) => (b: Board): Board => ({ ...b, elements: [...b.elements, el(id)] });

test("concurrent saves all land", async () => {
  const f = fakeRelay();
  await Promise.all(["a", "b", "c", "d"].map((id) => commit(f.relay, CHANNEL, add(id))));
  assert.deepEqual(ids((await loadHead(f.relay, CHANNEL)).board.elements), ["a", "b", "c", "d"]);
});
test("a lost receipt is not saved twice, and a refusal is reported", async () => {
  let lose = true;
  const f = fakeRelay({ after() { if (lose) { lose = false; throw new Error("Connection lost"); } } });
  await commit(f.relay, CHANNEL, add("a"));
  assert.equal(f.count(), 1);
  const refused = fakeRelay({ before() { throw new Error("restricted: write denied"); } });
  await assert.rejects(commit(refused.relay, CHANNEL, add("a")), /restricted/);
});
test("nothing to change saves nothing, and ids are stable", async () => {
  const f = fakeRelay();
  await commit(f.relay, CHANNEL, () => undefined);
  assert.equal(f.count(), 0);
  assert.equal(await boardId(CHANNEL), await boardId(CHANNEL));
  await assert.rejects(boardId("nope"));
  assert.ok(sameElements([el("a"), el("b")], [el("b"), el("a")]));
});
