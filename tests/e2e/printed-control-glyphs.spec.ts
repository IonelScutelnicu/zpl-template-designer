import { test, expect } from '../fixtures';

// Measured on Labelary (fonts 0, A, 1, D): byte 7F prints ⌂ and code page 850's soft
// hyphen (F0) a plain hyphen, where a browser font draws nothing for either.
test('7F and the soft hyphen draw the glyphs the printer prints', async ({ page }) => {
    await page.goto('/');
    const result = await page.evaluate(async () => {
        const { ZPLParser } = await import('/src/services/ZPLParser.js');
        const { SerializationService } = await import('/src/services/SerializationService.js');
        const { CanvasRenderer } = await import('/src/canvas-renderer.js');
        await document.fonts.load('700 30px "Roboto Condensed"');
        const ink = (zpl: string) => {
            const parsed = new ZPLParser().parse(zpl);
            const elements = parsed.elements.map((e: any) => new SerializationService().createElementFromData(e));
            const canvas = document.createElement('canvas');
            new CanvasRenderer(canvas).renderCanvas(elements, { ...parsed.labelSettings, width: 50.8, height: 12.7, dpmm: 8 });
            const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
            let n = 0; for (let i = 0; i < data.length; i += 4) if (data[i] < 128) n++;
            return n;
        };
        return { del: ink('^XA^FO10,10^A0N,40^FH^FD_7F^FS^XZ'), shy: ink('^XA^FO10,10^A0N,40^FH^FD_F0^FS^XZ'),
            content: (new ZPLParser().parse('^XA^FO10,10^A0N,40^FH^FD_7F_F0^FS^XZ').elements[0] as any).content };
    });
    expect(result.del).toBeGreaterThan(20);
    expect(result.shy).toBeGreaterThan(20);
    expect(result.content).toBe('\u007f­'); // the field data keeps the real characters
});

// Measured on Labelary at 6-24 dpmm, under ^CI0 and ^CI28: a backslash prints the same
// pixels as ¢ in fonts 0, A-D, F, G and P-V; fonts E and H and downloaded TTFs print \.
test('a backslash draws as the ¢ the built-in fonts print', async ({ page }) => {
    await page.goto('/');
    const same = await page.evaluate(async () => {
        const { ZPLParser } = await import('/src/services/ZPLParser.js');
        const { SerializationService } = await import('/src/services/SerializationService.js');
        const { CanvasRenderer } = await import('/src/canvas-renderer.js');
        await document.fonts.load('700 30px "Roboto Condensed"');
        const pixels = (zpl: string) => {
            const parsed = new ZPLParser().parse(zpl);
            const elements = parsed.elements.map((e: any) => new SerializationService().createElementFromData(e));
            const canvas = document.createElement('canvas');
            new CanvasRenderer(canvas).renderCanvas(elements, { ...parsed.labelSettings, width: 50.8, height: 12.7, dpmm: 8 });
            return canvas.toDataURL();
        };
        const pair = (font: string) => pixels(`^XA^FO10,10^A${font}^FDA${'\\'}B^FS^XZ`) === pixels(`^XA^CI28^FO10,10^A${font}^FDA¢B^FS^XZ`);
        return { font0: pair('0N,40'), fontD: pair('DN,36,20'), fontE: pair('EN,28,15') };
    });
    expect(same).toEqual({ font0: true, fontD: true, fontE: false });
});
