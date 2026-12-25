// The board as saved: plain Excalidraw elements, each stamped with its author,
// and at most one open question. Pure: no editor, relay or DOM.

/** Fields this module reads. Everything else an element carries is kept as is. */
export type El = {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  version: number;
  versionNonce: number;
  isDeleted?: boolean;
  opacity?: number;
  text?: string;
  originalText?: string;
  containerId?: string | null;
  points?: readonly (readonly [number, number])[];
  startBinding?: { elementId: string } | null;
  endBinding?: { elementId: string } | null;
  customData?: { author?: string; kind?: "person" | "agent" } & Record<string, unknown>;
  [key: string]: unknown;
};
export type Question = { id: string; by: string; text: string; options: string[] };
export type Board = { elements: El[]; question: Question | null };

export const MAX_BYTES = 256 * 1024;
const MAX_ELEMENTS = 5000;
// No images (their files are not saved here) and nothing that embeds a page.
const TYPES = new Set(["rectangle", "ellipse", "diamond", "line", "arrow", "text", "freedraw"]);

export const emptyBoard = (): Board => ({ elements: [], question: null });
const num = (value: unknown) => typeof value === "number" && Number.isFinite(value);
const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

export const supported = (el: { type: string }) => TYPES.has(el.type);

function validElement(value: unknown): value is El {
  if (!isObject(value)) return false;
  const el = value as El;
  if (typeof el.id !== "string" || !el.id || el.id.length > 100 || !TYPES.has(el.type)) return false;
  if (![el.x, el.y, el.width, el.height, el.version, el.versionNonce].every(num)) return false;
  if (el.type === "text" && typeof el.text !== "string") return false;
  if (["line", "arrow", "freedraw"].includes(el.type))
    return (
      Array.isArray(el.points) &&
      el.points.every((p) => Array.isArray(p) && num(p[0]) && num(p[1]))
    );
  return true;
}

/** Reads what any channel member may have written: skips what it can't trust. */
export function parseBoard(content: string): Board {
  const value: unknown = JSON.parse(content);
  if (!isObject(value) || value.version !== 1 || !Array.isArray(value.elements))
    throw new Error("This whiteboard was saved in a format this version can't read.");
  const seen = new Set<string>();
  const elements = value.elements
    .slice(0, MAX_ELEMENTS)
    .filter(validElement)
    .filter((el) => !el.isDeleted && !seen.has(el.id) && !!seen.add(el.id))
    .map((el) => ({ ...el, link: null }));
  const q = value.question;
  const question =
    isObject(q) &&
    typeof q.id === "string" &&
    typeof q.by === "string" &&
    typeof q.text === "string" &&
    Array.isArray(q.options) &&
    q.options.every((option) => typeof option === "string")
      ? {
          id: q.id,
          by: q.by,
          text: q.text.slice(0, 300),
          options: (q.options as string[]).slice(0, 5).map((option) => option.slice(0, 80)),
        }
      : null;
  return { elements, question };
}

export function serializeBoard(board: Board): string {
  const elements = board.elements
    .filter((el) => !el.isDeleted && supported(el))
    // Array order is the order; each editor makes its own `index`.
    .map(({ index: _index, ...el }) => el);
  const content = JSON.stringify({ version: 1, elements, question: board.question });
  if (new TextEncoder().encode(content).byteLength > MAX_BYTES)
    throw new Error("This whiteboard is full (256 KiB). Erase something, freehand lines first.");
  return content;
}

export const same = (a: El, b: El) => a.version === b.version && a.versionNonce === b.versionNonce;

export const sameElements = (a: readonly El[], b: readonly El[]) => {
  if (a.length !== b.length) return false;
  const byId = new Map(b.map((el) => [el.id, el]));
  return a.every((el) => {
    const other = byId.get(el.id);
    return !!other && same(el, other);
  });
};

/** Joins two sides that both started from `base`. A side that left an element
 * alone takes the other's change. Where both changed one, the later version
 * wins and its id is in `clashes`. An erased element comes back if the other
 * side changed it meanwhile: losing work is worse than erasing twice. */
export function merge3(base: readonly El[], local: readonly El[], remote: readonly El[]) {
  const from = new Map(base.map((el) => [el.id, el]));
  const mine = new Set(local.map((el) => el.id));
  const theirs = new Map(remote.map((el) => [el.id, el]));
  const elements: El[] = [];
  const clashes: string[] = [];
  const changed = (el: El) => {
    const before = from.get(el.id);
    return !before || !same(el, before);
  };
  for (const l of local) {
    const r = theirs.get(l.id);
    if (!r) {
      if (changed(l)) elements.push(l);
    } else if (same(l, r)) {
      // Same drawing: keep the object, unless only the other has its author.
      elements.push(l.customData?.author ? l : r);
    } else if (changed(l) && changed(r)) {
      clashes.push(l.id);
      const later =
        l.version !== r.version ? l.version > r.version : l.versionNonce < r.versionNonce;
      elements.push(later ? l : r);
    } else elements.push(changed(l) ? l : r);
  }
  for (const r of remote) if (!mine.has(r.id) && changed(r)) elements.push(r);
  return { elements, clashes };
}

