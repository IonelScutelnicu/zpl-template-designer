import { test, expect } from '../fixtures';

test.beforeEach(async ({ page }) => { await page.goto('/'); });

// Measured on Labelary: a decimal dot count rounds half up. `^FO10.5,20.5^GB50.5,30.5,2.5`
// prints at 11,21 as 51x31 with 3-dot sides, `…10.4…` at 10,20 as 50x30 with 2, and
// ^BC h=100.5 prints 101 dots.
test('rounds decimal field origins, box dimensions and barcode heights', async ({ page }) => {
    const elements = await page.evaluate(async () => {
        const { ZPLParser } = await import('/src/services/ZPLParser.js');
        return new ZPLParser().parse(
            '^XA^FO10.5,20.5^GB50.5,30.5,2.5^FS^FO10.4,20.4^GB50.4,30.4,2.4^FS'
            + '^FO10,100^BY2^BCN,100.5,N^FD12^FS^FT10.5,240.5^A0N,30.5,20.4^FDH^FS^XZ').elements;
    });
    expect(elements[0]).toMatchObject({ x: 11, y: 21, width: 51, height: 31, thickness: 3 });
    expect(elements[1]).toMatchObject({ x: 10, y: 20, width: 50, height: 30, thickness: 2 });
    expect(elements[2]).toMatchObject({ height: 101 });
    expect(elements[3]).toMatchObject({ x: 11, fontSize: 31, fontWidth: 20 });
});

// Measured on Labelary: a truncated one-letter command is skipped, not preserved.
test('skips a truncated one-letter command instead of turning the field into RAW', async ({ page }) => {
    const elements = await page.evaluate(async () => {
        const { ZPLParser } = await import('/src/services/ZPLParser.js');
        return new ZPLParser().parse('^XA^FO50,150^A0N,35,31^FDA^F\n^FS^FO50,205^A0N,40,35^FDB^FS^XZ').elements
            .map((e: any) => `${e.type}:${e.content ?? ''}`);
    });
    expect(elements).toEqual(['TEXT:A', 'TEXT:B']);
});
