import { test, expect } from '../fixtures';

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
