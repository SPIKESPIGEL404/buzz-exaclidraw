import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import type { El } from "../src/scene.ts";
import { commit, type Event, loadHead, type Relay } from "../src/store.ts";
import { createSync, type SyncState } from "../src/sync.ts";

const CHANNEL = "00000001-1111-4111-8111-111111111111";
const el = (id: string, version = 1, more: Partial<El> = {}): El => ({
  id, type: "rectangle", x: 0, y: 0, width: 100, height: 50, version, versionNonce: version * 7, ...more,
});
const ids = (list: readonly El[]) => list.map((e) => e.id).sort();
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

function fakeRelay() {
  let head: Event | undefined, count = 0;
  const f = {
    down: false,
    gate: undefined as Promise<void> | undefined,
    count: () => count,
    relay: {
      async read() { if (f.down) throw new Error("offline"); return head ? [head] : []; },
      async publish(t) {
        await f.gate;
        if (f.down) throw new Error("offline");
        if (t.tags.find((x) => x[0] === "prev")?.[1] !== head?.id) throw new Error("conflict: stale revision");
        head = { id: `rev${++count}`, pubkey: "p", ...t };
        return head;
      },
    } satisfies Relay,
    saved: async () => (await loadHead(f.relay, CHANNEL)).board.elements,
    agentDraws: (id: string) => commit(f.relay, CHANNEL, (b) => ({ ...b, elements: [...b.elements, el(id, 1, { customData: { author: "carl", kind: "agent" } })] })),
  };
  return f;
}
const opened: { dispose(): void }[] = [];
afterEach(() => { for (const sync of opened.splice(0)) sync.dispose(); });
function open(f: ReturnType<typeof fakeRelay>, scope: string = crypto.randomUUID()) {
  let elements: El[] = [], busy = false, sets = 0;
  const states: SyncState[] = [];
  const sync = createSync({
    relay: f.relay, channel: CHANNEL, scope, author: "me",
    editor: { get: () => elements, set: (next) => { elements = next; sets++; }, busy: () => busy },
    onState: (s) => states.push(s),
    delays: { save: 10, busy: 5, retry: 15 },
  });
  opened.push(sync);
  return {
    sync, states, last: () => states.at(-1), elements: () => elements, sets: () => sets,
    busy: (value: boolean) => { busy = value; },
    draw(next: El) { elements = [...elements.filter((e) => e.id !== next.id), next]; sync.changed(); },
    erase(id: string) { elements = elements.filter((e) => e.id !== id); sync.changed(); },
  };
}

