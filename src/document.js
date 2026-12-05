import { getDocument, GlobalWorkerOptions, OPS, Util } from "pdfjs-dist/legacy/build/pdf.mjs";
import UTIF from "utif";
import { assetBytes, assetUrl } from "./assets.js";
import { recognizeCanvas } from "./engine.js";
import { area, intersect, nativeGlyphs, nativeText, ocrText, readingOrder } from "./text-layout.js";
import { axisLines, nativeTables } from "./tables.js";

const imageTypes = new Map([
  ["png", "image/png"], ["jpg", "image/jpeg"], ["jpeg", "image/jpeg"],
  ["webp", "image/webp"], ["bmp", "image/bmp"],
]);
let pdfWorker;
const pdfResourceCache = new Map();

class PdfResources {
  async fetch({ filename }) {
    if (!pdfResourceCache.has(filename)) {
      pdfResourceCache.set(filename, assetBytes(`pdf-${filename}`).catch((error) => {
        pdfResourceCache.delete(filename);
        throw error;
      }));
    }
    return (await pdfResourceCache.get(filename)).slice();
  }
}

function whiteCanvas(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(width));
  canvas.height = Math.max(1, Math.ceil(height));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  return canvas;
}

function resizeCanvas(source, maximum) {
  const ratio = Math.min(1, maximum / Math.max(source.width, source.height));
  const target = whiteCanvas(source.width * ratio, source.height * ratio);
  target.getContext("2d").drawImage(source, 0, 0, target.width, target.height);
  return target;
}

async function openPdf(file) {
  pdfWorker ??= assetUrl("pdf-worker", "text/javascript").catch((error) => {
    pdfWorker = undefined;
    throw error;
  });
  GlobalWorkerOptions.workerSrc = await pdfWorker;
  const task = getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    useWorkerFetch: false,
    disableWorkerRendering: true,
    BinaryDataFactory: PdfResources,
    isEvalSupported: false,
    enableXfa: false,
  });
  task.onPassword = () => task.destroy();
  try {
    return { pdf: await task.promise, close: () => task.destroy() };
  } catch (error) {
    await task.destroy().catch(() => {});
    if (error?.name === "PasswordException" || /password|destroyed/i.test(String(error?.message))) {
      throw new Error("الملف محمي. استخدم نسخة PDF يمكن فتحها مباشرة.");
    }
    throw new Error("تعذّر قراءة ملف PDF. تأكّد من سلامة الملف.");
  }
}

function parsePages(value, count) {
  if (!value.trim()) return Array.from({ length: count }, (_, index) => index + 1);
  const latin = value.replace(/[٠-٩]/g, (number) => String(number.charCodeAt(0) - 1632))
    .replace(/[۰-۹]/g, (number) => String(number.charCodeAt(0) - 1776));
  const selected = new Set();
  for (const part of latin.split(/[,،]/u)) {
    const match = part.trim().match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/u);
    if (!match) throw new Error("نطاق الصفحات غير صالح. استخدم مثلًا 1-3, 5.");
    const start = Number(match[1]);
    const end = Number(match[2] || match[1]);
    if (start < 1 || end > count || start > end) throw new Error(`اختر صفحات بين 1 و${count}.`);
    for (let page = start; page <= end; page++) selected.add(page);
  }
  return [...selected].sort((a, b) => a - b);
}

async function renderPage(page, maximum, dpi = 230) {
  const view = page.getViewport({ scale: 1 });
  const scale = Math.min(dpi / 72, maximum / Math.max(view.width, view.height));
  const viewport = page.getViewport({ scale });
  const canvas = whiteCanvas(viewport.width, viewport.height);
  await page.render({ canvas, viewport, background: "#ffffff" }).promise;
  return canvas;
}

