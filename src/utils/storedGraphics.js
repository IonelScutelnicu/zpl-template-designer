import { b64WithCrcToBytes, bitmapToImageData, bytesToAcsHex, hexToBytes, z64ToBytes } from './graphicField.js';
import { bytesToBase64 } from './customFonts.js';

// Graphic storage: the ~DG images a label holds, recalled by ^XG / ^IM.
// Shaped like customFonts — `path` is the identity (what the printer resolves),
// `source` is the payload, and an entry without one is a placeholder the user
// can attach an image to later.
export const GRAPHIC_PATH_RE = /^(?:[REBA]:)?[A-Z0-9_]{1,8}\.GRF$/;
export const MAX_GRAPHIC_BYTES = 4 * 1024 * 1024;
export const MAX_MAGNIFICATION = 10;

// ~DG commands are ~2x the bitmap size; keep at most a handful of encodings so
// removed or renamed graphics don't pin large strings for the whole session.
const encodedDownloads = new Map();
const ENCODED_DOWNLOADS_MAX = 8;
const sourceVersions = new WeakMap();
let nextSourceVersion = 1;

// Session-local identities keep large payloads out of render/cache keys. Check
// the fields too, since an embed host can replace data on an existing object.
export function graphicSourceSignature(source) {
  if (!source || typeof source !== 'object') return 'missing';
  let version = sourceVersions.get(source);
  if (!version || version.data !== source.data || version.width !== source.widthDots
    || version.height !== source.heightDots || version.row !== source.bytesPerRow) {
    version = { id: nextSourceVersion++, data: source.data, width: source.widthDots,
      height: source.heightDots, row: source.bytesPerRow };
    sourceVersions.set(source, version);
  }
  return String(version.id);
}

export function normalizeGraphicPath(value) {
  const raw = String(value || '').trim().toUpperCase();
  if (!raw) return '';
  return raw.endsWith('.GRF') ? raw : `${raw.replace(/\.[^.]*$/, '')}.GRF`;
}

/** Decoded bitmap for a store entry, or null for a placeholder. */
export function graphicBitmap(entry) {
  const source = entry?.source;
  if (typeof source?.data !== 'string' || !source.data
    || source.data.length > Math.ceil(MAX_GRAPHIC_BYTES / 3) * 4) return null;
  const { bytesPerRow, heightDots } = source;
  const widthDots = source.widthDots ?? bytesPerRow * 8;
  if (![bytesPerRow, heightDots, widthDots].every(n => Number.isInteger(n) && n > 0)
    || widthDots > 32767 || heightDots > 32767
    || Math.ceil(widthDots / 8) !== bytesPerRow
    || bytesPerRow * heightDots > MAX_GRAPHIC_BYTES) return null;
  let bytes;
  try {
    const binary = atob(source.data);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  } catch {
    return null;
  }
  if (bytes.length !== bytesPerRow * heightDots) return null;
  return {
    bytes,
    widthDots,
    heightDots,
    bytesPerRow,
  };
}

// Only a data: image URL is ever kept or handed back — templates arrive from
// places the editor doesn't control (share URL, file import, embed host), and
// this value reaches an <img> and the element's own sourceDataUrl.
function safeImageDataUrl(value) {
  return typeof value === 'string' && value.startsWith('data:image/') ? value : null;
}

/**
 * The original image a stored graphic was rasterized from, when the editor has
 * it. Kept so moving a graphic into storage stays reversible: inlining it again
 * restores a fully editable element rather than a bitmap nobody can re-tune.
 * A graphic imported from ~DG has no source — only the bitmap the printer gets.
 */
export function graphicSourceDataUrl(entry) {
  return safeImageDataUrl(entry?.source?.sourceDataUrl);
}

/** Store entry payload from a rasterized image (the shape imageToBitmap returns). */
export function graphicSourceFromBitmap(result, fileName = '', sourceDataUrl = null) {
  const source = {
    fileName,
    widthDots: result.widthDots,
    heightDots: result.heightDots,
    bytesPerRow: result.bytesPerRow,
    size: result.bytes.length,
    data: bytesToBase64(result.bytes),
  };
  // Omitted rather than set to undefined: callers merge this over an existing
  // source (see DensityRescaleService), and a resample must not drop the image.
  const safe = safeImageDataUrl(sourceDataUrl);
  if (safe) source.sourceDataUrl = safe;
  return source;
}

export function findGraphic(storedGraphics, path) {
  const key = normalizeGraphicPath(path);
  if (!key) return null;
  const entries = Array.isArray(storedGraphics) ? storedGraphics : [];
  if (!key.includes(':')) {
    for (const drive of ['R', 'E', 'B', 'A']) {
      const match = entries.find(entry => normalizeGraphicPath(entry.path) === `${drive}:${key}`);
      if (match) return match;
    }
  }
  return entries.find(entry => normalizeGraphicPath(entry.path) === key) || null;
}

/** Printer-install ZPL for one stored graphic, or '' when it holds no image. */
export function formatGraphicDownload(entry) {
  const normalized = normalizeGraphicPath(entry?.path);
  const path = normalized.includes(':') ? normalized : `R:${normalized}`;
  if (!GRAPHIC_PATH_RE.test(path)) return '';
  const bitmap = graphicBitmap(entry);
  if (!bitmap || bitmap.bytes.length > MAX_GRAPHIC_BYTES) return '';
  const cacheKey = `${graphicSourceSignature(entry.source)}|${path}`;
  if (encodedDownloads.has(cacheKey)) return encodedDownloads.get(cacheKey);
  const total = bitmap.bytesPerRow * bitmap.heightDots;
  const zpl = `~DG${path},${total},${bitmap.bytesPerRow},${bytesToAcsHex(bitmap.bytes, bitmap.bytesPerRow)}`;
  if (encodedDownloads.size >= ENCODED_DOWNLOADS_MAX) {
    encodedDownloads.delete(encodedDownloads.keys().next().value);
  }
  encodedDownloads.set(cacheKey, zpl);
  return zpl;
}