test("opening and looking at a board saves nothing", async () => {
  const f = fakeRelay();
  await f.agentDraws("a");
  const p = open(f);
  await p.sync.start();
  p.sync.changed();
  await wait(40);
  assert.equal(f.count(), 1);
  assert.equal(p.last()?.status, "saved");
  assert.equal(p.last()?.news, undefined);
  p.sync.dispose();
});
test("drawing saves once, signed as the person, and not mid-stroke", async () => {
  const f = fakeRelay(), p = open(f);
  await p.sync.start();
  p.busy(true);
  p.draw(el("x"));
  await wait(40);
  assert.equal(f.count(), 0);
  p.busy(false);
  await wait(40);
  assert.equal(f.count(), 1);
  assert.deepEqual((await f.saved())[0]?.customData, { author: "me", kind: "person" });
  await wait(40);
  assert.equal(f.count(), 1);
  p.sync.dispose();
});
test("an agent draws while the person draws: both stay, and the person is told", async () => {
  const f = fakeRelay(), p = open(f);
  await p.sync.start();
  await f.agentDraws("agent");
  p.draw(el("mine"));
  await p.sync.refresh();
  await wait(60);
  assert.deepEqual(ids(p.elements()), ["agent", "mine"]);
  assert.deepEqual(ids(await f.saved()), ["agent", "mine"]);
  assert.deepEqual(p.last()?.news, { by: "carl", ids: ["agent"] });
  p.sync.dispose();
});
test("what is drawn while a save is in flight is kept and saved next", async () => {
  const f = fakeRelay(), p = open(f);
  await p.sync.start();
  let release = () => {};
  f.gate = new Promise((done) => { release = done; });
  p.draw(el("one"));
  await wait(25);
  p.draw(el("two"));
  release(); f.gate = undefined;
  await wait(60);
  assert.deepEqual(ids(p.elements()), ["one", "two"]);
  assert.deepEqual(ids(await f.saved()), ["one", "two"]);
  p.sync.dispose();
});
test("erasing is saved and is not undone by the next update", async () => {
  const f = fakeRelay();
  await f.agentDraws("a"); await f.agentDraws("b");
  const p = open(f);
  await p.sync.start();
  p.erase("a");
  await wait(40);
  await f.agentDraws("c");
  await p.sync.refresh();
  assert.deepEqual(ids(p.elements()), ["b", "c"]);
  p.sync.dispose();
});
test("offline work is kept, reported, and saved on return", async () => {
  const f = fakeRelay(), p = open(f);
  await p.sync.start();
  f.down = true;
  p.draw(el("x"));
  await wait(30);
  assert.ok(p.states.some((s) => s.status === "failed" && s.error === "offline"));
  await assert.rejects(p.sync.flush());
  f.down = false;
  await wait(80);
  assert.equal(p.last()?.status, "saved");
  assert.deepEqual(ids(await f.saved()), ["x"]);
  p.sync.dispose();
});
test("closing the panel saves; if it can't, reopening brings the work back", async () => {
  const f = fakeRelay(), p = open(f, "s1");
  await p.sync.start();
  p.draw(el("x"));
  p.sync.dispose();
  await wait(20);
  assert.deepEqual(ids(await f.saved()), ["x"]);
  const q = open(f, "s1");
  await q.sync.start();
  q.draw(el("y"));
  f.down = true;
  q.sync.dispose();
  await wait(20);
  f.down = false;
  const other = open(f, "someone-else");
  await other.sync.start();
  assert.deepEqual(ids(other.elements()), ["x"]);
  other.sync.dispose();
  const r = open(f, "s1");
  await r.sync.start();
  await wait(40);
  assert.deepEqual(ids(await f.saved()), ["x", "y"]);
  r.sync.dispose();
});
test("a question is answered once", async () => {
  const f = fakeRelay();
  const question = { id: "q", by: "carl", text: "Which?", options: ["A", "B"] };
  await commit(f.relay, CHANNEL, (b) => ({ ...b, question }));
  const p = open(f), q = open(f);
  await p.sync.start(); await q.sync.start();
  assert.deepEqual(p.last()?.question, question);
  assert.deepEqual(await Promise.all([p.sync.close(question), q.sync.close(question)]).then((r) => r.filter(Boolean).length), 1);
  p.sync.dispose(); q.sync.dispose();
});
test("an editor that changes elements in place can still erase", async () => {
  const f = fakeRelay();
  await f.agentDraws("a"); await f.agentDraws("b");
  let elements: El[] = [];
  const sync = createSync({
    relay: f.relay, channel: CHANNEL, scope: "in-place", author: "me",
    editor: { get: () => elements, set: (next) => { elements = [...next]; }, busy: () => false },
    onState() {}, delays: { save: 10, busy: 5, retry: 15 },
  });
  opened.push(sync);
  await sync.start();
  elements[0]!.version++;
  elements = elements.slice(1);
  sync.changed();
  await wait(40);
  assert.deepEqual(ids(await f.saved()), ["b"]);
  assert.deepEqual(ids(elements), ["b"]);
});
test("what others draw waits for the stroke in hand", async () => {
  const f = fakeRelay(), p = open(f);
  await p.sync.start();
  const sets = p.sets();
  p.busy(true);
  p.draw(el("stroke"));
  await f.agentDraws("agent");
  void p.sync.refresh();
  await wait(40);
  assert.equal(p.sets(), sets);
  p.busy(false);
  await wait(60);
  assert.deepEqual(ids(p.elements()), ["agent", "stroke"]);
  assert.deepEqual(ids(await f.saved()), ["agent", "stroke"]);
});
test("nothing can be drawn until the board was read", async () => {
  const f = fakeRelay();
  await f.agentDraws("a");
  f.down = true;
  const p = open(f);
  await p.sync.start();
  assert.ok(p.states.some((s) => s.status === "failed"));
  assert.ok(p.states.every((s) => !s.ready));
  f.down = false;
  await p.sync.flush();
  assert.equal(p.last()?.ready, true);
  assert.deepEqual(ids(p.elements()), ["a"]);
});

test("a mark that is gone again before it was saved leaves the board saved", async () => {
  const f = fakeRelay();
  await f.agentDraws("a");
  const p = open(f);
  await p.sync.start();
  p.draw(el("click")); // a shape tool clicked without dragging: Excalidraw drops it
  assert.equal(p.last()?.status, "unsaved");
  p.erase("click");
  await wait(40);
  assert.equal(p.last()?.status, "saved");
  assert.equal(f.count(), 1);
});
