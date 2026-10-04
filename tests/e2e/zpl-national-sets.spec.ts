import { test, expect } from '../fixtures';

// Verified on Labelary: under ^CI4 a text field prints `[` as Æ (the whole row matches
// the same glyphs sent as ^CI28 UTF-8), while barcode data — and its interpretation
// line — stays byte-for-byte what ^CI0 prints.
test('^CI1-12 swap the national glyphs in text fields only', async ({ page }) => {
    await page.goto('/');
    const elements = await page.evaluate(async () => {
        const { ZPLParser } = await import('/src/services/ZPLParser.js');
        return new ZPLParser().parse('^XA^CI4^FO10,10^A0N,30^FDA[B|^FS^FO10,60^A0N,30^FH^FD_5B^FS'
            + '^FO10,110^BCN,50,Y^FDA[B^FS^CI13^FO10,200^A0N,30^FDA[B^FS^XZ').elements
            .map((el: any) => el.content);
    });
    expect(elements).toEqual(['AÆBø', 'Æ', 'A[B', 'A[B']);
});

// Measured on Labelary: `^CI4…^FB500,2^FDA\B` prints AØB, the same as ^CI4's bare `\`.
test('^CI1-12 give a ^FB escaped backslash the national glyph', async ({ page }) => {
    await page.goto('/');
    const content = await page.evaluate(async () => {
        const { ZPLParser } = await import('/src/services/ZPLParser.js');
        const { decodeFieldBlockText } = await import('/src/utils/zplFieldData.js');
        const parse = (zpl: string) => (new ZPLParser().parse(zpl).elements[0] as any).content;
        const b = '\\';
        return [
            decodeFieldBlockText(parse('^XA^CI4^FO10,10^A0N,30^FB300,2^FDA' + b + b + 'B' + b + '&C^FS^XZ')),
            decodeFieldBlockText(parse('^XA^CI28^FO10,10^A0N,30^FB300,2^FDA' + b + b + 'B^FS^XZ')),
        ];
    });
    expect(content).toEqual(['AØB\nC', 'A\\B']);
});
