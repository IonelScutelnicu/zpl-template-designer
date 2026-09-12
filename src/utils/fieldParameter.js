// ^FP (Field Parameter) — one field's print direction and inter-character gap.
//
// Layout, measured against Labelary (see docs/adr.md):
//   H  x_i = origin + i*(advance + gap)   gap sits BETWEEN characters
//   V  glyphs stay upright, stacked one VERTICAL CELL apart, except a SPACE, which
//      steps only its own advance; the gap is IGNORED
//   R  x_i = origin - i*advance - (i+1)*gap   gap sits BEFORE every character,
//      including the first, so the run also starts one gap left of the origin
//
// The direction applies in the field's own rotated frame — H and R run along the
// reading axis, V along the glyph-down axis — and ^FO anchors the resulting run's
// top-left, not its first character. ^FP is field-scoped, resets at ^FS, and has no
// effect on barcodes. The cell pitch is resolveVerticalCellHeight(), NOT
// snappedHeight (which for a bitmap font is only the cap ink) and not
// resolveFontCellHeight() either — fonts P-V stack tighter than they pivot.

/** Zebra documents the gap as 0 to 9999 dots. */
export const FP_MAX_CHAR_GAP = 9999;

/** Print directions, in the order the properties panel lists them. */
export const PRINT_DIRECTIONS = [
  ['H', 'Horizontal (left to right)'],
  ['V', 'Vertical (top to bottom)'],
  ['R', 'Reverse (right to left)'],
];

/** Any unrecognised letter reads as H, which is what the printer does. */
export function normalizePrintDirection(value) {
  const letter = String(value ?? '').trim().toUpperCase();
  return letter === 'V' || letter === 'R' ? letter : 'H';
}

export function clampCharGap(value) {
  const gap = parseInt(value);
  return Number.isFinite(gap) ? Math.max(0, Math.min(FP_MAX_CHAR_GAP, gap)) : 0;
}

/**
 * Whether the printer drops the gap for this field. Vertical stacks glyphs a font cell
 * apart and spends no gap — except in a ^TB block, which ignores the ^FP direction
 * outright: measured on Labelary, ^FPH,20 / ^FPV,20 / ^FPR,20 on a ^TB are
 * pixel-identical to each other and all three draw the gap.
 */
export function isCharGapIgnored(element) {
  return normalizePrintDirection(element?.printDirection) === 'V' && element?.type !== 'TEXTBLOCK';
}

/**
 * The gap that actually moves glyphs. The canvas has to agree with the preview — the
 * stored value still round-trips.
 */
export function effectiveCharGap(element) {
  return isCharGapIgnored(element) ? 0 : clampCharGap(element?.charGap);
}

/** Whether this field prints anything other than plain left-to-right. */
export function hasFieldParameter(element) {
  return normalizePrintDirection(element?.printDirection) !== 'H' || clampCharGap(element?.charGap) > 0;
}

/**
 * The ^FP fragment for an element, or '' when the field is plain horizontal with no
 * gap — so every template written before ^FP existed still emits byte-for-byte.
 */
export function fieldParameterCommand(element) {
  if (!hasFieldParameter(element)) return '';
  return `^FP${normalizePrintDirection(element.printDirection)},${clampCharGap(element.charGap)}`;
}

/**
 * Leading edges of each character along the field's reading axis, in whatever unit
 * the advances are given in. Horizontal is the ordinary pen walk; reverse walks
 * backwards and, per measurement, spends one gap BEFORE every character — so even a
 * single-character field starts one gap left of the origin.
 *
 *   H  offset_i = sum(advances[0..i-1]) + i*gap
 *   R  offset_i = cell - sum(advances[0..i]) - (i+1)*gap
 *
 * Reverse anchors the run's RIGHT edge one nominal character cell right of the origin
 * and then hangs each character's own advance off it, walking left. Measured on
 * Labelary with Font 0: `^FPR^FDS^FS` and `^FPR^FDt^FS` at ^A0N,60,40 both end their
 * cell at origin+30 even though 'S' advances 21 and 't' 11, and a reversed run is
 * pixel-identical to the reversed STRING printed horizontally, just translated. So the
 * spacing between two glyphs is the advance of the one on the LEFT, not the one on the
 * right. For a monospace font every advance equals the cell and this collapses back to
 * a plain backwards walk, which is why fonts A-H never showed it.
 *
 * Vertical does not use this axis at all; it stacks along the perpendicular one, so
 * its offsets are all zero and `max` is simply the widest character.
 *
 * @param {number[]} advances Natural advance of each character
 * @param {'H'|'V'|'R'} direction
 * @param {number} gap
 * @param {number} [cellWidth=0] Nominal cell width for the reverse anchor, in the same
 *        unit as `advances`. 0 falls back to the first advance, which is exact for a
 *        monospace font and the only sensible guess without font metrics.
 * @returns {{offsets: number[], min: number, max: number}} `min`/`max` bound the run
 *          relative to the field origin, and are 0/0 for empty text.
 */
