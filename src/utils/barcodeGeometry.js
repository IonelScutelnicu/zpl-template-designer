// Barcode geometry
// Single source of truth for barcode/2D module geometry, backed by bwip-js.
// Used by element models (bounds), renderers (drawing), and resize/match logic
// so on-canvas size always reflects the real encoded symbol.

import bwipjs from '../vendor/bwip-js.mjs';
import { maxicodeGeometry, maxicodeSize, maxicodeScmText } from '../barcodes/maxicodeGeometry.js';
import { getTlc39Geometry } from '../barcodes/tlc39Geometry.js';
import { DATABAR_BCID, DATABAR_TYPES, DATABAR_TYPE_NUM, DATABAR_TYPE_BY_NUM, databarBwipText, expandStackedDatabar, expandDatabarComposite } from '../barcodes/databarGeometry.js';
import { code128RawText, encodeCode128, encodeCode128Auto, uccCaseDigits, uccEanData } from '../barcodes/code128Encoder.js';
import { pdf417RawText, microPdf417RawText } from '../barcodes/pdf417Encoder.js';
import { zplAztecHighLevelBits } from '../barcodes/aztecZplEncoder.js';
import { resolvePlaceholders } from './placeholders.js';
import { qrMaskPenalty } from './qrMaskPenalty.js';

export { maxicodeSize };
export { DATABAR_TYPES, DATABAR_TYPE_NUM, DATABAR_TYPE_BY_NUM };

// Map our symbology codes to bwip-js bcid names.
const BWIP_BCID = {
  CODE128: 'code128',
  CODE39: 'code39',
  CODE93: 'code93ext', // full-ASCII Code 93 — Zebra ^BA accepts lowercase/control chars
  CODE11: 'code11',
  CODABAR: 'rationalizedCodabar',
  INTERLEAVED2OF5: 'interleaved2of5',
  INDUSTRIAL2OF5: 'industrial2of5',
  STANDARD2OF5: 'iata2of5', // ZPL ^BJ "Standard 2 of 5" uses the short 2-bar start/stop (bwip's iata2of5)
  LOGMARS: 'code39', // ZPL ^BL is Code 39 with a mandatory mod-43 check digit (US DoD)
  MSI: 'msi',
  PLESSEY: 'plessey',
  PLANET: 'planet',
  POSTNET: 'postnet',
  EAN13: 'ean13',
  EAN8: 'ean8',
  UPCA: 'upca',
  UPCE: 'upce',
  UPCEANEXT: 'ean5', // 2-digit data switches this to 'ean2' in buildBwipOptions

  QR: 'qrcode',
  DATAMATRIX: 'datamatrix',
  PDF417: 'pdf417',
  MICROPDF417: 'micropdf417',
  AZTEC: 'azteccode',
  CODE49: 'code49',
  CODABLOCK: 'codablockf', // ZPL ^BB defaults to mode F (Code 128); bwip only encodes Codablock F
  MAXICODE: 'maxicode',
  // GS1 DataBar (^BR) is a family; the actual bwip bcid is chosen per databarType.
};

// 1D symbologies live on the BARCODE element; 2D on the QRCODE element.
export const BARCODE_SYMBOLOGIES = ['CODE128', 'CODE39', 'CODE93', 'CODE11', 'CODABAR', 'INTERLEAVED2OF5', 'INDUSTRIAL2OF5', 'STANDARD2OF5', 'LOGMARS', 'MSI', 'PLESSEY', 'PLANET', 'POSTNET', 'EAN13', 'EAN8', 'UPCA', 'UPCE', 'UPCEANEXT'];
export const QR_SYMBOLOGIES = ['QR', 'DATAMATRIX', 'PDF417', 'MICROPDF417', 'AZTEC', 'CODE49', 'CODABLOCK', 'MAXICODE', 'GS1DATABAR', 'TLC39'];

// Human-readable labels (dropdowns, placeholder fallback).
export const SYMBOLOGY_LABELS = {
  CODE128: 'Code 128',
  CODE39: 'Code 39',
  CODE93: 'Code 93',
  CODE11: 'Code 11',
  CODABAR: 'Codabar',
  INTERLEAVED2OF5: 'Interleaved 2 of 5',
  INDUSTRIAL2OF5: 'Industrial 2 of 5',
  STANDARD2OF5: 'Standard 2 of 5',
  LOGMARS: 'LOGMARS',
  MSI: 'MSI',
  PLESSEY: 'Plessey',
  PLANET: 'Planet Code',
  POSTNET: 'POSTNET',
  EAN13: 'EAN-13',
  EAN8: 'EAN-8',
  UPCA: 'UPC-A',
  UPCE: 'UPC-E',
  UPCEANEXT: 'UPC/EAN Extension',
  QR: 'QR Code',
  DATAMATRIX: 'Data Matrix',
  PDF417: 'PDF417',
  MICROPDF417: 'Micro-PDF417',
  AZTEC: 'Aztec',
  CODE49: 'Code 49',
  CODABLOCK: 'Codablock',
  MAXICODE: 'MaxiCode',
  GS1DATABAR: 'GS1 DataBar',
  TLC39: 'TLC39',
};

// Rich metadata for the symbology picker UI: ZPL command, one-line description
// and dimension family. Keyed by symbology code; label comes from SYMBOLOGY_LABELS.
export const SYMBOLOGY_META = {
  CODE128: { code: '^BC', desc: 'Alphanumeric · variable length', dim: '1D' },
  CODE39: { code: '^B3', desc: 'A–Z, 0–9, symbols · variable', dim: '1D' },
  CODE93: { code: '^BA', desc: 'Full ASCII · compact Code 39', dim: '1D' },
  CODE11: { code: '^B1', desc: 'Digits + hyphen · telecom (USD-8)', dim: '1D' },
  CODABAR: { code: '^BK', desc: 'Digits + -$:/.+ · libraries, medical', dim: '1D' },
  INTERLEAVED2OF5: { code: '^B2', desc: 'Numeric only · even length', dim: '1D' },
  INDUSTRIAL2OF5: { code: '^BI', desc: 'Numeric only · all data in bars', dim: '1D' },
  STANDARD2OF5: { code: '^BJ', desc: 'Numeric only · all data in bars', dim: '1D' },
  LOGMARS: { code: '^BL', desc: 'Code 39 · US DoD (mod-43 check)', dim: '1D' },
  MSI: { code: '^BM', desc: 'Numeric · Plessey variant (retail)', dim: '1D' },
  PLESSEY: { code: '^BP', desc: 'Hex (0–9 A–F) · CRC check in bars', dim: '1D' },
  PLANET: { code: '^B5', desc: '11 or 13 digits · USPS height-modulated', dim: '1D' },
  POSTNET: { code: '^BZ', desc: '5/9/11 digits · USPS ZIP height-modulated', dim: '1D' },
  EAN13: { code: '^BE', desc: 'Enter 12 digits · auto-padded', dim: '1D' },
  EAN8: { code: '^B8', desc: 'Enter 7 digits · auto-padded', dim: '1D' },
  UPCA: { code: '^BU', desc: 'Enter 11 digits · auto-padded', dim: '1D' },
  UPCE: { code: '^B9', desc: 'Enter 6 digits · zero-suppressed', dim: '1D' },
  UPCEANEXT: { code: '^BS', desc: '2 or 5 digit add-on · ISBN/price', dim: '1D' },
  QR: { code: '^BQ', desc: 'Matrix · URLs, high capacity', dim: '2D' },
  DATAMATRIX: { code: '^BX', desc: 'Matrix · tiny marks, GS1', dim: '2D' },
  PDF417: { code: '^B7', desc: 'Stacked · IDs, large payloads', dim: '2D' },
  MICROPDF417: { code: '^BF', desc: 'Compact stacked · small payloads', dim: '2D' },
  AZTEC: { code: '^B0', desc: 'Matrix · compact, no quiet zone', dim: '2D' },
  CODE49: { code: '^B4', desc: 'Stacked · alphanumeric (2–8 rows)', dim: '2D' },
  CODABLOCK: { code: '^BB', desc: 'Stacked · Code 128 (2–4 rows)', dim: '2D' },
  MAXICODE: { code: '^BD', desc: 'Hexagonal · fixed size, UPS shipping', dim: '2D' },
  GS1DATABAR: { code: '^BR', desc: 'GS1 retail · omni / stacked / expanded', dim: '2D' },
  TLC39: { code: '^BT', desc: 'Composite · Code 39 + MicroPDF417 (ECI)', dim: '2D' },
};

// Default preview data per symbology (valid for each so a fresh element renders
// cleanly). Also used by the symbology-switch behaviour in PropertyListenersManager.
export const DEFAULT_PREVIEW_DATA = {
  CODE128: '1234567890',
  CODE39: 'CODE39',
  CODE93: 'CODE93',
  CODE11: '123456',
  CODABAR: '1234567890',
  INTERLEAVED2OF5: '1234567890',
  INDUSTRIAL2OF5: '1234567890',
  STANDARD2OF5: '1234567890',
  LOGMARS: 'LOGMARS',
  MSI: '1234567',
  PLESSEY: '12345',
  PLANET: '12345678901', // USPS Planet Code: 11 digits (check digit auto-added)
  POSTNET: '12345', // USPS POSTNET: 5-digit ZIP (also accepts 9 / 11; check digit auto-added)
  EAN13: '123456789012',
  EAN8: '1234567',
  UPCE: '123456',
  UPCA: '12345678901',
  UPCEANEXT: '12345',
  QR: 'https://example.com',
  DATAMATRIX: 'Data Matrix',
  PDF417: 'PDF417',
  MICROPDF417: '12345', // must fit the default mode 0 (1 col × 11 rows)
  AZTEC: 'Aztec',
  CODE49: 'CODE 49',
  CODABLOCK: 'Codablock',
  MAXICODE: 'This is a test', // MaxiCode mode 4 (standard) sample data
  GS1DATABAR: '0001234567890', // 13-digit GTIN (check digit auto-added); see databarBwipText
  TLC39: '123456,17234,1A', // ECI (6 digits) , serial number , additional data
};

