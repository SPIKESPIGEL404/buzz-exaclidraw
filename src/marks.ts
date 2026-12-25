// Turns an agent's marks ("a box right of Scheduler") into coordinates. Pure.
import { boundsOf, type Box, type El, withLabels } from "./scene.ts";

export const COLORS = { blue: "#1971c2", red: "#e03131", green: "#2f9e44", orange: "#e8590c", gray: "#868e96" } as const;
export type Color = keyof typeof COLORS;
type Side = "right" | "left" | "above" | "below";
export type Mark = {
  kind: "box" | "ellipse" | "diamond" | "text" | "arrow" | "line" | "circle" | "cross";
  key?: string;
  text?: string;
  near?: string;
  side?: Side;
  gap?: number;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  from?: string | [number, number];
  to?: string | [number, number];
  points?: [number, number][];
  around?: string[];
  color?: Color;
  dashed?: boolean;
  size?: "small" | "medium" | "large";
};
/** What Excalidraw's own converter takes, with ids already chosen. */
export type Skeleton = Record<string, unknown> & { id: string; type: string; x: number; y: number };

export const MAX_MARKS = 12;
const FONT = { small: 16, medium: 20, large: 28 } as const;
const KINDS = new Set(["box", "ellipse", "diamond", "text", "arrow", "line", "circle", "cross"]);

/** Near enough to place things before the editor measures them. */
export function textSize(text: string, fontSize: number) {
  const lines = text.split("\n");
  const wide = (line: string) =>
    [...line].reduce((sum, char) => sum + (/[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uff60]/.test(char) ? 1 : 0.58), 0);
  return { width: Math.max(...lines.map(wide)) * fontSize, height: lines.length * fontSize * 1.25 };
}