/** The stored graphics some element on the label actually recalls. */
export function referencedGraphics(elements, labelSettings) {
  const entries = new Set();
  for (const element of elements || []) {
    if (!element.graphicPath) continue;
    const entry = findGraphic(labelSettings?.storedGraphics, element.graphicPath);
    if (entry?.source) entries.add(entry);
  }
  return [...entries];
}

// The ~DG preamble rides along with the Labelary request only. Exported ZPL
// keeps just the ^XG / ^IM reference, exactly as ^CW does for custom fonts —
// the install command is downloaded from the Graphics panel instead.
export function buildGraphicDownloadPreamble(elements, labelSettings) {
  return referencedGraphics(elements, labelSettings)
    .map(formatGraphicDownload)
    .filter(Boolean)
    .join('\n');
}

/** Identity of that preamble, small enough for a preview cache key. */
export function graphicPreambleSignature(elements, labelSettings) {
  return referencedGraphics(elements, labelSettings)
    .map(entry => `${normalizeGraphicPath(entry.path)}:${graphicSourceSignature(entry.source)}`)
    .join(';');
}

export function clampMagnification(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return 1;
  return Math.min(MAX_MAGNIFICATION, Math.max(1, n));
}

/** Magnification a recall element actually applies (^IM has none). */
export function effectiveMagnification(element) {
  if (element.recall === 'IM') return { magX: 1, magY: 1 };
  return { magX: clampMagnification(element.magX), magY: clampMagnification(element.magY) };
}

/**
 * Derive every recall element's raster and size from the store. This is the one
 * place that happens: the element carries only the path and magnification, so
 * the bitmap has to be pushed onto it before the renderer, hit-testing and
 * alignment read widthDots/heightDots.
 *
 * The ImageData is built at the *source* resolution and stretched by drawImage
 * (smoothing is already off), so magnification costs nothing and needs no
 * renderer change. _recallKey keeps the ImageData identity stable across
 * renders — it keys GraphicFieldRenderer's tinted-canvas WeakMap.
 */
export function syncRecallGraphics(elements, labelSettings) {
  for (const element of elements || []) {
    if (!element?.graphicPath) continue;
    const { magX, magY } = effectiveMagnification(element);
    const entry = findGraphic(labelSettings?.storedGraphics, element.graphicPath);
    const key = `${normalizeGraphicPath(element.graphicPath)}|${magX}x${magY}|${graphicSourceSignature(entry?.source)}`;
    if (element._recallKey === key) continue;
    element._recallKey = key;

    const bitmap = graphicBitmap(entry);
    if (!bitmap) {
      // Unresolved reference — keep the element's reserved box so it stays
      // selectable and positionable; the renderer draws its dashed placeholder.
      element.bytes = null;
      element._imageData = null;
      delete element.srcWidthDots;
      delete element.srcHeightDots;
      continue;
    }
    element.bytes = bitmap.bytes;
    element.bytesPerRow = bitmap.bytesPerRow;
    element.srcWidthDots = bitmap.widthDots;
    element.srcHeightDots = bitmap.heightDots;
    element._imageData = bitmapToImageData(bitmap.bytes, bitmap.widthDots, bitmap.heightDots, bitmap.bytesPerRow);
    element.widthDots = bitmap.widthDots * magX;
    element.heightDots = bitmap.heightDots * magY;
    if (element.recallAnchorPending) {
      if (element.fieldJustify === 'R') element.x = Math.max(0, element.x - element.widthDots);
      if (element.positionType === 'FT') element.y = Math.max(0, element.y - element.heightDots);
      delete element.recallAnchorPending;
    }
    element.naturalAspectRatio = bitmap.heightDots / bitmap.widthDots;
  }
}

/** Unused-path picker for a new entry, mirroring sanitizePrinterFontPath. */
export function sanitizeGraphicPath(fileName, storedGraphics = []) {
  const rawStem = String(fileName || 'IMAGE').replace(/\.[^.]*$/, '').toUpperCase();
  const stem = rawStem.replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'IMAGE';
  const used = new Set((storedGraphics || []).map(entry => normalizeGraphicPath(entry.path)));
  let candidate = `R:${stem}.GRF`;
  for (let n = 2; used.has(candidate); n++) {
    const suffix = String(n);
    candidate = `R:${stem.slice(0, 8 - suffix.length)}${suffix}.GRF`;
  }
  return candidate;
}

/**
 * Decode a ~DG data payload. Plain hex first (the common case and the cheapest
 * check), then ACS run-length — the same order _parseGraphicField uses.
 * `acsToBytes` is injected so this module stays free of a parser import cycle.
 */
export function decodeDownloadGraphicData(payload, bytesPerRow, totalBytes, acsToBytes) {
  const trimmed = String(payload || '').replace(/\s+/g, '');
  if (!trimmed) return null;
  const plain = hexToBytes(trimmed);
  if (plain) return plain;
  // ZB64 covers ~DG as it does ^GF; Labelary prints a :Z64: download.
  const encoded = b64WithCrcToBytes(trimmed) || z64ToBytes(trimmed);
  if (encoded) return encoded.bytes;
  return acsToBytes(trimmed, bytesPerRow, totalBytes);
}
