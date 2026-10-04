import { test, expect } from '../fixtures';

const shippingLabel = "^XA\n^FO20,221^CVY^BD2^FH_^FD988840000000000[)>_1E01_1D961Z00000000_1DUPSN_1D4X7V81_1E07W'EEH636*N$%,Q(_1CT3.4FQ&KAJKWR5J&Q$.:,C9F(V'G_0D_1E_04^FS\n^XZ";

test.beforeEach(async ({ page }) => {
    await page.goto('/');
});

test('shipping MaxiCode with ^CVY imports, draws, and preserves its payload on export', async ({ page }) => {
    const result = await page.evaluate(async (source) => {
        const [{ ZPLParser }, { SerializationService }, { ZPLGenerator }, { getBarcodeGeometry }, { QRCodeRenderer }] = await Promise.all([
            import('/src/services/ZPLParser.js'),
            import('/src/services/SerializationService.js'),
            import('/src/services/ZPLGenerator.js'),
            import('/src/utils/barcodeGeometry.js'),
            import('/src/rendering/QRCodeRenderer.js'),
        ]);
        const parser = new ZPLParser();
        const parsed = parser.parse(source);
        const serializer = new SerializationService();
        const elements = parsed.elements.map((data: any) => serializer.createElementFromData(data));
        const barcode = elements.find((element: any) => element.symbology === 'MAXICODE');
        if (!barcode) return { types: parsed.elements.map((element: any) => element.type), warnings: parsed.warnings };
        const geometry = getBarcodeGeometry(barcode);
        const canvas = document.createElement('canvas');
        canvas.width = 300;
        canvas.height = 500;
        const ctx = canvas.getContext('2d')!;
        new QRCodeRenderer().render(ctx, canvas, barcode, { dpmm: 8, previewData: {} }, {
            scale: 1, homeX: 0, homeY: 0, labelTop: 0, transparentBackground: true,
        });
        const pixels = ctx.getImageData(20, 221, 200, 193).data;
        const ink = pixels.filter((value: number, index: number) => index % 4 === 3 && value > 0).length;
        const generator = new ZPLGenerator();
        const output = generator.generateZPL(elements, parsed.labelSettings);
        const preview = generator.generatePreviewZPL(elements, parsed.labelSettings);
        const roundTrip = parser.parse(output);
        return {
            warnings: parsed.warnings,
            types: elements.map((element: any) => element.type),
            kind: geometry.kind, modules: geometry.modules?.length, ink,
            barcode: { x: barcode.x, y: barcode.y, maxicodeMode: barcode.maxicodeMode, fieldHex: barcode.fieldHex },
            payloadPreserved: roundTrip.elements.find((element: any) => element.symbology === 'MAXICODE')?.content === barcode.content,
            switches: [output, preview].map(zpl => zpl.match(/\^CV[YN]/g)),
            roundTripTypes: roundTrip.elements.map((element: any) => element.type),
        };
    }, shippingLabel);
    expect(result.warnings).toEqual([]);
    expect(result.types).toEqual(['RAW', 'QRCODE']);
    expect(result.kind).toBe('maxicode');
    expect(result.modules).toBeGreaterThan(100);
    expect(result.ink).toBeGreaterThan(5000);
    expect(result.barcode).toEqual({ x: 20, y: 221, maxicodeMode: '2', fieldHex: true });
    expect(result.payloadPreserved).toBe(true);
    expect(result.switches).toEqual([['^CVY'], ['^CVY']]);
    expect(result.roundTripTypes).toEqual(['RAW', 'QRCODE']);
});

test('validation switches keep their order without swallowing fields or duplicating opaque commands', async ({ page }) => {
    const result = await page.evaluate(async () => {
        const { ZPLParser } = await import('/src/services/ZPLParser.js');
        const parser = new ZPLParser();
        const sources = [
            '^XA^CVY^FO10,10^BCN,50^FD123^FS^FO10,80^CVN^BD4^FDtest^FS^CVY^XZ',
            '^XA^FO10,10^CVY^RFW,H^FD123^FS^XZ',
            '^XA^FO10,10^CVN^FS^XZ',
            '^XA^A0N,20,20^CVY^FO10,10^FDtext^FS^XZ',
            '^XA^FO10,10^CVY^BD4^FDtest^FO10,220^CVN^BD4^FDnext^XZ',
        ];
        return sources.map(source => parser.parse(source).elements.map((element: any) => element.type === 'RAW' ? element.text : element.type));
    });
    expect(result).toEqual([
        ['^CVY', 'BARCODE', '^CVN', 'QRCODE', '^CVY'],
        ['^FO10,10^CVY^RFW,H^FD123^FS'],
        ['^CVN'],
        ['^CVY', 'TEXT'],
        // No ^FS: the second ^FO moves the same field, which prints once (measured on Labelary).
        ['^CVY', '^CVN', 'QRCODE'],
    ]);
});
