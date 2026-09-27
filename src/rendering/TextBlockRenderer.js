// Text Block Renderer
// Renders TEXTBLOCK elements on canvas with word wrapping and truncation

import { resolveFontLineHeight, resolveFontMetrics, resolveBaselinePlacement, wrapStyledText, drawSpacedText } from '../utils/fontMetrics.js';
import { drawWithReverse } from './reverseOverlay.js';
import { effectiveCharGap } from '../utils/fieldParameter.js';
import { resolvePlaceholders } from '../utils/placeholders.js';

/**
 * Renderer for TEXTBLOCK elements (^TB command)
 */
export class TextBlockRenderer {
  /**
   * Render a TEXTBLOCK element on canvas
   * @param {CanvasRenderingContext2D} ctx - Canvas context
   * @param {HTMLCanvasElement} canvas - Canvas element (for reverse overlay)
   * @param {Object} element - TEXTBLOCK element
   * @param {Object} labelSettings - Label settings
   * @param {Object} transform - Transform parameters {scale, homeX, homeY, labelTop}
   */
  render(ctx, canvas, element, labelSettings, transform) {
    const { scale, homeX, homeY, labelTop } = transform;

    const blockWidth = element.blockWidth * scale;
    const blockHeight = element.blockHeight * scale;

    const fontMetrics = resolveFontMetrics(element, labelSettings, scale);
    const { fontConfig, fontSize, fontWidth, scaleX } = fontMetrics;
    const font = `${fontConfig.weight} ${fontSize}px ${fontConfig.family}`;

    const x = (element.x + homeX) * scale;
    const y = (element.y + homeY + labelTop) * scale;
    const fontXOffset = fontWidth * (fontConfig.xOffset || 0);

    const { baseline, fillY, nudge: yOffset } = resolveBaselinePlacement(fontMetrics, scale);
    ctx.font = font;
    ctx.textBaseline = baseline;
    ctx.letterSpacing = fontConfig.letterSpacing ? `${fontConfig.letterSpacing * fontSize}px` : '0px';
    ctx.wordSpacing = fontConfig.wordSpacing ? `${fontConfig.wordSpacing * fontSize}px` : '0px';

    const raw = resolvePlaceholders(element.content, labelSettings?.previewData);
    const text = fontConfig.uppercase ? raw.toUpperCase() : fontConfig.filterLowercase ? raw.replace(/[a-z]/g, ' ') : raw;

    // ^FP's gap widens every advance and so moves the wrap points — measured on
    // Labelary, ^TB honours the gap exactly as ^FB does. (It ignores the vertical and
    // reverse directions outright, which is why only the gap is read here.)
    const charGap = (effectiveCharGap(element) * scale) / scaleX;

    // Wrap with hard-break; ^TB uses a constant block width for every line. Measured
    // on Labelary, and unlike ^FB, it keeps leading spaces and also breaks after , - /.
    const lines = wrapStyledText(ctx, text, fontConfig, fontSize, scaleX, () => blockWidth, charGap,
      { keepLeadingSpace: true, breakAfter: /(?<=[,\/-])/ });

    // ^TB truncates at the block height, but a line that starts inside the block still
    // prints, clipped at its bottom edge: measured, ^AFN,26 in a 40-dot block shows two
    // lines, the second cut at 40, and a 26-dot block shows one.
    const baseLineHeight = resolveFontLineHeight(fontMetrics, 1, scale, 'textBlockLineHeightRatio', 'fontSize');
    const maxVisibleLines = Math.max(1, Math.ceil(blockHeight / baseLineHeight));
    const visibleLines = lines.slice(0, maxVisibleLines);

    const orientation = element.orientation || 'N';

    // Helper to draw visible lines at local coordinates (0,0 based)
    const drawLines = (targetCtx, offsetX, offsetY, color) => {
      targetCtx.fillStyle = color;
      targetCtx.font = font;
      targetCtx.textBaseline = baseline;
      targetCtx.letterSpacing = fontConfig.letterSpacing ? `${fontConfig.letterSpacing * fontSize}px` : '0px';
      targetCtx.wordSpacing = fontConfig.wordSpacing ? `${fontConfig.wordSpacing * fontSize}px` : '0px';

      visibleLines.forEach((line, i) => {
        const lineY = offsetY + (i * baseLineHeight) + yOffset;

        targetCtx.save();
        targetCtx.translate(offsetX + fontXOffset, lineY);
        targetCtx.scale(scaleX, 1);
        drawSpacedText(targetCtx, line, 0, fillY, fontConfig, fontSize, charGap);
        targetCtx.restore();
      });
    };

    // Screen-space bounding box (swapped for R/B orientations)
    let bboxW = blockWidth, bboxH = blockHeight;
    if (orientation === 'R' || orientation === 'B') {
      bboxW = blockHeight;
      bboxH = blockWidth;
    }

    // Helper to apply rotation transform on a context
    const applyRotation = (targetCtx, originX, originY) => {
      if (orientation === 'R') {
        targetCtx.translate(originX + blockHeight, originY);
        targetCtx.rotate(Math.PI / 2);
      } else if (orientation === 'I') {
        targetCtx.translate(originX + blockWidth, originY + blockHeight);
        targetCtx.rotate(Math.PI);
      } else if (orientation === 'B') {
        targetCtx.translate(originX, originY + blockWidth);
        targetCtx.rotate(-Math.PI / 2);
      } else {
        targetCtx.translate(originX, originY);
      }
    };

    const drawShape = (targetCtx, color) => {
      targetCtx.save();
      applyRotation(targetCtx, x, y);
      // Only the bottom edge is measured; the browser font's ink can rise a hair
      // above the block top, which the printer's cell never does.
      targetCtx.beginPath();
      targetCtx.rect(-blockWidth, -blockHeight, 3 * blockWidth, 2 * blockHeight);
      targetCtx.clip();
      drawLines(targetCtx, 0, 0, color);
      targetCtx.restore();
    };

    drawWithReverse(ctx, canvas, { x, y, width: bboxW, height: bboxH }, drawShape, {
      reverse: element.reverse,
      color: '#000000',
      transparentBackground: transform.transparentBackground,
      padding: Math.ceil(fontSize * Math.max(1, scaleX))
    });
  }
}