// Fixed-length numeric symbologies: ZPL auto-truncates / left-pads with zeros to
// exactly this many ^FD chars (printer computes the trailing check digit). These
// barcodes are digit-only, so any disallowed character is mapped to '0' first.
// Mirror that here so the canvas (bwip-js) matches Labelary/printer output. (^BE doc)
const FIXED_FD_LENGTH = { EAN13: 12, EAN8: 7, UPCA: 11 };

// Code 39 (^B3), Code 93 (^BA) and LOGMARS (^BL) all encode the same 43-character
// set. Zebra and Labelary don't reject data outside it: lowercase is folded to
// uppercase and anything still unencodable is dropped (verified on Labelary —
// ^FD{uid_barcode} renders pixel-identical to ^FDUIDBARCODE, bars and HRI both).
const CODE39_DISALLOWED = /[^0-9A-Z\-. $/+%]/gu;

export function normalizeBarcodeData(symbology, data) {
  let s = data || '';
  if (symbology === 'CODE39' || symbology === 'CODE93' || symbology === 'LOGMARS') {
    return s.toUpperCase().replace(CODE39_DISALLOWED, '');
  }
  if (symbology === 'PLANET' || symbology === 'POSTNET') {
    // USPS postal codes (^B5/^BZ): Zebra/Labelary drop non-digit ^FD characters
    // entirely — no '0' substitution — and encode whatever digits remain, any
    // count ≥ 1, plus the mod-10 check digit (verified on Labelary: ^FD12A45
    // renders pixel-identical to ^FD1245, bars and HRI both; 1–20 digit fields
    // all render). Applies to both the bars (buildBwipOptions) and the HRI
    // (UspsPostalSymbology.displayText).
    return s.replace(/\D/g, '');
  }
  if (symbology === 'CODABAR') {
    // ^BK's body alphabet is digits plus - $ : / . + ; the start/stop letters live
    // in the k/l parameters, not the data. Zebra and Labelary drop anything else
    // instead of rejecting the field (verified on Labelary: ^FD12A45* renders
    // pixel-identical to ^FD1245, bars and HRI both, as do ^FD12a45 and ^FD12b45).
    return s.replace(/[^0-9\-$:/.+]/gu, '');
  }
  if (symbology === 'MSI') {
    // ^BM silently discards characters outside its numeric alphabet. Keeping
    // them makes bwip reject the entire field and turns a printable symbol into
    // an editor placeholder.
    return s.replace(/\D/g, '');
  }
  if (symbology === 'PLESSEY') {
    // Plessey's alphabet is hexadecimal. Zebra folds lowercase and drops the
    // remaining unsupported characters rather than rejecting the whole field.
    return s.toUpperCase().replace(/[^0-9A-F]/g, '');
  }
  if (symbology === 'UPCE') {
    s = s.replace(/\D/g, '0');
    // Short form: [number system] + six digits + [check]. Keep the number
    // system and let bwip recompute the check, including when one was supplied.
    if (s.length <= 8) return s.length <= 6 ? s.padStart(7, '0') : s.slice(0, 7);

    // Zebra ^B9 documents a five-digit manufacturer + five-digit product.
    // Labelary takes the FIRST ten digits (right-padding nine-digit fields),
    // with number system 0 even for an eleven-digit UPC-A input. It also
    // suppresses invalid product ranges instead of falling back to six digits.
    const body = s.padEnd(10, '0').slice(0, 10);
    const manufacturer = body.slice(0, 5);
    const product = body.slice(5);
    if (manufacturer.endsWith('00')) {
      const third = manufacturer.charAt(2);
      return '0' + (third <= '2'
        ? manufacturer.slice(0, 2) + product.slice(-3) + third
        : manufacturer.slice(0, 3) + product.slice(-2) + '3');
    }
    if (manufacturer.endsWith('0')) return '0' + manufacturer.slice(0, 4) + product.slice(-1) + '4';
    return '0' + manufacturer + Math.max(5, Number(product.slice(-1)));
  }
  const len = FIXED_FD_LENGTH[symbology];
  if (!len) return s;
  s = s.replace(/\D/g, '0'); // numeric-only: disallowed chars become '0'
  if (symbology === 'EAN13') {
    // A complete EAN includes a supplied check digit, which Labelary recomputes.
    // Longer fields retain the leading parity digit and the trailing 11 data
    // digits, rather than truncating away the parity digit with the overflow.
    if (s.length === 13) return s.slice(0, 12);
    if (s.length > 13) return s.charAt(0) + s.slice(-11);
  }
  // UPC-A also accepts the complete 12-digit form. The last digit is supplied
  // as the check digit, but the printer recomputes it from the first 11 rather
  // than encoding it as data (including when the supplied check digit is wrong).
  if (symbology === 'UPCA' && s.length === 12) return s.slice(0, 11);
  // EAN-8 likewise: measured on Labelary, ^FD12345678 prints 1234567 plus its own check 0.
  if (symbology === 'EAN8' && s.length === 8) return s.slice(0, 7);
  // Right-aligned: keep the trailing `len` chars (Labelary truncates leading
  // overflow) / left-pad short data with zeros.
  return s.length > len ? s.slice(-len) : s.padStart(len, '0');
}

/**
 * Resolve the digits a ^BS UPC/EAN extension actually encodes. The add-on is a
 * 2-digit (ean2) or 5-digit (ean5) symbol chosen by data length: ≤2 digits → the
 * 2-digit variant, ≥3 → the 5-digit variant. Like the other UPC/EAN symbologies it
 * is digit-only (disallowed chars become '0') and ZPL left-pads with zeros; overflow
 * is truncated keeping the leftmost digits (Labelary: ^FD123456 → "12345"). Single
 * source of truth for buildBwipOptions (bars) and BarcodeRenderer (HRI).
 */
export function normalizeUpcEanExt(data) {
  const s = String(data ?? '').replace(/\D/g, '0');
  const target = s.length <= 2 ? 2 : 5;
  return s.length > target ? s.slice(0, target) : s.padStart(target, '0');
}

/**
 * An Aztec "rune" (^B0 d=300) encodes a single integer 0–255. bwip-js and the
 * printer both reject non-numeric / out-of-range / empty data, so coerce any
 * input to a valid rune value — keeping digits, clamping to 255, defaulting
 * empty to 0. Mirrors normalizeBarcodeData's silent coercion so the canvas
 * preview, the Labelary preview and the print all stay in sync.
 */
export function normalizeAztecRune(data) {
  const digits = String(data ?? '').replace(/\D/g, '');
  if (!digits) return '0';
  return String(Math.min(255, parseInt(digits, 10)));
}

/** Resolve an element's symbology, defaulting by element type for legacy data. */
export function resolveSymbology(element) {
  return element.symbology || (element.type === 'QRCODE' ? 'QR' : 'CODE128');
}

export const BARCODE_2D_SIZE_BOUNDS = {
  PDF417: { moduleWidth: { min: 1, max: 20 }, rowHeight: { min: 1, max: 100 } },
  MICROPDF417: { moduleWidth: { min: 1, max: 20 }, rowHeight: { min: 1, max: 100 } },
  CODE49: { moduleWidth: { min: 1, max: 20 }, rowHeight: { min: 1, max: 100 } },
  CODABLOCK: { moduleWidth: { min: 1, max: 20 }, rowHeight: { min: 1, max: 100 } },
  DATAMATRIX: { moduleSize: { min: 1, max: 30 } },
  QR: { magnification: { min: 1, max: 10 } },
  AZTEC: { magnification: { min: 1, max: 10 } },
  MAXICODE: { magnification: { min: 2, max: 20 } },
  GS1DATABAR: { magnification: { min: 1, max: 10 }, rowHeight: { min: 1, max: 200 } },
  TLC39: { moduleWidth: { min: 1, max: 10 }, rowHeight: { min: 1, max: 9999 } }
};

/** Pixel size (in dots) of a single matrix module for a 2D element. */
export function matrixModuleDots(element) {
  switch (resolveSymbology(element)) {
    case 'DATAMATRIX':
      return { mx: element.moduleSize || 4, my: element.moduleSize || 4 };
    case 'PDF417':
    case 'MICROPDF417':
    case 'CODE49':
    case 'CODABLOCK':
      return { mx: element.moduleWidth || 2, my: element.rowHeight || 4 };
    case 'TLC39':
      return { mx: element.tlc39Code39Width || element.moduleWidth || 2, my: element.tlc39Code39Width || element.moduleWidth || 2 };
    case 'GS1DATABAR': // module width = magnification; stacked variants use square modules
    case 'QR':
    case 'AZTEC':
    case 'MAXICODE': // hex column pitch in dots (vertical pitch is derived, see maxicodeSize)
    default:
      return { mx: element.magnification || 5, my: element.magnification || 5 };
  }
}

/** Code 128 module-count estimate, used as a fallback when encoding fails. */
export function linearFallbackModules(dataLength) {
  return 35 + 11 * dataLength;
}

const POSITIONED_TEXT_SYMBOLOGIES = new Set(['EAN13', 'EAN8', 'UPCA', 'UPCE']);

// HRI (human-readable interpretation) line config. `hriFontConfig` is the single
// source of truth, grouped by barcode family (`EAN` covers EAN-13/UPC-A, `CODE`
// covers Code 128/39), then by position (`top`/`bottom`); HRI_CONFIG maps each
// symbology to its family. Every position declares the font, placement, and a
// per-module-width (1–10) map — all plain, hand-tunable data, consumed by the
// renderer (barcodeRender.js) via getHriConfig().
//
//   font.id     ZPL font id — gets preloaded (fontLoader), and is required by the
//               bitmap font-model. Set it whenever the line uses a bundled font
//               (font A, OCR-B) so its FontFace is loaded, even for direct rendering.
//   font.model  true → render via the bitmap font-model (family + scaleX stretch from
//               ZPL_FONTS[id]); module entries give requested {height,width} in dots.
//   font.family CSS family for direct pixel rendering; module entries give {fontSize}
//               in dots. `letterSpacing` (a ratio of fontSize) is optional. A line may
//               set both `id` (to preload) and `family` (e.g. OCR-B below).
//   placement: 'center'    → one centered string above/below the bars.
//              'fragments' → place each bwip HRI fragment by its x-offset (EAN/UPC
//                            below: digit groups split across the guard bars).
//   module[mw]: per-module-width { height,width | fontSize, gap, xOffset } in dots.
//               xOffset horizontally nudges the line (positive = right).
const HRI_OCRB = '"OCRB", monospace';

