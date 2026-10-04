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

// Measured on Labelary: with ^BX g=_ (or the default ~), _1 is FNC1, __ a literal
// underscore and _d065 the character A.
test('Data Matrix escape sequences decode like the printer', async ({ page }) => {
    await page.goto('/');
    const same = await page.evaluate(async () => {
        const [{ getBarcodeGeometry }, { default: bwip }] = await Promise.all([
            import('/src/utils/barcodeGeometry.js'), import('/src/vendor/bwip-js.mjs'),
        ]);
        const geom = (content: string, dmEscape = '') => (getBarcodeGeometry({
            type: 'QRCODE', symbology: 'DATAMATRIX', content, dmEscape, quality: 200, moduleSize: 6,
        } as any) as any).pixs.join('');
        const stock = (text: string) => bwip.raw({ bcid: 'datamatrix', text, parsefnc: true, zpltext: true } as any)[0].pixs.join('');
        return [
            geom('_1011234567890123121123456', '_') === stock('^FNC1011234567890123121123456'),
            geom('~1011234', '') === stock('^FNC1011234'),
            geom('A__B', '_') === stock('A_B'),
            geom('A_d065B', '_') === stock('AAB'),
        ];
    });
    expect(same).toEqual([true, true, true, true]);
});

test('Data Matrix literal ^FNC1 text and a ~1 escape do not share a cached symbol', async ({ page }) => {
    await page.goto('/');
    const differ = await page.evaluate(async () => {
        const { getBarcodeGeometry } = await import('/src/utils/barcodeGeometry.js');
        const geom = (content: string) => (getBarcodeGeometry({
            type: 'QRCODE', symbology: 'DATAMATRIX', content, quality: 200, moduleSize: 6,
        } as any) as any).pixs.join('');
        return geom('^FNC1ABC') !== geom('~1ABC');
    });
    expect(differ).toBe(true);
});

// Codewords decoded from Labelary: the two leftover values are padded with Shift 1
// (C40/Text value 0) into a final triplet, then unlatched (254).
test('Data Matrix pads a two-value C40/Text ending with Shift 1 (vendor patch guard)', async ({ page }) => {
    await page.goto('/');
    const same = await page.evaluate(async () => {
        const [{ getBarcodeGeometry }, { default: bwip }] = await Promise.all([
            import('/src/utils/barcodeGeometry.js'), import('/src/vendor/bwip-js.mjs'),
        ]);
        const cases: Array<[string, number[]]> = [
            ['ABCDEFGH', [230, 89, 233, 109, 36, 128, 73, 254]],
            ['abcdefghijk', [239, 89, 233, 109, 36, 128, 95, 147, 129, 254]],
        ];
        return cases.map(([content, codewords]) => {
            const geom: any = getBarcodeGeometry({ type: 'QRCODE', symbology: 'DATAMATRIX', content, quality: 200, moduleSize: 4 } as any);
            const reference = bwip.raw({ bcid: 'datamatrix', raw: true,
                text: codewords.map(cw => `^${String(cw).padStart(3, '0')}`).join('') })[0];
            return JSON.stringify(geom.pixs) === JSON.stringify(reference.pixs);
        });
    });
    expect(same).toEqual([true, true]);
});

// Codewords decoded from Labelary: `x|ABCDEFGH` encodes x in ASCII and latches C40
// (230) at `|`; stock bwipp's one-character-longer look-ahead latched at `x`.
test('Data Matrix latches C40 where Zebra does (vendor patch guard)', async ({ page }) => {
    await page.goto('/');
    const same = await page.evaluate(async () => {
        const [{ getBarcodeGeometry }, { default: bwip }] = await Promise.all([
            import('/src/utils/barcodeGeometry.js'), import('/src/vendor/bwip-js.mjs'),
        ]);
        const codewords = [121, 230, 16, 239, 96, 82, 115, 141, 254, 73];
        const geom: any = getBarcodeGeometry({ type: 'QRCODE', symbology: 'DATAMATRIX', content: 'x|ABCDEFGH', quality: 200, moduleSize: 4 } as any);
        const reference = bwip.raw({ bcid: 'datamatrix', raw: true,
            text: codewords.map(cw => `^${String(cw).padStart(3, '0')}`).join('') })[0];
        return JSON.stringify(geom.pixs) === JSON.stringify(reference.pixs);
    });
    expect(same).toBe(true);
});
