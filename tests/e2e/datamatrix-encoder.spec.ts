import { test, expect } from '../fixtures';

test('Data Matrix retains its final Text triplet when one ASCII codeword fills the symbol', async ({ page }) => {
    await page.goto('/');
    const results = await page.evaluate(async () => {
        const [{ ZPLParser }, { QRCodeElement }, { getBarcodeGeometry }, { default: bwip }] = await Promise.all([
            import('/src/services/ZPLParser.js'), import('/src/elements/QRCodeElement.js'),
            import('/src/utils/barcodeGeometry.js'), import('/src/vendor/bwip-js.mjs'),
        ]);
        // Data codewords decoded from the smallTube ^BX Labelary reference.
        const codewords = [239, 16, 219, 140, 42, 164, 231, 196, 93, 109, 19, 126];
        const reference = bwip.raw({
            bcid: 'datamatrix', raw: true,
            text: codewords.map(cw => `^${String(cw).padStart(3, '0')}`).join(''),
        })[0];
        return ['', ',16,16', ',18,18', ',14,14'].map(size => {
            const parsed = new ZPLParser().parse(`^XA^FO10,10^BXN,3,200${size}^FD{uid_barcode}^FS^XZ`);
            const geometry: any = getBarcodeGeometry(new QRCodeElement(parsed.elements[0]));
            const stock = size === ',18,18'
                ? bwip.raw({ bcid: 'datamatrix', text: '{uid_barcode}', version: '18x18' })[0] : reference;
            return {
                kind: geometry.kind, cols: geometry.cols, rows: geometry.rows,
                modulesMatch: JSON.stringify(geometry.pixs) === JSON.stringify(stock.pixs),
            };
        });
    });

    expect(results[0]).toEqual({ kind: 'matrix', cols: 16, rows: 16, modulesMatch: true });
    expect(results[1]).toEqual(results[0]);
    // With spare capacity an explicit unlatch is still needed; an undersized symbol stays invalid.
    expect(results[2]).toEqual({ kind: 'matrix', cols: 18, rows: 18, modulesMatch: true });
    expect(results[3].kind).toBe('error');
});

test('Data Matrix invalid quality stays blank and becomes visible after correcting the quality', async ({ page }) => {
    await page.goto('/');
    const result = await page.evaluate(async () => {
        const [{ ZPLParser }, { QRCodeElement }, { getBarcodeGeometry }] = await Promise.all([
            import('/src/services/ZPLParser.js'), import('/src/elements/QRCodeElement.js'),
            import('/src/utils/barcodeGeometry.js'),
        ]);
        const parsed = new ZPLParser().parse('^XA^FO815,75^BXN,4.5,300^FD{uid_barcode}^FS^XZ');
        const element = new QRCodeElement(parsed.elements[0]);
        const invalid = getBarcodeGeometry(element);
        const exported = element.render();
        element.quality = 200;
        const corrected: any = getBarcodeGeometry(element);
        element.quality = 300;
        const invalidAgain = getBarcodeGeometry(element);
        // Labelary prints nothing for the legacy ECC 000-140 levels either.
        element.quality = 80;
        return { invalid, exported, corrected: corrected.kind, invalidAgain, legacy: getBarcodeGeometry(element) };
    });
    expect(result.invalid).toEqual({ kind: 'empty' });
    expect(result.invalidAgain).toEqual({ kind: 'empty' });
    expect(result.legacy).toEqual({ kind: 'empty' });
    expect(result.exported).toContain('^BXN,4,300');
    expect(result.corrected).toBe('matrix');
});
