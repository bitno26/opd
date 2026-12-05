import bidiFactory from "bidi-js";

const bidi = bidiFactory();
const space = /\s/u;
const invalidXml = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/gu;

export function cleanText(text) {
  return text.replace(invalidXml, "");
}

export function isRtl(text) {
  let balance = 0;
  for (const char of text) {
    const name = bidi.getBidiCharTypeName(char);
    if (name === "R" || name === "AL") balance++;
    else if (name === "L") balance--;
  }
  return balance > 0;
}

function inverseVisual(text, direction) {
  const chars = text.split("");
  for (const [start, end] of bidi.getReorderSegments(text, bidi.getEmbeddingLevels(text, direction))) {
    for (let left = start, right = end; left < right; left++, right--) {
      [chars[left], chars[right]] = [chars[right], chars[left]];
    }
  }
  return chars.join("");
}

export function bounds(items) {
  const box = [...items[0].box];
  for (const { box: [x0, y0, x1, y1] } of items) {
    box[0] = Math.min(box[0], x0);
    box[1] = Math.min(box[1], y0);
    box[2] = Math.max(box[2], x1);
    box[3] = Math.max(box[3], y1);
  }
  return box;
}

export function area([x0, y0, x1, y1]) {
  return Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
}

export function intersect(a, b) {
  return Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]))
    * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
}

function groupLines(items) {
  const groups = [];
  for (const item of [...items].sort((a, b) =>
    (a.box[1] + a.box[3]) - (b.box[1] + b.box[3]) || a.box[0] - b.box[0])) {
    const last = groups.at(-1);
    if (last) {
      const ref = last[0].box;
      const overlap = Math.min(ref[3], item.box[3]) - Math.max(ref[1], item.box[1]);
      if (overlap > .51 * Math.min(ref[3] - ref[1], item.box[3] - item.box[1])) {
        last.push(item);
        continue;
      }
    }
    groups.push([item]);
  }
  return groups;
}

function fragments(items, merge) {
  const result = [];
  for (const line of groupLines(items)) {
    let chunk = [];
    let end = -Infinity;
    for (const item of line.sort((a, b) => a.box[0] - b.box[0])) {
      if (chunk.length && item.box[0] - end > Math.max(14, (item.box[3] - item.box[1]) * 2.1)) {
        result.push(merge(chunk));
        chunk = [];
        end = -Infinity;
      }
      chunk.push(item);
      end = Math.max(end, item.box[2]);
    }
    if (chunk.length) result.push(merge(chunk));
  }
  return result.filter(({ text }) => text);
}

function visualText(items, rtl) {
  let text = "";
  let edge = -Infinity;
  for (const glyph of [...items].sort((a, b) => a.box[0] - b.box[0])) {
    if (text && !space.test(text.at(-1)) && !space.test(glyph.text[0])
        && glyph.box[0] - edge > Math.max(1.3, glyph.size * .19)
        && !/^\p{M}/u.test(glyph.text)) text += " ";
    text += glyph.text.length > 1 && isRtl(glyph.text) ? inverseVisual(glyph.text, "rtl") : glyph.text;
    edge = Math.max(edge, glyph.box[2]);
  }
  return inverseVisual(text, rtl ? "rtl" : "ltr");
}

function nativeLine(items) {
  const rtl = isRtl(items.map(({ text }) => text).join(""));
  const tagged = [...items].sort((a, b) => a.order - b.order);
  const groups = [];
  for (const glyph of tagged) {
    const last = groups.at(-1);
    if (last && last[0].tag === glyph.tag) last.push(glyph);
    else groups.push([glyph]);
  }
  const reliableTags = rtl && groups.length > 1 && groups.every(([glyph], index) =>
    Number.isInteger(glyph.tag) && (index === 0 || glyph.tag > groups[index - 1][0].tag));
  let text = "";
  if (reliableTags) {
    let previousBox = null;
    for (const group of groups) {
      const box = bounds(group);
      const value = visualText(group, isRtl(group.map(({ text }) => text).join("")));
      if (previousBox && text && value && !space.test(text.at(-1)) && !space.test(value[0])
          && Math.max(previousBox[0] - box[2], box[0] - previousBox[2]) > Math.max(1.3, group[0].size * .19)) {
        text += " ";
      }
      text += value;
      previousBox = box;
    }
  } else {
    text = visualText(items, rtl);
  }
  const visible = items.filter((item) => item.text.trim());
  return { text: cleanText(text.trim()), box: bounds(visible.length ? visible : items) };
}

