import { test, expect } from '../fixtures';

// Data codewords decoded from Labelary ^BFN,2,10 symbols, before padding/ECC.
const CASES: [string, number[]][] = [
    ['A', [900, 29]],
    ['abc', [900, 810, 32]],
    ['12345', [902, 124, 745]],
    ['iD1234567ABC', [900, 818, 813, 841, 63, 125, 187, 840, 32]],
    ['iD12345678ABC', [900, 818, 813, 902, 138, 628, 478, 900, 1, 89]],
    ['iD1234567890ABCDEFGHIJKLMNOPQRSTUV', [900, 818, 813, 902, 15, 369, 753, 190, 900, 1, 63, 125, 187, 249, 311, 373, 435, 497, 559, 621]],
    ['12345678ABC', [902, 138, 628, 478, 900, 1, 89]],
    ['ABC12345678', [900, 1, 89, 902, 138, 628, 478]],
    ['abcDEF', [900, 810, 32, 868, 94, 179]],
    ['ab;;AB', [900, 810, 58, 750, 29, 1]],
    ['AB\x80CD', [900, 1, 913, 128, 900, 63]],
    ['\x80\x81ABCDEF', [901, 128, 129, 900, 1, 63, 125]],
];

test('MicroPDF417 compaction and module patterns match the reference codewords', async ({ page }) => {
    await page.goto('/');
    const results = await page.evaluate(async (cases) => {
        const [{ microPdf417RawText }, { getBarcodeGeometry }, { QRCodeElement }, { default: bwip }] = await Promise.all([
            import('/src/barcodes/pdf417Encoder.js'),
            import('/src/utils/barcodeGeometry.js'),
            import('/src/elements/QRCodeElement.js'),
            import('/src/vendor/bwip-js.mjs'),
        ]);
        return cases.map(([content, expected]) => {
            const rawText = expected.map(cw => `^${String(cw).padStart(3, '0')}`).join('');
            const reference = bwip.raw({ bcid: 'micropdf417', text: rawText, raw: true, version: '20x2' })[0];
            const geometry: any = getBarcodeGeometry(new QRCodeElement({
                symbology: 'MICROPDF417', content, microPdfMode: 10,
            }));
            return {
                content,
                codewordsMatch: microPdf417RawText(content) === rawText,
                modulesMatch: geometry.kind === 'matrix' && geometry.cols === reference.pixx
                    && JSON.stringify(geometry.pixs) === JSON.stringify(reference.pixs),
            };
        });
    }, CASES);
    for (const result of results) {
        expect(result.codewordsMatch, result.content).toBe(true);
        expect(result.modulesMatch, result.content).toBe(true);
    }
});
