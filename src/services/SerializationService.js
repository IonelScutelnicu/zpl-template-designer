// Serialization Service
// Handles element and application state serialization/deserialization

import { TextElement } from '../elements/TextElement.js';
import { BarcodeElement } from '../elements/BarcodeElement.js';
import { BoxElement } from '../elements/BoxElement.js';
import { FieldBlockElement } from '../elements/FieldBlockElement.js';
import { QRCodeElement } from '../elements/QRCodeElement.js';
import { LineElement } from '../elements/LineElement.js';
import { DiagonalLineElement } from '../elements/DiagonalLineElement.js';
import { CircleElement } from '../elements/CircleElement.js';
import { TextBlockElement } from '../elements/TextBlockElement.js';
import { GraphicFieldElement } from '../elements/GraphicFieldElement.js';
import { GraphicSymbolElement } from '../elements/GraphicSymbolElement.js';
import { RawElement } from '../elements/RawElement.js';
import { normalizeElementFontSize } from '../utils/zplFontSnap.js';
import { toPlaceholder } from '../utils/placeholders.js';

/**
 * Element Content from a serialized element, upgrading the pre-Content format
 * (a bare `placeholder` name plus a separate sample value) to a single template
 * string. Kept permanently: user-saved templates, Drive templates and old share
 * URLs still carry the old shape. Seeding Preview Data with the old sample value
 * is the template-level half of the migration — see migrateTemplate().
 */
function elementContent(data) {
  if (data.content !== undefined) return data.content;
  if (data.placeholder) return toPlaceholder(data.placeholder);
  return data.previewText ?? data.previewData ?? '';
}

/**
 * Service for serializing and deserializing elements and application state
 */
export class SerializationService {
  /**
   * Serialize an element without its ID (for copy/paste)
   * @param {Object} element - Element to serialize
   * @returns {Object|null} Serialized element data without ID
   */
  serializeElement(element) {
    if (!element) return null;
    const data = JSON.parse(JSON.stringify(element));
    delete data.id;
    return data;
  }

  /**
   * Serialize an element with its ID (for state persistence)
   * @param {Object} element - Element to serialize
   * @returns {Object|null} Serialized element data with ID
   */
  serializeElementWithId(element) {
    if (!element) return null;
    const data = JSON.parse(JSON.stringify(element));
    data.id = element.id;
    return data;
  }