const hriFontConfig = {
  EAN: {
    top: {
      font: { id: 'A', model: true },
      placement: 'center',
      module: {
        1: { height: 9, width: 5, gap: 10, xOffset: -1 },
        2: { height: 18, width: 10, gap: 12, xOffset: -3 },
        3: { height: 27, width: 15, gap: 14, xOffset: -3 },
        4: { height: 36, width: 20, gap: 16, xOffset: -5 },
        5: { height: 45, width: 25, gap: 18, xOffset: -6 },
        6: { height: 54, width: 30, gap: 20, xOffset: -8 },
        7: { height: 63, width: 35, gap: 22, xOffset: -8 },
        8: { height: 72, width: 40, gap: 24, xOffset: -8 },
        9: { height: 81, width: 45, gap: 26, xOffset: -9 },
        10:{ height: 90, width: 50, gap: 28, xOffset: -11 },
      }
    },
    bottom: {
      font: { id: 'E', family: HRI_OCRB }, // OCR-B: id preloads the FontFace, family renders direct-px
      placement: 'fragments',
      module: {
        1: { fontSize: 8, gap: 4, xOffset: 2 },
        2: { fontSize: 18, gap: 4, xOffset: 2 },
        3: { fontSize: 28, gap: 5, xOffset: 3 },
        4: { fontSize: 28, gap: 5, xOffset: 2 },
        5: { fontSize: 28, gap: 5, xOffset: 2 },
        6: { fontSize: 28, gap: 5, xOffset: 0 },
        7: { fontSize: 28, gap: 5, xOffset: 0 },
        8: { fontSize: 56, gap: 7, xOffset: 3 },
        9: { fontSize: 56, gap: 7, xOffset: 2 },
        10:{ fontSize: 56, gap: 7, xOffset: 2 },
      }
    },
  },
  CODE: {
    top: {
      font: { id: 'A', model: true },
      placement: 'center',
      letterSpacing: 0.12,
      module: {
        1: { height: 9, width: 5, gap: 10, xOffset: -1 },
        2: { height: 18, width: 10, gap: 12, xOffset: -1 },
        3: { height: 27, width: 15, gap: 14, xOffset: -2 },
        4: { height: 36, width: 20, gap: 16, xOffset: -4 },
        5: { height: 45, width: 25, gap: 18, xOffset: -4 },
        6: { height: 54, width: 30, gap: 20, xOffset: -5 },
        7: { height: 63, width: 35, gap: 22, xOffset: -5 },
        8: { height: 72, width: 40, gap: 24, xOffset: -5 },
        9: { height: 81, width: 45, gap: 26, xOffset: -5 },
        10:{ height: 90, width: 50, gap: 28, xOffset: -6 },
      }
    },
    bottom: {
      font: { id: 'A', model: true },
      placement: 'center',
      letterSpacing: 0.12,
      module: {
        1: { height: 9, width: 5, gap: 6, xOffset: -1 },
        2: { height: 18, width: 10, gap: 6, xOffset: -1 },
        3: { height: 27, width: 15, gap: 6, xOffset: -2 },
        4: { height: 36, width: 20, gap: 6, xOffset: -3 },
        5: { height: 45, width: 25, gap: 6, xOffset: -4 },
        6: { height: 54, width: 30, gap: 6, xOffset: -5 },
        7: { height: 63, width: 35, gap: 6, xOffset: -5 },
        8: { height: 72, width: 40, gap: 6, xOffset: -5 },
        9: { height: 81, width: 45, gap: 6, xOffset: -5 },
        10:{ height: 90, width: 50, gap: 6, xOffset: -6 },
      }
    }
  },
  UPCEANEXT: {
    top: {
      font: { id: 'E', family: HRI_OCRB },
      placement: 'center',
      letterSpacing: -0.01,
      module: {
        1: { fontSize: 9, gap: 2, xOffset: 1 },
        2: { fontSize: 18, gap: 4, xOffset: 0 },
        3: { fontSize: 28, gap: 3, xOffset: -2 },
        4: { fontSize: 28, gap: 3, xOffset: -2 },
        5: { fontSize: 28, gap: 3, xOffset: -2 },
        6: { fontSize: 28, gap: 3, xOffset: -2 },
        7: { fontSize: 28, gap: 3, xOffset: -2 },
        8: { fontSize: 56, gap: 5, xOffset: -5 },
        9: { fontSize: 56, gap: 5, xOffset: -5 },
        10:{ fontSize: 56, gap: 5, xOffset: -5 },
      }
    },
    bottom: {
      font: { id: 'A', model: true },
      placement: 'center',
      letterSpacing: 0.12,
      module: {
        1: { height: 9, width: 5, gap: 6, xOffset: -1 },
        2: { height: 18, width: 10, gap: 6, xOffset: -1 },
        3: { height: 27, width: 15, gap: 6, xOffset: -2 },
        4: { height: 36, width: 20, gap: 6, xOffset: -3 },
        5: { height: 45, width: 25, gap: 6, xOffset: -4 },
        6: { height: 54, width: 30, gap: 6, xOffset: -5 },
        7: { height: 63, width: 35, gap: 6, xOffset: -5 },
        8: { height: 72, width: 40, gap: 6, xOffset: -5 },
        9: { height: 81, width: 45, gap: 6, xOffset: -5 },
        10:{ height: 90, width: 50, gap: 6, xOffset: -6 },
      }
    }
  },
  CODE11: {
    top: {
      font: { id: 'A', model: true },
      placement: 'center',
      letterSpacing: 0.12,
      module: {
        1: { height: 9, width: 5, gap: 10, xOffset: 0 },
        2: { height: 18, width: 10, gap: 12, xOffset: 0 },
        3: { height: 27, width: 15, gap: 14, xOffset: 0 },
        4: { height: 36, width: 20, gap: 16, xOffset: -1 },
        5: { height: 45, width: 25, gap: 18, xOffset: -1 },
        6: { height: 54, width: 30, gap: 20, xOffset: -2 },
        7: { height: 63, width: 35, gap: 22, xOffset: -2 },
        8: { height: 72, width: 40, gap: 24, xOffset: -2 },
        9: { height: 81, width: 45, gap: 26, xOffset: -2 },
        10:{ height: 90, width: 50, gap: 28, xOffset: -3 },
      }
    },
    bottom: {
      font: { id: 'A', model: true },
      placement: 'center',
      letterSpacing: 0.12,
      module: {
        1: { height: 9, width: 5, gap: 6, xOffset: 0 },
        2: { height: 18, width: 10, gap: 6, xOffset: 0 },
        3: { height: 27, width: 15, gap: 6, xOffset: 0 },
        4: { height: 36, width: 20, gap: 6, xOffset: 0 },
        5: { height: 45, width: 25, gap: 6, xOffset: -1 },
        6: { height: 54, width: 30, gap: 6, xOffset: -2 },
        7: { height: 63, width: 35, gap: 6, xOffset: -2 },
        8: { height: 72, width: 40, gap: 6, xOffset: -2 },
        9: { height: 81, width: 45, gap: 6, xOffset: -2 },
        10:{ height: 90, width: 50, gap: 6, xOffset: -2 },
      }
    }
  },
}

// Symbology → HRI family. EAN-13/UPC-A share one entry; Code 128/39 share another.
export const HRI_CONFIG = {
  EAN13: hriFontConfig.EAN,
  EAN8: hriFontConfig.EAN,
  UPCA: hriFontConfig.EAN,
  UPCE: hriFontConfig.EAN,
  CODE128: hriFontConfig.CODE,
  CODE39: hriFontConfig.CODE,
  CODE93: hriFontConfig.CODE,
  CODE11: hriFontConfig.CODE11,
  CODABAR: hriFontConfig.CODE,
  INTERLEAVED2OF5: hriFontConfig.CODE,
  INDUSTRIAL2OF5: hriFontConfig.CODE,
  STANDARD2OF5: hriFontConfig.CODE,
  LOGMARS: hriFontConfig.CODE,
  MSI: hriFontConfig.CODE,
  PLESSEY: hriFontConfig.CODE,
  PLANET: hriFontConfig.CODE,
  POSTNET: hriFontConfig.CODE,
  UPCEANEXT: hriFontConfig.UPCEANEXT,
};

/** Resolve the HRI line config for a symbology + position, or null if none. */
export function getHriConfig(symbology, above) {
  return HRI_CONFIG[symbology]?.[above ? 'top' : 'bottom'] || null;
}

// Code 39 symbol values, indexed for the mod-43 check digit.
const CODE39_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%';

/**
 * Compute the Code 39 mod-43 check character for `data` (the char Zebra appends to
 * the HRI when ^B3's check-digit flag is on). Returns '' if any char is outside the
 * Code 39 set — in that case bwip can't encode the data either, so it never shows.
 */
export function code39CheckChar(data) {
  let sum = 0;
  for (const ch of data || '') {
    const idx = CODE39_CHARS.indexOf(ch);
    if (idx < 0) return '';
    sum += idx;
  }
  return CODE39_CHARS[sum % 43];
}

// Code 93's 47-value alphabet for the two mandatory check characters (C, K). The
// first 43 entries match the Code 39 data set; values 43–46 are the shift symbols,
// which Zebra/Labelary render as 'a'–'d' in the HRI (confirmed live: a check value
// of 44 prints as 'b').
const CODE93_CHECK_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%abcd';

