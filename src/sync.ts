// Keeps one open editor and the shared board in step: saves after a pause,
// takes in others' drawings while this person draws, and never drops work
// that is not saved yet.
import { type Board, type El, merge3, type Question, sameElements, stamp } from "./scene.ts";
import { commit, loadHead, type Relay } from "./store.ts";

export type Editor = { get(): El[]; set(elements: El[]): void; busy(): boolean };
export type News = { ids: string[]; by: string };
export type SyncState = {
  status: "loading" | "saved" | "saving" | "unsaved" | "failed";
  /** False until the board was read once; nothing can be drawn before that. */
  ready: boolean;
  error?: string | undefined;
  question: Question | null;
  /** What someone else drew since this person last looked at it. */
  news?: News | undefined;
};
type Options = {
  relay: Relay;
  channel: string;
  /** Tells apart unsaved work of different accounts and communities. */
  scope: string;
  author: string;
  editor: Editor;
  onState(state: SyncState): void;
  delays?: { save: number; busy: number; retry: number };
};

/** Work that could not be saved before its panel closed, for the next one. */
const drafts = new Map<string, { base: El[]; local: El[] }>();
const closing = new Map<string, Promise<void>>();
const text = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function createSync({ relay, channel, scope, author, editor: opened, onState, delays = { save: 900, busy: 300, retry: 4000 } }: Options) {
  const key = `${scope}|${channel}`;
  // Excalidraw changes its elements in place. Copies both ways keep what was
  // saved, and what is being saved, from changing underneath a merge.
  const copy = (elements: readonly El[]) => elements.map((el) => ({ ...el }));
  let editor: Editor = { get: () => copy(opened.get()), set: (elements) => opened.set(copy(elements)), busy: opened.busy };
  /** The saved elements the editor last took in. */
  let shadow: El[] = [];
  let revision: string | undefined;
  let loaded = false;
  let disposed = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let state: SyncState = { status: "loading", ready: false, question: null };
  /** One read or save at a time, so an older answer never lands after a newer. */
  let queue: Promise<unknown> = Promise.resolve();
  const run = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work);
    queue = next.catch(() => {});
    return next;
  };
  const update = (patch: Partial<SyncState>) => {
    state = { ...state, ...patch };
    if (!disposed) onState(state);
  };
  const dirty = () => loaded && !sameElements(editor.get(), shadow);
  const schedule = (wait: number) => {
    clearTimeout(timer);
    if (!disposed) timer = setTimeout(() => void attempt(), wait);
  };

  /** A stroke being drawn is held by the editor itself: replacing the scene
   * then would lose the rest of it, so what others drew waits for it. */
  async function idle() {
    while (!disposed && editor.busy()) await new Promise((done) => setTimeout(done, delays.busy));
  }

  /** Takes in the saved board. `base` is what the editor held when the board
   * was read or saved, so anything drawn since stays. */
  function receive(board: Board, next: string | undefined, base: readonly El[], first = false) {
    const current = editor.get();
    const untouched = sameElements(current, base);
    const merged = untouched ? board.elements : merge3(base, current, board.elements).elements;
    if (!sameElements(merged, current) || first) editor.set(merged);
    const known = new Map(shadow.map((el) => [el.id, el.version]));
    const fresh = board.elements.filter((el) => !el.containerId && el.customData?.author && el.customData.author !== author && !known.has(el.id));
    shadow = board.elements;
    revision = next;
    const by = fresh.at(-1)?.customData?.author;
    update({
      ready: true,
      question: board.question,
      ...(!first && by ? { news: { by, ids: [...(state.news?.by === by ? state.news.ids : []), ...fresh.map((el) => el.id)] } } : {}),
    });
    if (dirty()) {
      update({ status: "unsaved" });
      schedule(delays.save);
    } else update({ status: "saved", error: undefined });
  }

  const load = () =>
    run(async () => {
      const head = await loadHead(relay, channel);
      if (disposed) return;
      const first = !loaded;
      if (!first && head.revision === revision) return;
      await idle();
      if (disposed) return;
      loaded = true;
      receive(head.board, head.revision, first ? editor.get() : shadow, first);
      const draft = first ? drafts.get(key) : undefined;
      if (draft) {
        drafts.delete(key);
        editor.set(merge3(draft.base, draft.local, head.board.elements).elements);
        changed();
      }
    });

  const save = () =>
    run(async () => {
      if (!dirty()) {
        // What was drawn is gone again: undone, or a click that made no shape.
        failures = 0;
        if (state.status !== "saved") update({ status: "saved", error: undefined });
        return;
      }
      update({ status: "saving" });
      const base = shadow;
      const local = stamp(editor.get(), base, author, "person");
      const head = await commit(relay, channel, (board) => {
        const { elements } = merge3(base, local, board.elements);
        return sameElements(elements, board.elements) ? undefined : { ...board, elements };
      });
      failures = 0;
      await idle();
      receive(head.board, head.revision, local);
    });

  async function attempt() {
    if (disposed) return;
    if (editor.busy()) return schedule(delays.busy);
    try {
      await (loaded ? save() : load());
    } catch (error) {
      failures++;
      update({ status: "failed", error: text(error) });
      schedule(Math.min(delays.retry * 2 ** (failures - 1), 60_000));
    }
  }
  function changed() {
    if (!dirty()) return;
    // Called on every pointer move: report only a real change.
    if (state.status === "saved") update({ status: "unsaved" });
    schedule(delays.save);
  }

  return {
    async start() {
      await closing.get(key);
      await attempt();
    },
    changed,
    /** Someone may have saved: read again. A failed read tries again later. */
    async refresh() {
      if (!loaded || disposed) return;
      await load().catch(() => { if (!disposed) setTimeout(() => void load().catch(() => {}), delays.retry); });
    },
    /** Saves now, before asking an agent to look. Throws when it can't. */
    async flush() {
      clearTimeout(timer);
      try {
        await (loaded ? save() : load());
      } catch (error) {
        update({ status: "failed", error: text(error) });
        schedule(delays.retry);
        throw error;
      }
    },
    /** Closes `question` if it is still the open one; false when it is not. */
    async close(question: Question) {
      let closed = false;
      await run(async () => {
        const head = await commit(relay, channel, (board) => {
          closed = board.question?.id === question.id;
          return closed ? { ...board, question: null } : undefined;
        });
        await idle();
        receive(head.board, head.revision, shadow);
      });
      return closed;
    },
    seen: () => update({ news: undefined }),
    dispose() {
      if (disposed) return;
      clearTimeout(timer);
      const unsaved = dirty();
      const local = editor.get();
      disposed = true;
      editor = { get: () => local, set() {}, busy: () => false };
      if (!unsaved) return;
      const base = shadow;
      const done = save()
        .catch(() => void drafts.set(key, { base, local: stamp(local, base, author, "person") }))
        .finally(() => { if (closing.get(key) === done) closing.delete(key); });
      closing.set(key, done);
    },
  };
}
export type BoardSync = ReturnType<typeof createSync>;
