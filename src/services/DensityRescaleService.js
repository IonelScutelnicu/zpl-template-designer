// Density rescale — scales every dot-valued element and label-setting
// field by newDpmm/oldDpmm so the label's physical appearance is preserved
// when the user changes DPI - Print Density.
//
// See CONTEXT.md ("Density rescale") for the decision and edge cases.

import { BARCODE_2D_SIZE_BOUNDS } from '../utils/barcodeGeometry.js';
import { qrOriginYBias } from '../barcodes/QRCodeSymbologies.js';
import { resampleBitmap } from '../utils/graphicField.js';
import { graphicBitmap, graphicSourceFromBitmap } from '../utils/storedGraphics.js';
import { DEFAULT_FONT_ID, DEFAULT_FONT_HEIGHT } from '../config/constants.js';
import { enforceFontMinSize, snapRequestedToAllowed } from '../utils/zplFontSnap.js';

const MIN_DIM = 1;
const GB_DIM_BOUNDS = { min: 1, max: 32000 };

// 1D barcode module width maps to ^BY, whose ZPL range is a hard 1..10 (the UI
// uses the same bound). The 2D bounds come from BARCODE_2D_SIZE_BOUNDS so the
// rescale can never produce a value the property panel couldn't represent.
const BARCODE_1D_WIDTH_BOUNDS = { min: 1, max: 10 };

/**
 * The bounded module-size field(s) a barcode element exposes, keyed by the
 * active symbology. Shared by analyze (to count clamps) and apply (to clamp).
 * @returns {Array<[field: string, bounds: {min:number,max:number}]>}
 */
function boundedBarcodeFields(el) {
  if (el.type === 'BARCODE') return [['width', BARCODE_1D_WIDTH_BOUNDS]];
  if (el.type === 'QRCODE') {
    if (el.symbology === 'DATAMATRIX') return [['moduleSize', BARCODE_2D_SIZE_BOUNDS.DATAMATRIX.moduleSize]];
    if (el.symbology === 'PDF417' || el.symbology === 'MICROPDF417' || el.symbology === 'CODE49') return [
      ['moduleWidth', BARCODE_2D_SIZE_BOUNDS[el.symbology].moduleWidth],
      ['rowHeight', BARCODE_2D_SIZE_BOUNDS[el.symbology].rowHeight],
    ];
    return [['magnification', BARCODE_2D_SIZE_BOUNDS.QR.magnification]]; // QR (or default)
  }
  return [];
}

function scaleDim(value, s) {
  return Math.max(MIN_DIM, Math.round(value * s));
}

function scaleClamped(value, s, bounds) {
  return Math.max(bounds.min, Math.min(bounds.max, Math.round(value * s)));
}

function scalePos(value, s) {
  return Math.round(value * s);
}

function scaleFontDimensions(fontId, height, width, s, customFonts) {
  const scaledHeight = height ? scaleDim(height, s) : 0;
  const scaledWidth = width ? scaleDim(width, s) : 0;
  const snapped = snapRequestedToAllowed(fontId, scaledHeight, scaledWidth, customFonts);
  return enforceFontMinSize(fontId, snapped.height, snapped.width);
}

// Graphic flavors (see GraphicFieldElement): editable graphics re-rasterize
// from their source image (async, best quality); parsed graphics have only
// the decoded 1-bpp bitmap, which gets nearest-neighbor resampled in place;
// opaque graphics (undecodable encodings) keep their dot dimensions.
function isUnscalableGraphic(el) {
  return el.type === 'GRAPHIC' && (el.opaqueRaw || (!el.sourceDataUrl && !el.bytes));
}

function isEditableGraphic(el) {
  return el.type === 'GRAPHIC' && !el.opaqueRaw && !el.graphicPath && !!el.sourceDataUrl;
}

// A recall element is excluded from both: its raster belongs to graphic
// storage, which is rescaled once below rather than per referencing element.
function isParsedGraphic(el) {
  return el.type === 'GRAPHIC' && !el.opaqueRaw && !el.graphicPath && !el.sourceDataUrl && !!el.bytes;
}

/**
 * Rescale the label's graphic storage. A stored bitmap is a fixed number of
 * dots, so a density change would otherwise shrink or grow every logo on the
 * label physically — the same reason parsed graphics are resampled.
 */
function rescaleStoredGraphics(storedGraphics, s) {
  if (!storedGraphics?.length) return null;
  let changed = false;
  const next = storedGraphics.map(entry => {
    const bitmap = graphicBitmap(entry);
    if (!bitmap) return entry;
    changed = true;
    const resampled = resampleBitmap(bitmap.bytes, bitmap.widthDots, bitmap.heightDots, bitmap.bytesPerRow, s);
    return { ...entry, source: { ...entry.source, ...graphicSourceFromBitmap(resampled, entry.source.fileName) } };
  });
  return changed ? next : null;
}