// Full-ASCII (Code 93 Extended) expansion, indexed by ASCII code 0–127. Mirrors
// bwip-js's `code93ext` encoder: every character becomes either one base symbol or
// a shift symbol ($,%,/,+ → values 43–46) followed by a base letter. The check
// characters are computed over this expanded symbol sequence — the same bytes bwip
// feeds through its mandatory-check pass — so the HRI matches the printed bars.
const CODE93_EXT_TOKENS = [
  '%U', '$A', '$B', '$C', '$D', '$E', '$F', '$G', '$H', '$I', '$J', '$K', '$L',
  '$M', '$N', '$O', '$P', '$Q', '$R', '$S', '$T', '$U', '$V', '$W', '$X', '$Y',
  '$Z', '%A', '%B', '%C', '%D', '%E', ' ', '/A', '/B', '/C', '$', '%', '/F',
  '/G', '/H', '/I', '/J', '+', '/L', '-', '.', '/', '0', '1', '2', '3', '4', '5',
  '6', '7', '8', '9', '/Z', '%F', '%G', '%H', '%I', '%J', '%V', 'A', 'B', 'C',
  'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S',
  'T', 'U', 'V', 'W', 'X', 'Y', 'Z', '%K', '%L', '%M', '%N', '%O', '%W', '+A',
  '+B', '+C', '+D', '+E', '+F', '+G', '+H', '+I', '+J', '+K', '+L', '+M', '+N',
  '+O', '+P', '+Q', '+R', '+S', '+T', '+U', '+V', '+W', '+X', '+Y', '+Z', '%P',
  '%Q', '%R', '%S', '%T',
];
// The four shift symbols $ % / + carry check values 43–46 (rendered a–d in the HRI).
const CODE93_SHIFTS = { $: 43, '%': 44, '/': 45, '+': 46 };
const CODE93_EXT_VALS = CODE93_EXT_TOKENS.map((tok) => {
  if (tok.length === 1) return [CODE93_CHECK_CHARS.indexOf(tok)];
  return [CODE93_SHIFTS[tok[0]], CODE93_CHECK_CHARS.indexOf(tok[1])];
});

/**
 * Compute Code 93's two check characters (C then K) for `data` — the chars Zebra
 * appends to the HRI when ^BA's print-check-digit flag (e) is on. The check chars
 * are always encoded in the bars regardless; this only affects the readable line.
 * Returns '' if any char is outside Code 93's full-ASCII set (bwip couldn't encode
 * it either), so non-ASCII data shows no appended check characters.
 */
export function code93CheckChars(data) {
  const s = String(data ?? '');
  const vals = [];
  for (const ch of s) {
    const code = ch.codePointAt(0);
    // Code 93 Extended covers ASCII 0–127 only; anything above can't be encoded.
    if (code > 127) return '';
    vals.push(...CODE93_EXT_VALS[code]);
  }
  const n = vals.length;
  // C: weights cycle 1..20 from the right; K: weights cycle 1..15 from the right
  // and include C in its sum. (Both taken mod 47.)
  let c = 0;
  let k = 0;
  for (let i = 0; i < n; i++) {
    c += ((n - i - 1) % 20 + 1) * vals[i];
    k += ((n - i) % 15 + 1) * vals[i];
  }
  c %= 47;
  k = (k + c) % 47;
  return CODE93_CHECK_CHARS[c] + CODE93_CHECK_CHARS[k];
}

// Code 11 character set (values 0–10); the check digit can itself be the hyphen (10).
const CODE11_CHARS = '0123456789-';

/**
 * Compute Code 11's check digit(s) for `data` — the chars Zebra always appends to the
 * symbol/HRI. ^B1's e flag picks the count: `single` (e=Y) → one C digit; otherwise
 * (e=N, the default) → two digits C+K. C weights cycle 1..10 from the right; K weights
 * cycle 1..9 over data+C; both mod 11. Returns '' if any char is outside the Code 11
 * set (bwip couldn't encode it either). (Verified on Labelary: 123456 → C=1, K=1.)
 */
export function code11CheckDigits(data, single = false) {
  const s = String(data ?? '');
  for (const ch of s) if (CODE11_CHARS.indexOf(ch) < 0) return '';
  const checkChar = (str, cycle) => {
    let sum = 0;
    for (let i = 0; i < str.length; i++) {
      sum += CODE11_CHARS.indexOf(str[str.length - 1 - i]) * ((i % cycle) + 1);
    }
    return CODE11_CHARS[sum % 11];
  };
  const c = checkChar(s, 10);
  return single ? c : c + checkChar(s + c, 9);
}

/**
 * Compute the Interleaved 2 of 5 mod-10 check digit for `digits` (the char Zebra
 * appends when ^B2's check-digit flag is on). Weights alternate 3,1 from the
 * rightmost data digit; check = (10 − sum%10) % 10. Non-digits are ignored.
 */
export function mod10CheckChar(digits) {
  const s = String(digits ?? '').replace(/\D/g, '');
  let sum = 0;
  // Rightmost data digit is weighted 3, then 1, alternating leftward.
  for (let i = 0; i < s.length; i++) {
    const d = s.charCodeAt(s.length - 1 - i) - 48;
    sum += (i % 2 === 0) ? d * 3 : d;
  }
  return String((10 - (sum % 10)) % 10);
}

/**
 * Resolve the digit string an Interleaved 2 of 5 symbol actually encodes, mirroring
 * the ZPL ^B2 printer rules: strip to digits, append the mod-10 check digit when
 * enabled, then left-pad a '0' if the total count is odd (I2of5 needs an even number
 * of digits). Single source of truth for both the encoded text (buildBwipOptions) and
 * the HRI line (BarcodeRenderer), so the bars and the readable text always agree.
 */
export function interleaved2of5Digits(data, checkDigit) {
  let s = String(data ?? '').replace(/\D/g, '');
  if (checkDigit) s += mod10CheckChar(s);
  if (s.length % 2 === 1) s = '0' + s;
  return s;
}

// MSI's mod-10 check digit (the standard MSI/Plessey algorithm bwip's `msi` encodes):
// the odd-position digits from the right form one number that is doubled and its digits
// summed; the even-position digits are added; check = (10 − sum%10) % 10. (Matches bwip.)
function msiMod10(s) {
  let oddStr = '';
  let evenSum = 0;
  for (let i = 0; i < s.length; i++) {
    const posFromRight = s.length - i;
    if (posFromRight % 2 === 1) oddStr += s[i];
    else evenSum += s.charCodeAt(i) - 48;
  }
  const doubled = String(parseInt(oddStr || '0', 10) * 2);
  let oddSum = 0;
  for (const c of doubled) oddSum += c.charCodeAt(0) - 48;
  return String((10 - ((oddSum + evenSum) % 10)) % 10);
}

// MSI's mod-11 check digit (IBM weighting): weights cycle 2..7 from the rightmost digit;
// check = (11 − sum%11) % 11. A check of 10 takes two characters (bwip's badmod11). (Matches bwip.)
function msiMod11(s) {
  let sum = 0;
  for (let i = 0; i < s.length; i++) {
    const weight = ((s.length - i - 1) % 6) + 2;
    sum += (s.charCodeAt(i) - 48) * weight;
  }
  const c = (11 - (sum % 11)) % 11;
  return c === 10 ? '10' : String(c);
}

/**
 * Compute the MSI check digit(s) Zebra appends for ^BM's `e` mode: A → none,
 * B → 1 mod-10 (default), C → 2 mod-10, D → 1 mod-11 + 1 mod-10. The digits are always
 * encoded in the bars (buildBwipOptions); ^BM's e2 flag controls whether the HRI shows
 * them (BarcodeRenderer). Returns '' for empty data. (Verified against bwip + Labelary.)
 */
export function msiCheckDigits(data, mode = 'B') {
  const s = String(data ?? '').replace(/\D/g, '');
  if (!s || mode === 'A') return '';
  if (mode === 'C') { const a = msiMod10(s); return a + msiMod10(s + a); }
  if (mode === 'D') { const a = msiMod11(s); return a + msiMod10(s + a); }
  return msiMod10(s);
}

const PLESSEY_BARCHARS = '0123456789ABCDEF';
// Plessey's 9-bit CRC polynomial (the salt XOR-folded across the data bits) — the exact
// algorithm bwip's `plessey` encodes; mirrored here so we can render the HRI ourselves.
const PLESSEY_CHECKSALT = [1, 1, 1, 1, 0, 1, 0, 0, 1];

/**
 * Compute the two hexadecimal check characters Plessey (^BP) always encodes in the bars.
 * Zebra/bwip always carry them in the symbol; ^BP's `e` flag only decides whether the HRI
 * shows them (BarcodeRenderer). Returns '' for empty data. (Verified against bwip + Labelary:
 * "12345" -> "6E", "1234567" -> "0A".)
 */
export function plesseyCheckDigits(data) {
  const s = String(data ?? '').toUpperCase().replace(/[^0-9A-F]/g, '');
  if (!s) return '';
  const checkbits = new Array(s.length * 4 + 8).fill(0);
  for (let i = 0; i < s.length; i++) {
    const indx = PLESSEY_BARCHARS.indexOf(s[i]); // 4 data bits, least-significant first
    checkbits[i * 4] = indx & 1;
    checkbits[i * 4 + 1] = (indx >> 1) & 1;
    checkbits[i * 4 + 2] = (indx >> 2) & 1;
    checkbits[i * 4 + 3] = (indx >> 3) & 1;
  }
  for (let i = 0; i < s.length * 4; i++) {
    if (checkbits[i] === 1) {
      for (let j = 0; j <= 8; j++) checkbits[i + j] ^= PLESSEY_CHECKSALT[j];
    }
  }
  let checkval = 0;
  for (let i = 0; i <= 7; i++) checkval += Math.pow(2, i) * checkbits[s.length * 4 + i];
  return PLESSEY_BARCHARS[checkval & 15] + PLESSEY_BARCHARS[Math.floor(checkval / 16)];
}

// bwip-js' native wide:narrow element value per ratio-bearing symbology. Code 39 is
// encoded at a fixed 3:1, Interleaved 2 of 5 at 2:1; getBarcodeGeometry rescales these
// wide elements to the element's effective ^BY ratio so the canvas matches Labelary.
const NATIVE_WIDE = { CODE39: 3, INTERLEAVED2OF5: 2, CODABAR: 3, CODE11: 3, INDUSTRIAL2OF5: 3, STANDARD2OF5: 3, LOGMARS: 3, MSI: 2 };

