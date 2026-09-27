import { test, expect } from '../fixtures';

test.beforeEach(async ({ page }) => { await page.goto('/'); });

/** Ink rows (top, bottom) and leftmost ink column of a ^TB rendered on the canvas. */
async function inkExtent(page: any, zpl: string) {
    return page.evaluate(async (source: string) => {
        const { ZPLParser } = await import('/src/services/ZPLParser.js');
        const { SerializationService } = await import('/src/services/SerializationService.js');
        const { CanvasRenderer } = await import('/src/canvas-renderer.js');
        const { ensureFontLoaded } = await import('/src/utils/fontLoader.js');
        await ensureFontLoaded('F');
        const parsed = new ZPLParser().parse(source);
        const settings = { ...parsed.labelSettings, width: 101.6, height: 50.8, dpmm: 8 };
        const elements = parsed.elements.map((e: any) => new SerializationService().createElementFromData(e));
        const canvas = document.createElement('canvas');
        new CanvasRenderer(canvas).renderCanvas(elements, settings);
        const { data, width, height } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
        let top = Infinity, bottom = -1, left = Infinity;
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
            if (data[(y * width + x) * 4] < 128) { top = Math.min(top, y); bottom = Math.max(bottom, y); left = Math.min(left, x); }
        }
        return { top, bottom, left };
    }, zpl);
}

// All measured on Labelary with ^CFF,26,13 (26-dot line pitch, 16-dot advance).
test('^TB prints a line that starts inside the block, clipped at its bottom', async ({ page }) => {
    const text = 'HHH HHH HHH HHH HHH HHH HHH HHH HHH HHH HHH HHH HHH HHH HHH HHH';
    // 40 dots: the second line starts at 26 and is cut at 40 (Labelary ink ends at y=59).
    expect((await inkExtent(page, `^XA^FO20,20^CFF,26,13^TBN,300,40^FD${text}^FS^XZ`)).bottom).toBe(59);
    // 26 dots: one line only (Labelary ink ends at y=40).
    expect((await inkExtent(page, `^XA^FO20,20^CFF,26,13^TBN,300,26^FD${text}^FS^XZ`)).bottom).toBeLessThanOrEqual(41);
});

test('^TB keeps a leading space and breaks after a comma, hyphen or slash', async ({ page }) => {
    // Labelary: ` X` starts its ink at x=36, one advance in; ^FB drops the space (x=20).
    expect((await inkExtent(page, '^XA^FO20,20^CFF,26,13^TBN,400,26^FD X^FS^XZ')).left).toBeGreaterThanOrEqual(34);
    const lines = await page.evaluate(async () => {
        const { wrapStyledText, resolveFontMetrics } = await import('/src/utils/fontMetrics.js');
        const ctx = document.createElement('canvas').getContext('2d')!;
        const metrics = resolveFontMetrics({ fontId: 'F', fontSize: 26, fontWidth: 13 }, {}, 1);
        ctx.font = `${metrics.fontConfig.weight} ${metrics.fontSize}px ${metrics.fontConfig.family}`;
        const options = { keepLeadingSpace: true, breakAfter: /(?<=[,\/-])/ };
        return ['AAAAAA,BBBBBB,CCCCCC', 'AAAAAA-BBBBBB/CCCCCC', 'AAAAAA.BBBBBB.CCCCCC'].map(text =>
            wrapStyledText(ctx, text, metrics.fontConfig, metrics.fontSize, metrics.scaleX, () => 200, 0, options));
    });
    expect(lines[0]).toEqual(['AAAAAA,', 'BBBBBB,', 'CCCCCC']);
    expect(lines[1]).toEqual(['AAAAAA-', 'BBBBBB/', 'CCCCCC']);
    // A period is no break opportunity: the run hard-breaks at the width instead.
    expect(lines[2].length).toBe(2);
});