  /**
   * Create an element instance from serialized data
   * @param {Object} data - Serialized element data
   * @param {Object} options - Options for deserialization
   * @param {boolean} options.keepId - Whether to preserve the original ID
   * @returns {Object|null} Element instance or null if invalid
   */
  createElementFromData(data, options = {}) {
    if (!data || !data.type) return null;

    const { keepId = false } = options;
    let element = null;

    switch (data.type) {
      case 'TEXT':
        element = new TextElement(
          data.x,
          data.y,
          elementContent(data),
          data.fontSize,
          data.fontWidth,
          data.fontId,
          data.orientation,
          data.reverse,
          data.fieldHex,
          data.printDirection,
          data.charGap
        );
        break;

      case 'BARCODE':
        element = new BarcodeElement(
          data.x,
          data.y,
          elementContent(data),
          data.height,
          data.width,
          data.ratio,
          data.showText,
          data.reverse,
          data.symbology,
          data.checkDigit,
          data.orientation,
          data.printTextAbove,
          data.fieldHex,
          data.startChar,
          data.stopChar,
          data.msiCheckMode,
          data.msiCheckInText,
          data.code128Subset,
          data.code128Mode,
          data.hideCheckDigit
        );
        break;

      case 'QRCODE':
        element = new QRCodeElement({ ...data, content: elementContent(data) });
        if (data.symbology === 'TLC39') {
          element.tlc39Code39Width = data.tlc39Code39Width || data.moduleWidth || 2;
          element.tlc39Ratio = data.tlc39Ratio || 3;
          element.tlc39Code39Height = data.tlc39Code39Height || data.rowHeight || 40;
          element.tlc39MicroPdfWidth = data.tlc39MicroPdfWidth || element.tlc39Code39Width;
          element.tlc39MicroPdfRowHeight = data.tlc39MicroPdfRowHeight || element.tlc39MicroPdfWidth;
        }
        break;

      case 'BOX':
        element = new BoxElement(
          data.x,
          data.y,
          data.width,
          data.height,
          data.thickness,
          data.color,
          data.rounding,
          data.reverse
        );
        break;

      case 'FIELDBLOCK':
        element = new FieldBlockElement(
          data.x,
          data.y,
          elementContent(data),
          data.fontSize,
          data.fontWidth,
          data.blockWidth,
          data.maxLines,
          data.lineSpacing,
          data.justification,
          data.hangingIndent,
          data.fontId,
          data.reverse,
          data.orientation,
          data.fieldHex,
          data.printDirection,
          data.charGap
        );
        break;

      case 'TEXTBLOCK':
        element = new TextBlockElement(
          data.x,
          data.y,
          elementContent(data),
          data.fontSize,
          data.fontWidth,
          data.blockWidth,
          data.blockHeight,
          data.fontId,
          data.reverse,
          data.orientation,
          data.fieldHex,
          data.printDirection,
          data.charGap
        );
        break;

      case 'LINE':
        element = new LineElement(
          data.x,
          data.y,
          data.width,
          data.thickness,
          data.orientation,
          data.color,
          data.rounding,
          data.reverse
        );
        break;

      case 'DIAGONALLINE':
        element = new DiagonalLineElement(
          data.x,
          data.y,
          data.width,
          data.height,
          data.thickness,
          data.color,
          data.orientation,
          data.reverse
        );
        break;

      case 'CIRCLE':
        element = new CircleElement(
          data.x,
          data.y,
          data.width,
          data.height,
          data.thickness,
          data.color,
          data.reverse,
          data.aspectLocked ?? true
        );
        break;

      case 'GRAPHICSYMBOL':
        element = new GraphicSymbolElement(
          data.x,
          data.y,
          data.symbol,
          data.height,
          data.width,
          data.orientation,
          data.reverse
        );
        break;

      case 'GRAPHIC': {
        let bytes = null;
        if (data.bytes instanceof Uint8Array) {
          bytes = data.bytes;
        } else if (data.bytesB64) {
          try {
            const bin = atob(data.bytesB64);
            bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          } catch {
            bytes = null;
          }
        }
        // Reject anything that isn't a data: image URL — guards against a
        // malicious save file slipping in javascript: or external http(s)
        // URLs that the renderer would later embed in <img>.
        const safeSourceDataUrl = (typeof data.sourceDataUrl === 'string' && data.sourceDataUrl.startsWith('data:image/'))
          ? data.sourceDataUrl
          : null;
        element = new GraphicFieldElement(data.x, data.y, {
          sourceDataUrl: safeSourceDataUrl,
          // A recall element carries no raster; syncRecallGraphics resolves it
          // from labelSettings.storedGraphics after the state is restored.
          graphicPath: data.graphicPath || null,
          recall: data.recall,
          magX: data.magX,
          magY: data.magY,
          widthDots: data.widthDots || 0,
          heightDots: data.heightDots || 0,
          bytesPerRow: data.bytesPerRow || 0,
          threshold: data.threshold ?? 128,
          encodingFormat: data.encodingFormat || 'A',
          bytes,
          opaqueRaw: data.opaqueRaw || null,
          crcWarning: data.crcWarning || false,
          orientation: data.orientation,
          reverse: data.reverse || false,
        });
        break;
      }

      case 'RAW':
        element = new RawElement(data.text);
        break;

      default:
        console.warn(`Unknown element type: ${data.type}`);
        return null;
    }

    if (!element) return null;

    // Copy only own properties from data to element (prevents prototype pollution)
    for (const key of Object.keys(data)) {
      // Don't clobber the typed Uint8Array (`bytes`) we set in the GRAPHIC
      // constructor; bytesB64 is the JSON-only form. sourceDataUrl is also
      // sanitized in the constructor — skip it here so the unsanitized raw
      // value can't slip back in.
      // graphicPath is normalized and magX/magY clamped in the constructor —
      // skip them so a hand-edited template can't put raw values back.
      if (data.type === 'GRAPHIC' && (key === 'bytesB64' || key === 'bytes' || key === 'sourceDataUrl'
        || key === 'graphicPath' || key === 'recall' || key === 'magX' || key === 'magY')) continue;
      // `text` is type-checked in the RawElement constructor — skip it so a
      // hand-edited JSON file can't put a non-string back on the element and
      // break render().
      if (data.type === 'RAW' && key === 'text') continue;
      // ^GB dimensions are clamped to the command's minimums in the BOX/LINE
      // constructors — skip them so an out-of-range value from an
      // imported label or a hand-edited template can't slip back in.
      if ((data.type === 'BOX' || data.type === 'LINE')
        && (key === 'width' || key === 'height' || key === 'thickness')) continue;
      // QRCodeElement validates byHeight; qrYOffset was a zero-only legacy field.
      // Never copy either raw JSON value back over the validated/default result.
      if (data.type === 'QRCODE' && (key === 'byHeight' || key === 'qrYOffset')) continue;
      element[key] = data[key];
    }

    // Invariant: a shape whose width and height differ is an ellipse, not a
    // circle. Force its aspect lock open so render() emits ^GE (independent
    // dimensions) instead of ^GC (which ignores height). Runs after the copy
    // loop above so it overrides any inconsistent saved aspectLocked value.
    if (element.aspectLocked && element.width !== element.height) {
      element.aspectLocked = false;
    }

    // Snap bitmap-font sizes to the allowed grid (no-op for scalable/non-text
    // elements). options.labelFontId is the label default, used to resolve the
    // effective font when the element inherits it (fontId === ''); options.customFonts
    // is the ^CW list, so an ID a downloaded font took over keeps its free size.
    normalizeElementFontSize(element, options.labelFontId, options.customFonts);

    // Generate new ID if not keeping original
    if (!keepId) {
      element.id = Date.now() + Math.random();
    }

    return element;
  }

