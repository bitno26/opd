import * as ort from "onnxruntime-web/wasm";
import bidiFactory from "bidi-js";

const bidi = bidiFactory();
let detector;
let recognizer;
let language;
let alphabet;

const session = (model) => ort.InferenceSession.create(model, { executionProviders: ["wasm"] });

function detectBoxes(scores, height, width, scale) {
  const length = height * width;
  const active = new Uint8Array(length);
  const queue = new Int32Array(length);
  for (let index = 0; index < length; index++) {
    active[index] = (scores[index * 2] >= .4 || scores[index * 2 + 1] >= .4) ? 1 : 0;
  }
  const boxes = [];
  const factor = 2 / scale;
  for (let seed = 0; seed < length; seed++) {
    if (!active[seed]) continue;
    active[seed] = 0;
    queue[0] = seed;
    let end = 1;
    let x0 = width;
    let y0 = height;
    let x1 = 0;
    let y1 = 0;
    let maximum = 0;
    let textPixels = 0;
    for (let offset = 0; offset < end; offset++) {
      const point = queue[offset];
      const x = point % width;
      const y = (point - x) / width;
      const score = scores[point * 2];
      if (score >= .4) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
        maximum = Math.max(maximum, score);
        textPixels++;
      }
      if (x > 0 && active[point - 1]) {
        active[point - 1] = 0;
        queue[end++] = point - 1;
      }
      if (x + 1 < width && active[point + 1]) {
        active[point + 1] = 0;
        queue[end++] = point + 1;
      }
      if (y > 0 && active[point - width]) {
        active[point - width] = 0;
        queue[end++] = point - width;
      }
      if (y + 1 < height && active[point + width]) {
        active[point + width] = 0;
        queue[end++] = point + width;
      }
    }
    if (end < 10 || maximum < .7 || textPixels < 3) continue;
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    const margin = Math.floor(Math.sqrt(end * Math.min(w, h) / (w * h))) + Math.max(1, h * .07);
    boxes.push([(x0 - margin) * factor, (y0 - margin) * factor,
                (x1 + 1 + margin) * factor, (y1 + 1 + margin) * factor]);
  }
  return boxes;
}

function groupBoxes(boxes, width, height) {
  const lines = [];
  for (const box of boxes.sort((a, b) => a[1] + a[3] - b[1] - b[3])) {
    const last = lines.at(-1);
    const center = (box[1] + box[3]) / 2;
    const h = box[3] - box[1];
    if (last && Math.abs(center - last.center) < Math.max(last.h, h) * .42
        && Math.min(last.h, h) * 1.9 >= Math.max(last.h, h)) {
      last.boxes.push(box);
    } else {
      lines.push({ center, h, boxes: [box] });
    }
  }
  const result = [];
  for (const line of lines) {
    let group;
    for (const box of line.boxes.sort((a, b) => a[0] - b[0])) {
      if (group && box[0] - group[2] <= line.h * .65) {
        group[2] = Math.max(group[2], box[2]);
        group[1] = Math.min(group[1], box[1]);
        group[3] = Math.max(group[3], box[3]);
      } else {
        group = box;
        result.push(group);
      }
    }
  }
  return result.map(([x0, y0, x1, y1]) =>
    [Math.max(0, Math.floor(x0)), Math.max(0, Math.floor(y0)),
     Math.min(width, Math.ceil(x1)), Math.min(height, Math.ceil(y1))])
    .filter((box) => box[2] - box[0] >= 8 && box[3] - box[1] >= 8);
}