export function layoutCharOffsets(advances, direction, gap = 0, cellWidth = 0) {
  const offsets = [];
  let min = 0;
  let max = 0;
  let walked = 0;
  const resolved = normalizePrintDirection(direction);
  const reverse = resolved === 'R';
  const cell = cellWidth || advances[0] || 0;

  for (let i = 0; i < advances.length; i += 1) {
    // Vertical does not move along this axis at all: every character starts at the
    // origin and the stack grows along the perpendicular one.
    const offset = resolved === 'V'
      ? 0
      : reverse
        ? cell - walked - advances[i] - (i + 1) * gap
        : walked + i * gap;
    offsets.push(offset);
    min = Math.min(min, offset);
    max = Math.max(max, offset + advances[i]);
    walked += advances[i];
  }
  return { offsets, min, max };
}

/**
 * Prefix offsets of a ^FPV stack along the glyph-down axis, plus the stack's total
 * extent. Every glyph steps one vertical cell — measured on Labelary, '.', '-', ','
 * and "'" all step a full cell despite their ink — but a SPACE steps only its own
 * advance: ^AAN,18 steps 18 per glyph and 12 per space, ^A0N,40 steps 40 and 12,
 * ^AVN,80 steps 67 and 20, and two spaces step exactly twice one.
 *
 * `advances` must already be in the same unit as `vCell`. The glyph-down axis is not
 * squeezed by the font's scaleX the way the reading axis is, so callers pass
 * advance * scaleX here — unlike the offsets from layoutCharOffsets.
 *
 * @param {string[]} chars Result from segmentForDirection
 * @param {number[]} advances Natural advance of each character, scaled to vCell's unit
 * @param {number} vCell resolveVerticalCellHeight, in the same unit
 * @returns {{offsets: number[], extent: number}} `extent` is 0 for empty text
 */
export function layoutVerticalOffsets(chars, advances, vCell) {
  const offsets = [];
  let walked = 0;
  for (let i = 0; i < chars.length; i += 1) {
    offsets.push(walked);
    walked += chars[i].trim() === '' ? advances[i] : vCell;
  }
  return { offsets, extent: walked };
}

/**
 * Where a run's leading edge sits relative to the field origin, per ^A rotation, in
 * label axes. Only ^FPR produces a negative `min`, and only two rotations keep it
 * negative on screen: N maps the reading axis to label +x and R to label +y, so the
 * run walks back from the origin. I and B anchor the far reading end instead — the
 * renderer pivots on the run's `max` — so their box starts exactly at the origin and
 * grows positive. Treating them like R/B width-height swaps puts the box on the
 * opposite side of the origin from the ink.
 *
 * @param {{min: number}} layout Result from layoutCharOffsets, or null
 * @param {'N'|'R'|'I'|'B'} orientation
 * @returns {{dx: number, dy: number}} offset from the field origin to the box corner
 */
export function runLeadOffset(layout, orientation) {
  const min = layout ? layout.min : 0;
  if (!min) return { dx: 0, dy: 0 };
  if (orientation === 'R') return { dx: 0, dy: min };
  if (orientation === 'I' || orientation === 'B') return { dx: 0, dy: 0 };
  return { dx: min, dy: 0 };
}

let graphemeSegmenter;

/**
 * Split field data into the units ^FP places, which is NOT the same rule in every
 * direction. Measured on Labelary with "e" + U+0301 + "X" (three code points, two
 * clusters):
 *
 *   H  the gap falls between CODE POINTS — the run gets two gaps, not one
 *   V  two cells, not three: the accent stacks with its base letter
 *   R  two positions, and the second sits a full "é" advance away
 *
 * which is exactly what Zebra documents — "for vertical and reverse printing
 * directions, combining semantic clusters are used to place characters". Intl.Segmenter
 * is available in every browser this editor targets; the code-point split is a
 * fallback, not a supported path.
 */
export function segmentForDirection(text, direction) {
  const source = String(text ?? '');
  if (normalizePrintDirection(direction) === 'H') return Array.from(source);
  if (typeof Intl === 'undefined' || typeof Intl.Segmenter !== 'function') return Array.from(source);
  if (!graphemeSegmenter) graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  return Array.from(graphemeSegmenter.segment(source), part => part.segment);
}
