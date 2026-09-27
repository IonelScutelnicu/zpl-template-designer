import { test, expect } from '../fixtures';

// Measured on Labelary (^ADN,18,10^FB300,2): `A\B`, `AB\` and `AB` print identically,
// `A\\B` and `A\\\B` both print `A\B`, and `A\zB` prints as `AzB`.
test('^FB draws backslash escapes the way the printer reads them', async ({ page }) => {
    await page.goto('/');
    const decoded = await page.evaluate(async () => {
        const { decodeFieldBlockText } = await import('/src/utils/zplFieldData.js');
        const b = '\\';
        return ['A' + b + 'B', 'AB' + b, 'A' + b + b + 'B', 'A' + b + b + b + 'B', 'A' + b + 'zB', 'A' + b + '&B']
            .map(decodeFieldBlockText);
    });
    expect(decoded).toEqual(['AB', 'AB', 'A\\B', 'A\\B', 'AzB', 'A\nB']);
});
