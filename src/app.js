"use strict";

import { AlignmentType, Document, Packer, PageBreak, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } from "docx";
import { convertFile, reviewImage } from "./document.js";
import { cleanText, isRtl } from "./text-layout.js";

const byId = (id) => document.getElementById(id);
const form = byId("conversion-form");
const input = byId("files");
const browse = byId("browse");
const dropZone = byId("drop-zone");
const queue = byId("queue");
const mode = byId("mode");
const convertButton = byId("convert");
const resultPanel = byId("result");
const preview = byId("preview");
const announcement = byId("announcement");
const files = [];
const megabyte = 1024 * 1024;
const number = new Intl.NumberFormat("ar", { maximumFractionDigits: 1 });
const hints = {
  auto: "يستخدم EasyOCR للصور والصفحات الممسوحة عند الحاجة.",
  text: "يقرأ طبقة النص المضمّنة في الملف.",
  ocr: "يقرأ كل صفحة بصريًا. اختره إذا كان النص المضمّن غير سليم.",
};
let busy = false;
let selectedResult = null;
let reviewUrl;
let activeReview = 0;

function make(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function message(text = "") {
  const target = byId("form-message");
  target.textContent = text;
  target.hidden = !text;
}

function setStatus(item, state, text, progress = null) {
  item.state = state;
  item.row.dataset.state = state;
  item.status.textContent = text;
  item.progress.hidden = state !== "running";
  if (progress === null) item.progress.removeAttribute("value");
  else item.progress.value = progress;
}

function makeRow(item) {
  const row = make("li", "file-item");
  const badge = make("span", "file-marker", item.extension.toUpperCase());
  badge.dir = "ltr";
  const details = make("div");
  const name = make("bdi", "file-name", item.file.name);
  const status = make("div", "file-status");
  details.append(name, status);
  const actions = make("div", "file-tools");
  const open = make("button", "button button-outline", "معاينة");
  open.type = "button";
  open.hidden = true;
  open.setAttribute("aria-label", `معاينة ${item.file.name}`);
  open.addEventListener("click", () => showResult(item, true));
  const remove = make("button", "remove", "×");
  remove.type = "button";
  remove.setAttribute("aria-label", `إزالة ${item.file.name}`);
  remove.addEventListener("click", () => {
    files.splice(files.indexOf(item), 1);
    row.remove();
    queue.hidden = files.length === 0;
    if (selectedResult === item) {
      selectedResult = null;
      resultPanel.hidden = true;
      preview.value = "";
      clearReview();
      const remaining = files.find((file) => file.result);
      if (remaining) showResult(remaining);
    }
    browse.focus();
  });
  actions.append(open, remove);
  const progress = make("progress", "file-progress");
  progress.max = 1;
  progress.setAttribute("aria-label", `تقدّم تحويل ${item.file.name}`);
  row.append(badge, details, actions, progress);
  Object.assign(item, { row, status, progress, open, remove });
  const size = item.file.size >= megabyte
    ? `${number.format(item.file.size / megabyte)} ميغابايت`
    : `${number.format(Math.max(1, item.file.size / 1024))} كيلوبايت`;
  setStatus(item, "ready", size);
  return row;
}

function addFiles(selection) {
  if (busy) return;
  const errors = new Set();
  for (const file of selection) {
    const extension = file.name.split(".").pop().toLowerCase();
    if (!["pdf", "png", "jpeg", "jpg", "webp", "tiff", "tif", "bmp"].includes(extension)) {
      errors.add("اختر ملفات PDF أو صورًا من الصيغ المدعومة.");
      continue;
    }
    if (!file.size) {
      errors.add("اختر ملفًا يحتوي على بيانات.");
      continue;
    }
    if (files.some((item) => item.file.name === file.name && item.file.size === file.size
        && item.file.lastModified === file.lastModified)) continue;
    if (files.length >= 8) {
      errors.add("يمكن إضافة ثمانية ملفات في القائمة. أزل بعض الملفات لإضافة غيرها.");
      break;
    }
    const item = { file, extension };
    files.push(item);
    queue.append(makeRow(item));
  }
  queue.hidden = files.length === 0;
  message([...errors].join(" "));
}

browse.addEventListener("click", () => input.click());
input.addEventListener("change", () => {
  addFiles(input.files);
  input.value = "";
});
let dragDepth = 0;
dropZone.addEventListener("dragenter", (event) => {
  event.preventDefault();
  if (!busy && ++dragDepth === 1) dropZone.classList.add("active");
});
dropZone.addEventListener("dragover", (event) => {
  event.preventDefault();
  event.dataTransfer.dropEffect = busy ? "none" : "copy";
});
dropZone.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) dropZone.classList.remove("active");
});
dropZone.addEventListener("drop", (event) => {
  event.preventDefault();
  dragDepth = 0;
  dropZone.classList.remove("active");
  addFiles(event.dataTransfer.files);
});
for (const type of ["dragover", "drop"]) {
  document.addEventListener(type, (event) => {
    if (Array.from(event.dataTransfer?.types || []).includes("Files")) event.preventDefault();
  });
}

