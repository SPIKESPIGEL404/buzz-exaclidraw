// The parts that need Excalidraw: its element builder, its picture export and
// the fonts both measure with.
import { convertToExcalidrawElements, exportToBlob } from "@excalidraw/excalidraw";
import latin from "@excalidraw/excalidraw/dist/prod/fonts/Excalifont/Excalifont-Regular-a88b72a24fb54c9f94e3b5fdaa7481c9.woff2";
import latinExtended from "@excalidraw/excalidraw/dist/prod/fonts/Excalifont/Excalifont-Regular-be310b9bcd4f1a43f571c46df7809174.woff2";
import type { Skeleton } from "./marks.ts";
import { type Board, boundsOf, type El, stamp, withLabels } from "./scene.ts";

let fonts: Promise<unknown> | undefined;
/** Buzz's security policy blocks font URLs, so the hand-drawn font comes from
 * bytes. Its Chinese companion is 12 MB, past a plugin's size limit: Chinese,
 * Japanese and Korean use the system's font under that companion's name. */
export function loadFonts() {
  return (fonts ??= Promise.allSettled(
    [
      new FontFace("Excalifont", latin.buffer as ArrayBuffer, { unicodeRange: "U+20-7e,U+a0-ff,U+131,U+152-153,U+2bc,U+2c6,U+2da,U+2dc,U+2013-2014,U+2018-201e,U+2020,U+2022,U+2026,U+2030,U+2039-203a,U+20ac,U+2122,U+2212" }),
      new FontFace("Excalifont", latinExtended.buffer as ArrayBuffer, { unicodeRange: "U+100-130,U+132-137,U+139-149,U+14c-151,U+154-17e" }),
      new FontFace("Xiaolai", 'local("PingFang SC"), local("PingFangSC-Regular"), local("Hiragino Sans GB"), local("Microsoft YaHei"), local("Noto Sans CJK SC")', { unicodeRange: "U+2460-24ff,U+2e80-9fff,U+ac00-d7af,U+f900-faff,U+ff00-ffef" }),
    ].map(async (face) => {
      await face.load();
      document.fonts.add(face);
    }),
  ));
}

const randomInt = () => Math.floor(Math.random() * 2 ** 31);

/** Builds an agent's marks and adds them to the board. */
export function addMarks(board: Board, skeletons: readonly Skeleton[], author: string): Board {
  const made = convertToExcalidrawElements(
    skeletons.map(({ startId: _s, endId: _e, ...skeleton }) => skeleton) as never,
    { regenerateIds: false },
  ) as unknown as El[];
  let elements = [...board.elements, ...stamp(made, board.elements, author, "agent")];
  // Attach arrows to this agent's own shapes, so they follow when moved.
  for (const { id, startId, endId } of skeletons)
    for (const [side, target] of [["startBinding", startId], ["endBinding", endId]] as const) {
      if (typeof target !== "string") continue;
      const shape = elements.find((el) => el.id === target);
      if (shape?.customData?.author !== author) continue;
      elements = elements.map((el) => {
        if (el.id === id) return { ...el, [side]: { elementId: target, focus: 0, gap: 8 } };
        if (el.id !== target) return el;
        const bound = (el.boundElements as { id: string; type: string }[] | null) ?? [];
        if (bound.some((item) => item.id === id)) return el;
        return { ...el, boundElements: [...bound, { id, type: "arrow" }], version: el.version + 1, versionNonce: randomInt() };
      });
    }
  return { ...board, elements };
}
export { randomInt };

/** The board as a PNG, with `focus` framed in orange in the picture only. */
export async function picture(elements: readonly El[], focus: readonly string[] = []): Promise<{ data: string; type: string } | undefined> {
  if (!elements.length) return;
  await loadFonts();
  const box = focus.length ? boundsOf(withLabels(elements, new Set(focus))) : undefined;
  const frame = box
    ? (convertToExcalidrawElements([
        { type: "rectangle", x: box.x - 14, y: box.y - 14, width: box.width + 28, height: box.height + 28, strokeColor: "#e8590c", strokeStyle: "dotted", strokeWidth: 4, roughness: 0 },
      ] as never) as unknown as El[])
    : [];
  const blob = await exportToBlob({
    elements: [...elements, ...frame] as never,
    files: null,
    mimeType: "image/png",
    exportPadding: 24,
    appState: { exportBackground: true, viewBackgroundColor: "#ffffff", exportWithDarkMode: false },
    getDimensions: (width: number, height: number) => {
      const scale = Math.min(2, 1400 / Math.max(width, height));
      return { width: width * scale, height: height * scale, scale };
    },
  });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { data: btoa(binary), type: "image/png" };
}