  /**
   * Serialize complete application state
   * @param {Array} elements - Array of elements
   * @param {Object} labelSettings - Label configuration
   * @returns {Object} Serialized application state
   */
  serializeAppState(elements, labelSettings) {
    return {
      elements: elements.map(el => this.serializeElementWithId(el)),
      labelSettings: JSON.parse(JSON.stringify(labelSettings))
    };
  }

  /**
   * Upgrade a template from the pre-Content format. Elements carried a bare
   * `placeholder` name alongside a sample value; the name becomes a placeholder in the
   * element's Content and the sample value seeds the label's Preview Data. This is
   * the template-level half of the migration (Preview Data is label-level, so it
   * cannot be seeded from the per-element elementContent()).
   * @param {Object} template - Template to upgrade in place
   * @returns {Object} The same template
   */
  migrateTemplate(template) {
    if (!template || !Array.isArray(template.elements)) return template;

    const seeded = {};
    for (const element of template.elements) {
      if (!element || !element.placeholder) continue;
      const sample = element.previewText ?? element.previewData;
      if (sample) seeded[element.placeholder] = sample;
    }
    if (Object.keys(seeded).length === 0) return template;

    // Values already in the template win — this only fills the gaps.
    template.labelSettings = {
      ...template.labelSettings,
      previewData: { ...seeded, ...(template.labelSettings?.previewData || {}) }
    };
    return template;
  }

  /**
   * Validate template structure
   * @param {Object} template - Template data to validate
   * @returns {Object} Validation result { valid: boolean, errors: string[] }
   */
  validateTemplate(template) {
    const errors = [];

    if (!template) {
      errors.push('Template is null or undefined');
      return { valid: false, errors };
    }

    if (!template.elements || !Array.isArray(template.elements)) {
      errors.push('Missing or invalid elements array');
    }

    if (!template.labelSettings || typeof template.labelSettings !== 'object') {
      errors.push('Missing or invalid label settings');
    }

    // Validate required label settings fields
    const requiredSettings = ['width', 'height', 'dpmm'];
    if (template.labelSettings) {
      for (const field of requiredSettings) {
        if (template.labelSettings[field] === undefined) {
          errors.push(`Missing required label setting: ${field}`);
        }
      }
    }

    // Validate element types
    const validTypes = ['TEXT', 'TEXTBLOCK', 'BARCODE', 'QRCODE', 'BOX', 'LINE', 'DIAGONALLINE', 'FIELDBLOCK', 'CIRCLE', 'GRAPHIC', 'GRAPHICSYMBOL', 'RAW'];
    if (template.elements && Array.isArray(template.elements)) {
      template.elements.forEach((el, index) => {
        if (!el.type) {
          errors.push(`Element ${index} is missing type`);
        } else if (!validTypes.includes(el.type)) {
          errors.push(`Element ${index} has invalid type: ${el.type}`);
        }
      });
    }

    return {
      valid: errors.length === 0,
      errors
    };
  }

  /**
   * Export template to JSON string
   * @param {Array} elements - Array of elements
   * @param {Object} labelSettings - Label configuration
   * @returns {string} JSON string representation
   */
  exportTemplate(elements, labelSettings) {
    const template = this.serializeAppState(elements, labelSettings);
    return JSON.stringify(template, null, 2);
  }

  /**
   * Import template from JSON string
   * @param {string} jsonString - JSON string to parse
   * @returns {Object} Parsed template or null if invalid
   */
  importTemplate(jsonString) {
    try {
      const template = JSON.parse(jsonString);
      const validation = this.validateTemplate(template);

      if (!validation.valid) {
        throw new Error(validation.errors.join(', '));
      }

      return template;
    } catch (error) {
      console.error('Failed to import template:', error);
      return null;
    }
  }
}