export function nativeGlyphs(content, viewport) {
  const scopes = [];
  let actual = null;
  const glyphs = [];
  let missing = 0;
  for (const event of content.items) {
    if (event.type === "beginMarkedContentProps" || event.type === "beginMarkedContent") {
      const tag = event.id?.match(/_mc(\d+)$/);
      const state = { tag: tag ? Number(tag[1]) : scopes.at(-1)?.tag, text: event.actualText, items: [] };
      scopes.push(state);
      if (!actual && typeof state.text === "string") actual = state;
    } else if (event.type === "endMarkedContent") {
      const scope = scopes.pop();
      if (!scope || scope !== actual) continue;
      actual = null;
      if (scope.items.length && scope.text) {
        glyphs.push({ ...scope.items[0], text: scope.text, box: bounds(scope.items) });
      }
    } else if (event.type === "originalGlyph" && event.unicode) {
      const text = cleanText(event.unicode);
      if (!text) continue;
      if (!actual && (/^\(cid:\d+\)$/u.test(text) || text === "\ufffd")) {
        missing++;
        continue;
      }
      const matrix = event.transform;
      const size = Math.max(1, Math.hypot(matrix[2], matrix[3]));
      const [x, baseline] = viewport.convertToViewportPoint(matrix[4], matrix[5]);
      const glyph = {
        text, size, box: [x, baseline - size * .8, x + event.width, baseline + size * .2],
        tag: scopes.at(-1)?.tag, order: glyphs.length,
      };
      if (actual) actual.items.push(glyph);
      else glyphs.push(glyph);
    }
  }
  // PDF generators sometimes paint a glyph twice to simulate bold.
  const seen = new Set();
  return {
    glyphs: glyphs.filter(({ box, text }) => {
      const key = JSON.stringify([text, ...box.map((value) => Math.round(value * 3))]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }),
    missing,
  };
}

export function nativeText(glyphs) {
  return fragments(glyphs, nativeLine);
}

export function ocrText(items) {
  return fragments(items, (line) => {
    const rtl = isRtl(line.map(({ text }) => text).join(" "));
    const ordered = [...line].sort((a, b) => rtl ? b.box[2] - a.box[2] : a.box[0] - b.box[0]);
    if (rtl) {
      for (let start = 0; start < ordered.length;) {
        let end = start;
        while (end < ordered.length && !isRtl(ordered[end].text)) end++;
        if (end > start) ordered.splice(start, end - start, ...ordered.slice(start, end).reverse());
        start = Math.max(start + 1, end);
      }
    }
    return { text: cleanText(ordered.map(({ text }) => text).join(" ")), box: bounds(line) };
  });
}

export function readingOrder(blocks, width) {
  const rtl = isRtl(blocks.map(({ text }) => text).join(" "));
  const rowOrder = (items) => [...items].sort((a, b) =>
    Math.round(a.box[1] / 4) - Math.round(b.box[1] / 4) || (rtl ? b.box[2] - a.box[2] : a.box[0] - b.box[0]));
  let best;
  for (const fraction of [.5, .45, .55, .4, .6]) {
    const split = width * fraction;
    const left = blocks.filter(({ box }) => box[2] < split - 3);
    const right = blocks.filter(({ box }) => box[0] > split + 3);
    const middle = blocks.filter(({ box }) => box[2] >= split - 3 && box[0] <= split + 3);
    if (Math.min(left.length, right.length) < 3 || middle.length > blocks.length / 4) continue;
    const overlap = Math.min(...[left, right].map((column) => Math.max(...column.map(({ box }) => box[3]))))
      - Math.max(...[left, right].map((column) => Math.min(...column.map(({ box }) => box[1]))));
    const score = Math.min(left.length, right.length) - middle.length;
    if (overlap > 20 && (!best || score > best.score)) best = { left, right, middle, score };
  }
  if (!best) return rowOrder(blocks);
  let columns = (rtl ? [best.right, best.left] : [best.left, best.right]).map(rowOrder);
  const result = [];
  for (const block of rowOrder(best.middle)) {
    for (const column of columns) result.push(...column.filter((line) => line.box[1] < block.box[1]));
    columns = columns.map((column) => column.filter((line) => line.box[1] >= block.box[1]));
    result.push(block);
  }
  return result.concat(...columns);
}
