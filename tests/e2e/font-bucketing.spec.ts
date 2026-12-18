import { test, expect } from '../fixtures';
import { ElementsPanel, PropertiesPanel, Canvas, ZPLOutput, openTab } from '../page-objects';

test.describe('ZPL bitmap font bucketing', () => {

    // ============== snapBitmapFontSize pure-function tests ==============
    test.describe('snapBitmapFontSize() helper', () => {
        test.beforeEach(async ({ page }) => {
            await page.goto('/?e2e=1');
        });

        test('Font A: magStep=9 → rendered cap height capStep(7)·round(h/9)', async ({ page }) => {
            const result = await page.evaluate(async () => {
                const { snapBitmapFontSize } = await import('/src/utils/zplFontSnap.js');
                return [1, 9, 13, 14, 18, 22, 23, 27, 31, 32, 40, 41].map(h => ({
                    h,
                    snapped: snapBitmapFontSize('A', h, 5).height,
                }));
            });
            expect(result).toEqual([
                { h: 1,  snapped: 7 },   // n=1
                { h: 9,  snapped: 7 },   // n=1
                { h: 13, snapped: 7 },   // n=1
                { h: 14, snapped: 14 },  // n=2
                { h: 18, snapped: 14 },  // n=2
                { h: 22, snapped: 14 },  // n=2
                { h: 23, snapped: 21 },  // n=3
                { h: 27, snapped: 21 },  // n=3
                { h: 31, snapped: 21 },  // n=3
                { h: 32, snapped: 28 },  // n=4
                { h: 40, snapped: 28 },  // n=4
                { h: 41, snapped: 35 },  // n=5
            ]);
        });

        test('Font A snaps width independently: advStep(6)·round(w/5)', async ({ page }) => {
            const result = await page.evaluate(async () => {
                const { snapBitmapFontSize } = await import('/src/utils/zplFontSnap.js');
                return [1, 5, 7, 8, 10, 12, 13, 15, 17, 18].map(w => ({
                    w,
                    snapped: snapBitmapFontSize('A', 18, w).width,
                }));
            });
            expect(result).toEqual([
                { w: 1,  snapped: 6 },   // m=1
                { w: 5,  snapped: 6 },   // m=1
                { w: 7,  snapped: 6 },   // m=1
                { w: 8,  snapped: 12 },  // m=2
                { w: 10, snapped: 12 },  // m=2
                { w: 12, snapped: 12 },  // m=2
                { w: 13, snapped: 18 },  // m=3
                { w: 15, snapped: 18 },  // m=3
                { w: 17, snapped: 18 },  // m=3
                { w: 18, snapped: 24 },  // m=4
            ]);
        });

        test('Font B: magStep=11 → rendered cap height capStep(11)·round(h/11)', async ({ page }) => {
            const result = await page.evaluate(async () => {
                const { snapBitmapFontSize } = await import('/src/utils/zplFontSnap.js');
                return [11, 16, 17, 22, 27, 28].map(h => ({
                    h,
                    snapped: snapBitmapFontSize('B', h, 7).height,
                }));
            });
            expect(result).toEqual([
                { h: 11, snapped: 11 },  // n=1
                { h: 16, snapped: 11 },  // n=1
                { h: 17, snapped: 22 },  // n=2
                { h: 22, snapped: 22 },  // n=2
                { h: 27, snapped: 22 },  // n=2
                { h: 28, snapped: 33 },  // n=3
            ]);
        });

        test('Font E: magStep=28 → rendered cap height capStep(20)·round(h/28)', async ({ page }) => {
            const result = await page.evaluate(async () => {
                const { snapBitmapFontSize } = await import('/src/utils/zplFontSnap.js');
                return [14, 28, 41, 42, 56].map(h => ({
                    h,
                    snapped: snapBitmapFontSize('E', h, 15).height,
                }));
            });
            expect(result).toEqual([
                { h: 14, snapped: 20 },  // n=1 (round(0.5)=1)
                { h: 28, snapped: 20 },  // n=1
                { h: 41, snapped: 20 },  // n=1
                { h: 42, snapped: 40 },  // n=2
                { h: 56, snapped: 40 },  // n=2
            ]);
        });

        test('Font E canvas y-offset scales with bitmap magnification', async ({ page }) => {
            const result = await page.evaluate(async () => {
                const { resolveBaselinePlacement, resolveFontMetrics } = await import('/src/utils/fontMetrics.js');
                const labelSettings = {
                    fontId: 'A',
                    defaultFontHeight: 18,
                    defaultFontWidth: 0,
                    customFonts: [],
                };
                return [28, 168].map(fontSize => {
                    const metrics = resolveFontMetrics({ fontId: 'E', fontSize, fontWidth: 15 }, labelSettings, 1);
                    const placement = resolveBaselinePlacement(metrics, 1);
                    return { fontSize, snappedHeight: metrics.snappedHeight, nudge: placement.nudge };
                });
            });
            expect(result).toEqual([
                { fontSize: 28, snappedHeight: 20, nudge: 3 },
                { fontSize: 168, snappedHeight: 120, nudge: 18 },
            ]);
        });

        test('Fonts P-V use the documented cell grids and independent width magnification', async ({ page }) => {
            const result = await page.evaluate(async () => {
                const { getBitmapFontAllowedSizes, snapBitmapFontSize } = await import('/src/utils/zplFontSnap.js');
                const { ZPL_FONTS } = await import('/src/config/constants.js');
                // Cell height × cell width, straight from Zebra's font matrix.
                const fonts = [
                    ['P', 20, 18],
                    ['Q', 28, 24],
                    ['R', 35, 31],
                    ['S', 40, 35],
                    ['T', 48, 42],
                    ['U', 59, 53],
                    ['V', 80, 71],
                ] as const;
                return fonts.map(([id, baseH, baseW]) => {
                    const allowed = getBitmapFontAllowedSizes(id)!;
                    const cell = ZPL_FONTS[id].bitmap;
                    // Ask for height magnification 2 and width magnification 3 in one call:
                    // each axis must resolve off its own step (magStep / magWidthStep)
                    // rather than the width following the height. Reported as multiples of
                    // the font's rendered steps, so retuning the render calibration
                    // (capStep / advStep) doesn't rewrite this expectation.
                    const rendered = snapBitmapFontSize(id, baseH * 2, baseW * 3);
                    return {
                        id,
                        first: [allowed.heights[0], allowed.widths[0]],
                        last: [allowed.heights.at(-1), allowed.widths.at(-1)],
                        heightMag: Number((rendered.height / cell.capStep).toFixed(6)),
                        widthMag: Number((rendered.width / cell.advStep).toFixed(6)),
                    };
                });
            });
            expect(result).toEqual([
                { id: 'P', first: [20, 18], last: [200, 180], heightMag: 2, widthMag: 3 },
                { id: 'Q', first: [28, 24], last: [280, 240], heightMag: 2, widthMag: 3 },
                { id: 'R', first: [35, 31], last: [350, 310], heightMag: 2, widthMag: 3 },
                { id: 'S', first: [40, 35], last: [400, 350], heightMag: 2, widthMag: 3 },
                { id: 'T', first: [48, 42], last: [480, 420], heightMag: 2, widthMag: 3 },
                { id: 'U', first: [59, 53], last: [590, 530], heightMag: 2, widthMag: 3 },
                { id: 'V', first: [80, 71], last: [800, 710], heightMag: 2, widthMag: 3 },
            ]);
        });

        test('magnification clamps at maxMag=10', async ({ page }) => {
            const result = await page.evaluate(async () => {
                const { snapBitmapFontSize } = await import('/src/utils/zplFontSnap.js');
                // Font B: 11·10 = 110 cap height, 9·10 = 90 advance, regardless of how large.
                return [200, 500, 1000].map(h => snapBitmapFontSize('B', h, 0));
            });
            expect(result).toEqual([
                { height: 110, width: 90 },
                { height: 110, width: 90 },
                { height: 110, width: 90 },
            ]);
        });

        test('no explicit width → width magnification follows height (natural)', async ({ page }) => {
            const result = await page.evaluate(async () => {
                const { snapBitmapFontSize } = await import('/src/utils/zplFontSnap.js');
                // Font B n=round(46/11)=4 → cap 44, advance 9·4=36.
                return snapBitmapFontSize('B', 46, 0);
            });
            expect(result).toEqual({ height: 44, width: 36 });
        });

        test('Font 0 (scalable) passes through unchanged', async ({ page }) => {
            const result = await page.evaluate(async () => {
                const { snapBitmapFontSize } = await import('/src/utils/zplFontSnap.js');
                return [10, 14, 18, 23, 100].map(h => snapBitmapFontSize('0', h, h));
            });
            expect(result).toEqual([
                { height: 10,  width: 10 },
                { height: 14,  width: 14 },
                { height: 18,  width: 18 },
                { height: 23,  width: 23 },
                { height: 100, width: 100 },
            ]);
        });

        test('unknown fontId passes through unchanged', async ({ page }) => {
            const result = await page.evaluate(async () => {
                const { snapBitmapFontSize } = await import('/src/utils/zplFontSnap.js');
                return snapBitmapFontSize('Z', 14, 7);
            });
            expect(result).toEqual({ height: 14, width: 7 });
        });

        test('zero and negative input still snap to magnification 1 minimum', async ({ page }) => {
            const result = await page.evaluate(async () => {
                const { snapBitmapFontSize } = await import('/src/utils/zplFontSnap.js');
                return [0, -1, -5].map(v => snapBitmapFontSize('A', v, v));
            });
            // Math.max(1, round(...)) clamps to magnification 1; non-positive width
            // is treated as "no width" so the advance follows the height (capStep 7, advStep 6).
            expect(result).toEqual([
                { height: 7, width: 6 },
                { height: 7, width: 6 },
                { height: 7, width: 6 },
            ]);
        });

        test('per-font line height resolves from configured ratios', async ({ page }) => {
            const result = await page.evaluate(async () => {
                const { resolveFontLineHeight, resolveFontMetrics } = await import('/src/utils/fontMetrics.js');
                const { ZPL_FONTS } = await import('/src/config/constants.js');
                const labelSettings = { fontId: '0', defaultFontHeight: 20, defaultFontWidth: 0 };

                const fontA = resolveFontMetrics({ fontId: 'A', fontSize: 18, fontWidth: 10 }, labelSettings, 1);
                const fontB = resolveFontMetrics({ fontId: 'B', fontSize: 22, fontWidth: 14 }, labelSettings, 1);
                const fontE = resolveFontMetrics({ fontId: 'E', fontSize: 28, fontWidth: 15 }, labelSettings, 1);

                return {
                    aField: resolveFontLineHeight(fontA, 1.0),
                    aTextBlock: resolveFontLineHeight(fontA, 1, 1, 'textBlockLineHeightRatio', 'fontSize'),
                    bField: resolveFontLineHeight(fontB, 1.0),
                    eField: resolveFontLineHeight(fontE, 1.0),
                    expectedAField: fontA.snappedHeight * ZPL_FONTS.A.lineHeightRatio,
                    expectedATextBlock: fontA.fontSize * ZPL_FONTS.A.textBlockLineHeightRatio,
                    expectedBField: fontB.snappedHeight * ZPL_FONTS.B.lineHeightRatio,
                    expectedEField: fontE.snappedHeight * ZPL_FONTS.E.lineHeightRatio,
                };
            });

            expect(result.aField).toBeCloseTo(result.expectedAField, 2);
            expect(result.aTextBlock).toBeCloseTo(result.expectedATextBlock, 2);
            expect(result.bField).toBeCloseTo(result.expectedBField, 2);
            expect(result.eField).toBeCloseTo(result.expectedEField, 2);
        });
    });

    // ============== Canvas rendering snaps to bucket ==============
    test.describe('Canvas rendering snaps bitmap-font sizes', () => {
        let elementsPanel: ElementsPanel;
        let propertiesPanel: PropertiesPanel;
        let canvas: Canvas;

        test.beforeEach(async ({ page }) => {
            await page.goto('/?e2e=1');
            elementsPanel = new ElementsPanel(page);
            propertiesPanel = new PropertiesPanel(page);
            canvas = new Canvas(page);
            await canvas.waitForReady();
            await elementsPanel.addTextElement();
            await elementsPanel.selectElementByIndex(0);
            // Pin the preview text so screenshot equality isn't shifted by
            // default text-content changes between runs.
            await propertiesPanel.setProperty('prop-content', 'Hello');
        });

        async function renderAt(fontId: string, h: number, w: number): Promise<Buffer> {
            // Re-select first: takeFullResolutionScreenshot() deselects (nulls
            // selection) between calls without re-rendering the panel, and a font
            // change now re-renders the panel from the live selection.
            await elementsPanel.selectElementByIndex(0);
            await propertiesPanel.setSelectValue('prop-font-id', fontId);
            await propertiesPanel.setFontHeight(h);
            await propertiesPanel.setFontWidth(w);
            await canvas.waitForReady();
            return await canvas.takeFullResolutionScreenshot();
        }

        // Note: intermediate-value bucketing (e.g. heights 14/18/22 collapsing to one
        // bucket) is no longer reachable through the UI — bitmap fonts now expose only
        // allowed sizes via dropdowns. The snap law itself is covered exhaustively by
        // the snapBitmapFontSize() pure-function tests above.

        test('Font 0 (scalable): heights 14 vs 18 differ — no bucketing', async () => {
            const a = await renderAt('0', 14, 14);
            const b = await renderAt('0', 18, 18);
            expect(a.equals(b)).toBe(false);
        });

        // ============== No explicit font width: natural-width fallback ==============
        // When neither element.fontWidth nor labelSettings.defaultFontWidth is
        // set, the canvas must render at the font's natural proportional width
        // (matching ZPL/Labelary "^A...,h" with no comma+width). Regression
        // guard for commit 61d81c2 ("Improve the fonts rendering"): the prior
        // |20 fallback produced scaleX ≈ 20/74 ≈ 0.27 for Font 0 at h=74.

        async function measureGlyphBBox(page: import('@playwright/test').Page): Promise<{ w: number; h: number; darkCount: number }> {
            return await page.evaluate(() => {
                const canvas = document.getElementById('label-canvas') as HTMLCanvasElement;
                const ctx = canvas.getContext('2d')!;
                const { width, height } = canvas;
                const data = ctx.getImageData(0, 0, width, height).data;
                let top = -1, bot = -1, left = -1, right = -1, dark = 0;
                for (let y = 0; y < height; y++) {
                    for (let x = 0; x < width; x++) {
                        const i = (y * width + x) * 4;
                        if (data[i] < 60 && data[i + 1] < 60 && data[i + 2] < 60 && data[i + 3] > 200) {
                            if (top === -1) top = y;
                            bot = y;
                            if (left === -1 || x < left) left = x;
                            if (x > right) right = x;
                            dark++;
                        }
                    }
                }
                return { w: right - left + 1, h: bot - top + 1, darkCount: dark };
            });
        }

        test('Font 0 with no explicit width renders at natural proportional width', async ({ page }) => {
            await propertiesPanel.setSelectValue('prop-font-id', '0');
            await propertiesPanel.setFontHeight(74);
            // Clear fontWidth — exercises the no-explicit-width path.
            await propertiesPanel.setProperty('prop-font-width', '');
            await canvas.waitForReady();
            await canvas.deselect();

            const elementFontWidth = await page.evaluate(() => {
                const w = window as unknown as { appState?: { elements: Array<{ fontWidth?: number }> } };
                return w.appState?.elements[0]?.fontWidth;
            });
            expect(elementFontWidth).toBe(0);

            const bbox = await measureGlyphBBox(page);
            // Bug case: scaleX ≈ 20/74 ≈ 0.27 → bbox.w ≈ natural × 0.27
            // ≈ 40 px ("Hello"). Fixed (scaleX=1): bbox.w follows Roboto
            // Condensed Bold natural width (~147 px observed). Threshold at
            // 0.3 × fontSize × charCount = 111 px separates them with margin.
            const fontSize = 74;
            const charCount = 5; // "Hello"
            expect(bbox.w).toBeGreaterThan(0.3 * fontSize * charCount);
        });

        test('Font A with no width matches Font A with explicit bucket width', async ({ page }) => {
            await propertiesPanel.setSelectValue('prop-font-id', 'A');
            await propertiesPanel.setFontHeight(18);
            await propertiesPanel.setProperty('prop-font-width', '');
            await canvas.waitForReady();
            await canvas.deselect();
            const blank = await measureGlyphBBox(page);

            // Explicit width 10 matches the bucket the no-width path snaps to
            // (height 18 → magnification 2 → advance bucket for width 10 on Font A).
            // scaleX differs only by 0.08% due to aspectRatio rounding (0.556 vs 5/9).
            await propertiesPanel.setFontWidth(10);
            await canvas.waitForReady();
            await canvas.deselect();
            const explicit = await measureGlyphBBox(page);

            expect(Math.abs(blank.w - explicit.w)).toBeLessThanOrEqual(2);
            expect(Math.abs(blank.h - explicit.h)).toBeLessThanOrEqual(2);
            // Dark-pixel count within ~5% covers rounding/AA differences.
            const denom = Math.max(blank.darkCount, explicit.darkCount, 1);
            expect(Math.abs(blank.darkCount - explicit.darkCount) / denom).toBeLessThan(0.05);
        });

        test('Font 0 with no width is pixel-equal to Font 0 with width=fontSize', async () => {
            await propertiesPanel.setSelectValue('prop-font-id', '0');
            await propertiesPanel.setFontHeight(30);
            await propertiesPanel.setProperty('prop-font-width', '');
            await canvas.waitForReady();
            const blank = await canvas.takeFullResolutionScreenshot();

            // For non-monospace Font 0, scaleX = fontWidth/fontSize = 1, which
            // matches the no-width scaleX=1 path exactly.
            await propertiesPanel.setFontWidth(30);
            await canvas.waitForReady();
            const explicit = await canvas.takeFullResolutionScreenshot();

            expect(blank.equals(explicit)).toBe(true);
        });

        // Regression guard for the two-constant bitmap model: a single per-font
        // aspectRatio could only match one size, so the rendered glyph aspect drifted
        // as the font grew (the bug this replaced). With scaleX constant per font, the
        // drawn glyph-box aspect (width/height) must stay stable across magnifications.
        test('Font B: glyph aspect ratio is scale-invariant across magnifications', async ({ page }) => {
            await propertiesPanel.setSelectValue('prop-font-id', 'B');
            await propertiesPanel.setProperty('prop-font-width', '');
            await propertiesPanel.setProperty('prop-content', 'HHHHHH');

            const aspects: number[] = [];
            for (const h of [22, 44, 66, 99]) { // magnifications n = 2,4,6,9
                await propertiesPanel.setFontHeight(h);
                await canvas.waitForReady();
                await canvas.deselect();
                const b = await measureGlyphBBox(page);
                aspects.push(b.w / b.h);
            }

            const min = Math.min(...aspects);
            const max = Math.max(...aspects);
            // All within 6% of each other (allows sub-pixel/AA rounding at small sizes).
            expect((max - min) / min).toBeLessThan(0.06);
        });
    });

    // ============== Allowed-size dropdowns store & emit snapped values ==============
    test.describe('Bitmap-font size dropdowns', () => {
        let elementsPanel: ElementsPanel;
        let propertiesPanel: PropertiesPanel;
        let zplOutput: ZPLOutput;

        test.beforeEach(async ({ page }) => {
            await page.goto('/?e2e=1');
            elementsPanel = new ElementsPanel(page);
            propertiesPanel = new PropertiesPanel(page);
            zplOutput = new ZPLOutput(page);
            await elementsPanel.addTextElement();
            await elementsPanel.selectElementByIndex(0);
        });

        async function optionTexts(page: import('@playwright/test').Page, id: string): Promise<string[]> {
            return await page.locator(`#${id} option`).allTextContents();
        }

        test('Font A: size/width controls are dropdowns of the allowed values', async ({ page }) => {
            await propertiesPanel.setSelectValue('prop-font-id', 'A');
            const heightTag = await page.locator('#prop-font-size').evaluate((el) => el.tagName);
            expect(heightTag).toBe('SELECT');
            // Font A: magStep 9 → 9..90 ; magWidthStep 5 → 5..50, each plus a Default.
            expect(await optionTexts(page, 'prop-font-size')).toEqual(
                ['Default', '9', '18', '27', '36', '45', '54', '63', '72', '81', '90']
            );
            expect(await optionTexts(page, 'prop-font-width')).toEqual(
                ['Default (proportional)', '5', '10', '15', '20', '25', '30', '35', '40', '45', '50']
            );
        });

        test('Font A: selecting an allowed size stores & emits it verbatim', async () => {
            await propertiesPanel.setSelectValue('prop-font-id', 'A');
            await propertiesPanel.setFontHeight(36);
            await propertiesPanel.setFontWidth(10);
            await zplOutput.verifyZPLContains('^AAN,36,10');
        });

        test('Switching font A→B re-snaps the stored size to the new grid', async ({ page }) => {
            await propertiesPanel.setSelectValue('prop-font-id', 'A');
            await propertiesPanel.setFontHeight(36); // allowed for A (9×4)
            // Font B magStep 11 → 36 snaps to nearest 11×n: round(36/11)=3 → 33.
            await propertiesPanel.setSelectValue('prop-font-id', 'B');
            await expect(page.locator('#prop-font-size')).toHaveValue('33');
            await zplOutput.verifyZPLContains('^ABN,33');
        });

        test('Scalable Font 0 keeps a numeric input accepting arbitrary values', async ({ page }) => {
            await propertiesPanel.setSelectValue('prop-font-id', '0');
            const tag = await page.locator('#prop-font-size').evaluate((el) => el.tagName);
            expect(tag).toBe('INPUT');
            await propertiesPanel.setFontHeight(23);
            await zplOutput.verifyZPLContains('^A0N,23');
        });
    });

    // ============== ZPL import snaps to the allowed grid ==============
    test.describe('ZPL import snaps bitmap-font sizes', () => {
        test.beforeEach(async ({ page }) => {
            await page.goto('/?e2e=1');
        });

        test('imports off-grid heights/widths to the nearest allowed value', async ({ page }) => {
            const parsed = await page.evaluate(async () => {
                const mod = await import('/src/services/ZPLParser.js');
                const ParserClass = (mod as any).ZPLParser || (mod as any).default;
                const parser = new ParserClass();
                const opts = { dpmm: 8, labelHeight: 50 };
                // Font B (magStep 11, magWidthStep 7): 12,7 → round(12/11)=1→11, round(7/7)=1→7
                const b = parser.parse('^XA^FO50,50^ABN,12,7^FDHi^FS^XZ', opts).elements[0];
                // Font A (magStep 9, magWidthStep 5): 15,4 → round(15/9)=2→18, round(4/5)=1→5
                const a = parser.parse('^XA^FO10,10^AAN,15,4^FDX^FS^XZ', opts).elements[0];
                return {
                    b: { fontSize: b.fontSize, fontWidth: b.fontWidth },
                    a: { fontSize: a.fontSize, fontWidth: a.fontWidth },
                };
            });
            expect(parsed.b).toEqual({ fontSize: 11, fontWidth: 7 });
            expect(parsed.a).toEqual({ fontSize: 18, fontWidth: 5 });
        });

        // ^AxN,,w omits the height: the width must stay in the width slot, and the
        // height falls back the way the printer falls back. Measured against
        // Labelary at 8 dpmm — before any ^CF height it follows the width's
        // magnification (^AAN,,20 ≡ ^AAN,36,20, ^AAN,,40 ≡ ^AAN,72,40); once a ^CF
        // carries one it is that height (^CFA,9 → ≡ ^AAN,9,20; ^CFA,45 → ≡ ^AAN,45,20).
        test('a height-omitted ^A keeps the width in place and derives the height', async ({ page }) => {
            const parsed = await page.evaluate(async () => {
                const mod = await import('/src/services/ZPLParser.js');
                const ParserClass = (mod as any).ZPLParser || (mod as any).default;
                const parser = new ParserClass();
                const opts = { dpmm: 8, labelHeight: 50 };
                const read = (zpl: string) => {
                    const el = parser.parse(zpl, opts).elements[0];
                    return { fontSize: el.fontSize, fontWidth: el.fontWidth };
                };
                return {
                    // Font A (magStep 9, magWidthStep 5): width 20 → mag 4 → height 36
                    a: read('^XA^FO10,10^AAN,,20^FDX^FS^XZ'),
                    // Font B (magStep 11, magWidthStep 7): width 21 → mag 3 → height 33
                    b: read('^XA^FO10,10^ABN,,21^FDX^FS^XZ'),
                    // Scalable font 0 tracks the width 1:1
                    scalable: read('^XA^FO10,10^A0N,,20^FDX^FS^XZ'),
                    // ^A1 names no font, so the width magnifies on the grid of the
                    // font the printer substitutes — the ^CF font, A here.
                    unknown: read('^XA^FO10,10^A1N,,20^FDX^FS^XZ'),
                    // A ^CF height is in force, so the height is that height: the
                    // inherit sentinel, re-emitted as ^AAN,45,20.
                    underCf: read('^XA^CFA,45^FO10,10^AAN,,20^FDX^FS^XZ'),
                    // A ^CF that names only a font sets no height and stays in the
                    // width-magnification case.
                    underCfNoHeight: read('^XA^CFA^FO10,10^AAN,,20^FDX^FS^XZ'),
                };
            });
            expect(parsed.a).toEqual({ fontSize: 36, fontWidth: 20 });
            expect(parsed.b).toEqual({ fontSize: 33, fontWidth: 21 });
            expect(parsed.scalable).toEqual({ fontSize: 20, fontWidth: 20 });
            expect(parsed.unknown).toEqual({ fontSize: 36, fontWidth: 20 });
            expect(parsed.underCf).toEqual({ fontSize: 0, fontWidth: 20 });
            expect(parsed.underCfNoHeight).toEqual({ fontSize: 36, fontWidth: 20 });
        });

        test('ignores whitespace between ^A orientation and the first delimiter', async ({ page }) => {
            const parsed = await page.evaluate(async () => {
                const { ZPLParser } = await import('/src/services/ZPLParser.js');
                const zpl = [
                    '^XA',
                    '^FO50,50^A@N ,40^FB528,1,0,L^FDtest\\&^FS',
                    '^FO50,150^A@N,40^FB528,1,0,L^FDtest\\&^FS',
                    '^XZ',
                ].join('\n');
                return new ZPLParser().parse(zpl).elements.map((el: any) => ({
                    fontSize: el.fontSize,
                    fontWidth: el.fontWidth,
                }));
            });

            expect(parsed).toEqual([
                { fontSize: 40, fontWidth: 0 },
                { fontSize: 40, fontWidth: 0 },
            ]);
        });

        test('normalizes lower-case P-V identifiers and snaps element sizes to their resident grids', async ({ page }) => {
            const parsed = await page.evaluate(async () => {
                const { ZPLParser } = await import('/src/services/ZPLParser.js');
                const result = new ZPLParser().parse(
                    '^XA^CFp,21,19^FO10,10^AqN,30,25^FDQ^FS^FO10,60^AvN,79,70^FDV^FS^XZ'
                );
                return {
                    label: {
                        fontId: result.labelSettings.fontId,
                        height: result.labelSettings.defaultFontHeight,
                        width: result.labelSettings.defaultFontWidth,
                    },
                    elements: result.elements.map((el: any) => ({
                        fontId: el.fontId,
                        height: el.fontSize,
                        width: el.fontWidth,
                    })),
                };
            });

            expect(parsed).toEqual({
                // The parser preserves ^CF's written dimensions; applying the
                // imported label settings snaps them through the normal UI path.
                label: { fontId: 'P', height: 21, width: 19 },
                elements: [
                    { fontId: 'Q', height: 28, width: 24 },
                    { fontId: 'V', height: 80, width: 71 },
                ],
            });
        });
    });

    // ============== Inherited label default font ==============
    // Elements that inherit the label font (fontId === '') resolve their effective
    // font from labelSettings.fontId. When that default is a bitmap font, their sizes
    // must still snap to the allowed grid.
    test.describe('Inherited label default font', () => {
        test.beforeEach(async ({ page }) => {
            await page.goto('/?e2e=1');
        });

        test('a ^CF written inside a field group still sets the default', async ({ page }) => {
            // ^CF is modal: the printer applies it where it reads it, including
            // between a field's ^FO and its ^FD. The parser used to accumulate it
            // with the field's own commands and never apply it, so the field fell
            // back to the power-up font. (^FD swallows everything through its ^FS,
            // so a ^CF inside a group is always read before the field's data.)
            const r = await page.evaluate(async () => {
                const { ZPLParser } = await import('/src/services/ZPLParser.js');
                const parser = new ZPLParser();
                const sizes = (zpl: string) => parser.parse(zpl, { dpmm: 8, labelHeight: 50 })
                    .elements.map((e: any) => e.fontSize);
                return {
                    outside: sizes('^XA^CF0,25^FO55,60^FDx^FS^XZ'),
                    inside: sizes('^XA^FO55,60^CF0,25^FDx^FS^XZ'),
                    // Each field keeps the ^CF in force where it appeared; the last
                    // one becomes the label default, so only the earlier field needs
                    // an explicit size written back in.
                    twoInside: sizes('^XA^FO10,10^CF0,60^FDbig^FS^FO10,120^CF0,20^FDsmall^FS^XZ'),
                };
            });
            // 0 is the inherit sentinel — it resolves to the label default, which
            // both forms set to 25.
            expect(r.outside).toEqual([0]);
            expect(r.inside).toEqual([0]);
            expect(r.twoInside).toEqual([60, 0]);
        });

        test('an omitted ^CF width restores proportional width without changing earlier fields', async ({ page }) => {
            const parsed = await page.evaluate(async () => {
                const { ZPLParser } = await import('/src/services/ZPLParser.js');
                const parse = (zpl: string) => {
                    const result = new ZPLParser().parse(zpl, { dpmm: 8, labelHeight: 50 });
                    return {
                        defaultWidth: result.labelSettings.defaultFontWidth,
                        widths: result.elements.map((element: any) => element.fontWidth),
                    };
                };
                return {
                    reset: parse('^XA^CF0,65,55^FO10,10^FDwide^FS^CF0,25^FO10,100^FDnatural^FS^XZ'),
                    pin: parse('^XA^CF0,25^FO10,10^FDnatural^FS^CF0,37,40^FO10,100^FDwide^FS^XZ'),
                };
            });

            expect(parsed.reset).toEqual({ defaultWidth: 0, widths: [55, 0] });
            expect(parsed.pin).toEqual({ defaultWidth: 40, widths: [25, 0] });
        });

        test('an omitted ^CF height restores proportional height without changing earlier fields', async ({ page }) => {
            const parsed = await page.evaluate(async () => {
                const { ZPLParser } = await import('/src/services/ZPLParser.js');
                const parse = (zpl: string) => {
                    const result = new ZPLParser().parse(zpl, { dpmm: 8, labelHeight: 50 });
                    return {
                        defaultHeight: result.labelSettings.defaultFontHeight,
                        defaultWidth: result.labelSettings.defaultFontWidth,
                        sizes: result.elements.map((element: any) => [element.fontSize, element.fontWidth]),
                    };
                };
                return {
                    // ^CF0,,25 renders exactly like ^CF0,25,25 on Labelary, whatever the
                    // earlier ^CF set: a width-only ^CF does not keep the old height.
                    scalable: parse('^XA^CF0,65,55^FO10,10^FDwide^FS^CF0,,25^FO10,100^FDnatural^FS^XZ'),
                    // The same for a bitmap font, at its own proportional height (^CFA,,25
                    // renders like ^CFA,45,25).
                    bitmap: parse('^XA^CFA,65,55^CFA,,25^FO10,10^FDnatural^FS^XZ'),
                    // An explicit zero height is as omitted as a missing one.
                    zeroHeight: parse('^XA^CF0,65,55^CF0,0,40^FO10,10^FDnatural^FS^XZ'),
                };
            });

            expect(parsed.scalable).toEqual({ defaultHeight: 25, defaultWidth: 25, sizes: [[65, 55], [0, 0]] });
            expect(parsed.bitmap).toEqual({ defaultHeight: 45, defaultWidth: 25, sizes: [[0, 0]] });
            expect(parsed.zeroHeight).toEqual({ defaultHeight: 40, defaultWidth: 40, sizes: [[0, 0]] });
        });

        test('createElementFromData snaps an inherited element to the passed label default', async ({ page }) => {
            const r = await page.evaluate(async () => {
                const mod = await import('/src/services/SerializationService.js');
                const Svc = (mod as any).SerializationService;
                const s = new Svc();
                // fontId '' inherits the label default. Font A: 33→36, 11→10.
                const el = s.createElementFromData(
                    { type: 'TEXT', x: 0, y: 0, content: 'X', fontId: '', fontSize: 33, fontWidth: 11, orientation: 'N', reverse: false },
                    { labelFontId: 'A' },
                );
                const elNoDefault = s.createElementFromData(
                    { type: 'TEXT', x: 0, y: 0, content: 'X', fontId: '', fontSize: 33, fontWidth: 11, orientation: 'N', reverse: false },
                    {},
                );
                return {
                    withDefault: { h: el.fontSize, w: el.fontWidth },
                    withoutDefault: { h: elNoDefault.fontSize, w: elNoDefault.fontWidth },
                };
            });
            expect(r.withDefault).toEqual({ h: 36, w: 10 });
            // No label default passed → no font to snap against → left unchanged.
            expect(r.withoutDefault).toEqual({ h: 33, w: 11 });
        });

        test('switching the label default to a bitmap font re-snaps inherited element sizes', async ({ page }) => {
            const elementsPanel = new ElementsPanel(page);
            await elementsPanel.addTextElement();
            await elementsPanel.selectElementByIndex(0);
            // The label default is bitmap Font A, so point it at scalable Font 0 first —
            // only then is the size control a numeric input that accepts an off-grid value.
            await page.evaluate(() => {
                const sel = document.getElementById('font-id') as HTMLSelectElement;
                sel.value = '0';
                sel.dispatchEvent(new Event('change', { bubbles: true }));
            });
            await page.locator('#prop-font-size').fill('33');
            await page.locator('#prop-font-size').dispatchEvent('input');
            // Switch the label default font to A (bitmap). The selector lives in a
            // collapsed section, so drive the change event directly.
            await page.evaluate(() => {
                const sel = document.getElementById('font-id') as HTMLSelectElement;
                sel.value = 'A';
                sel.dispatchEvent(new Event('change', { bubbles: true }));
            });
            const fontSize = await page.evaluate(() =>
                (window as unknown as { appState: { elements: Array<{ fontSize: number }> } }).appState.elements[0].fontSize);
            expect(fontSize).toBe(36); // 33 snapped to Font A's grid (9×4)
        });

        test('paste snaps an inherited element to the current label default bitmap font', async ({ page }) => {
            // Set label default to Font A (bitmap), then create a TEXT element that
            // inherits it (fontId === '') with an allowed size via the dropdown.
            // Inject an off-grid value into the serialised clipboard data directly
            // so that pasteElement receives an off-grid fontSize and must snap it.
            await page.evaluate(() => {
                const sel = document.getElementById('font-id') as HTMLSelectElement;
                sel.value = 'A';
                sel.dispatchEvent(new Event('change', { bubbles: true }));
            });
            const elementsPanel = new ElementsPanel(page);
            await elementsPanel.addTextElement();
            await elementsPanel.selectElementByIndex(0);

            // Inject an off-grid fontSize (33) into the app's internal clipboard,
            // bypassing the UI so we can test pasteElement in isolation.
            await page.evaluate(() => {
                const w = window as unknown as {
                    appState: { elements: Array<{ fontSize: number; fontId: string }> };
                    clipboardData?: { fontSize: number };
                };
                // Serialise the element then mutate the copy to be off-grid.
                const el = w.appState.elements[0];
                const copy = JSON.parse(JSON.stringify(el));
                copy.fontSize = 33; // off-grid for Font A (allowed: 9,18,27,36…)
                // Write into the interaction handler's clipboard (the object
                // the Ctrl+V handler pastes from).
                const ih = (window as any).interactionHandler;
                if (ih) ih.clipboardData = copy;
            });

            await page.keyboard.press('Control+v');
            await page.waitForTimeout(150);

            const pastedFontSize = await page.evaluate(() => {
                const w = window as unknown as { appState: { elements: Array<{ fontSize: number }> } };
                // The pasted element is the last one added.
                const els = w.appState.elements;
                return els[els.length - 1]?.fontSize;
            });
            // pasteElement passes labelFontId:'A' → 33 snaps to 36 (9×4).
            expect(pastedFontSize).toBe(36);
        });

        test('undo/redo restores inherited element sizes on the allowed grid', async ({ page }) => {
            // Set label default to Font B (bitmap) and create an inherited element.
            // Inject an off-grid snapshot into the history so that restore() receives
            // an off-grid fontSize and must snap it via labelFontId.
            await page.evaluate(() => {
                const sel = document.getElementById('font-id') as HTMLSelectElement;
                sel.value = 'B';
                sel.dispatchEvent(new Event('change', { bubbles: true }));
            });
            const elementsPanel = new ElementsPanel(page);
            await elementsPanel.addTextElement();
            await elementsPanel.selectElementByIndex(0);
            const propertiesPanel = new PropertiesPanel(page);
            await propertiesPanel.setFontHeight(22); // on-grid for Font B (11×2)
            await page.waitForTimeout(400); // flush history debounce

            // Push a second history entry with an off-grid fontSize baked in.
            // We do this by mutating the state directly then calling pushHistory
            // via the exposed appState so the snapshot carries fontSize=25.
            await page.evaluate(() => {
                const w = window as unknown as {
                    appState: {
                        elements: Array<{ fontSize: number }>;
                        addHistoryEntry: (e: object) => void;
                        getHistoryIndex: () => number;
                        labelSettings: object;
                    };
                };
                w.appState.elements[0].fontSize = 25; // off-grid for Font B
                // Capture the dirty snapshot manually.
                const snap = {
                    id: Date.now(),
                    label: 'test-off-grid',
                    timestamp: new Date(),
                    kind: 'edit',
                    detail: '',
                    state: {
                        elements: JSON.parse(JSON.stringify(w.appState.elements)),
                        labelSettings: JSON.parse(JSON.stringify(w.appState.labelSettings)),
                        selectedElementId: null,
                    }
                };
                w.appState.addHistoryEntry(snap);
            });

            // Undo: restore() should snap fontSize 25 → 22 (round(25/11)=2 → 11×2).
            await page.locator('body').click();
            await page.keyboard.press('Control+z');
            await page.waitForTimeout(200);
            const afterUndo = await page.evaluate(() =>
                (window as unknown as { appState: { elements: Array<{ fontSize: number }> } }).appState.elements[0]?.fontSize);
            expect(afterUndo).toBe(22);

            // Redo: same snapshot, same snap → still 22.
            await page.keyboard.press('Control+Shift+z');
            await page.waitForTimeout(200);
            const afterRedo = await page.evaluate(() =>
                (window as unknown as { appState: { elements: Array<{ fontSize: number }> } }).appState.elements[0]?.fontSize);
            expect(afterRedo).toBe(22);
        });
    });

    // ============== Label default font size controls ==============
    // The Font Settings panel drives ^CF, so its Height/Width must be constrained to the
    // allowed grid exactly like the per-element controls are.
    test.describe('Label default font size controls', () => {
        let elementsPanel: ElementsPanel;
        let zplOutput: ZPLOutput;

        test.beforeEach(async ({ page }) => {
            await page.goto('/?e2e=1');
            elementsPanel = new ElementsPanel(page);
            zplOutput = new ZPLOutput(page);
            // An empty label emits no ZPL, and Font Settings sits behind its rail tab.
            await elementsPanel.addTextElement();
            await openTab(page, 'font');
        });

        async function setLabelFont(page: import('@playwright/test').Page, id: string): Promise<void> {
            await openTab(page, 'font');
            await page.locator('#font-id').selectOption(id);
        }

        async function optionTexts(page: import('@playwright/test').Page, id: string): Promise<string[]> {
            return await page.locator(`#${id} option`).allTextContents();
        }

        test('Font A: Height/Width become dropdowns of the allowed values', async ({ page }) => {
            await setLabelFont(page, 'A');
            expect(await page.locator('#default-font-height').evaluate((el) => el.tagName)).toBe('SELECT');
            expect(await page.locator('#default-font-width').evaluate((el) => el.tagName)).toBe('SELECT');
            // ^CF always emits a height, so the height list carries no "default" option.
            expect(await optionTexts(page, 'default-font-height')).toEqual(
                ['9', '18', '27', '36', '45', '54', '63', '72', '81', '90']
            );
            expect(await optionTexts(page, 'default-font-width')).toEqual(
                ['Proportional', '5', '10', '15', '20', '25', '30', '35', '40', '45', '50']
            );
        });

        test('Font V exposes its 80×71 cell at magnifications 1-10', async ({ page }) => {
            await setLabelFont(page, 'V');
            expect(await optionTexts(page, 'default-font-height')).toEqual(
                ['80', '160', '240', '320', '400', '480', '560', '640', '720', '800']
            );
            expect(await optionTexts(page, 'default-font-width')).toEqual(
                ['Proportional', '71', '142', '213', '284', '355', '426', '497', '568', '639', '710']
            );
        });

        test('switching to Font A snaps the stored default height onto the grid', async ({ page }) => {
            await setLabelFont(page, 'A');
            // Font A is already the factory default, at magnification 2 of its 9-dot cell.
            await expect(page.locator('#default-font-height')).toHaveValue('18');
            await zplOutput.verifyZPLContains('^CFA,18');
        });

        test('selecting an allowed height/width emits it verbatim', async ({ page }) => {
            await setLabelFont(page, 'A');
            await openTab(page, 'font');
            await page.locator('#default-font-height').selectOption('45');
            await page.locator('#default-font-width').selectOption('25');
            await zplOutput.verifyZPLContains('^CFA,45,25');
        });

        test('Proportional width omits the width parameter from ^CF', async ({ page }) => {
            await setLabelFont(page, 'A');
            await openTab(page, 'font');
            await page.locator('#default-font-width').selectOption('25');
            await zplOutput.verifyZPLContains('^CFA,18,25');
            await page.locator('#default-font-width').selectOption('0');
            await zplOutput.verifyZPLContains('^CFA,18\n');
        });

        test('switching back to scalable Font 0 restores numeric inputs', async ({ page }) => {
            await setLabelFont(page, 'A');
            await setLabelFont(page, '0');
            expect(await page.locator('#default-font-height').evaluate((el) => el.tagName)).toBe('INPUT');
            expect(await page.locator('#default-font-width').evaluate((el) => el.tagName)).toBe('INPUT');
            await openTab(page, 'font');
            await page.locator('#default-font-height').fill('23');
            await page.locator('#default-font-height').dispatchEvent('input');
            await zplOutput.verifyZPLContains('^CF0,23');
        });

        test('an inherited element gets size dropdowns without being re-selected', async ({ page }) => {
            await elementsPanel.selectElementByIndex(0);
            // Element inherits the label font (fontId === ''). On scalable Font 0 its size
            // control is a numeric input; switching the label to bitmap Font A must rebuild
            // it as a dropdown without the element being re-selected.
            await setLabelFont(page, '0');
            expect(await page.locator('#prop-font-size').evaluate((el) => el.tagName)).toBe('INPUT');
            await setLabelFont(page, 'A');
            expect(await page.locator('#prop-font-size').evaluate((el) => el.tagName)).toBe('SELECT');
            expect(await page.locator('#prop-font-width').evaluate((el) => el.tagName)).toBe('SELECT');
        });
    });
});
