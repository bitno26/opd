import { isRtl, nativeText } from "./text-layout.js";

const tolerance = 2;

export function axisLines(path, matrix, viewport) {
  if (!path) return [];
  const lines = [];
  let previous;
  const point = (x, y) => viewport.convertToViewportPoint(
    matrix[0] * x + matrix[2] * y + matrix[4], matrix[1] * x + matrix[3] * y + matrix[5],
  );
  const append = (next) => {
    if (previous) {
      const [x, y] = previous;
      const dx = next[0] - x;
      const dy = next[1] - y;
      if (Math.abs(dy) < .6 && Math.abs(dx) >= 8) {
        lines.push({ horizontal: true, position: y, lo: Math.min(x, next[0]), hi: Math.max(x, next[0]) });
      } else if (Math.abs(dx) < .6 && Math.abs(dy) >= 8) {
        lines.push({ horizontal: false, position: x, lo: Math.min(y, next[1]), hi: Math.max(y, next[1]) });
      }
    }
    previous = next;
  };
  for (let offset = 0; offset < path.length;) {
    const opcode = path[offset++];
    if (opcode === 0) previous = point(path[offset++], path[offset++]);
    else if (opcode === 1) append(point(path[offset++], path[offset++]));
    else return lines;
  }
  return lines;
}

function contiguousSegments(lines) {
  const grouped = [];
  for (const line of lines.sort((a, b) => a.position - b.position)) {
    const last = grouped.at(-1);
    if (last && Math.abs(line.position - last[0].position) <= tolerance) last.push(line);
    else grouped.push([line]);
  }
  return grouped.flatMap((group) => {
    const position = group[0].position;
    const spans = [];
    for (const line of group.sort((a, b) => a.lo - b.lo)) {
      const last = spans.at(-1);
      if (last && line.lo <= last.hi + tolerance) last.hi = Math.max(last.hi, line.hi);
      else spans.push({ ...line, position });
    }
    return spans;
  });
}

function crosses(horizontal, vertical) {
  return vertical.position >= horizontal.lo - tolerance && vertical.position <= horizontal.hi + tolerance
    && horizontal.position >= vertical.lo - tolerance && horizontal.position <= vertical.hi + tolerance;
}

function within(glyph, [left, top, right, bottom]) {
  const x = (glyph.box[0] + glyph.box[2]) / 2;
  const y = (glyph.box[1] + glyph.box[3]) / 2;
  return x >= left && x < right && y >= top && y < bottom;
}

export function nativeTables(glyphs, lines) {
  const horizontal = contiguousSegments(lines.filter((line) => line.horizontal));
  const vertical = contiguousSegments(lines.filter((line) => !line.horizontal));
  const seen = new Set();
  const tables = [];
  for (const line of horizontal) {
    if (seen.has(line)) continue;
    const component = [line];
    seen.add(line);
    for (const segment of component) {
      for (const candidate of segment.horizontal ? vertical : horizontal) {
        if (seen.has(candidate)) continue;
        if (segment.horizontal ? crosses(segment, candidate) : crosses(candidate, segment)) {
          component.push(candidate);
          seen.add(candidate);
        }
      }
    }
    const rows = component.filter((segment) => segment.horizontal).sort((a, b) => a.position - b.position);
    const cols = component.filter((segment) => !segment.horizontal).sort((a, b) => a.position - b.position);
    if (rows.length < 3 || cols.length < 3) continue;
    // Accept fully ruled rectangular grids. Other paths remain ordinary text.
    if (!rows.every((row) => cols.every((col) => crosses(row, col)))) continue;
    const box = [cols[0].position, rows[0].position, cols.at(-1).position, rows.at(-1).position];
    const members = glyphs.filter((glyph) => within(glyph, box));
    const values = rows.slice(0, -1).map((row, y) => cols.slice(0, -1).map((col, x) => {
      const cell = [col.position, row.position, cols[x + 1].position, rows[y + 1].position];
      return nativeText(members.filter((glyph) => within(glyph, cell))).map((block) => block.text).join("\n");
    }));
    if (values.flat().filter(Boolean).length < 3) continue;
    const rtl = isRtl(values.flat().join(" "));
    if (rtl) for (const row of values) row.reverse();
    const text = values.map((row) => row.filter(Boolean).join(" ")).join("\n");
    tables.push({ box, text, rows: values, rtl, members });
  }
  return tables;
}
