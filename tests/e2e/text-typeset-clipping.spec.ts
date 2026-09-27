import { test, expect } from '../fixtures';

test.beforeEach(async ({ page }) => { await page.goto('/'); });

// Measured on Labelary: typeset text that reaches past the top edge keeps its ^FT
// anchor and loses the ink above it — `^FT20,30^A0N,67` ends at y=32 (bbox 20,0-128,32)
// and `^FT200,100^A0B,67` at y=100 (bbox 148,0-202,100). Pinning the top-left
// instead moved both fields down onto the label.
for (const c of [
    { zpl: '^XA^FT20,30^A0N,67^FDABC^FS^XZ', bottom: 32 },
    { zpl: '^XA^FT200,100^A0B,67^FDABCDEFGH^FS^XZ', bottom: 100 },
]) {
    test(`keeps the anchor of ${c.zpl}`, async ({ page }) => {
        const bounds = await page.evaluate(async (source) => {
            const { ZPLParser } = await import('/src/services/ZPLParser.js');
            const { SerializationService } = await import('/src/services/SerializationService.js');
            const { CanvasRenderer } = await import('/src/canvas-renderer.js');
            await document.fonts.load('700 30px "Roboto Condensed"');
            const parsed = new ZPLParser().parse(source);
            const settings = { ...parsed.labelSettings, width: 50.8, height: 50.8, dpmm: 8 };
            const elements = parsed.elements.map((e: any) => new SerializationService().createElementFromData(e));
            const canvas = document.createElement('canvas');
            new CanvasRenderer(canvas).renderCanvas(elements, settings);
            const { data, width, height } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
            let top = Infinity, bottom = -1;
            for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
                if (data[(y * width + x) * 4] < 128) { top = Math.min(top, y); bottom = Math.max(bottom, y + 1); }
            }
            return { top, bottom };
        }, c.zpl);
        expect(bounds.top).toBe(0);
        expect(Math.abs(bounds.bottom - c.bottom)).toBeLessThanOrEqual(2);
    });
}