// ZPL ^BF mode (0–33) → fixed Micro-PDF417 [dataColumns, rows] variant. Each mode is
// a fixed size (not auto-fit): data that doesn't fit fails to encode (Labelary renders
// nothing), so the canvas must request the same fixed bwip `version` to match. Mirrors
// Zebra Table 9 / bwip's micropdf417 nonccametrics. version string is `rows x columns`.
const MICROPDF417_MODES = [
  [1, 11], [1, 14], [1, 17], [1, 20], [1, 24], [1, 28],            // modes 0–5  (1 col)
  [2, 8], [2, 11], [2, 14], [2, 17], [2, 20], [2, 23], [2, 26],    // modes 6–12 (2 cols)
  [3, 6], [3, 8], [3, 10], [3, 12], [3, 15], [3, 20], [3, 26], [3, 32], [3, 38], [3, 44], // 13–22 (3 cols)
  // 23–33 (4 cols). The 4-row variant is last: measured on Labelary, mode 23 prints
  // 6 rows and mode 33 prints 4.
  [4, 6], [4, 8], [4, 10], [4, 12], [4, 15], [4, 20], [4, 26], [4, 32], [4, 38], [4, 44], [4, 4],
];

/** Resolve the ^BF mode (0–33) to bwip's `version` string ("rows x columns"). */
export function microPdf417Version(mode) {
  const [cols, rows] = MICROPDF417_MODES[Math.max(0, Math.min(33, mode | 0))];
  return `${rows}x${cols}`;
}

/**
 * Code 128 codewords for a ^BC field, honouring its m parameter: N follows the ^FD
 * start code and invocation codes, A lets the encoder pick the subsets, D is A with a
 * leading FNC1 (the parentheses of an AI stay in the readable line only), and U packs
 * the UCC case digits into Subset C behind an FNC1.
 */
function code128Codewords(element, data) {
  const mode = element.code128Mode;
  if (mode === 'U') return encodeCode128Auto(uccCaseDigits(data).bars, true).codewords;
  if (mode === 'D') return encodeCode128Auto(uccEanData(data).bars, true).codewords;
  if (mode === 'A') return encodeCode128Auto(data, false).codewords;
  return encodeCode128(data, element.code128Subset).codewords;
}

/**
 * Build the bwip-js options object for an element's current symbology + data.
 * `data` is the element's Content with its placeholders already resolved.
 */
function buildBwipOptions(element, data) {
  const symbology = resolveSymbology(element);
  const opts = { bcid: BWIP_BCID[symbology] || 'code128', text: normalizeBarcodeData(symbology, data) };
  if (symbology === 'INTERLEAVED2OF5') {
    // Resolve the encoded digits ourselves (mod-10 check + even-length leading-zero
    // pad) and feed bwip the literal string with no implicit check digit — bwip's own
    // includecheck/even-padding behaviour doesn't match Zebra's. (See interleaved2of5Digits.)
    opts.text = interleaved2of5Digits(data, element.checkDigit);
  }
  if (symbology === 'UPCEANEXT') {
    // ^BS is a 2- or 5-digit add-on; the data length selects bwip's ean2/ean5 bcid.
    const text = normalizeUpcEanExt(data);
    opts.text = text;
    opts.bcid = text.length === 2 ? 'ean2' : 'ean5';
  }
  if (POSITIONED_TEXT_SYMBOLOGIES.has(symbology)) {
    // Always request text geometry: bwip only emits EAN/UPC's extended guard bars
    // (the taller bars at the start/middle/end) when includetext is on. We want
    // those guard bars even when the HRI line is hidden — the renderer gates the
    // actual text drawing on element.showText, so this only affects bar heights.
    opts.includetext = true;
  }
  if (symbology === 'LOGMARS') {
    // ^BL is Code 39 for the US DoD: the mod-43 check digit is mandatory (always in
    // the bars). normalizeBarcodeData already folded the data to the Code 39 set;
    // includecheck on keeps the canvas bar count matching Labelary.
    opts.includecheck = true;
  }
  if (symbology === 'MSI') {
    // ^BM's check-digit mode (e) decides what bwip encodes in the bars: A → none,
    // B → 1 mod-10, C → 2 mod-10 (mod1010), D → 1 mod-11 + 1 mod-10 (mod1110). The e2
    // (HRI insertion) flag only affects the readable line, handled by the renderer.
    const mode = element.msiCheckMode || 'B';
    if (mode !== 'A') {
      opts.includecheck = true;
      opts.checktype = mode === 'C' ? 'mod1010' : mode === 'D' ? 'mod1110' : 'mod10';
      if (mode === 'D') opts.badmod11 = true; // tolerate the rare mod-11 == 10 case ("10")
    }
  }
  if (symbology === 'CODE39' && element.checkDigit) {
    // ^B3 with the mod-43 check digit enabled (e param Y): the printer appends one
    // computed check character, widening the symbol by one Code 39 character. Mirror
    // that on the canvas so the bar count matches Labelary. (The check char is added
    // to the HRI line by BarcodeRenderer via code39CheckChar.)
    opts.includecheck = true;
  }
  if (symbology === 'CODABAR') {
    // ZPL ^BK encodes the start/stop characters (k/l params, A–D) around the ^FD
    // body; bwip's `rationalizedCodabar` expects them as the first/last chars of the
    // text (e.g. A12345A). The body accepts digits and - $ : / . + only.
    const start = (element.startChar || 'A').toUpperCase();
    const stop = (element.stopChar || 'A').toUpperCase();
    opts.text = start + normalizeBarcodeData(symbology, data) + stop;
  }
  if (symbology === 'CODE11') {
    // ^B1 always appends check digit(s): e=N → 2 (C+K), e=Y → 1 (C). bwip's own
    // includecheck picks the count from data length, which doesn't match Zebra, so we
    // compute the digits and feed the literal string with bwip's check disabled.
    opts.text = (data || '') + code11CheckDigits(data, element.checkDigit);
  }
  if (symbology === 'CODE93') {
    // Code 93's two check characters (C, K) are mandatory — Zebra always encodes
    // them in the bars (verified on Labelary: the bar count is identical whether
    // ^BA's e flag is N or Y). The e flag only toggles their HRI display, which the
    // renderer handles via code93CheckChars; the bars must always include them.
    opts.includecheck = true;
  }
  if (symbology === 'CODE128') {
    // Resolve the subset ourselves and hand bwip the finished codewords. ZPL's
    // start code and in-data invocation codes decide the subset outright and
    // Zebra never auto-switches, whereas bwip's own encoder does — so its
    // heuristics have to be taken out of the loop entirely. See code128Encoder.
    opts.text = code128RawText(code128Codewords(element, opts.text));
    opts.raw = true;
    opts.parse = true;
  }
  if (symbology === 'QR') {
    opts.eclevel = element.errorCorrection || 'Q';
    if (element.inputMode === 'M' && element.qrManualMode === 'N') {
      opts.text = opts.text.replace(/\D/gu, '');
    }
    // Manual alphanumeric upper-cases the data and drops what the mode cannot hold.
    // Measured on Labelary: `MM,Aabc|123` encodes ABC123.
    if (element.inputMode === 'M' && element.qrManualMode === 'A') {
      opts.text = opts.text.toUpperCase().replace(/[^0-9A-Z $%*+\-./:]/gu, '');
    }
    if (element.inputMode === 'M' && element.qrManualMode === 'B') {
      // Manual byte mode prefixes the segment with a four-digit byte count.
      // Zebra consumes that count and then chooses the most compact QR segment
      // representation for the payload itself.
      // A field without the count never reaches here — qrPrintsNothing rejects it.
      const match = opts.text.match(/^(\d{4})([\s\S]*)$/u);
      if (match) opts.text = match[2].slice(0, Number.parseInt(match[1], 10));
    }
    const zplmode = qrZplMode(element, opts.text);
    if (zplmode) opts.zplmode = zplmode;
    const bytes = qrByteText(opts.text);
    if (bytes) {
      opts.text = bytes;
      opts.parse = true;
    }
    const mask = qrAutoMask(opts);
    if (mask) opts.mask = mask;
  } else if (symbology === 'AZTEC') {
    // Mirror the ^B0 'd' parameter (see QRCodeElement._render / ZPLParser._parseAztec):
    // 'rune' / 'compact' / 'full' select bwip's format; explicit layers size the
    // symbol; otherwise 'auto' uses an error-correction percentage (bwip eclevel,
    // valid 5–95). errorControl 0 = printer default → omit eclevel (bwip default 23).
    const mode = element.aztecSizeMode || 'auto';
    const layers = element.aztecLayers || 0;
    if (mode === 'rune') {
      opts.format = 'rune';
      opts.text = normalizeAztecRune(data); // rune = single 0–255 byte
    } else {
      const zplBits = zplAztecHighLevelBits(opts.text);
      if (zplBits) {
        opts.text = zplBits;
        opts.raw = true;
      }

      if (mode === 'compact') {
        opts.format = 'compact';
        if (layers > 0) opts.layers = Math.min(layers, 4);
      } else if (mode === 'full') {
        opts.format = 'full';
        if (layers > 0) opts.layers = Math.min(layers, 32);
      } else {
        const ec = element.aztecErrorControl || 0;
        // ^B0's percentage is an inclusive minimum; bwip's threshold is exclusive.
        if (ec >= 5) opts.eclevel = Math.max(5, Math.min(ec - 1, 94));
        // Zebra/Labelary pick the smallest symbol for d=0 (auto): a compact Aztec
        // when the data fits, else full-range. bwip defaults to 'full', so probe
        // compact explicitly — otherwise the canvas symbol is one ring (4 modules)
        // larger than the API preview for small payloads.
        opts.format = aztecAutoFormat(opts);
      }
    }
  } else if (symbology === 'DATAMATRIX') {
    opts.zpltext = true;
    // ^BX's g escape character (default ~). Measured on Labelary: g1 is FNC1 anywhere
    // in the data, gg a literal g, and gdNNN the ASCII character NNN.
    const esc = element.dmEscape || '~';
    if (opts.text.includes(esc)) {
      let text = '';
      for (let i = 0; i < opts.text.length; i++) {
        const ch = opts.text[i];
        const next = opts.text[i + 1];
        const code = opts.text.slice(i + 2, i + 5);
        if (ch === esc && next === '1') { text += '^FNC1'; i += 1; continue; }
        if (ch === esc && next === esc) { text += esc === '^' ? '^^' : esc; i += 1; continue; }
        if (ch === esc && next === 'd' && /^\d{3}$/.test(code)) {
          const decoded = String.fromCharCode(Number(code));
          text += decoded === '^' ? '^^' : decoded;
          i += 4;
          continue;
        }
        text += ch === '^' ? '^^' : ch;
      }
      opts.text = text;
      opts.parsefnc = true;
    }
    // ^BX's c/r force the symbol size. bwip takes the pair as a single "rows x columns"
    // version string and derives square vs rectangular from it; a=2 on its own asks for
    // a rectangular auto-size. A pair that isn't a valid Data Matrix size, or is too
    // small for the data, is left to fail the encode rather than quietly auto-sized:
    // the printer prints no symbol at all in that case, and Labelary renders a blank
    // (verified: 10x10, 21x21 and 60x60 all come back empty, while 22x22 and 64x64
    // render at the forced size). Failing through to the encode-error placeholder is
    // what keeps the canvas honest about a label that would print nothing.
    if (element.dmRows > 0 && element.dmColumns > 0) opts.version = `${element.dmRows}x${element.dmColumns}`;
    else if (element.dmAspect === 2) opts.format = 'rectangle';
  } else if (symbology === 'PDF417') {
    // ^B7's s defaults to 0 (error detection only) when the field omits it.
    const eclevel = element.securityLevel ?? 0;
    opts.eclevel = eclevel;
    // Out-of-range ^B7 row counts fall back to automatic sizing.
    if (element.rows >= 3 && element.rows <= 90) opts.rows = element.rows;
    // ^B7's t=Y is the truncated ("compact") variant: no right row indicator and a
    // one-module stop bar, which bwip exposes as its own bcid.
    if (element.truncate) opts.bcid = 'pdf417compact';
    // Compact the data the way the printer does and hand bwip the codewords — its
    // own encoder is more efficient than Zebra's, so letting it compact would draw
    // a different symbol from the one that prints. (See pdf417Encoder.)
    opts.raw = true;
    opts.text = pdf417RawText(opts.text);
    // Left to itself bwip spends spare capacity in a fixed-size symbol on a higher
    // error-correction level; Zebra keeps the ^B7 s level and pads with 900s instead
    // (verified on Labelary at forced column counts), so pin the level we asked for.
    opts.fixedeclevel = true;
    // Total symbol codewords: data + the symbol length descriptor + error correction
    // (2^(s+1)). Both auto-sizing rules below are functions of it.
    const total = opts.text.length / 4 + 1 + 2 ** (eclevel + 1);
    if (element.columns > 0) {
      opts.columns = element.columns;
    } else if (opts.rows > 0) {
      // With r set and c auto, Zebra ignores the aspect rule below and picks the
      // narrowest symbol whose codewords still fit in r rows, then pads the stack
      // out to exactly r rows. A row count too small for the data at every column
      // count prints nothing; ask for an out-of-range c so the encode fails into
      // the placeholder rather than quietly auto-sizing.
      const cols = pdf417ColumnsForRows(total, opts.rows);
      opts.columns = cols > 0 ? cols : 31;
    } else {
      // Mirror Zebra's auto-column sizing so the canvas width matches Labelary.
      opts.columns = pdf417PreferredColumns(total);
    }
  } else if (symbology === 'MICROPDF417') {
    opts.raw = true;
    opts.text = microPdf417RawText(opts.text);
    // ^BF's mode fixes the rows×cols variant; request the matching bwip version so
    // the canvas mirrors Labelary (including encode failure when data overflows it).
    opts.version = microPdf417Version(element.microPdfMode || 0);
  } else if (symbology === 'MAXICODE') {
    // ^BD mode (2-6) selects the encoding. Modes 2/3 (postal) require a Structured
    // Carrier Message; mode 4 (standard) takes arbitrary data and is the default here.
    const mode = parseInt(element.maxicodeMode, 10) || 4;
    opts.mode = mode;
    if (mode === 2 || mode === 3) {
      // bwip rejects non-SCM data and the canvas would fall back to a placeholder;
      // feed it a synthesised SCM so a representative symbol renders (see maxicodeScmText).
      opts.text = maxicodeScmText(data, mode);
    }
  } else if (symbology === 'GS1DATABAR') {
    // The databarType picks the bwip bcid; the data is a (01) GTIN (or a GS1 element
    // string for expanded). See databarBwipText / DATABAR_BCID.
    opts.bcid = DATABAR_BCID[element.databarType] || 'databaromni';
    const split = data.indexOf('|');
    opts.text = databarBwipText(element, split < 0 ? data : data.slice(0, split));
    if (split >= 0 && ['omni', 'upca'].includes(element.databarType || 'omni')) {
      opts.bcid += 'composite';
      opts.text += data.slice(split);
      opts.zplraw = true;
      opts.dontlint = true;
    }
  }
  return opts;
}

