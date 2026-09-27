import { test, expect } from '../fixtures';

// Measured on Labelary: a bare ^BD, ^BD7 and ^BD2 print the same symbol; ^BD4 does not.
test('^BD without a valid mode imports as mode 2', async ({ page }) => {
    await page.goto('/');
    const modes = await page.evaluate(async () => {
        const { ZPLParser } = await import('/src/services/ZPLParser.js');
        return ['^BD', '^BD7', '^BD,1,1', '^BD4'].map(command =>
            (new ZPLParser().parse(`^XA^FO50,50${command}^FD001840152382802TEST^FS^XZ`).elements[0] as any).maxicodeMode);
    });
    expect(modes).toEqual(['2', '2', '2', '4']);
});