function scanPageGraphics(operatorList, viewport) {
  const regions = [];
  const lines = [];
  const stack = [];
  let matrix = [1, 0, 0, 1, 0, 0];
  for (let index = 0; index < operatorList.fnArray.length; index++) {
    const operation = operatorList.fnArray[index];
    const args = operatorList.argsArray[index];
    if (operation === OPS.save || operation === OPS.paintFormXObjectBegin) {
      stack.push(matrix);
      if (operation === OPS.paintFormXObjectBegin && args?.[0]) matrix = Util.transform(matrix, args[0]);
    } else if (operation === OPS.restore || operation === OPS.paintFormXObjectEnd) {
      matrix = stack.pop() || [1, 0, 0, 1, 0, 0];
    } else if (operation === OPS.transform) {
      matrix = Util.transform(matrix, args);
    } else if (operation === OPS.constructPath) {
      for (const path of args?.[1] || []) lines.push(...axisLines(path, matrix, viewport));
    } else if (operation === OPS.paintImageXObject || operation === OPS.paintInlineImageXObject) {
      const points = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) =>
        viewport.convertToViewportPoint(matrix[0] * x + matrix[2] * y + matrix[4],
                                        matrix[1] * x + matrix[3] * y + matrix[5]));
      const x = points.map((point) => point[0]);
      const y = points.map((point) => point[1]);
      const box = [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)];
      if (area(box) > viewport.width * viewport.height * .17) regions.push(box);
    }
  }
  return { regions, lines };
}

function matchesBox(box, other, ratio) {
  return intersect(box, other) / Math.max(1, Math.min(area(box), area(other))) >= ratio;
}

function warnAboutDate(text, page) {
  const date = /[٠-٩۰-۹\d]{1,4}\s*[/.-]\s*[٠-٩۰-۹\d]{1,2}\s*[/.-]\s*[٠-٩۰-۹\d]{1,4}/u;
  return text.split("\n").some((line) => /(?:^|\s)التار[يى][جحخ]\s*[:：]?/u.test(line) || date.test(line))
    ? `الصفحة ${page} — راجع حقل التاريخ في صورة الأصل.` : "";
}

function makePage(number, text, ocr, warning, tables = []) {
  const warnings = [];
  if (warning) warnings.push(`الصفحة ${number} — ${warning}`);
  else if (!text.trim()) warnings.push(`الصفحة ${number} — لم يُعثر على نص.`);
  const dateWarning = ocr && warnAboutDate(text, number);
  if (dateWarning) warnings.push(dateWarning);
  return { number, text, ocr, warnings, tables };
}

async function readPdfPage(page, number, options, report) {
  const viewport = page.getViewport({ scale: 1 });
  let native = [];
  let glyphs = [];
  let warning = "";
  let regions = [];
  let tables = [];
  if (options.mode !== "ocr") {
    const content = await page.getTextContent({ includeMarkedContent: true, disableNormalization: true });
    const input = nativeGlyphs(content, viewport);
    glyphs = input.glyphs;
    native = nativeText(glyphs);
    if (input.missing) warning = "تحتوي طبقة النص على محارف لا يمكن قراءتها من ترميز PDF.";
    if (native.length) {
      const operations = await page.getOperatorList();
      const graphics = scanPageGraphics(operations, viewport);
      tables = nativeTables(glyphs, graphics.lines);
      if (tables.length) {
        const inTable = new Set(tables.flatMap((table) => table.members));
        native = nativeText(glyphs.filter((glyph) => !inTable.has(glyph))).concat(tables);
      }
      if (options.mode === "auto") {
        regions = graphics.regions.filter((region) =>
          glyphs.filter((glyph) => matchesBox(glyph.box, region, .6) && glyph.text.trim()).length < 45);
      }
    }
  }

  let optical = false;
  const needsOCR = options.mode === "ocr" || (options.mode === "auto" && (!native.length || regions.length));
  if (needsOCR) {
    report("ocr", 0);
    const canvas = await renderPage(page, 2500, options.thorough ? 300 : 230);
    let items = [];
    if (native.length) {
      const sx = canvas.width / viewport.width;
      const sy = canvas.height / viewport.height;
      for (const [x0, y0, x1, y1] of regions) {
        const left = Math.max(0, Math.floor(x0 * sx));
        const top = Math.max(0, Math.floor(y0 * sy));
        const right = Math.min(canvas.width, Math.ceil(x1 * sx));
        const bottom = Math.min(canvas.height, Math.ceil(y1 * sy));
        if (right <= left || bottom <= top) continue;
        const crop = whiteCanvas(right - left, bottom - top);
        crop.getContext("2d").drawImage(canvas, left, top, crop.width, crop.height, 0, 0, crop.width, crop.height);
        const result = await recognizeCanvas(crop, options, false, report);
        for (const item of result.items) {
          const box = item.box.map((position, axis) => axis % 2 ? (position + top) / sy : (position + left) / sx);
          if (!native.some((line) => matchesBox(box, line.box, .5))
              && !items.some((match) => matchesBox(box, match.box, .82))) {
            items.push({ ...item, box });
          }
        }
      }
      native.push(...ocrText(items));
      optical = items.length > 0;
    } else {
      ({ items } = await recognizeCanvas(canvas, options, true, report));
      native = ocrText(items);
      optical = true;
      if (items.length) warning = "";
    }
    if (optical && items.length && items.reduce((sum, item) => sum + item.confidence, 0) / items.length < .60) {
      warning = "ثقة التعرّف منخفضة. راجع النص مقابل صورة الأصل.";
    }
  }
  const text = readingOrder(native, viewport.width).map((item) => item.text).join("\n");
  return makePage(number, text, optical, warning, tables);
}