const geomCache = new Map();
const CACHE_MAX = 256;

// bwip uses 1-based mask values. Labelary selects the ISO/ZXing minimum-penalty
// mask, while bwip's automatic scorer differs, so evaluate all eight once per
// payload and error-correction level.
const qrMaskCache = new Map();

// A numeric run inside a mixed alphanumeric run only earns its own segment once it
// repays the mode switch: six digits when nothing alphanumeric follows it in the run,
// nine when the run carries on afterwards and the switch back has to be paid too.
// Measured on Labelary.
const NUMERIC_SPLIT_AT_RUN_END = 6;
const NUMERIC_SPLIT_MID_RUN = 9;
// A numeric run shorter than four only ends a byte run already under way once it
// reaches three digits — below that the bytes are cheaper than the mode switch.
const NUMERIC_TAIL_AFTER_BYTE = 3;
// A letters-only run (no digits) ends a byte run already under way at seven characters
// when more bytes follow it, and at four when it ends the data. Measured on Labelary:
// `abQRCODEcd` stays B:10, `abQRCODEXcd` is B:2,A:7,B:2; `abcdefQRC` stays B:9.
const ALPHA_SPLIT_IN_BYTE_RUN = 7;
const ALPHA_TAIL_AFTER_BYTE = 4;

// Bytes 0x80-0x9F of code page 1252, positionally; the five slots the page leaves
// undefined hold their own C1 character so the index still maps back to the byte.
const CP1252_HIGH =
  '\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f'
  + '\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178';

/**
 * The QR payload rewritten as bwip `^NNN` escapes, one per byte the printer sends,
 * or null when it is plain ASCII and needs none.
 *
 * A QR field encodes single code-page bytes, not the UTF-8 the label was written
 * in: `^FDMA,é` and `^FDMM,B0002é` both draw the symbol for the single byte 0xE9,
 * and `€` the symbol for 0x80 (verified on Labelary). Left to itself bwip UTF-8
 * encodes the string, drawing the two-byte C3 A9 symbol — a code that scans as
 * different data from the one that prints.
 */
function qrByteText(text) {
  if (/^[\x00-\x7f]*$/u.test(text)) return null;
  let out = '';
  for (const char of text) {
    const code = char.codePointAt(0);
    const high = code <= 0xff ? -1 : CP1252_HIGH.indexOf(char);
    if (code <= 0xff) out += '^' + String(code).padStart(3, '0');
    else if (high >= 0) out += '^' + String(0x80 + high).padStart(3, '0');
    // Outside the single-byte page there is no byte to send, so the character is
    // left for bwip to encode as before rather than guessing a substitute.
    else out += char;
  }
  return out;
}

/**
 * Whether a QR field is one the printer draws no symbol for. Verified on Labelary,
 * which renders the rest of the label and leaves the QR blank for both:
 *  - manual Kanji (`^FDMM,K…`), for every payload — Shift-JIS byte pairs included;
 *  - manual byte mode without its mandatory four-digit count (`^FDMM,BABCD`).
 */
function qrPrintsNothing(element, data) {
  if (element.inputMode !== 'M') return false;
  if (element.qrManualMode === 'K') return true;
  return element.qrManualMode === 'B' && !/^\d{4}/u.test(data || '');
}

