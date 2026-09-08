import { test, expect } from '../fixtures';

test('^FM preserves unused and excluded origins through edits and serialization', async ({ page }) => {
    await page.goto('/');
    const result = await page.evaluate(async () => {
        const [{ ZPLParser }, { SerializationService }, { getBarcodeGeometry }, { applyRescale }] = await Promise.all([
            import('/src/services/ZPLParser.js'), import('/src/services/SerializationService.js'),
            import('/src/utils/barcodeGeometry.js'),
            import('/src/services/DensityRescaleService.js'),
        ]);
        const parser = new ZPLParser();
        const service = new SerializationService();
        const parsed = parser.parse('^XA^LH10,20^FM100,100,e,e,100,1200^BY2^B7N,5,5,9,83^FDHELLO^FS^XZ');
        const element: any = service.createElementFromData(parsed.elements[0]);
        element.x += 30;
        element.y += 40;
        const restored: any = service.createElementFromData(service.serializeElement(element));
        const exported = restored.render();
        const roundtrip = parser.parse(`^XA${exported}^XZ`).elements[0];
        const excluded = parser.parse('^XA^FMe,e,100,200^B7N,5,0,2,10^FDHELLO^FS^XZ').elements[0];
        const normal = parser.parse('^XA^FO12,34^FM100,100,200,200^A0N,20,20^FDHELLO^FS^XZ').elements[0];
        applyRescale({ elements: [restored], labelSettings: parsed.labelSettings, oldDpmm: 8, newDpmm: 16 });
        return { exported, origins: roundtrip.fieldOrigins, x: roundtrip.x, y: roundtrip.y,
            scaled: restored.render(),
            excluded: getBarcodeGeometry(excluded).kind, normal: { x: normal.x, y: normal.y } };
    });
    expect(result.exported).toContain('^FM130,140,e,e,130,1240');
    expect(result.origins).toEqual([{ x: 0, y: 0 }, null, { x: 0, y: 1100 }]);
    expect([result.x, result.y]).toEqual([130, 140]);
    expect(result.excluded).toBe('empty');
    expect(result.normal).toEqual({ x: 12, y: 34 });
    expect(result.scaled).toContain('^FM260,280,e,e,260,2480');
});

test('QR structured-append controls survive import and export', async ({ page }) => {
    await page.goto('/');
    const result = await page.evaluate(async () => {
        const [{ ZPLParser }, { SerializationService }] = await Promise.all([
            import('/src/services/ZPLParser.js'), import('/src/services/SerializationService.js'),
        ]);
        const parser = new ZPLParser();
        const service = new SerializationService();
        return ['LM,N0123456789,A12AABB,B0006qrcode', 'LA,012345678912AABBqrcode'].map(data => {
            const parsed = parser.parse(`^XA^FO20,20^BQ,2,10^FDD03048F,${data}^FS^XZ`);
            const restored: any = service.createElementFromData(parsed.elements[0]);
            const exported = restored.render();
            return { prefix: restored.qrStructuredAppend, exported, mode: restored.inputMode,
                content: parser.parse(`^XA${exported}^XZ`).elements[0].content === restored.content };
        });
    });
    expect(result.map(item => item.mode)).toEqual(['M', 'A']);
    for (const item of result) {
        expect(item.prefix).toBe('D03048F');
        expect(item.exported).toContain('^FDD03048F,L');
        expect(item.content).toBe(true);
    }
});

test('Code 128 mode D replaces the SSCC check digit in bars and interpretation text', async ({ page }) => {
    await page.goto('/');
    const result = await page.evaluate(async () => {
        const { uccEanData, encodeCode128Auto } = await import('/src/barcodes/code128Encoder.js');
        const data = uccEanData('(00)10084423 7449200940');
        return { ...data, codewords: encodeCode128Auto(data.bars, true).codewords,
            short: uccEanData('(01)12345'),
            separators: encodeCode128Auto('1234>85678', true).codewords,
            readable: uccEanData('(91)1234>8(10)5678').text };
    });
    expect(result.text).toBe('(00)10084423 7449200941');
    expect(result.bars).toBe('00100844237449200941');
    expect(result.codewords).toEqual([105, 102, 0, 10, 8, 44, 23, 74, 49, 20, 9, 41]);
    expect(result.short).toEqual({ bars: '0112345', text: '(01)12345' });
    expect(result.separators).toEqual([105, 102, 12, 34, 102, 56, 78]);
    expect(result.readable).toBe('(91)1234(10)5678');
});
