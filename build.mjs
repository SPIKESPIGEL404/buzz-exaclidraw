// Buzz loads one plugin.js of at most 8 MiB: no other files, CSS or imports.
import { build } from "esbuild";
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const LIMIT = 8 * 1024 * 1024;
await mkdir("dist", { recursive: true });
const { metafile } = await build({
  metafile: true,
  entryPoints: ["src/index.ts"],
  outfile: "dist/plugin.js",
  bundle: true,
  format: "esm",
  minify: true,
  target: "es2022",
  jsx: "automatic",
  conditions: ["production"],
  define: { "process.env.NODE_ENV": '"production"' },
  loader: { ".woff2": "binary" },
  logLevel: "warning",
  plugins: [{
    name: "trim",
    setup(b) {
      // Mermaid import is 3 MB this board doesn't offer.
      b.onResolve({ filter: /^@excalidraw\/mermaid-to-excalidraw$/ }, () => ({ path: "mermaid", namespace: "off" }));
      b.onLoad({ filter: /.*/, namespace: "off" }, () => ({ contents: "export const parseMermaidToExcalidraw = () => Promise.reject(new Error('Not available'));" }));
      b.onLoad({ filter: /\/locales\/[^/]+\.js$/ }, ({ path }) =>
        /\/(en|zh-CN)-[^/]+\.js$/.test(path) ? undefined : { contents: "export default {};" });
      // Fonts come from render.ts, never from a server: no request leaves Buzz.
      b.onLoad({ filter: /@excalidraw\/excalidraw\/dist\/prod\/[^/]+\.js$/ }, async ({ path }) => ({
        contents: (await readFile(path, "utf8")).replace(/"\.\/fonts\/[^"]+\.woff2"/g, '"local:"'),
      }));
      // The package's exports leave its font files out.
      b.onResolve({ filter: /^@excalidraw\/excalidraw\/dist\/.*\.woff2$/ }, ({ path }) => ({ path: resolve("node_modules", path) }));
      b.onLoad({ filter: /\.css$/ }, async ({ path }) => ({
        contents: (await readFile(path, "utf8")).replace(/@font-face\s*\{[^}]*\}/g, ""),
        loader: "text",
      }));
    },
  }],
});
await copyFile("manifest.json", "dist/manifest.json");
await copyFile("README.md", "dist/README.md").catch(() => {});

// The license of every package whose code is in plugin.js.
const packages = new Map();
for (const [path, { bytesInOutput }] of Object.values(metafile.outputs).flatMap((out) => Object.entries(out.inputs))) {
  const folder = path.match(/^.*node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0];
  if (folder && bytesInOutput) packages.set(folder.slice(folder.lastIndexOf("node_modules/") + 13), folder);
}
const notices = [];
for (const [name, folder] of [...packages].sort(([a], [b]) => a.localeCompare(b))) {
  const { version, license, homepage } = JSON.parse(await readFile(`${folder}/package.json`, "utf8"));
  const file = (await readdir(folder)).find((entry) => /^(licen[cs]e|copying)/i.test(entry));
  const text = name === "@excalidraw/excalidraw"
    ? await readFile("licenses/excalidraw.txt", "utf8")
    : file ? await readFile(`${folder}/${file}`, "utf8") : `License: ${license ?? "see the package"}${homepage ? `\n${homepage}` : ""}`;
  notices.push(`## ${name} ${version ?? ""}\n\n${text.trim()}`);
}
notices.push(`## Excalifont\n\n${(await readFile("licenses/excalifont.txt", "utf8")).trim()}`);
await writeFile("THIRD_PARTY_NOTICES.txt", `dist/plugin.js contains the following software.\n\n${notices.join("\n\n\n")}\n`);

const { size } = await stat("dist/plugin.js");
console.log(`dist/plugin.js ${(size / 1e6).toFixed(2)} MB of ${(LIMIT / 1e6).toFixed(2)} MB`);
if (size > LIMIT * 0.95) throw new Error("Too close to Buzz's plugin size limit.");