function qrZplMode(element, text) {
  if (element.inputMode === 'M') {
    if (element.qrManualMode === 'B') return undefined;
    // Kanji never reaches here (qrPrintsNothing keeps a K field off the canvas),
    // which also keeps bwip's kanji encoder out of the picture — it spins forever
    // on an odd byte count instead of failing.
    if (element.qrManualMode === 'N') return 'N';
    // Manual A still breaks digit runs out into numeric segments, by the automatic
    // thresholds below: measured, `MM,A12345678ABCDEF` encodes N:8,A:6 and
    // `MM,AABC123456789DEF` A:3,N:9,A:3, while `MM,AABCDEF1234` stays A:10.
  }
  if (!/^[\x00-\x7f]*$/u.test(text)) return undefined;

  const isNumeric = (char) => /[0-9]/u.test(char);
  const isAlpha = (char) => /[A-Z $%*+\-./:]/u.test(char);
  const isAlnum = (char) => isNumeric(char) || isAlpha(char);
  const runLength = (offset, predicate) => {
    let end = offset;
    while (end < text.length && predicate(text[end])) end += 1;
    return end - offset;
  };
  // Zebra uses fixed switch thresholds and folds a short alphanumeric tail
  // into the following byte segment instead of minimizing the total bit count.
  const preferredMode = (offset, endsByteRun) => {
    const numericLength = runLength(offset, isNumeric);
    const endsText = offset + numericLength === text.length;
    // Digits needed to open a numeric segment here. A fresh one takes six before letters
    // and three before bytes (measured: 12345ABCDEF is A:11, 123456ABCDEF is N:6,A:6,
    // 123abc is N:3,B:3, 12abc is B:5); a byte run already under way yields to four.
    const next = text[offset + numericLength];
    const needed = endsText ? (endsByteRun ? NUMERIC_TAIL_AFTER_BYTE : 1)
      : endsByteRun ? 4 : isAlpha(next) ? NUMERIC_SPLIT_AT_RUN_END : NUMERIC_TAIL_AFTER_BYTE;
    if (numericLength && numericLength >= needed) {
      return { mode: 'N', length: numericLength };
    }
    // Letters needed for a run ending at `end` to stand as its own segment.
    const alphaThreshold = (end) => {
      if (isNumeric(text[end] ?? '')) return 5;
      // A fresh segment takes four letters before bytes: AABBqrcode is A:4,B:6, AABqrcode B:9.
      if (!endsByteRun) return 4;
      return end === text.length ? ALPHA_TAIL_AFTER_BYTE : ALPHA_SPLIT_IN_BYTE_RUN;
    };
    const alphaLength = runLength(offset, isAlpha);
    // Digits right after the letters carry the run on (measured: ABCDEF1234 is A:10),
    // so only a run that stops there stands alone; the mixed run below splits it.
    if (alphaLength >= alphaThreshold(offset + alphaLength) && !isNumeric(text[offset + alphaLength] ?? '')) {
      return { mode: 'A', length: alphaLength };
    }
    let compatibleLength = runLength(offset, isAlnum);
    // A numeric run long enough to pay for its own mode switch ends the mixed run
    // rather than being carried at the alphanumeric rate.
    let splitsBeforeNumeric = false;
    for (let runOffset = offset; runOffset < offset + compatibleLength;) {
      const numeric = isNumeric(text[runOffset]);
      const length = runLength(runOffset, numeric ? isNumeric : isAlpha);
      const endsRun = runOffset + length === offset + compatibleLength;
      if (numeric && length >= (endsRun ? NUMERIC_SPLIT_AT_RUN_END : NUMERIC_SPLIT_MID_RUN)) {
        compatibleLength = runOffset - offset;
        splitsBeforeNumeric = true;
        break;
      }
      runOffset += length;
    }
    const reachesEnd = offset + compatibleLength === text.length;
    if (compatibleLength >= 6 || (compatibleLength >= 4 && reachesEnd)) {
      // End of the last numeric or alphabetic run inside this one that is itself long
      // enough to stand as a segment.
      let lastStrongEnd = 0;
      for (let runOffset = offset; runOffset < offset + compatibleLength;) {
        const numeric = isNumeric(text[runOffset]);
        const length = runLength(runOffset, numeric ? isNumeric : isAlpha);
        if ((numeric && length >= 4) || (!numeric && length >= alphaThreshold(runOffset + length))) {
          lastStrongEnd = runOffset + length - offset;
        }
        runOffset += length;
      }
      // A byte run already under way only gives way to a run carrying one of those;
      // anything weaker stays cheaper as bytes.
      if (endsByteRun && !lastStrongEnd) return null;
      // The weak tail is only folded onward when a byte segment follows it; a run
      // ended by a numeric split keeps its tail.
      if (!reachesEnd && !splitsBeforeNumeric && lastStrongEnd) {
        return { mode: 'A', length: lastStrongEnd };
      }
      return { mode: 'A', length: compatibleLength };
    }
    return null;
  };

  const parts = [];
  for (let offset = 0; offset < text.length;) {
    const preferred = preferredMode(offset, false);
    if (preferred) {
      parts.push(preferred);
      offset += preferred.length;
      continue;
    }
    let end = offset + 1;
    while (end < text.length && !preferredMode(end, true)) end += 1;
    // A run too short for the thresholds is still alphanumeric when every character
    // is: opening a byte segment for it costs more than the mode switch saves.
    const mode = runLength(offset, isAlnum) >= end - offset ? 'A' : 'B';
    parts.push({ mode, length: end - offset });
    offset = end;
  }
  return parts.map(({ mode, length }) => `${mode}:${length}`).join(',');
}

function qrAutoMask(opts) {
  const key = `${opts.text}|${opts.eclevel ?? ''}|${opts.zplmode ?? ''}`;
  const cached = qrMaskCache.get(key);
  if (cached) return cached;

  let bestMask;
  let bestPenalty = Infinity;
  for (let mask = 1; mask <= 8; mask++) {
    try {
      const stack = bwipjs.raw({ ...opts, mask });
      const output = stack.find((entry) => entry && entry.pixs) || stack[0];
      if (!output?.pixs) return undefined;
      const penalty = qrMaskPenalty(+output.pixx, output.pixs);
      if (penalty < bestPenalty) {
        bestPenalty = penalty;
        bestMask = mask;
      }
    } catch {
      // Preserve the existing encode-failure path, including its placeholder.
      return undefined;
    }
  }

  if (qrMaskCache.size >= CACHE_MAX) qrMaskCache.clear();
  if (bestMask) qrMaskCache.set(key, bestMask);
  return bestMask;
}

// Chosen Aztec auto-format ('compact'|'full'), keyed by `text|eclevel`. Probing a
// compact encode runs on every buildBwipOptions call (before the geometry cache),
// so memoise it to keep the extra encode off the hot path.
const aztecFormatCache = new Map();

/**
 * Pick the Aztec symbol format Zebra/Labelary would choose for an auto (d=0)
 * symbol: the smaller compact form when the data fits within its 1–4 layers,
 * otherwise full-range. bwip defaults to full, so we probe a compact encode and
 * fall back to full if it throws (data/eclevel too large for compact).
 */
function aztecAutoFormat(opts) {
  const key = `${opts.text}|${opts.eclevel ?? ''}`;
  const cached = aztecFormatCache.get(key);
  if (cached) return cached;

  let format = 'full';
  try {
    bwipjs.raw({ ...opts, format: 'compact' });
    format = 'compact';
  } catch {
    format = 'full';
  }

  if (aztecFormatCache.size >= CACHE_MAX) aztecFormatCache.clear();
  aztecFormatCache.set(key, format);
  return format;
}

/**
 * Pick the data-column count Zebra/Labelary firmware would choose for an auto
 * (columns=0) PDF417 symbol. bwip-js's own auto-columns runs consistently wider
 * than Zebra, so the on-canvas symbol ends up too wide versus the Labelary
 * preview. Zebra instead sizes the symbol toward a ~2:1 printed width:height
 * aspect, with rows at the PDF417 spec's 3-module height, then chooses the column
 * count whose resulting symbol is closest to that aspect (empirically matches
 * Labelary across security levels 0–8 and a range of data lengths).
 */
function pdf417PreferredColumns(n) {
  let best = null;
  for (let c = 1; c <= 30; c++) {
    const rows = Math.max(3, Math.ceil(n / c));
    if (rows > 90) continue;
    const aspect = (17 * c + 69) / (3 * rows);
    const dev = Math.abs(aspect - 2.06);
    // `<=` breaks near-ties toward more columns, matching Zebra's bias.
    if (!best || dev <= best.dev) best = { c, dev };
  }
  return best ? best.c : 0;
}

/**
 * Data-column count for an auto-column PDF417 whose row count is pinned by ^B7's r:
 * the fewest columns that still hold every codeword in `rows` rows. Verified against
 * Labelary over r = 19…90 on a 289-char payload — the symbol comes back exactly r
 * rows tall and one column wider each time r drops past a codeword boundary.
 * Returns 0 when even the 30-column maximum can't fit the data in r rows, which is
 * the case where the printer emits no symbol at all.
 */
function pdf417ColumnsForRows(n, rows) {
  for (let c = 1; c <= 30; c++) {
    if (c * rows >= n) return c;
  }
  return 0;
}

/**
 * Encode an element with bwip-js and return its raw geometry.
 * @returns {{kind:'linear', sbs:number[], modules:number}
 *          | {kind:'matrix', cols:number, rows:number, pixs:number[]}
 *          | {kind:'error', message:string}}
 */
