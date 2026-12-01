import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
await build({
  entryPoints: ["src/main.mjs"], bundle: true, format: "cjs", platform: "browser",
  target: "es2022", outfile: "main.js", external: ["obsidian", "electron", "node:*", "@napi-rs/canvas", "canvas"],
  minify: true, legalComments: "eof",
  plugins: [{
    name: "offline-pdf-worker",
    setup(b) {
      b.onResolve({filter: /^studybook-worker$/}, () => ({
        path: require.resolve("pdfjs-dist/legacy/build/pdf.worker.min.mjs"), namespace: "studybook-worker"
      }));
      b.onLoad({filter: /.*/, namespace: "studybook-worker"}, async args => ({
        contents: await readFile(args.path, "utf8"), loader: "text"
      }));
    }
  }]
});