async function detect(canvas) {
  const largest = Math.max(canvas.width, canvas.height);
  const scale = Math.min(1440 / largest, 1.55);
  const width = Math.max(1, Math.floor(canvas.width * scale));
  const height = Math.max(1, Math.floor(canvas.height * scale));
  const paddedW = Math.ceil(width / 32) * 32;
  const paddedH = Math.ceil(height / 32) * 32;
  const prepared = new OffscreenCanvas(paddedW, paddedH);
  const context = prepared.getContext("2d", { willReadFrequently: true });
  context.fillStyle = "#000";
  context.fillRect(0, 0, paddedW, paddedH);
  context.drawImage(canvas, 0, 0, width, height);
  const rgba = context.getImageData(0, 0, paddedW, paddedH).data;
  const plane = paddedW * paddedH;
  const input = new Float32Array(plane * 3);
  for (let index = 0; index < plane; index++) {
    const light = (.299 * rgba[index * 4] + .587 * rgba[index * 4 + 1] + .114 * rgba[index * 4 + 2]) / 255;
    input[index] = (light - .485) / .229;
    input[index + plane] = (light - .456) / .224;
    input[index + 2 * plane] = (light - .406) / .225;
  }
  const tensor = new ort.Tensor("float32", input, [1, 3, paddedH, paddedW]);
  try {
    const { scores } = await detector.run({ image: tensor });
    try {
      return groupBoxes(detectBoxes(scores.data, scores.dims[1], scores.dims[2], scale),
                        canvas.width, canvas.height);
    } finally {
      scores.dispose();
    }
  } finally {
    tensor.dispose();
  }
}

function logicalArabic(value) {
  // EasyOCR's Arabic recognizer returns display order before its bidi step.
  const chars = value.split("");
  for (const [start, end] of bidi.getReorderSegments(value, bidi.getEmbeddingLevels(value))) {
    for (let left = start, right = end; left < right; left++, right--) {
      [chars[left], chars[right]] = [chars[right], chars[left]];
    }
  }
  return chars.join("");
}

function decode(logits, steps, classes, metadata) {
  const { characters, allowed, rtlModel } = metadata;
  let text = "";
  let logProbability = 0;
  let probabilityCount = 0;
  let previous = -1;
  for (let step = 0; step < steps; step++) {
    const offset = step * classes;
    let maximum = -Infinity;
    let current = 0;
    for (const index of allowed) {
      if (logits[offset + index] > maximum) {
        maximum = logits[offset + index];
        current = index;
      }
    }
    if (current !== 0) {
      if (current !== previous) text += characters[current];
      let denominator = 0;
      for (const index of allowed) denominator += Math.exp(logits[offset + index] - maximum);
      logProbability -= Math.log(denominator);
      probabilityCount++;
    }
    previous = current;
  }
  return {
    text: (rtlModel ? logicalArabic(text) : text).trim(),
    confidence: probabilityCount ? Math.exp(logProbability * 2 / Math.sqrt(probabilityCount)) : 0,
  };
}

async function readBox(canvas, box, metadata, stretch = 1) {
  const [x0, y0, x1, y1] = box;
  const resizedWidth = Math.min(4096, Math.max(1, Math.ceil(64 * stretch * (x1 - x0) / (y1 - y0))));
  const width = Math.ceil(resizedWidth / 64) * 64;
  const crop = new OffscreenCanvas(resizedWidth, 64);
  const context = crop.getContext("2d", { willReadFrequently: true });
  context.imageSmoothingQuality = "high";
  context.drawImage(canvas, x0, y0, x1 - x0, y1 - y0, 0, 0, resizedWidth, 64);
  const pixels = context.getImageData(0, 0, resizedWidth, 64).data;
  const input = new Float32Array(width * 64);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = (y * resizedWidth + Math.min(x, resizedWidth - 1)) * 4;
      input[y * width + x] = (.299 * pixels[pixel] + .587 * pixels[pixel + 1] + .114 * pixels[pixel + 2]) / 127.5 - 1;
    }
  }
  const tensor = new ort.Tensor("float32", input, [1, 1, 64, width]);
  try {
    const { logits } = await recognizer.run({ image: tensor });
    try {
      return { ...decode(logits.data, logits.dims[1], logits.dims[2], metadata), box };
    } finally {
      logits.dispose();
    }
  } finally {
    tensor.dispose();
  }
}

function canvasFor(pixels, width, height, angle = 0) {
  const source = new OffscreenCanvas(width, height);
  const ctx = source.getContext("2d");
  ctx.putImageData(new ImageData(pixels, width, height), 0, 0);
  if (!angle) return source;
  const turned = angle !== 180;
  const canvas = new OffscreenCanvas(turned ? height : width, turned ? width : height);
  const context = canvas.getContext("2d");
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate(angle * Math.PI / 180);
  context.drawImage(source, -width / 2, -height / 2);
  return canvas;
}