async function openImages(file, extension) {
  if (extension === "tiff" || extension === "tif") {
    const data = await file.arrayBuffer();
    const frames = UTIF.decode(data).filter((frame) => frame.t256 && frame.t257);
    if (!frames.length) throw new Error("تعذّر العثور على صفحات TIFF قابلة للقراءة.");
    return {
      length: frames.length,
      async load(index, maximum) {
        const frame = frames[index];
        UTIF.decodeImage(data, frame);
        const rgba = UTIF.toRGBA8(frame);
        const source = whiteCanvas(frame.width, frame.height);
        source.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer), frame.width, frame.height), 0, 0);
        const result = resizeCanvas(source, maximum);
        delete frame.data;
        return result;
      },
      close() {},
    };
  }
  const format = imageTypes.get(extension);
  let bitmap;
  try {
    bitmap = await createImageBitmap(format ? new Blob([file], { type: format }) : file);
  } catch {
    throw new Error("تعذّر فتح الصورة. تأكّد من سلامتها وصيغتها.");
  }
  return {
    length: 1,
    async load(_index, maximum) {
      const ratio = Math.min(1, maximum / Math.max(bitmap.width, bitmap.height));
      const canvas = whiteCanvas(bitmap.width * ratio, bitmap.height * ratio);
      canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      return canvas;
    },
    close: () => bitmap.close(),
  };
}

async function convertImages(file, extension, options, progress) {
  if (options.mode === "text") throw new Error("تتطلب الصور وضع EasyOCR أو الوضع التلقائي.");
  const images = await openImages(file, extension);
  try {
    const pages = [];
    for (let index = 0; index < images.length; index++) {
      const number = index + 1;
      const canvas = await images.load(index, 2500);
      const report = (phase, portion) => progress(phase, index, images.length, number, portion);
      report("ocr", 0);
      const result = await recognizeCanvas(canvas, options, true, report);
      const text = readingOrder(ocrText(result.items), result.width).map((item) => item.text).join("\n");
      const weak = result.items.length && result.items.reduce((sum, item) => sum + item.confidence, 0)
        / result.items.length < .60;
      pages.push(makePage(number, text, true, weak ? "ثقة التعرّف منخفضة. راجع النص مقابل صورة الأصل." : ""));
    }
    return pages;
  } finally {
    images.close();
  }
}

export async function convertFile(file, extension, options, progress) {
  if (extension !== "pdf") return convertImages(file, extension, options, progress);
  const { pdf, close } = await openPdf(file);
  try {
    const selected = parsePages(options.pageRange, pdf.numPages);
    const pages = [];
    for (let index = 0; index < selected.length; index++) {
      const number = selected[index];
      const report = (phase, portion) => progress(phase, index, selected.length, number, portion);
      report("text", 0);
      const page = await pdf.getPage(number);
      try {
        pages.push(await readPdfPage(page, number, options, report));
      } finally {
        page.cleanup();
      }
    }
    return pages;
  } finally {
    await close();
  }
}

export async function reviewImage(file, extension, number) {
  let canvas;
  if (extension === "pdf") {
    const { pdf, close } = await openPdf(file);
    try {
      canvas = await renderPage(await pdf.getPage(number), 1450, 160);
    } finally {
      await close();
    }
  } else {
    const images = await openImages(file, extension);
    try {
      canvas = await images.load(number - 1, 1450);
    } finally {
      images.close();
    }
  }
  return new Promise((resolve, reject) => canvas.toBlob((blob) =>
    blob ? resolve(blob) : reject(new Error("تعذّر عرض صورة الأصل.")), "image/png"));
}
