import { copyFile, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { build } from "esbuild";

const distribution = "node_modules/pdfjs-dist";
const css = await build({
  entryPoints: [`${distribution}/web/pdf_viewer.css`],
  bundle: true,
  minify: true,
  loader: { ".svg": "dataurl", ".gif": "dataurl" },
  write: false,
});
const styles = css.outputFiles[0].text.replaceAll(
  ":root",
  ".wiblio-pdf-dialog",
);

async function supportFiles(directory, types) {
  const files = (await readdir(`${distribution}/${directory}`))
    .filter((name) => types.test(name))
    .sort();
  return Object.fromEntries(
    await Promise.all(
      files.map(async (name) => [
        name,
        (await readFile(`${distribution}/${directory}/${name}`)).toString(
          "base64",
        ),
      ]),
    ),
  );
}
const support = {
  cMapUrl: await supportFiles("cmaps", /\.bcmap$/),
  standardFontDataUrl: await supportFiles("standard_fonts", /\.(pfb|ttf)$/),
};

await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
      import "pdfjs-dist/legacy/build/pdf.mjs";
      export const { getDocument, GlobalWorkerOptions, AnnotationMode } = globalThis.pdfjsLib;
      export { EventBus, FindState, LinkTarget, PDFFindController, PDFLinkService, PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";
      export const viewerStyles = new CSSStyleSheet();
      viewerStyles.replaceSync(${JSON.stringify(styles)});
      const files = ${JSON.stringify(support)};
      export class BinaryDataFactory {
        async fetch({ kind, filename }) {
          if (!Object.hasOwn(files, kind) || !Object.hasOwn(files[kind], filename)) {
            throw new Error("Unavailable PDF font or character map");
          }
          return Uint8Array.from(atob(files[kind][filename]), (char) => char.charCodeAt(0));
        }
      }
    `,
  },
  bundle: true,
  minify: true,
  target: "es2022",
  globalName: "WiblioPdfJs",
  outfile: "public/javascripts/pdf-reader.js",
  legalComments: "inline",
});

// Bundle both software image decoders into the worker so it needs no
// separate decoder requests and can run with the normal Discourse CSP.
const workerDir = resolve(distribution, "legacy/build");
const worker = await readFile(join(workerDir, "pdf.worker.mjs"), "utf8");
const dynamicDecoder =
  /import\(\s*\/\*webpackIgnore: true\*\/\s*\/\*@vite-ignore\*\/\s*`\$\{WasmImage\.#wasmUrl\}\$\{this\._noWasmFilename\}`\)/g;
if ([...worker.matchAll(dynamicDecoder)].length !== 1) {
  throw new Error(
    "Check PDF.js worker decoder imports before upgrading PDF.js",
  );
}
const bundledWorker = worker.replace(
  dynamicDecoder,
  `(
  this._noWasmFilename === "jbig2_nowasm_fallback.js"
    ? import("../../wasm/jbig2_nowasm_fallback.js")
    : import("../../wasm/openjpeg_nowasm_fallback.js")
)`,
);
await build({
  stdin: {
    contents: bundledWorker,
    resolveDir: workerDir,
    sourcefile: "pdf.worker.mjs",
  },
  bundle: true,
  minify: true,
  format: "esm",
  target: "es2022",
  outfile: "public/javascripts/pdf-worker.js",
  legalComments: "inline",
});

await copyFile(`${distribution}/LICENSE`, "vendor/PDFJS-LICENSE.txt");
const notices = await Promise.all(
  [
    "cmaps/LICENSE",
    "standard_fonts/LICENSE_FOXIT",
    "standard_fonts/LICENSE_LIBERATION",
    "wasm/LICENSE_JBIG2",
    "wasm/LICENSE_PDFJS_JBIG2",
    "wasm/LICENSE_OPENJPEG",
    "wasm/LICENSE_PDFJS_OPENJPEG",
  ].map(
    async (path) =>
      `${path}\n\n${await readFile(`${distribution}/${path}`, "utf8")}`,
  ),
);
await writeFile("vendor/PDFJS-THIRD-PARTY-NOTICES.txt", notices.join("\n\n"));