function contrast(canvas) {
  const adjusted = new OffscreenCanvas(canvas.width, canvas.height);
  const context = adjusted.getContext("2d", { willReadFrequently: true });
  context.drawImage(canvas, 0, 0);
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  const counts = new Uint32Array(256);
  for (let index = 0; index < image.data.length; index += 4) counts[image.data[index]]++;
  let low = 0;
  let high = 255;
  const limit = image.data.length / 400;
  for (let count = 0; low < 254 && count < limit; low++) count += counts[low];
  for (let count = 0; high > low && count < limit; high--) count += counts[high];
  if (high - low < 20 || high - low > 235) return null;
  for (let index = 0; index < image.data.length; index += 4) {
    for (let channel = 0; channel < 3; channel++) {
      image.data[index + channel] = (image.data[index + channel] - low) * 255 / (high - low);
    }
  }
  context.putImageData(image, 0, 0);
  return adjusted;
}

function removeDuplicates(items) {
  const kept = [];
  for (const item of items.sort((a, b) => b.confidence - a.confidence)) {
    const [x0, y0, x1, y1] = item.box;
    const area = (x1 - x0) * (y1 - y0);
    const subsumed = kept.some(({ box: [a, b, c, d] }) =>
      Math.max(0, Math.min(c, x1) - Math.max(a, x0))
      * Math.max(0, Math.min(d, y1) - Math.max(b, y0)) >= area * .82);
    if (!subsumed) kept.push(item);
  }
  return kept;
}

function readingScore(result) {
  return result.items.reduce((score, item) => score +
    (item.text.match(/[\p{L}\p{N}]/gu)?.length || 0) * (item.confidence - .20), 0);
}

async function read(canvas, requestId) {
  const boxes = await detect(canvas);
  const items = [];
  for (let i = 0; i < boxes.length; i++) {
    const box = boxes[i];
    let item = await readBox(canvas, box, alphabet[language]);
    if (item.confidence < .78 && box[2] - box[0] > 2 * (box[3] - box[1])) {
      const margin = Math.max(2, Math.round((box[3] - box[1]) * .10));
      const expanded = [Math.max(0, box[0] - margin), Math.max(0, box[1] - margin),
        Math.min(canvas.width, box[2] + margin), Math.min(canvas.height, box[3] + margin)];
      const candidate = await readBox(canvas, expanded, alphabet[language], 1.12);
      if (candidate.confidence > item.confidence && candidate.text.length >= item.text.length * .70) {
        item = { ...candidate, box };
      }
    }
    if (item.text && item.confidence >= .12) items.push(item);
    if (i % 4 === 0) self.postMessage({ id: requestId, progress: (i + 1) / boxes.length });
  }
  return { items: removeDuplicates(items), width: canvas.width, height: canvas.height };
}

async function recognize({ pixels, width, height, thorough, allowRotation }, requestId) {
  const image = canvasFor(pixels, width, height);
  let result = await read(image, requestId);
  const mean = () => result.items.reduce((total, item) => total + item.confidence, 0)
    / Math.max(1, result.items.length);
  if (thorough && mean() < .73) {
    const enhanced = contrast(image);
    if (enhanced) {
      const candidate = await read(enhanced, requestId);
      if (readingScore(candidate) > readingScore(result)) result = candidate;
    }
  }
  if (thorough && allowRotation && mean() < .63) {
    for (const angle of [90, 270, 180]) {
      const candidate = await read(canvasFor(pixels, width, height, angle), requestId);
      if (readingScore(candidate) > readingScore(result)) result = candidate;
      if (result.items.length > 1 && mean() > .82) break;
    }
  }
  return result;
}

self.onmessage = async ({ data }) => {
  const { id, action } = data;
  try {
    let result;
    switch (action) {
      case "prepare":
        ort.env.wasm.numThreads = 1;
        ort.env.wasm.wasmBinary = data.wasm;
        alphabet = data.alphabet;
        detector = await session(data.model);
        break;
      case "language":
        if (recognizer) await recognizer.release();
        recognizer = null;
        recognizer = await session(data.model);
        language = data.language;
        break;
      case "read":
        result = await recognize(data, id);
        break;
      default:
        throw new Error("Unexpected OCR worker action");
    }
    self.postMessage({ id, result });
  } catch (error) {
    self.postMessage({ id, error: String(error?.message || error) });
  }
};
