// The parts of Buzz's plugin API this plugin uses (src/plugins/author.ts in
// block/buzz-app). Buzz's API is a preview, so optional parts are checked.
import type { Event, Template } from "./store.ts";

export type Filter = Readonly<Record<string, unknown>>;
export type Session = {
  viewer?: string;
  snapshotRead?(filters: readonly Filter[], options: { signal: AbortSignal }): Promise<readonly Event[]>;
  /** Signs and publishes shared artifacts as the signed-in person. Named for
   * its first use; Buzz's own Docs saves through it too. */
  configArtifactWriter?: {
    sign(template: Template & { created_at: number }, signal: AbortSignal): Promise<Event>;
    publish(event: Event, signal: AbortSignal): Promise<unknown>;
  };
  artifacts?: { follow?(channels: readonly string[], listener: (events: readonly Event[]) => void): () => void };
  channels: { get?(id: string): { members?: readonly string[]; readOnly?: true; cached?: true } | undefined; subscribe?(listener: () => void): () => void };
};
export type RelaySnapshot = { status: string; scope?: string; generation: number; viewer?: string; cached?: true; session: Session };
export type AgentClient = {
  pubkey: string;
  signal?: AbortSignal;
  query(filters: readonly Filter[], options?: { signal?: AbortSignal }): Promise<readonly Event[]>;
  publish(template: Template): Promise<Event>;
};
export type ToolReply = string | { data: string; type: string; text?: string };
export type PanelContext = { scope: string; channelId: string; channelName: string; viewer: string; threadId?: string };
type Agent = { pubkey: string; name: string };
export type Ctx = {
  react: typeof import("react");
  reflect: { get(name: string): unknown };
  effect(start: () => () => void): unknown;
  relay: { snapshot(): RelaySnapshot; subscribe(listener: () => void): () => void };
  panels: { register(panel: Record<string, unknown>): void };
  conversation: { publish?(session: Session, message: Record<string, unknown>): Promise<string> };
  agents: {
    addTool(tool: {
      name: string;
      description: string;
      inputSchema: Record<string, unknown>;
      call(client: AgentClient, context: { channel?: string; root?: string }, args: Record<string, unknown>): Promise<ToolReply>;
    }): void;
    addInstructions(instructions: { id: string; text: string }): void;
    snapshot(): { agents: readonly Agent[] };
    subscribe(listener: () => void): () => void;
  };
};

const TIMEOUT = 20_000;
/** Reads and saves as the signed-in person. */
export function personRelay(session: Session) {
  const { snapshotRead: read, configArtifactWriter: writer } = session;
  if (!read) return;
  return {
    writable: !!writer,
    read: (filters: readonly Filter[]) => read(filters, { signal: AbortSignal.timeout(TIMEOUT) }),
    async publish(template: Template) {
      if (!writer) throw new Error("This community can't save whiteboards.");
      const signal = AbortSignal.timeout(TIMEOUT);
      const event = await writer.sign({ ...template, created_at: Math.floor(Date.now() / 1000) }, signal);
      await writer.publish(event, signal);
      return event;
    },
  };
}
/** Reads and saves as the agent, with only the agent's own access. */
export const agentRelay = (client: AgentClient) => ({
  read: (filters: readonly Filter[]) => client.query(filters, client.signal ? { signal: client.signal } : undefined),
  publish: (template: Template) => client.publish(template),
});