/**
 * Factory defaults for label-settings dot fields, mirroring AppState's
 * constructor. Used to decide whether a rescale would touch anything.
 */
const FACTORY_LABEL_DEFAULTS = {
  defaultFontHeight: DEFAULT_FONT_HEIGHT,
  defaultFontWidth: 0,
  homeX: 0,
  homeY: 0,
};

/**
 * Inspect what a rescale would touch without mutating anything.
 * @returns {{hasWorkToDo: boolean, unscalableGraphicCount: number, clampedBarcodeCount: number, rawElementCount: number}}
 */
export function analyzeRescale({ elements, labelSettings, oldDpmm, newDpmm }) {
  if (!oldDpmm || !newDpmm || oldDpmm === newDpmm) {
    return { hasWorkToDo: false, unscalableGraphicCount: 0, clampedBarcodeCount: 0, rawElementCount: 0 };
  }
  const s = newDpmm / oldDpmm;

  const hasNonDefaultLabelDots = Object.keys(FACTORY_LABEL_DEFAULTS).some(
    (key) => (labelSettings[key] ?? FACTORY_LABEL_DEFAULTS[key]) !== FACTORY_LABEL_DEFAULTS[key]
  );

  const hasElements = Array.isArray(elements) && elements.length > 0;
  const hasWorkToDo = hasElements || hasNonDefaultLabelDots;

  let unscalableGraphicCount = 0;
  let clampedBarcodeCount = 0;
  let rawElementCount = 0;
  if (hasElements) {
    for (const el of elements) {
      if (isUnscalableGraphic(el)) unscalableGraphicCount++;
      // RAW dot coordinates live inside text the editor doesn't interpret.
      if (el.type === 'RAW') rawElementCount++;
      // A barcode whose scaled module field would fall outside its ZPL/UI
      // range gets clamped on apply, so it won't reach full physical scale.
      for (const [field, bounds] of boundedBarcodeFields(el)) {
        const scaled = Math.round((el[field] || bounds.min) * s);
        if (scaled < bounds.min || scaled > bounds.max) { clampedBarcodeCount++; break; }
      }
    }
  }

  return { hasWorkToDo, unscalableGraphicCount, clampedBarcodeCount, rawElementCount };
}

/**
 * Mutate elements in place and return the patch for labelSettings dot fields.
 *
 * Editable graphics get their widthDots/heightDots scaled here, but the
 * actual bitmap re-rasterization is async and must be performed by the
 * caller (see `editableGraphicsToReencode` in the returned object).
 * Parsed graphics (decoded bitmap, no source image) are resampled in place.
 *
 * @returns {{
 *   labelSettingsPatch: object,
 *   editableGraphicsToReencode: Array<{element: object, widthDots: number, heightDots: number}>
 * }}
 */
