import { test, expect } from '../fixtures';

// Measured on Labelary: ^BU/^B9 e=N prints the same bars but leaves the check digit off
// the interpretation line (the symbol's ink ends 14 dots sooner at ^BY2).
test('^BU and ^B9 e=N hide the check digit from the interpretation line', async ({ page }) => {
    await page.goto('/');
    const result = await page.evaluate(async () => {
        const { ZPLParser } = await import('/src/services/ZPLParser.js');
        const { SerializationService } = await import('/src/services/SerializationService.js');
        const { getBarcodeGeometry } = await import('/src/utils/barcodeGeometry.js');
        const parse = (zpl: string) => new SerializationService()
            .createElementFromData(new ZPLParser().parse(zpl).elements[0]) as any;
        return ['^BUN,100,Y,N', '^BUN,100,Y,N,N', '^B9N,100,Y,N,N', '^BUN,100,Y,Y,N'].map(command => {
            const el = parse(`^XA^FO40,40^BY2${command}^FD1234567893^FS^XZ`);
            const geom: any = getBarcodeGeometry(el);
            return { hide: !!el.hideCheckDigit, txt: geom.txt.length, sbs: geom.sbs.join(''), zpl: el.render() };
        });
    });
    expect(result[0].hide).toBe(false);
    expect(result[1].hide).toBe(true);
    expect(result[1].txt).toBe(result[0].txt - 1);
    expect(result[1].sbs).toBe(result[0].sbs);
    expect(result[1].zpl).toContain('^BUN,100,Y,N,N');
    expect(result[2].hide).toBe(true);
    expect(result[2].zpl).toContain('^B9N,100,Y,N,N');
    // Above the bars the check digit still prints (measured on Labelary).
    expect(result[3].txt).toBe(result[0].txt);
});
