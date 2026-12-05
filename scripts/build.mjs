import { open, mkdir, readFile, writeFile, copyFile, readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const [modelPath, outputPath] = process.argv.slice(2);
if (!modelPath || !outputPath) throw new Error("Usage: node scripts/build.mjs MODEL_DIRECTORY OUTPUT_DIRECTORY");
const models = resolve(modelPath);
const destination = resolve(outputPath);
const assets = join(destination, "assets");
const vendor = join(root, "node_modules");
const source = (name) => join(root, "src", name);
await mkdir(assets, { recursive: true });

const chunkSize = 3 * 1024 * 1024;
const manifest = {};

async function pack(name, sourceFile) {
  const file = await open(sourceFile);
  try {
    const { size } = await file.stat();
    const count = Math.ceil(size / chunkSize);
    manifest[name] = { size, count, chunkSize };
    if (!count) throw new Error("Empty asset: " + sourceFile);
    const buffer = Buffer.allocUnsafe(chunkSize);
    for (let part = 0; part < count; part++) {
      const offset = part * chunkSize;
      const length = Math.min(chunkSize, size - offset);
      const { bytesRead } = await file.read(buffer, 0, length, offset);
      if (bytesRead !== length) throw new Error("Could not read " + sourceFile);
      const encoded = buffer.subarray(0, length).toString("base64");
      await writeFile(join(assets, `${name}.${part}.js`),
        `globalThis.easyOCRAsset(${JSON.stringify(name)},${part},"${encoded}");\n`, "ascii");
    }
  } finally {
    await file.close();
  }
}

const buildOptions = { bundle: true, minify: true, platform: "browser", target: "es2022", logLevel: "warning" };
const intermediates = join(dirname(destination), ".intermediate");
await mkdir(intermediates, { recursive: true });
const engine = join(intermediates, "ocr-worker.mjs");
await build({ ...buildOptions, entryPoints: [source("ocr-worker.js")], outfile: engine, format: "iife",
  alias: { "onnxruntime-web/wasm": join(vendor, "onnxruntime-web/dist/ort.wasm.bundle.min.mjs") },
  define: { "import.meta.url": "undefined" } });

// Keep the original PDF glyphs and ActualText spans for reconstruction of Arabic,
// punctuation, and explicit spaces. The PDF.js rendering path is unchanged.
const pdfWorker = join(intermediates, "pdf-worker.mjs");
let pdfCode = await readFile(join(vendor, "pdfjs-dist/legacy/build/pdf.worker.mjs"), "utf8");
const anchors = [
  ["let scaledDim = glyphWidth * scale;", `let scaledDim = glyphWidth * scale;
        if (includeMarkedContent) {
          const trm = getCurrentTextTransform();
          textContent.items.push({
            type: "originalGlyph", unicode: glyph.unicode, transform: trm.slice(),
            width: Math.abs(glyphWidth * textState.fontMatrix[0] * Math.hypot(trm[0], trm[1]))
          });
        }`],
  ["type: \"beginMarkedContentProps\",\n                id: Number.isInteger(mcid)", `type: "beginMarkedContentProps",
                actualText: args[1] instanceof Dict && typeof args[1].get("ActualText") === "string"
                  ? stringToPDFString(args[1].get("ActualText")) : null,
                id: Number.isInteger(mcid)`],
];
for (const [needle, patch] of anchors) {
  if (pdfCode.split(needle).length !== 2) throw new Error("PDF.js native-text hook needs a review: " + needle);
  pdfCode = pdfCode.replace(needle, patch);
}
await writeFile(pdfWorker, pdfCode);

const files = {
  "ocr-worker": engine,
  "ort-wasm": join(vendor, "onnxruntime-web/dist/ort-wasm-simd-threaded.wasm"),
  "pdf-worker": pdfWorker,
  "craft": join(models, "craft.onnx"),
  "ar-en": join(models, "ar-en.onnx"),
  "en": join(models, "en.onnx"),
  "fr-en": join(models, "fr-en.onnx"),
  "alphabet": join(models, "alphabet.json"),
};
for (const directory of ["standard_fonts", "cmaps", "wasm"]) {
  for (const filename of await readdir(join(vendor, "pdfjs-dist", directory))) {
    if (filename.startsWith("LICENSE")) continue;
    files[`pdf-${filename}`] = join(vendor, "pdfjs-dist", directory, filename);
  }
}
// The asset names and the chunking scheme are shared with the local loader.
await Promise.all(Object.entries(files).map(([name, file]) => pack(name, file)));
await build({
  ...buildOptions, entryPoints: [source("app.js")], outfile: join(assets, "app.js"), format: "iife",
  define: { OFFLINE_ASSETS: JSON.stringify(manifest) },
});
await copyFile(source("template.html"), join(destination, "Open.html"));
await copyFile(source("style.css"), join(assets, "style.css"));
await copyFile(join(root, "START-HERE.txt"), join(destination, "START-HERE.txt"));
const licenses = join(destination, "licenses");
await mkdir(licenses, { recursive: true });
for (const [name, path] of Object.entries({
  "EasyOCR.txt": join(root, "licenses/EasyOCR.txt"),
  "pdfjs-dist.txt": join(vendor, "pdfjs-dist/LICENSE"),
  "onnxruntime-web.txt": join(root, "licenses/onnxruntime-web.txt"),
  "bidi-js.txt": join(vendor, "bidi-js/LICENSE.txt"),
  "UTIF.txt": join(vendor, "utif/LICENSE"),
  "pako.txt": join(vendor, "pako/LICENSE"),
  "docx.txt": join(vendor, "docx/LICENSE"),
})) {
  await copyFile(path, join(licenses, name));
}
for (const directory of ["standard_fonts", "cmaps", "wasm"]) {
  for (const filename of await readdir(join(vendor, "pdfjs-dist", directory))) {
    if (!filename.startsWith("LICENSE")) continue;
    await copyFile(join(vendor, "pdfjs-dist", directory, filename), join(licenses, `${directory}-${filename}.txt`));
  }
}
console.log(destination);