/** Marks what `author` drew since `base`. A copy of someone's element is the
 * copier's; editing an element does not change whose it is. */
export function stamp(
  elements: readonly El[],
  base: readonly El[],
  author: string,
  kind: "person" | "agent",
): El[] {
  const known = new Map(base.map((el) => [el.id, el]));
  return elements.map((el) => {
    const before = known.get(el.id);
    const owner = before ? before.customData : { author, kind };
    return el.customData?.author === owner?.author && el.customData?.kind === owner?.kind
      ? el
      : { ...el, customData: { ...el.customData, author: owner?.author, kind: owner?.kind } as El["customData"] };
  });
}

export type Box = { x: number; y: number; width: number; height: number };
export function boundsOf(elements: readonly El[]): Box | undefined {
  if (!elements.length) return;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const el of elements) {
    const xs = el.points?.length ? el.points.map((p) => el.x + p[0]) : [el.x, el.x + el.width];
    const ys = el.points?.length ? el.points.map((p) => el.y + p[1]) : [el.y, el.y + el.height];
    for (const x of xs) { x1 = Math.min(x1, x); x2 = Math.max(x2, x); }
    for (const y of ys) { y1 = Math.min(y1, y); y2 = Math.max(y2, y); }
  }
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

const FADED = 30;
/** What an agent reads beside the picture: one short row per thing drawn. */
export function describe(elements: readonly El[], reader: string) {
  const labels = new Map<string, string>();
  for (const el of elements)
    if (el.type === "text" && el.containerId) labels.set(el.containerId, el.originalText ?? el.text ?? "");
  const ids = new Set(elements.map((el) => el.id));
  return elements
    .filter((el) => !(el.type === "text" && el.containerId && ids.has(el.containerId)))
    .map((el) => {
      const box = boundsOf([el]) as Box;
      const label = el.type === "text" ? (el.originalText ?? el.text) : labels.get(el.id);
      return {
        id: el.id,
        type: el.type === "freedraw" ? "freehand" : el.type,
        by: el.customData?.author === reader ? "you" : el.customData?.kind === "agent" ? "another agent" : "person",
        at: [box.x, box.y, box.width, box.height].map(Math.round),
        ...(label ? { text: label } : {}),
        ...(el.startBinding ? { from: el.startBinding.elementId } : {}),
        ...(el.endBinding ? { to: el.endBinding.elementId } : {}),
        // Without a binding, the tail and head still say which way it points.
        ...(el.type === "arrow" && el.points?.length
          ? {
              tail: [Math.round(el.x + el.points[0]![0]), Math.round(el.y + el.points[0]![1])],
              head: [Math.round(el.x + el.points.at(-1)![0]), Math.round(el.y + el.points.at(-1)![1])],
            }
          : {}),
        ...((el.opacity ?? 100) <= FADED ? { faded: true } : {}),
      };
    });
}

/** An element and the label inside it, which are erased or faded together. */
export function withLabels(elements: readonly El[], ids: ReadonlySet<string>) {
  return elements.filter((el) => ids.has(el.id) || (!!el.containerId && ids.has(el.containerId)));
}

export type MarkAction = "fade" | "restore" | "erase";
/** Fades, restores or erases an agent's own drawing, on its latest version. */
export function markOwn(board: Board, author: string, ids: readonly string[], action: MarkAction, nonce: () => number): Board {
  for (const id of ids) {
    const el = board.elements.find((item) => item.id === id);
    if (!el) throw new Error(`Nothing on the whiteboard has the id ${id}. Look again: it may have been erased.`);
    if (el.customData?.author !== author)
      throw new Error(`${id} is not yours. Draw next to it, cross it out or ask its author instead.`);
  }
  const targets = new Set(withLabels(board.elements, new Set(ids)).map((el) => el.id));
  return {
    ...board,
    elements:
      action === "erase"
        ? board.elements.filter((el) => !targets.has(el.id))
        : board.elements.map((el) =>
            targets.has(el.id)
              ? { ...el, opacity: action === "fade" ? FADED : 100, version: el.version + 1, versionNonce: nonce() }
              : el,
          ),
  };
}