export function applyRescale({ elements, labelSettings, oldDpmm, newDpmm }) {
  const s = newDpmm / oldDpmm;
  const editableGraphicsToReencode = [];
  const labelFontId = labelSettings.fontId || DEFAULT_FONT_ID;

  for (const el of elements) {
    el.x = scalePos(el.x || 0, s);
    el.y = scalePos(el.y || 0, s);

    switch (el.type) {
      case 'BOX':
        el.thickness = scaleClamped(el.thickness, s, GB_DIM_BOUNDS);
        el.width = Math.max(el.thickness, scaleClamped(el.width, s, GB_DIM_BOUNDS));
        el.height = Math.max(el.thickness, scaleClamped(el.height, s, GB_DIM_BOUNDS));
        break;
      case 'LINE':
        el.width = scaleClamped(el.width, s, GB_DIM_BOUNDS);
        el.thickness = scaleClamped(el.thickness, s, GB_DIM_BOUNDS);
        break;
      case 'DIAGONALLINE':
        el.width = scaleDim(el.width, s);
        el.height = scaleDim(el.height, s);
        el.thickness = scaleDim(el.thickness, s);
        break;
      case 'GRAPHICSYMBOL':
        el.width = scaleDim(el.width, s);
        el.height = scaleDim(el.height, s);
        break;
      case 'CIRCLE':
        el.width = scaleDim(el.width, s);
        el.height = scaleDim(el.height, s);
        el.thickness = scaleDim(el.thickness, s);
        break;
      case 'TEXT':
        ({ height: el.fontSize, width: el.fontWidth } = scaleFontDimensions(
          el.fontId || labelFontId, el.fontSize, el.fontWidth, s, labelSettings.customFonts
        ));
        if (el.charGap) el.charGap = Math.round(el.charGap * s);
        break;
      case 'TEXTBLOCK':
        ({ height: el.fontSize, width: el.fontWidth } = scaleFontDimensions(
          el.fontId || labelFontId, el.fontSize, el.fontWidth, s, labelSettings.customFonts
        ));
        el.blockWidth = scaleDim(el.blockWidth, s);
        el.blockHeight = scaleDim(el.blockHeight, s);
        if (el.charGap) el.charGap = Math.round(el.charGap * s);
        break;
      case 'FIELDBLOCK':
        ({ height: el.fontSize, width: el.fontWidth } = scaleFontDimensions(
          el.fontId || labelFontId, el.fontSize, el.fontWidth, s, labelSettings.customFonts
        ));
        el.blockWidth = scaleDim(el.blockWidth, s);
        if (el.lineSpacing) el.lineSpacing = Math.round(el.lineSpacing * s);
        if (el.hangingIndent) el.hangingIndent = Math.round(el.hangingIndent * s);
        if (el.charGap) el.charGap = Math.round(el.charGap * s);
        break;
      case 'BARCODE':
        el.height = scaleDim(el.height, s);
        // ^BY module width is bounded to 1..10; bar height scales freely above.
        el.width = scaleClamped(el.width, s, BARCODE_1D_WIDTH_BOUNDS);
        break;
      case 'QRCODE':
        if (el.fieldOrigins) {
          el.fieldOrigins = el.fieldOrigins.map(origin => origin && {
            x: scalePos(origin.x, s), y: scalePos(origin.y, s),
          });
        }
        // The 2D element emits three commands with different dot fields; scale
        // the ones the active symbology actually uses (see QRCodeElement),
        // clamping each to its bound so we never emit out-of-range modules.
        if (el.positionType !== 'FT' && (el.symbology || 'QR') === 'QR') {
          el.byHeight = scaleDim(qrOriginYBias(el), s);
        }
        if (el.symbology === 'DATAMATRIX') {
          el.moduleSize = scaleClamped(el.moduleSize, s, BARCODE_2D_SIZE_BOUNDS.DATAMATRIX.moduleSize);
        } else if (el.symbology === 'PDF417' || el.symbology === 'MICROPDF417' || el.symbology === 'CODE49') {
          el.moduleWidth = scaleClamped(el.moduleWidth, s, BARCODE_2D_SIZE_BOUNDS[el.symbology].moduleWidth);
          el.rowHeight = scaleClamped(el.rowHeight, s, BARCODE_2D_SIZE_BOUNDS[el.symbology].rowHeight);
        } else {
          el.magnification = scaleClamped(el.magnification || 1, s, BARCODE_2D_SIZE_BOUNDS.QR.magnification);
        }
        break;
      case 'GRAPHIC':
        if (isEditableGraphic(el)) {
          const newWidth = scaleDim(el.widthDots, s);
          const newHeight = scaleDim(el.heightDots, s);
          editableGraphicsToReencode.push({ element: el, widthDots: newWidth, heightDots: newHeight });
        } else if (isParsedGraphic(el)) {
          // No source image to re-rasterize from, but the decoded 1-bpp
          // bitmap can be nearest-neighbor resampled synchronously.
          const resampled = resampleBitmap(el.bytes, el.widthDots, el.heightDots, el.bytesPerRow, s);
          if (typeof el.setBitmap === 'function') {
            el.setBitmap(resampled);
          } else {
            Object.assign(el, resampled);
          }
        }
        // Opaque: position already scaled above; bitmap dims stay put.
        break;
    }
  }

  const labelSettingsPatch = { dpmm: newDpmm };
  const scaledDefaultFont = scaleFontDimensions(
    labelFontId,
    labelSettings.defaultFontHeight,
    labelSettings.defaultFontWidth,
    s,
    labelSettings.customFonts
  );
  if (labelSettings.defaultFontHeight) {
    labelSettingsPatch.defaultFontHeight = scaledDefaultFont.height;
  }
  if (labelSettings.defaultFontWidth) {
    labelSettingsPatch.defaultFontWidth = scaledDefaultFont.width;
  }
  const rescaledGraphics = rescaleStoredGraphics(labelSettings.storedGraphics, s);
  if (rescaledGraphics) labelSettingsPatch.storedGraphics = rescaledGraphics;
  if (labelSettings.homeX) labelSettingsPatch.homeX = scalePos(labelSettings.homeX, s);
  if (labelSettings.homeY) labelSettingsPatch.homeY = scalePos(labelSettings.homeY, s);

  return { labelSettingsPatch, editableGraphicsToReencode };
}
