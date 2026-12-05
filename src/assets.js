const waiting = new Map();

globalThis.easyOCRAsset = (name, part, text) => {
  const receiver = waiting.get(name);
  if (!receiver || receiver.part !== part || receiver.received) return;
  receiver.onData(text);
  receiver.received = true;
};

export async function assetBytes(name, progress = () => {}) {
  const entry = OFFLINE_ASSETS[name];
  if (!entry || waiting.has(name)) throw new Error("تعذّر تجهيز مكوّن من الحزمة.");
  const bytes = new Uint8Array(entry.size);
  try {
    for (let part = 0; part < entry.count; part++) {
      const offset = entry.chunkSize * part;
      const view = bytes.subarray(offset, Math.min(offset + entry.chunkSize, entry.size));
      await new Promise((resolve, reject) => {
        const script = document.createElement("script");
        const receiver = {
          part, received: false,
          onData(text) {
            if (view.setFromBase64) {
              if (view.setFromBase64(text).written !== view.length) throw new Error("Incomplete asset");
            } else {
              const data = atob(text);
              if (data.length !== view.length) throw new Error("Incomplete asset");
              for (let index = 0; index < data.length; index++) view[index] = data.charCodeAt(index);
            }
          },
        };
        waiting.set(name, receiver);
        const finish = () => {
          script.remove();
          if (receiver.received) resolve();
          else reject(new Error("تعذّر قراءة ملفات الأداة. فكّ ضغط الحزمة كاملة ثم افتح Open.html."));
        };
        script.onload = finish;
        script.onerror = finish;
        script.src = new URL(`assets/${name}.${part}.js`, document.baseURI).href;
        document.head.append(script);
      });
      progress((part + 1) / entry.count);
    }
    return bytes;
  } finally {
    waiting.delete(name);
  }
}

export async function assetUrl(name, mime) {
  return URL.createObjectURL(new Blob([await assetBytes(name)], { type: mime }));
}
