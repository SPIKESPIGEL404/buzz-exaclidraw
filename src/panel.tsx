// The whiteboard panel. It has its own React root: Buzz gives plugins React but
// not React DOM, and Excalidraw needs both from the same copy.
import { CaptureUpdateAction, Excalidraw, MainMenu } from "@excalidraw/excalidraw";
import { generateNKeysBetween } from "fractional-indexing";
import { Component, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { type Ctx, type PanelContext, personRelay, type Session } from "./buzz.ts";
import { loadFonts } from "./render.ts";
import { type El, type Question, supported } from "./scene.ts";
import { isBoardEvent } from "./store.ts";
import { type BoardSync, createSync, type SyncState } from "./sync.ts";
import { asked } from "./tools.ts";
import { chinese, words } from "./words.ts";

type Api = {
  getSceneElements(): readonly El[];
  getAppState(): Record<string, unknown> & { selectedElementIds: Record<string, boolean> };
  setActiveTool(tool: { type: string }): void;
  updateScene(scene: Record<string, unknown>): void;
  scrollToContent(target?: unknown, options?: Record<string, unknown>): void;
};
const UI_OPTIONS = { tools: { image: false }, canvasActions: { loadScene: false, saveToActiveFile: false, toggleTheme: false, clearCanvas: false, export: false } } as const;
const TOOLS_OFF = new Set(["image", "frame", "magicframe", "embeddable"]);
type Props = { ctx: Ctx; session: Session; context: PanelContext };

const darkMode = () => document.documentElement.dataset.colorMode === "dark";
function watchMode(listener: () => void) {
  const observer = new MutationObserver(listener);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-color-mode"] });
  return () => observer.disconnect();
}
const BUSY = ["newElement", "editingTextElement", "multiElement", "resizingElement", "selectionElement"];
const isBusy = (state: Record<string, unknown>) =>
  BUSY.some((name) => state[name]) || state.selectedElementsAreBeingDragged === true || state.isResizing === true || state.isRotating === true || state.cursorButton === "down";

/** This person's agents that are in the channel, so can read its board. */
function useAgents(ctx: Ctx, session: Session, channel: string) {
  const agents = useSyncExternalStore(ctx.agents.subscribe, () => ctx.agents.snapshot().agents);
  const members = useSyncExternalStore(
    useCallback((listener: () => void) => session.channels.subscribe?.(listener) ?? (() => {}), [session]),
    () => session.channels.get?.(channel)?.members,
  );
  return useMemo(() => ({
    here: agents.filter((agent) => members?.includes(agent.pubkey)),
    name: (pubkey: string) => agents.find((agent) => agent.pubkey === pubkey)?.name ?? words.someone,
  }), [agents, members]);
}

function BoardView({ ctx, session, context }: Props) {
  const { channelId: channel, viewer, scope, threadId } = context;
  const relay = useMemo(() => personRelay(session), [session]);
  const [api, setApi] = useState<Api>();
  const [sync, setSync] = useState<BoardSync>();
  const [state, setState] = useState<SyncState>({ status: "loading", ready: false, question: null });
  const [picked, setPicked] = useState(0);
  const [question, setQuestion] = useState("");
  const [chosen, setChosen] = useState("");
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState(false);
  const syncRef = useRef<BoardSync>(undefined);
  const dark = useSyncExternalStore(watchMode, darkMode);
  const { here, name } = useAgents(ctx, session, channel);
  const info = session.channels.get?.(channel);
  const readOnly = !relay?.writable || info?.readOnly === true;
  const agent = here.find((item) => item.pubkey === chosen) ?? here[0];

  // A layout effect, so closing reads the drawing before Excalidraw's own
  // unmount empties it: an empty scene would be saved as everything erased.
  useLayoutEffect(() => {
    if (!api || !relay) return;
    const live = () => api.getSceneElements().filter(supported);
    let placed = false;
    const current = createSync({
      relay, channel, scope, author: viewer,
      editor: {
        get: live,
        busy: () => isBusy(api.getAppState()),
        set(elements) {
          // Order keys made here: Excalidraw would count adding them as edits.
          const order = generateNKeysBetween(null, null, elements.length);
          // Never this person's to undo: it is what someone else drew.
          api.updateScene({ elements: elements.map((el, i) => ({ ...el, index: order[i] })), captureUpdate: CaptureUpdateAction.NEVER });
          // Only on opening: later drawings never move this person's view.
          if (!placed && elements.length) {
            requestAnimationFrame(() => api.scrollToContent(elements, { fitToViewport: true, viewportZoomFactor: 0.85, maxZoom: 1 }));
          }
          placed = true;
        },
      },
      onState: setState,
    });
    syncRef.current = current;
    setSync(current);
    void loadFonts().then(() => current.start());
    let soon: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      clearTimeout(soon);
      soon = setTimeout(() => void current.refresh(), 80);
    };
    const stop = session.artifacts?.follow?.([channel], (events) => {
      if (events.some((event) => isBoardEvent(event, channel))) refresh();
    });
    // Live updates can be missed while asleep or offline.
    const returned = () => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", returned);
    window.addEventListener("online", returned);
    return () => {
      clearTimeout(soon);
      stop?.();
      document.removeEventListener("visibilitychange", returned);
      window.removeEventListener("online", returned);
      current.dispose();
      syncRef.current = undefined;
    };
  }, [api, relay, session, channel, scope, viewer]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  const send = (to: string, text: string) => {
    if (!ctx.conversation.publish) throw new Error("This version of Buzz can't send from the whiteboard.");
    return ctx.conversation.publish(session, {
      channelId: channel, text, recipients: [to], references: [], attachments: [], picks: {},
      ...(threadId ? { threadRootId: threadId } : {}),
    });
  };
  async function act(work: () => Promise<void>) {
    if (sending) return;
    setSending(true);
    try {
      await work();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    } finally {
      setSending(false);
    }
  }
  const askAgent = () => act(async () => {
    if (!agent || !api || !sync) return;
    await sync.flush();
    const selected = api.getAppState().selectedElementIds;
    const ids = api.getSceneElements().filter((el) => selected[el.id] && !el.containerId).map((el) => el.id);
    asked.set(channel, { ids, text: question.trim() });
    await send(agent.pubkey, words.ask(agent.name, question.trim(), ids.length));
    setQuestion("");
    setNotice(words.sent(agent.name));
  });
  const answer = (open: Question, option: string) => act(async () => {
    if (!sync) return;
    if (!(await sync.close(open))) return setNotice(words.answered);
    asked.delete(channel);
    await send(open.by, words.answer(name(open.by), open.text, option));
  });
  const showNews = () => {
    const ids = new Set(state.news?.ids);
    const elements = api?.getSceneElements().filter((el) => ids.has(el.id)) ?? [];
    if (elements.length && api) {
      api.scrollToContent(elements, { fitToViewport: true, viewportZoomFactor: 0.6, maxZoom: 1, animate: true });
      api.updateScene({ appState: { selectedElementIds: Object.fromEntries(elements.map((el) => [el.id, true])) }, captureUpdate: CaptureUpdateAction.NEVER });
    }
    sync?.seen();
  };

  const locked = readOnly || !state.ready;
  const apiRef = useRef<Api>(undefined);
  const changed = useCallback((elements: readonly { id: string; type: string; isDeleted: boolean }[], appState: { selectedElementIds: object; activeTool: { type: string } }) => {
    const current = apiRef.current;
    if (current && TOOLS_OFF.has(appState.activeTool.type)) current.setActiveTool({ type: "selection" });
    if (current && elements.some((el) => !el.isDeleted && !supported(el))) {
      setNotice(words.notSaved);
      return current.updateScene({ elements: current.getSceneElements().filter(supported), captureUpdate: CaptureUpdateAction.NEVER });
    }
    syncRef.current?.changed();
    setPicked(Object.keys(appState.selectedElementIds).length);
  }, []);
  // Kept across status changes: rendering Excalidraw again calls onChange again.
  const canvas = useMemo(() => (
    <Excalidraw
      excalidrawAPI={(value) => { apiRef.current = value as unknown as Api; setApi(apiRef.current); }}
      langCode={chinese ? "zh-CN" : "en"}
      theme={dark ? "dark" : "light"}
      viewModeEnabled={locked}
      UIOptions={UI_OPTIONS}
      onChange={changed as never}
    >
      <MainMenu>
        <MainMenu.DefaultItems.SaveAsImage />
        <MainMenu.DefaultItems.Help />
      </MainMenu>
    </Excalidraw>
  ), [dark, locked, changed]);

  if (!relay) return <p className="wbp-empty" role="status">{words.unsupported}</p>;
  const { news, question: open } = state;
  return (
    <div className="wbp" data-dark={dark || undefined}>
      {open && !readOnly && (
        <div className="wbp-bar wbp-question" role="group" aria-label={open.text}>
          <span className="wbp-grow">{open.text}</span>
          {open.options.map((option) => (
            <button key={option} type="button" disabled={sending} onClick={() => void answer(open, option)}>{option}</button>
          ))}
        </div>
      )}
      {news && (
        <div className="wbp-bar" role="status">
          <span className="wbp-grow">{words.drew(name(news.by), news.ids.length)}</span>
          <button type="button" onClick={showNews}>{words.show}</button>
          <button type="button" className="wbp-plain" onClick={() => sync?.seen()}>{words.dismiss}</button>
        </div>
      )}
      <div className="wbp-canvas">
        {canvas}
        {state.status === "loading" && <p className="wbp-over" role="status">{words.loading}</p>}
      </div>
      <form className="wbp-bar" onSubmit={(event) => { event.preventDefault(); void askAgent(); }}>
        {readOnly ? (
          <span className="wbp-grow">{relay.writable ? words.readOnly : words.unsupported}</span>
        ) : agent ? (
          <>
            {here.length > 1 && (
              <select aria-label={words.agent} value={agent.pubkey} onChange={(event) => setChosen(event.target.value)}>
                {here.map((item) => <option key={item.pubkey} value={item.pubkey}>{item.name}</option>)}
              </select>
            )}
            {picked > 0 && <span className="wbp-picked">{words.picked(picked)}</span>}
            <input className="wbp-grow" aria-label={words.placeholder} placeholder={words.placeholder} value={question} maxLength={500} onChange={(event) => setQuestion(event.target.value)} />
            <button type="submit" className="wbp-main" disabled={sending || !state.ready}>{words.askOne(agent.name)}</button>
          </>
        ) : (
          <span className="wbp-grow wbp-quiet">{words.noAgents}</span>
        )}
      </form>
      <div className="wbp-status" role="status">
        {notice || (state.status === "failed" ? <>{words.failed} · {state.error} <button type="button" className="wbp-plain" onClick={() => void sync?.flush().catch(() => {})}>{words.retry}</button></> : state.status === "loading" ? "" : words[state.status])}
      </div>
    </div>
  );
}

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  override render() {
    return this.state.failed ? <p className="wbp-empty" role="alert">{words.broken}</p> : this.props.children;
  }
}

/** Mounts the board in `host`; returns the updater and the teardown. */
export function mountBoard(host: HTMLElement, props: Props) {
  const root = createRoot(host);
  // Letters pick tools here; they must not also reach the chat's shortcuts.
  const keep = (event: KeyboardEvent) => {
    if (event.defaultPrevented || !(event.metaKey || event.ctrlKey)) event.stopPropagation();
  };
  host.addEventListener("keydown", keep);
  root.render(<Boundary><BoardView {...props} /></Boundary>);
  return () => {
    host.removeEventListener("keydown", keep);
    // Buzz may be rendering now; React refuses to unmount one root inside another's render.
    queueMicrotask(() => root.unmount());
  };
}
