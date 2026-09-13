import { CanvasRenderer } from '../canvas-renderer.js';
import { SerializationService } from '../services/SerializationService.js';
import { DEFAULT_FONT_ID } from '../config/constants.js';
import { syncRecallGraphics } from '../utils/storedGraphics.js';

const serializationService = new SerializationService();

export function renderTemplateThumb(rawElements, labelSettings, maxSize) {
  maxSize = maxSize || 400;

  const elements = rawElements
    .map(function (data) { return serializationService.createElementFromData(data, { keepId: true, labelFontId: (labelSettings || {}).fontId || DEFAULT_FONT_ID, customFonts: (labelSettings || {}).customFonts }); })
    .filter(function (el) { return el !== null; });

  // ^XG / ^IM elements carry no raster of their own — resolve them against the
  // template's graphic storage or the thumbnail shows empty placeholders.
  syncRecallGraphics(elements, labelSettings);

  const offscreen = document.createElement('canvas');
  const renderer = new CanvasRenderer(offscreen);
  renderer.renderCanvas(elements, labelSettings, null);

  const src = renderer.canvas;
  if (!src.width || !src.height) return null;

  const scale = Math.min(maxSize / src.width, maxSize / src.height, 1);
  const w = Math.round(src.width * scale);
  const h = Math.round(src.height * scale);

  const thumb = document.createElement('canvas');
  thumb.width = w;
  thumb.height = h;
  thumb.getContext('2d').drawImage(src, 0, 0, w, h);

  return thumb.toDataURL('image/png');
}