export function getBarcodeGeometry(element, previewData = {}) {
  // Geometry is measured from the resolved Content: the canvas draws the real
  // encoded symbol, so an unset placeholder falls back to its bare name.
  const data = resolvePlaceholders(element.content, previewData);
  // bwip-js only implements QR Model 2. Rendering that matrix for a Model 1
  // command is actively misleading (and can print data Model 1 cannot hold), so
  // preserve the element for round-trip but leave its canvas geometry empty.
  // Manual Kanji and a countless manual byte field are the same story: the printer
  // draws nothing, so neither does the canvas (see qrPrintsNothing).
  if (resolveSymbology(element) === 'QR'
    && (Number(element.model) === 1 || qrPrintsNothing(element, data))) {
    return { kind: 'empty' };
  }
  // ^BK with nothing encodable left in the body (its start/stop letters live in the
  // k/l params, not the data) prints no symbol at all — verified on Labelary, where
  // ^FDABCD comes back byte-identical to an empty ^FD.
  if (resolveSymbology(element) === 'CODABAR' && !normalizeBarcodeData('CODABAR', data)) {
    return { kind: 'empty' };
  }
  if (resolveSymbology(element) === 'TLC39') return getTlc39Geometry(element, data);
  if (['PDF417', 'MICROPDF417'].includes(resolveSymbology(element)) && element.fieldOrigins?.[0] === null) {
    return { kind: 'empty' };
  }
  const opts = buildBwipOptions(element, data);
  const symbology = resolveSymbology(element);
  // An invalid ^BX quality prints no symbol; it must not silently become ECC 200.
  // Nor may the legacy ECC 000-140 levels, which bwip cannot encode: Labelary prints
  // nothing for them (measured, `^BXN,6,80` and 0/50/100/140 come back blank).
  if (symbology === 'DATAMATRIX' && Number(element.quality ?? 200) !== 200) {
    return { kind: 'empty' };
  }
  // A fixed ^B7 rectangle cannot grow to accommodate excess data. bwip silently
  // increases rows, whereas the printer leaves an overflowing field blank.
  if (symbology === 'PDF417' && element.columns > 0 && opts.rows > 0
    && opts.text.length / 4 + 1 + 2 ** (opts.eclevel + 1) > opts.columns * opts.rows) {
    return { kind: 'empty' };
  }
  // Code 39 & Interleaved 2 of 5 take their wide:narrow ratio from the element (^BY
  // ratio), not bwip. The printer can only print whole dots, so the wide bar is
  // floor(w·r) dots and the *effective* ratio is floor(w·r)/w — not the literal r (see
  // ^BY "Module Width Ratios in Dots"). Using the effective ratio keeps the canvas
  // width in sync with Labelary (e.g. w=2, r=2.3 prints at 2:1, not 2.3:1).
  const nativeWide = NATIVE_WIDE[symbology] || 0;
  // Effective wide:narrow ratio, quantized to whole dots (the printer can only print
  // whole dots, so the wide bar is floor(w·r) dots — see ^BY "Module Width Ratios in
  // Dots"). Drives the NATIVE_WIDE rescale below and Plessey's custom width remap.
  const effRatio = Math.floor((element.width || 2) * (element.ratio || 3)) / (element.width || 2);
  const wnRatio = nativeWide ? effRatio : 0;
  // Plessey isn't in NATIVE_WIDE (its bars use several widths, not one wide value) but is
  // still ratio-sensitive, so fold its effective ratio into the cache key explicitly. The
  // USPS codes (^B5/^BZ) quantize their inter-bar space to whole dots from the ^BY width,
  // so their geometry depends on element.width — fold that in too.
  const ratioKey = symbology === 'PLESSEY' ? effRatio
    : (symbology === 'PLANET' || symbology === 'POSTNET') ? (element.width || 2)
    : symbology === 'GS1DATABAR' ? (element.databarSeparator || 2) : wnRatio;
  // Every option that changes the symbol has to appear here. ^B7's r (opts.rows)
  // is one of them: it sizes the stack independently of the column count, so
  // without it two PDF417s differing only in rows share whichever rendered first.
  const key = `${opts.bcid}|${opts.text}|${opts.eclevel ?? ''}|${opts.zplmode ?? ''}|${opts.columns || ''}|${opts.rows || ''}|${opts.version || ''}|${opts.format || ''}|${opts.layers ?? ''}|${opts.includetext ? 'text' : ''}|${opts.includecheck ? 'chk' : ''}|${opts.checktype || ''}|${opts.mode ?? ''}|${opts.parsefnc ? 'fnc' : ''}|${ratioKey}|${element.hideCheckDigit && !element.printTextAbove ? 'nochk' : ''}`;
  const cached = geomCache.get(key);
  if (cached) return cached;

  let result;
  try {
    const stack = bwipjs.raw(opts);
    const o = stack.find((e) => e && (e.sbs || e.pixs)) || stack[0];
    if (symbology === 'MAXICODE' && o && o.pixs) {
      // bwip's MaxiCode `pixs` is a flat list of set-module indices into the 30×33 hex
      // grid (index = row·30 + col). Keep it as a sparse module list — the renderer
      // draws each as a hexagon and overlays the central bullseye finder.
      result = maxicodeGeometry(o);
    } else if (o && o.pixs) {
      // bwip's pixy is the rendered pixel height, which for PDF417 bakes in a
      // default row multiplier (e.g. 14 module rows reported as pixy=42). pixs is
      // stored at true module resolution, so derive the real row count from it —
      // our own rowHeight/moduleSize handles vertical scaling. (QR/Data Matrix are
      // square so pixy already equals the row count.)
      const cols = +o.pixx;
      const rows = o.pixs.length / cols;
      // Stacked GS1 DataBar rows have non-uniform X-heights that bwip collapses to
      // single module rows; expand them so the matrix renderer matches Labelary.
      result = (symbology === 'GS1DATABAR' && opts.zplraw && expandDatabarComposite(element, o))
        || (symbology === 'GS1DATABAR' && expandStackedDatabar(element, cols, rows, o.pixs))
        || { kind: 'matrix', cols, rows, pixs: o.pixs };
    } else if (o && o.sbs) {
      // bwip-js encodes Code 39 at a fixed 3:1 and Interleaved 2 of 5 at 2:1
      // wide:narrow ratio. Rescale the wide elements (value nativeWide) to the
      // element's effective ^BY ratio (wnRatio, quantized above) so the canvas width
      // matches Labelary; other linear symbologies (Code 128, EAN/UPC) keep bwip's widths.
      let sbs;
      let barXs = null;
      if (symbology === 'PLESSEY') {
        // bwip renders Plessey at a fixed multi-width scheme that's wider than Zebra's;
        // remap each element to Zebra's clean narrow/wide model at the effective ^BY ratio:
        // narrow (bwip 1–2) -> 1, wide (bwip 3–4) -> R, and the lone start/stop element
        // (bwip 5) -> R+1. (Verified against Labelary: "12345" = 148 modules @ratio3 /
        // 111 @ratio2; "1234567" = 180 @ratio3; "ABCDEF" = 164 @ratio3.)
        const R = effRatio;
        sbs = Array.from(o.sbs, (v) => (v <= 2 ? 1 : v <= 4 ? R : R + 1));
      } else if (symbology === 'PLANET' || symbology === 'POSTNET') {
        // Planet Code (^B5) and POSTNET (^BZ) are the same USPS height-modulated family:
        // uniform-width bars, tall vs short. bwip's native bar:space proportion (~1:1.3) is
        // narrower than Zebra's. Labelary renders these with the bar = 1 module (= the ^BY
        // width in dots) and the inter-bar space quantized to whole dots at floor(1.5·^BY)
        // — i.e. pitch = floor(2.5·^BY). That rounds to exactly 1.5 modules only for even
        // ^BY; odd widths are narrower (^BY1 space 1, ^BY3 space 4, ^BY5 space 7, …), so a
        // fixed 1.5 over-widens the odd module widths. Compute the space from element.width.
        const wDots = element.width || 2;
        const spaceDots = Math.floor(1.5 * wDots);
        const spaceModules = spaceDots / wDots;
        const narrow = Math.min(...o.sbs);
        sbs = Array.from(o.sbs, (v) => (v === narrow ? 1 : spaceModules));
        // Derive every bar origin from its index instead of accumulating the
        // fractional module-space width. This mirrors printer rasterization and
        // prevents float drift at odd ^BY widths.
        const pitchDots = wDots + spaceDots;
        const barCount = Math.ceil(sbs.length / 2);
        // Measured on Labelary across ^BY1-13: only ^BY3 prints its first space a dot
        // narrower (3, then 4s), so every bar after the first sits one dot to the left.
        const lead = wDots === 3 ? 1 : 0;
        if (lead && sbs.length > 1) sbs[1] -= lead / wDots;
        barXs = Array.from({ length: barCount }, (_, i) => (i ? i * pitchDots - lead : 0) / wDots);
      } else {
        sbs = wnRatio && wnRatio !== nativeWide
          ? Array.from(o.sbs, (v) => (v === nativeWide ? wnRatio : v))
          : o.sbs;
      }
      // Exclude bwip's trailing space: Labelary anchors and centres on ink width.
      const inked = sbs.length - (sbs.length % 2 === 0 ? 1 : 0);
      let modules = 0;
      for (let i = 0; i < inked; i++) modules += sbs[i];
      // ean2/ean5 add-ons: bwip uniformly shrinks every bar (bhs≈0.77, bbs≈-0.07) to
      // reserve space above the bars for the digits. Zebra/Labelary instead treat
      // ^BS's h as the full bar height and place the HRI outside it (verified on
      // Labelary: h=100 → 100-dot bars), so drop the shrink and render full-height bars.
      const isUpcEanExt = symbology === 'UPCEANEXT';
      // Planet Code / POSTNET bar heights ARE the data (tall vs short). bwip reports
      // absolute heights (tall 0.125, short 0.05); normalize to ratios of element.height
      // so the tall bars fill h and the short bars are 0.4·h (verified on Labelary:
      // h=100 -> 100-dot tall bars, 40-dot short bars). Bars sit on a common baseline (bbs=0).
      // GS1 DataBar linear variants are uniform full-height bars on ^BR (Labelary
      // renders ^BR h as the full bar height). bwip instead reports half-height bars
      // (bhs≈0.46) for omnidirectional readability, so drop bhs/bbs and draw full height.
      const isDatabar = symbology === 'GS1DATABAR';
      let bhs = !isUpcEanExt && !isDatabar && Array.isArray(o.bhs) ? o.bhs : null;
      if ((symbology === 'PLANET' || symbology === 'POSTNET') && bhs) {
        const tall = Math.max(...bhs);
        bhs = Array.from(bhs, (v) => v / tall);
      }
      result = {
        kind: 'linear',
        sbs,
        modules,
        bhs,
        bbs: !isUpcEanExt && !isDatabar && Array.isArray(o.bbs) ? o.bbs : null,
        barXs,
        // Only trust bwip's text positions when we asked for them (includetext,
        // i.e. EAN13/UPCA). Without it bwip still emits a degenerate entry with a
        // null y-offset for Code 128/39; treating that as positioned text draws it
        // over the bars. Leaving txt null lets the renderer draw centered text below.
        txt: (opts.includetext && Array.isArray(o.txt) && o.txt.length > 0)
          // ^BU/^B9 e=N drops the trailing check digit from a line below the bars; above
          // them Labelary still prints it (measured on both).
          ? (element.hideCheckDigit && !element.printTextAbove ? o.txt.slice(0, -1) : o.txt)
          : null,
      };
    } else {
      result = { kind: 'error', message: 'No barcode geometry produced' };
    }
  } catch (e) {
    const message = String((e && e.message) || e);
    // Like the fixed rectangle above: measured, `^B7N,4,8,4` with 150 characters (512
    // error codewords in at most 4x90) prints nothing at all, and neither does a ^BF
    // whose fixed mode is too small for its data (`^BFN,5,1` with 34 characters).
    const overflowed = (symbology === 'PDF417' && message.includes('pdf417insufficientCapacity'))
      || (symbology === 'MICROPDF417' && message.includes('micropdf417noValidSymbol'));
    result = overflowed
      ? { kind: 'empty' }
      : { kind: 'error', message };
  }

  if (geomCache.size >= CACHE_MAX) geomCache.clear();
  geomCache.set(key, result);
  return result;
}
