import { assetBytes, assetUrl } from "./assets.js";

let worker;
let loadedLanguage;
let requestId = 0;
let preparing;
const requests = new Map();

function ask(action, details, transfers = [], onProgress) {
  return new Promise((resolve, reject) => {
    const id = ++requestId;
    requests.set(id, { resolve, reject, onProgress });
    worker.postMessage({ id, action, ...details }, transfers);
  });
}

function startWorker(url) {
  const active = new Worker(url);
  active.onmessage = ({ data }) => {
    const request = requests.get(data.id);
    if (!request) return;
    if ("progress" in data) {
      request.onProgress?.(data.progress);
      return;
    }
    requests.delete(data.id);
    if (data.error) request.reject(new Error(data.error));
    else request.resolve(data.result);
  };
  active.onerror = (error) => {
    console.error("EasyOCR worker", error.message, error.filename, error.lineno);
    for (const request of requests.values()) request.reject(new Error(error.message || "توقّف محرّك EasyOCR."));
    requests.clear();
    active.terminate();
    worker = null;
    loadedLanguage = null;
    preparing = null;
  };
  return active;
}

async function setup(progress) {
  const [workerUrl, wasm, config] = await Promise.all([
    assetUrl("ocr-worker", "text/javascript"),
    assetBytes("ort-wasm"),
    assetBytes("alphabet"),
  ]);
  const model = await assetBytes("craft", (value) => progress(value * .65));
  worker = startWorker(workerUrl);
  try {
    await ask("prepare", {
      wasm, model,
      alphabet: JSON.parse(new TextDecoder().decode(config)),
    }, [wasm.buffer, model.buffer]);
  } catch (error) {
    worker?.terminate();
    worker = null;
    throw error;
  } finally {
    URL.revokeObjectURL(workerUrl);
  }
}

async function prepare(language, progress) {
  preparing ??= setup(progress).catch((error) => {
    preparing = null;
    throw error;
  });
  await preparing;
  if (loadedLanguage !== language) {
    const model = await assetBytes(language, (value) => progress(.65 + value * .35));
    await ask("language", { model, language }, [model.buffer]);
    loadedLanguage = language;
  }
}

export async function recognizeCanvas(canvas, options, allowRotation, progress) {
  await prepare(options.language, (value) => progress("loading", value));
  const { width, height } = canvas;
  const { data: pixels } = canvas.getContext("2d").getImageData(0, 0, width, height);
  return ask("read", { pixels, width, height, thorough: options.thorough, allowRotation },
             [pixels.buffer], (value) => progress("ocr", value));
}