mode.addEventListener("change", () => {
  byId("mode-hint").textContent = hints[mode.value];
  byId("language").disabled = mode.value === "text";
  byId("thorough").disabled = mode.value === "text";
});

function optionsFor(item) {
  return {
    mode: mode.value,
    language: byId("language").value,
    thorough: byId("thorough").checked,
    pageBreaks: byId("page-breaks").checked,
    pageRange: item.extension === "pdf" ? byId("page-range").value : "",
  };
}

function clearReview() {
  activeReview++;
  if (reviewUrl) URL.revokeObjectURL(reviewUrl);
  reviewUrl = undefined;
  byId("review-full").hidden = true;
  byId("review-full").removeAttribute("href");
  byId("review-image").hidden = true;
  byId("review-image").removeAttribute("src");
}

async function showOriginal() {
  if (!selectedResult || !byId("source-review").open) return;
  clearReview();
  const token = activeReview;
  const item = selectedResult;
  const state = byId("review-state");
  state.textContent = "جارٍ إعداد صورة الصفحة…";
  try {
    const blob = await reviewImage(item.file, item.extension, Number(byId("review-page").value));
    if (token !== activeReview) return;
    reviewUrl = URL.createObjectURL(blob);
    byId("review-full").href = reviewUrl;
    byId("review-full").hidden = false;
    byId("review-image").src = reviewUrl;
    byId("review-image").hidden = false;
    state.textContent = "";
  } catch (error) {
    if (token === activeReview) state.textContent = error.message;
  }
}

byId("review-page").addEventListener("change", showOriginal);
byId("source-review").addEventListener("toggle", () => {
  if (byId("source-review").open) showOriginal();
  else clearReview();
});

function showResult(item, moveFocus = false) {
  const result = item.result;
  if (!result) return;
  selectedResult = item;
  resultPanel.hidden = false;
  byId("result-meta").replaceChildren(
    make("bdi", "", item.file.name),
    ` · الصفحات ${number.format(result.pages.length)} · صفحات EasyOCR ${number.format(result.ocr)}`,
  );
  byId("copy").textContent = "نسخ المعاينة";
  const warnings = byId("warnings");
  warnings.replaceChildren(...result.warnings.map((warning) => make("li", "", warning)));
  warnings.hidden = !result.warnings.length;
  preview.value = result.text;
  preview.scrollTop = 0;
  preview.setSelectionRange(0, 0);
  byId("review-page").replaceChildren(...result.pages.map(({ number: page }) =>
    new Option(`الصفحة ${number.format(page)}`, page)));
  showOriginal();
  if (moveFocus) byId("download").focus();
}

preview.addEventListener("input", () => {
  if (!selectedResult) return;
  const result = selectedResult.result;
  const before = result.text;
  const after = preview.value;
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = 0;
  while (end < before.length - start && end < after.length - start
         && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  const delta = after.length - before.length;
  result.offsets = result.offsets.map((offset) => {
    if (offset <= start) return offset;
    return offset >= before.length - end ? offset + delta : after.length - end;
  });
  result.text = after;
});

function paragraphsFor(text) {
  return text.split("\n").map((line) => {
    const rtl = isRtl(line);
    return new Paragraph({
      bidirectional: rtl,
      alignment: rtl ? undefined : AlignmentType.LEFT,
      spacing: { after: 60 },
      children: [new TextRun({ text: cleanText(line), font: "Arial", size: 22, rightToLeft: rtl })],
    });
  });
}

function wordBlocks(text, tables) {
  const blocks = [];
  let cursor = 0;
  for (const table of tables) {
    const index = text.indexOf(table.text, cursor);
    if (index === -1) continue;
    const preceding = text.slice(cursor, index).replace(/\n$/u, "");
    if (preceding) blocks.push(...paragraphsFor(preceding));
    blocks.push(new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      visuallyRightToLeft: table.rtl,
      rows: table.rows.map((row) => new TableRow({
        children: row.map((value) => new TableCell({ children: paragraphsFor(value) })),
      })),
    }));
    cursor = index + table.text.length;
    if (text[cursor] === "\n") cursor++;
  }
  if (cursor < text.length || !blocks.length) blocks.push(...paragraphsFor(text.slice(cursor)));
  return blocks;
}

