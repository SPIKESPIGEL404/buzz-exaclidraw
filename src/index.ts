import excalidrawCss from "@excalidraw/excalidraw/index.css";
import type { Ctx, PanelContext } from "./buzz.ts";
import { mountBoard } from "./panel.tsx";
import ownCss from "./panel.css";
import { addTools, INSTRUCTIONS } from "./tools.ts";
import { words } from "./words.ts";

export const inject = ["react", "relay", "panels", "conversation", "agents"];

export function apply(ctx: Ctx) {
  const React = ctx.react;
  const h = React.createElement;
  ctx.effect(() => {
    const style = document.createElement("style");
    style.dataset.plugin = "community.whiteboards";
    style.textContent = excalidrawCss + ownCss;
    document.head.append(style);
    return () => style.remove();
  });
  addTools(ctx);
  ctx.agents.addInstructions({ id: "whiteboard", text: INSTRUCTIONS });

  const icon = h("svg", { viewBox: "0 0 16 16", width: 16, height: 16, fill: "none", stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true },
    h("path", { d: "M2 3h12v8H2zM8 11v2.5M5.5 13.5h5M4.5 8.5c1-2.5 2-2.5 2.8-.8s1.700 1 3.700-2.200" }));

  function Board({ channelContext }: { channelContext?: PanelContext }) {
    const host = React.useRef<HTMLDivElement>(null);
    const connection = React.useSyncExternalStore(ctx.relay.subscribe, ctx.relay.snapshot);
    const ready = connection.status === "ready" && !connection.cached && connection.scope === channelContext?.scope;
    const session = ready ? connection.session : undefined;
    const { scope, channelId, channelName, viewer, threadId } = channelContext ?? {};
    React.useEffect(() => {
      if (!host.current || !session || !scope || !channelId || !viewer) return;
      return mountBoard(host.current, { ctx, session, context: { scope, channelId, channelName: channelName ?? "", viewer, ...(threadId ? { threadId } : {}) } });
    }, [session, scope, channelId, viewer, threadId]);
    if (!channelContext || !session) return h("p", { className: "wbp-empty", role: "status" }, channelContext ? words.offline : words.noChannel);
    return h("div", { ref: host, className: "wbp-host" });
  }

  function Launcher({ context, pressed, toggle }: { context: PanelContext; pressed: boolean; toggle(target: string): void }) {
    const ui = ctx.reflect.get("ui") as { IconButton?: React.ComponentType<Record<string, unknown>> } | undefined;
    const props = { "aria-label": words.open, title: words.title, "aria-expanded": pressed, onClick: () => toggle(context.channelId) };
    return ui?.IconButton ? h(ui.IconButton, { ...props, icon }) : h("button", { ...props, type: "button", className: "wbp-launch" }, icon);
  }

  ctx.panels.register({
    id: "board",
    title: words.title,
    matches: () => false,
    channelLauncher: Launcher,
    channelPlacement: "tab",
    component: Board,
  });
}