const center = (box: Box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
/** Where a line from the middle of `box` towards `to` leaves it, plus a gap. */
function edge(box: Box, to: { x: number; y: number }, gap = 8) {
  const c = center(box);
  const dx = to.x - c.x, dy = to.y - c.y;
  const length = Math.hypot(dx, dy);
  if (!length) return c;
  const t = Math.min(
    dx ? box.width / 2 / Math.abs(dx) : Infinity,
    dy ? box.height / 2 / Math.abs(dy) : Infinity,
  );
  const reach = Math.min(t + gap / length, 1);
  return { x: c.x + dx * reach, y: c.y + dy * reach };
}

function beside(ref: Box, size: { width: number; height: number }, side: Side, gap: number) {
  const c = center(ref);
  switch (side) {
    case "right": return { x: ref.x + ref.width + gap, y: c.y - size.height / 2 };
    case "left": return { x: ref.x - gap - size.width, y: c.y - size.height / 2 };
    case "above": return { x: c.x - size.width / 2, y: ref.y - gap - size.height };
    case "below": return { x: c.x - size.width / 2, y: ref.y + ref.height + gap };
  }
}

export function layout(
  marks: readonly Mark[],
  elements: readonly El[],
  author: string,
  newId: () => string,
): { skeletons: Skeleton[]; ids: { key?: string; kind: string; id: string }[] } {
  if (!Array.isArray(marks) || !marks.length) throw new Error("Give at least one mark.");
  if (marks.length > MAX_MARKS)
    throw new Error(`At most ${MAX_MARKS} marks at once. Say one thing per drawing; about 7 is plenty.`);
  const boxes = new Map<string, Box>();
  /** Things an arrow may attach to: this agent's own, so no one else's element changes. */
  const own = new Map<string, string>();
  for (const el of elements) {
    if (el.containerId) continue;
    boxes.set(el.id, boundsOf(withLabels(elements, new Set([el.id]))) as Box);
    if (el.customData?.author === author && ["rectangle", "ellipse", "diamond"].includes(el.type)) own.set(el.id, el.id);
  }
  const board = boundsOf(elements);
  const boxOf = (ref: string) => {
    const box = boxes.get(ref);
    if (!box) throw new Error(`Nothing has the id or key "${ref}". Use an id from whiteboard_look, or the key of an earlier mark in this call.`);
    return box;
  };
  const skeletons: Skeleton[] = [];
  const ids: { key?: string; kind: string; id: string }[] = [];

  for (const mark of marks as readonly Mark[]) {
    if (!mark || !KINDS.has(mark.kind)) throw new Error(`Unknown mark kind "${mark?.kind}".`);
    if (mark.key !== undefined && boxes.has(mark.key)) throw new Error(`The key "${mark.key}" is already used.`);
    for (const value of [mark.x, mark.y, mark.width, mark.height, mark.gap])
      if (value !== undefined && !(Number.isFinite(value) && Math.abs(value) < 1e6)) throw new Error("Coordinates must be ordinary numbers.");
    if (mark.text !== undefined && (typeof mark.text !== "string" || mark.text.length > 400))
      throw new Error("Keep each text under 400 characters; a few words read best.");
    const id = newId();
    const strokeColor = COLORS[mark.color ?? "blue"] ?? COLORS.blue;
    const style = { strokeColor, strokeWidth: 2, strokeStyle: mark.dashed ? "dashed" : "solid" };
    const fontSize = FONT[mark.size ?? "medium"] ?? FONT.medium;
    const record = (box: Box, attach = false) => {
      boxes.set(id, box);
      if (attach) own.set(id, id);
      if (mark.key) {
        boxes.set(mark.key, box);
        if (attach) own.set(mark.key, id);
      }
      ids.push({ ...(mark.key ? { key: mark.key } : {}), kind: mark.kind, id });
    };
    const place = (size: { width: number; height: number }) => {
      if (mark.near !== undefined) return beside(boxOf(mark.near), size, mark.side ?? "right", mark.gap ?? 90);
      if (mark.x !== undefined && mark.y !== undefined) return { x: mark.x, y: mark.y };
      // Below everything: never on top of someone's drawing by accident.
      const all = [...boxes.values()];
      if (!all.length) return { x: 0, y: 0 };
      return { x: board?.x ?? 0, y: Math.max(...all.map((box) => box.y + box.height)) + 60 };
    };

    if (mark.kind === "text") {
      if (!mark.text?.trim()) throw new Error("A text mark needs text.");
      const size = textSize(mark.text, fontSize);
      const at = place(size);
      skeletons.push({ id, type: "text", ...at, text: mark.text, fontSize, strokeColor });
      record({ ...at, ...size });
    } else if (mark.kind === "box" || mark.kind === "ellipse" || mark.kind === "diamond") {
      const text = mark.text ? textSize(mark.text, fontSize) : { width: 0, height: 0 };
      const room = mark.kind === "box" ? 1 : 1.5;
      const size = {
        width: mark.width ?? Math.max(120, text.width * room + 40),
        height: mark.height ?? Math.max(60, text.height * room + 30),
      };
      const at = place(size);
      skeletons.push({
        id, type: mark.kind === "box" ? "rectangle" : mark.kind, ...at, ...size, ...style,
        ...(mark.text ? { label: { text: mark.text, fontSize, strokeColor } } : {}),
      });
      record({ ...at, ...size }, true);
    } else if (mark.kind === "circle") {
      const targets = mark.around ?? (mark.near ? [mark.near] : []);
      if (!targets.length) throw new Error("A circle mark needs `around`: the ids to circle.");
      const all = targets.map(boxOf);
      const x = Math.min(...all.map((b) => b.x)), y = Math.min(...all.map((b) => b.y));
      const w = Math.max(...all.map((b) => b.x + b.width)) - x, h = Math.max(...all.map((b) => b.y + b.height)) - y;
      const size = { width: w * 1.2 + 40, height: h * 1.2 + 40 };
      const at = { x: x + w / 2 - size.width / 2, y: y + h / 2 - size.height / 2 };
      skeletons.push({ id, type: "ellipse", ...at, ...size, ...style, strokeWidth: 4 });
      record({ ...at, ...size });
    } else if (mark.kind === "cross") {
      const c = mark.near ? center(boxOf(mark.near)) : { x: mark.x ?? NaN, y: mark.y ?? NaN };
      if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) throw new Error("A cross needs `near` (what to cross out), or x and y.");
      const s = 28;
      const at = { x: c.x - s / 2, y: c.y - s / 2 };
      // One stroke that doubles back, so a cross is one element.
      skeletons.push({ id, type: "line", ...at, points: [[0, 0], [s, s], [s / 2, s / 2], [s, 0], [0, s]], strokeColor, strokeWidth: 4, roundness: null });
      record({ ...at, width: s, height: s });
    } else if (mark.points?.length) {
      if (mark.points.length < 2 || mark.points.length > 40 || !mark.points.every((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])))
        throw new Error("`points` takes 2 to 40 [x, y] pairs.");
      const [x, y] = mark.points[0]!;
      const points = mark.points.map((p) => [p[0] - x, p[1] - y]);
      skeletons.push({ id, type: mark.kind, x, y, points, ...style, roundness: points.length > 2 ? { type: 2 } : null });
      record(boundsOf([{ x, y, points } as unknown as El]) as Box);
    } else {
      if (mark.from === undefined || mark.to === undefined) throw new Error(`A ${mark.kind} needs from and to, or points.`);
      const end = (ref: string | [number, number]) =>
        typeof ref === "string" ? { box: boxOf(ref) } : { box: { x: Number(ref[0]), y: Number(ref[1]), width: 0, height: 0 }, point: true };
      const a = end(mark.from), b = end(mark.to);
      const start = a.point ? center(a.box) : edge(a.box, center(b.box));
      const stop = b.point ? center(b.box) : edge(b.box, center(a.box));
      if (![start.x, start.y, stop.x, stop.y].every(Number.isFinite)) throw new Error("from and to take an id, a key, or [x, y].");
      const bind = (ref: string | [number, number]) => (mark.kind === "arrow" && typeof ref === "string" ? own.get(ref) : undefined);
      const startId = bind(mark.from), endId = bind(mark.to);
      skeletons.push({
        id, type: mark.kind, x: start.x, y: start.y, points: [[0, 0], [stop.x - start.x, stop.y - start.y]], ...style,
        ...(startId ? { startId } : {}), ...(endId ? { endId } : {}),
        ...(mark.text ? { label: { text: mark.text, fontSize: FONT.small, strokeColor } } : {}),
      });
      record({ x: Math.min(start.x, stop.x), y: Math.min(start.y, stop.y), width: Math.abs(stop.x - start.x), height: Math.abs(stop.y - start.y) });
    }
  }
  return { skeletons, ids };
}