byId("download").addEventListener("click", async () => {
  if (!selectedResult) return;
  const item = selectedResult;
  const button = byId("download");
  button.disabled = true;
  try {
    const { text, offsets, pageBreaks, pages } = item.result;
    const divisions = pageBreaks ? [0, ...offsets, text.length] : [0, text.length];
    const children = [];
    for (let index = 1; index < divisions.length; index++) {
      if (index > 1) children.push(new Paragraph({ children: [new PageBreak()] }));
      const segment = text.slice(divisions[index - 1], divisions[index]).replace(/\n$/u, "");
      const tables = pageBreaks ? pages[index - 1].tables : pages.flatMap((page) => page.tables);
      children.push(...wordBlocks(segment, tables));
    }
    const doc = new Document({ sections: [{ children }] });
    const blob = await Packer.toBlob(doc);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = item.file.name.replace(/\.[^.]+$/u, "") + ".docx";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  } catch (error) {
    message(error.message || "تعذّر إنشاء ملف Word.");
  } finally {
    button.disabled = false;
  }
});

byId("copy").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  try {
    await navigator.clipboard.writeText(preview.value);
    button.textContent = "تم النسخ";
  } catch {
    preview.focus();
    preview.select();
    button.textContent = "تم تحديد المعاينة للنسخ";
  }
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (busy) return;
  const pending = files.filter((item) => item.state !== "done");
  if (!pending.length) {
    message(files.length ? "اكتمل تحويل الملفات في القائمة. أضف ملفًا جديدًا للمتابعة." : "اختر ملفًا لبدء التحويل.");
    if (!files.length) browse.focus();
    return;
  }
  message();
  busy = true;
  browse.disabled = convertButton.disabled = byId("settings").disabled = true;
  for (const item of files) item.remove.disabled = true;
  convertButton.querySelector("span").textContent = "جارٍ التحويل…";
  let completed = 0;
  try {
    for (const item of pending) {
      try {
        setStatus(item, "running", "قراءة الملف من جهازك…");
        const options = optionsFor(item);
        const pages = await convertFile(item.file, item.extension, options, (phase, processed, total, page, portion) => {
          const label = { text: "استخراج النص", loading: "تجهيز نموذج EasyOCR", ocr: "التعرّف الضوئي" }[phase];
          setStatus(item, "running", `${label} · الصفحة ${number.format(page)}`, (processed + portion) / total);
        });
        const text = pages.map((page) => page.text).join("\n");
        if (!text.trim()) throw new Error(pages.flatMap((page) => page.warnings).join(" ") || "لم يُعثر على نص.");
        const offsets = [];
        let cursor = 0;
        for (const page of pages.slice(0, -1)) {
          cursor += page.text.length + 1;
          offsets.push(cursor);
        }
        item.result = {
          pages, text, offsets, pageBreaks: options.pageBreaks, ocr: pages.filter((page) => page.ocr).length,
          warnings: pages.flatMap((page) => page.warnings),
        };
        completed++;
        setStatus(item, "done", `تم التحويل · عدد الصفحات ${number.format(pages.length)}`);
        item.open.hidden = false;
        if (!selectedResult) showResult(item);
      } catch (error) {
        console.error("Conversion", error);
        setStatus(item, "error", error.message);
      }
    }
  } finally {
    busy = false;
    browse.disabled = convertButton.disabled = byId("settings").disabled = false;
    for (const item of files) item.remove.disabled = false;
    convertButton.querySelector("span").textContent = "تحويل إلى Word";
    announcement.textContent = `انتهت العملية. عدد الملفات المحوّلة ${number.format(completed)} من ${number.format(pending.length)}.`;
  }
});
