import { test, expect } from '../fixtures';
import { PNG } from 'pngjs';
import type { Page } from '@playwright/test';
import { ElementsPanel, PropertiesPanel, ZPLOutput, buildSquarePngBuffer, openTab } from '../page-objects';

// The label default is font A, a bitmap font, so its size controls (and those of any
// element inheriting it) are dropdowns of the allowed magnifications — there is no
// field to type a negative into. Point the label default at scalable font 0 first when
// a test needs the free numeric inputs that make clamping reachable.
async function useScalableLabelFont(page: Page): Promise<void> {
    await page.locator('#font-id').selectOption('0', { force: true });
    await page.locator('#font-id').dispatchEvent('change');
}

test.describe('Properties Panel - Comprehensive Property Testing', () => {
    let elementsPanel: ElementsPanel;
    let propertiesPanel: PropertiesPanel;
    let zplOutput: ZPLOutput;

    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        elementsPanel = new ElementsPanel(page);
        propertiesPanel = new PropertiesPanel(page);
        zplOutput = new ZPLOutput(page);
    });

    test('resizing an inline image locks, frees and restores the natural aspect ratio', async ({ page }) => {
        await elementsPanel.addGraphicElement(buildSquarePngBuffer());
        const width = page.locator('#prop-graphic-width');
        const height = page.locator('#prop-graphic-height');
        const lock = page.locator('#prop-graphic-aspect-lock');
        await expect(height).toBeDisabled();
        await width.fill('32');
        await expect(height).toHaveValue('32');
        await zplOutput.verifyZPLContains('^GFA,128,128,4,');
        await lock.click();
        await height.fill('12');
        await zplOutput.verifyZPLContains('^GFA,48,48,4,');
        await width.fill('24');
        await zplOutput.verifyZPLContains('^GFA,36,36,3,');
        await expect(height).toHaveValue('12');
        await lock.click();
        await expect(height).toBeDisabled();
        await expect(height).toHaveValue('24');
        await zplOutput.verifyZPLContains('^GFA,72,72,3,');
    });

    test('replacing an inline image and moving its threshold changes the printed pixels', async ({ page }) => {
        const chooser = page.waitForEvent('filechooser');
        await page.locator('#add-graphic-btn').click();
        await (await chooser).setFiles({ name: 'logo.png', mimeType: 'image/png', buffer: buildSquarePngBuffer() });
        await zplOutput.verifyZPLContains('^GFA,32,32,2,');
        const gray = new PNG({ width: 16, height: 8 });
        gray.data.fill(160);
        for (let i = 3; i < gray.data.length; i += 4) gray.data[i] = 255;
        const replace = page.waitForEvent('filechooser');
        await page.locator('#prop-graphic-replace').click();
        await (await replace).setFiles({ name: 'gray.png', mimeType: 'image/png', buffer: PNG.sync.write(gray) });
        // ACS encodes a white row with "," and a black row with "!", then repeats with ":".
        await zplOutput.verifyZPLContains('^GFA,16,16,2,,:::::::^FS');
        await page.locator('#prop-graphic-threshold').fill('200');
        await expect(page.locator('#prop-graphic-threshold-value')).toHaveText('200');
        await zplOutput.verifyZPLContains('^GFA,16,16,2,!:::::::^FS');
        expect(await elementsPanel.getElementCount()).toBe(1);
    });

    // ============== TEXT ELEMENT PROPERTIES ==============
    test.describe('Text Element Properties', () => {
        test.beforeEach(async () => {
            await elementsPanel.addTextElement();
            await elementsPanel.selectElementByIndex(0);
        });

        test('should update X position and reflect in ZPL output', async () => {
            await propertiesPanel.setProperty('prop-x', 150);
            await zplOutput.verifyZPLContains('^FO150,');
        });

        test('should update Y position and reflect in ZPL output', async () => {
            await propertiesPanel.setProperty('prop-y', 200);
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toMatch(/\^FO\d+,200/);
        });

        test('print direction preserves the gap and disables it in vertical layout', async ({ page }) => {
            const direction = page.locator('#prop-print-direction');
            const gap = page.locator('#prop-char-gap');
            await gap.fill('7');
            await zplOutput.verifyZPLContains('^FPH,7');
            await direction.selectOption('V');
            await expect(gap).toBeDisabled();
            await zplOutput.verifyZPLContains('^FPV,7');
            await direction.selectOption('R');
            await expect(gap).toBeEnabled();
            await expect(gap).toHaveValue('7');
            await zplOutput.verifyZPLContains('^FPR,7');
            await direction.selectOption('H');
            await gap.fill('0');
            await zplOutput.verifyZPLNotContains('^FP');
        });

        test('should update text content and reflect in ZPL output', async () => {
            await propertiesPanel.setProperty('prop-content', 'Custom Text');
            await zplOutput.verifyZPLContains('^FDCustom Text^FS');
        });

        test('should update font height and reflect in ZPL output', async () => {
            await propertiesPanel.setProperty('prop-font-size', 45);
            await zplOutput.verifyZPLContains(',45');
        });

        test('should update font width and reflect in ZPL output', async () => {
            await propertiesPanel.setProperty('prop-font-width', 40);
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toContain(',40');
        });

        test('should clamp negative font height to 0', async ({ page }) => {
            await openTab(page, 'font');
            await useScalableLabelFont(page);
            await page.locator('#default-font-height').fill('22');
            await page.locator('#default-font-height').dispatchEvent('input');
            await page.locator('#default-font-width').fill('11');
            await page.locator('#default-font-width').dispatchEvent('input');

            const input = page.locator('#prop-font-size');
            await input.fill('-20');
            await input.dispatchEvent('change');
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).not.toContain('-20');
            expect(zpl).toMatch(/\^A0N,22,11/);
        });

        test('should clamp negative font width to 0', async ({ page }) => {
            await openTab(page, 'font');
            await useScalableLabelFont(page);
            await page.locator('#default-font-height').fill('22');
            await page.locator('#default-font-height').dispatchEvent('input');
            await page.locator('#default-font-width').fill('11');
            await page.locator('#default-font-width').dispatchEvent('input');

            const input = page.locator('#prop-font-width');
            await input.fill('-15');
            await input.dispatchEvent('change');
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).not.toContain('-15');
            expect(zpl).toMatch(/\^A0N,22,11/);
        });

        test('should preserve property values after re-selecting element', async ({ page }) => {
            await propertiesPanel.setProperty('prop-content', 'Test Value');
            await propertiesPanel.setProperty('prop-x', 100);

            // Add another element and select it
            await elementsPanel.addBoxElement();
            await expect(page.locator('#elements-list .element-item')).toHaveCount(2, { timeout: 5000 });
            await elementsPanel.selectElementByIndex(1);

            // Re-select text element
            await elementsPanel.selectElementByIndex(0);

            await propertiesPanel.verifyPropertyValue('prop-content', 'Test Value');
            await propertiesPanel.verifyPropertyValue('prop-x', '100');
        });
    });

    // ============== FIELDBLOCK ELEMENT PROPERTIES ==============
    test.describe('FieldBlock Element Properties', () => {
        test.beforeEach(async () => {
            await elementsPanel.addFieldBlockElement();
            await elementsPanel.selectElementByIndex(0);
        });

        test('should update X position and reflect in ZPL output', async () => {
            await propertiesPanel.setProperty('prop-x', 100);
            await zplOutput.verifyZPLContains('^FO100,');
        });

        test('should update Y position and reflect in ZPL output', async () => {
            await propertiesPanel.setProperty('prop-y', 120);
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toMatch(/\^FO\d+,120/);
        });

        test('should update text content and reflect in ZPL output', async () => {
            await propertiesPanel.setProperty('prop-content', 'Multi-line text content');
            await zplOutput.verifyZPLContains('Multi-line text content');
        });

        test('should update block width and reflect in ^FB command', async () => {
            await propertiesPanel.setProperty('prop-block-width', 300);
            await zplOutput.verifyZPLContains('^FB300,');
        });

        test('should update max lines and reflect in ^FB command', async () => {
            await propertiesPanel.setProperty('prop-max-lines', 5);
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toMatch(/\^FB\d+,5,/);
        });

        test('should update line spacing and reflect in ^FB command', async () => {
            await propertiesPanel.setProperty('prop-line-spacing', 10);
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toContain(',10,');
        });

        test('should update justification and reflect in ^FB command', async ({ page }) => {
            // Click the center justification button
            const centerButton = page.locator('button[data-justification="C"]');
            await centerButton.click();
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toContain(',C,');
            // Centered field blocks must end with \& before ^FS to avoid layout issues
            expect(zpl).toMatch(/\^FD.*\\&\^FS/);
        });

        test('should update hanging indent and reflect in ^FB command', async () => {
            await propertiesPanel.setProperty('prop-hanging-indent', 20);
            const zpl = await zplOutput.getZPLCode();
            // ^FB format: ^FBblockWidth,maxLines,lineSpacing,justification,hangingIndent
            expect(zpl).toMatch(/\^FB\d+,\d+,\d+,[LCRJ],20/);
        });

        test('should reset hanging indent to 0 and reflect in ^FB command', async () => {
            // Set to non-zero first
            await propertiesPanel.setProperty('prop-hanging-indent', 15);
            // Then reset to 0
            await propertiesPanel.setProperty('prop-hanging-indent', 0);
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toMatch(/\^FB\d+,\d+,\d+,[LCRJ],0/);
        });

        test('should update font height and reflect in ZPL output', async () => {
            await propertiesPanel.setProperty('prop-font-size', 45);
            await zplOutput.verifyZPLContains(',45');
        });

        test('should update font width and reflect in ZPL output', async () => {
            await propertiesPanel.setProperty('prop-font-width', 35);
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toContain(',35');
        });

        test('should clamp negative font height to 0', async ({ page }) => {
            await openTab(page, 'font');
            await useScalableLabelFont(page);
            await page.locator('#default-font-height').fill('22');
            await page.locator('#default-font-height').dispatchEvent('input');
            await page.locator('#default-font-width').fill('11');
            await page.locator('#default-font-width').dispatchEvent('input');

            const input = page.locator('#prop-font-size');
            await input.fill('-20');
            await input.dispatchEvent('change');
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).not.toContain('-20');
            expect(zpl).toMatch(/\^A0N,22,11/);
        });

        test('should clamp negative font width to 0', async ({ page }) => {
            await openTab(page, 'font');
            await useScalableLabelFont(page);
            await page.locator('#default-font-height').fill('22');
            await page.locator('#default-font-height').dispatchEvent('input');
            await page.locator('#default-font-width').fill('11');
            await page.locator('#default-font-width').dispatchEvent('input');

            const input = page.locator('#prop-font-width');
            await input.fill('-15');
            await input.dispatchEvent('change');
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).not.toContain('-15');
            expect(zpl).toMatch(/\^A0N,22,11/);
        });
    });

    // ============== BARCODE ELEMENT PROPERTIES ==============
    test.describe('Barcode Element Properties', () => {
        test.beforeEach(async () => {
            await elementsPanel.addBarcodeElement();
            await elementsPanel.selectElementByIndex(0);
        });

        test('should update X position and reflect in ZPL output', async () => {
            await propertiesPanel.setProperty('prop-x', 50);
            await zplOutput.verifyZPLContains('^FO50,');
        });

        test('should update Y position and reflect in ZPL output', async () => {
            await propertiesPanel.setProperty('prop-y', 80);
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toMatch(/\^FO\d+,80/);
        });

        test('should update barcode data and reflect in ZPL output', async () => {
            await propertiesPanel.setProperty('prop-content', '1234567890');
            await zplOutput.verifyZPLContains('^FD>:1234567890^FS');
        });

        test('should update barcode height and reflect in ^BC command', async () => {
            await propertiesPanel.setProperty('prop-height', 100);
            await zplOutput.verifyZPLContains(',100,');
        });

        test('should update module width and reflect in ^BY command', async () => {
            await propertiesPanel.setProperty('prop-width', 3);
            await zplOutput.verifyZPLContains('^BY3,');
        });
    });

    // ============== QR CODE ELEMENT PROPERTIES ==============
    test.describe('QR Code Element Properties', () => {
        test.beforeEach(async () => {
            await elementsPanel.addQRCodeElement();
            await elementsPanel.selectElementByIndex(0);
        });

        test('should update X position and reflect in ZPL output', async () => {
            await propertiesPanel.setProperty('prop-x', 200);
            await zplOutput.verifyZPLContains('^FO200,');
        });

        test('should update Y position and reflect in ZPL output', async () => {
            await propertiesPanel.setProperty('prop-y', 150);
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toMatch(/\^FO\d+,150/);
        });

        test('should update QR data and reflect in ZPL output', async () => {
            await propertiesPanel.setProperty('prop-content', 'https://example.com');
            await zplOutput.verifyZPLContains('https://example.com');
        });

        test('should update magnification and reflect in ^BQ command', async () => {
            await propertiesPanel.setProperty('prop-magnification', 5);
            await zplOutput.verifyZPLContains(',5^');
        });

        test('should update error correction level and reflect in ^BQ command', async ({ page }) => {
            const select = page.locator('#prop-error-correction'); // prop-errorCorrection -> prop-error-correction
            if (await select.isVisible()) {
                await select.selectOption('H');
                await zplOutput.verifyZPLContains('FDHA');
            }
        });
    });

    // ============== BOX ELEMENT PROPERTIES ==============
    test.describe('Box Element Properties', () => {
        test.beforeEach(async () => {
            await elementsPanel.addBoxElement();
            await elementsPanel.selectElementByIndex(0);
        });

        test('should update X position and reflect in ZPL output', async () => {
            await propertiesPanel.setProperty('prop-x', 75);
            await zplOutput.verifyZPLContains('^FO75,');
        });

        test('should update Y position and reflect in ZPL output', async () => {
            await propertiesPanel.setProperty('prop-y', 90);
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toMatch(/\^FO\d+,90/);
        });

        test('should update box width and reflect in ^GB command', async () => {
            await propertiesPanel.setProperty('prop-width', 200);
            await zplOutput.verifyZPLContains('^GB200,');
        });

        test('should update box height and reflect in ^GB command', async () => {
            await propertiesPanel.setProperty('prop-height', 150);
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toMatch(/\^GB\d+,150,/);
        });

        test('should update thickness and reflect in ^GB command', async () => {
            await propertiesPanel.setProperty('prop-thickness', 5);
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toMatch(/\^GB\d+,\d+,5,/);
        });

        test('should update corner rounding and reflect in ^GB command', async () => {
            await propertiesPanel.setProperty('prop-rounding', 4);
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toContain(',4');
        });

        test('should clamp rounding to max value of 8', async () => {
            await propertiesPanel.setProperty('prop-rounding', 15);
            await propertiesPanel.verifyPropertyValue('prop-rounding', 8);
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toContain(',8');
        });

        test('should clamp rounding to min value of 0', async () => {
            await propertiesPanel.setProperty('prop-rounding', -3);
            await propertiesPanel.verifyPropertyValue('prop-rounding', 0);
            const zpl = await zplOutput.getZPLCode();
            // Rounding 0 omits the parameter
            expect(zpl).not.toMatch(/,\d+\^FS/);
        });

        test('should accept max rounding value 8 and reflect in ZPL', async () => {
            await propertiesPanel.setProperty('prop-rounding', 8);
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toContain(',8^FS');
        });

        test('should have rounding input with max attribute of 8', async ({ page }) => {
            const max = await page.locator('#prop-rounding').getAttribute('max');
            expect(max).toBe('8');
        });

        test('should update color and reflect in ^GB command', async ({ page }) => {
            await page.locator('[data-color="W"]').click();
            await zplOutput.verifyZPLContains(',W');
        });

        // ^GB width/height accept "value of t to 32000" — a printer grows them up
        // to the border thickness.
        test('should grow height when thickness exceeds it', async () => {
            // Default box is 100x50; a thickness of 100 raises the height to match
            await propertiesPanel.setProperty('prop-thickness', 100);
            await propertiesPanel.verifyPropertyValue('prop-height', 100);
            await zplOutput.verifyZPLContains('^GB100,100,100,');
        });

        test('should clamp width up to the thickness', async () => {
            await propertiesPanel.setProperty('prop-width', 0);
            await propertiesPanel.verifyPropertyValue('prop-width', 3);
            await zplOutput.verifyZPLContains('^GB3,');
        });

        test('should clamp thickness to min value of 1', async () => {
            await propertiesPanel.setProperty('prop-thickness', 0);
            await propertiesPanel.verifyPropertyValue('prop-thickness', 1);
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toMatch(/\^GB\d+,\d+,1,/);
        });

        test('should not rewrite the width field mid-type above the thickness', async ({ page }) => {
            await propertiesPanel.setProperty('prop-thickness', 100);
            // Typing 1500 passes through 1, 15 and 150 — all below the thickness.
            // Normalising the visible text on input would strand the field at 100.
            const widthInput = page.locator('#prop-width');
            await widthInput.fill('');
            await widthInput.pressSequentially('1500');
            await expect(widthInput).toHaveValue('1500');
            await zplOutput.verifyZPLContains('^GB1500,');
        });
    });

    // ============== LINE ELEMENT PROPERTIES ==============
    test.describe('Line Element Properties', () => {
        test.beforeEach(async () => {
            await elementsPanel.addLineElement();
            await elementsPanel.selectElementByIndex(0);
        });

        test('should update X position and reflect in ZPL output', async () => {
            await propertiesPanel.setProperty('prop-x', 60);
            await zplOutput.verifyZPLContains('^FO60,');
        });

        test('should update Y position and reflect in ZPL output', async () => {
            await propertiesPanel.setProperty('prop-y', 70);
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toMatch(/\^FO\d+,70/);
        });

        test('should update line length and reflect in ZPL', async () => {
            await propertiesPanel.setProperty('prop-width', 300);
            const zpl = await zplOutput.getZPLCode();
            // For a horizontal line, width=length → first ^GB param
            expect(zpl).toContain('^GB300,');
        });

        test('should update line thickness and reflect in ZPL', async () => {
            await propertiesPanel.setProperty('prop-thickness', 6);
            const zpl = await zplOutput.getZPLCode();
            // Thickness is the third ^GB parameter
            expect(zpl).toMatch(/\^GB\d+,\d+,6/);
        });

        test('should update line orientation to Vertical and reflect in ZPL', async ({ page }) => {
            // Switch to vertical orientation
            await page.locator('#prop-orientation').selectOption('V');
            const zpl = await zplOutput.getZPLCode();
            // For vertical, ^GB width param should be small (equals thickness)
            expect(zpl).toContain('^GB');
        });

        test('should update color to White and reflect in ZPL', async ({ page }) => {
            await page.locator('[data-color="W"]').click();
            await zplOutput.verifyZPLContains(',W');
        });

        test('should update rounding and reflect in ZPL', async () => {
            await propertiesPanel.setProperty('prop-rounding', 4);
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toContain(',4');
        });

        test('should clamp rounding to max value of 8', async () => {
            await propertiesPanel.setProperty('prop-rounding', 12);
            await propertiesPanel.verifyPropertyValue('prop-rounding', 8);
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toContain(',8');
        });

        test('should clamp rounding to min value of 0', async () => {
            await propertiesPanel.setProperty('prop-rounding', -5);
            await propertiesPanel.verifyPropertyValue('prop-rounding', 0);
        });

        test('should have rounding input with max attribute of 8', async ({ page }) => {
            const max = await page.locator('#prop-rounding').getAttribute('max');
            expect(max).toBe('8');
        });
    });

    // ============== CIRCLE ELEMENT PROPERTIES ==============
    test.describe('Circle Element Properties', () => {
        test.beforeEach(async () => {
            await elementsPanel.addCircleElement();
            await elementsPanel.selectElementByIndex(0);
        });

        test('should update X position and reflect in ZPL output', async () => {
            await propertiesPanel.setProperty('prop-x', 40);
            await zplOutput.verifyZPLContains('^FO40,');
        });

        test('should update Y position and reflect in ZPL output', async () => {
            await propertiesPanel.setProperty('prop-y', 55);
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toMatch(/\^FO\d+,55/);
        });

        test('should update width and reflect in ^GC command (locked by default)', async () => {
            await propertiesPanel.setProperty('prop-width', 120);
            // Locked Circle emits ^GCdiameter,thickness,color
            await zplOutput.verifyZPLContains('^GC120,');
        });

        test('should update height and reflect in ^GE command (after unlocking)', async ({ page }) => {
            // Height is independent only once the aspect lock is released (Ellipse).
            await page.locator('#prop-circle-aspect-lock').click();
            await propertiesPanel.setProperty('prop-height', 100);
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toMatch(/\^GE\d+,100,/);
        });

        test('should update thickness and reflect in ^GC command', async () => {
            await propertiesPanel.setProperty('prop-thickness', 8);
            const zpl = await zplOutput.getZPLCode();
            // ^GCdiameter,thickness,color — thickness is the second parameter
            expect(zpl).toMatch(/\^GC\d+,8,/);
        });

        test('should update color to White and reflect in ^GE command', async ({ page }) => {
            await page.locator('[data-color="W"]').click();
            await zplOutput.verifyZPLContains(',W');
        });

        test('should show default circle dimensions in properties panel', async () => {
            await propertiesPanel.verifyPropertyValue('prop-width', 80);
            await propertiesPanel.verifyPropertyValue('prop-height', 80);
            await propertiesPanel.verifyPropertyValue('prop-thickness', 3);
        });
    });

    // ============== GRAPHIC ELEMENT PROPERTIES ==============
    test.describe('Graphic Element Properties', () => {
        test.beforeEach(async () => {
            await elementsPanel.addGraphicElement(buildSquarePngBuffer());
            await elementsPanel.selectElementByIndex(0);
        });

        test('should update X position and reflect in ZPL output', async () => {
            await propertiesPanel.setProperty('prop-x', 120);
            await zplOutput.verifyZPLContains('^FO120,');
        });

        test('should update Y position and reflect in ZPL output', async () => {
            await propertiesPanel.setProperty('prop-y', 85);
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toMatch(/\^FO\d+,85/);
        });

        test('should show orientation toggle buttons for editable graphic', async ({ page }) => {
            const orientationBtns = page.locator('#properties-panel [data-orientation][data-tooltip]');
            await expect(orientationBtns).toHaveCount(4);
        });

        test('should update orientation to I and change bitmap payload', async ({ page }) => {
            const beforeZpl = await zplOutput.getZPLCode();
            const beforeMatch = beforeZpl.match(/\^GFA,\d+,\d+,\d+,([0-9A-F,:!G-Yg-z]+)\^FS/);
            expect(beforeMatch).not.toBeNull();
            const baselinePayload = beforeMatch![1];

            await page.locator('#properties-panel button[data-orientation="I"][data-tooltip]').click();
            await page.waitForFunction(
                (baseline) => {
                    const el = document.getElementById('zpl-output-raw') as HTMLTextAreaElement | null;
                    if (!el) return false;
                    const m = el.value.match(/\^GFA,\d+,\d+,\d+,([0-9A-F,:!G-Yg-z]+)\^FS/);
                    return m !== null && m[1] !== baseline;
                },
                baselinePayload,
                { timeout: 2000 }
            );

            const zpl = await zplOutput.getZPLCode();
            expect(zpl).not.toContain('^FW');
            expect(zpl).toMatch(/\^FO\d+,\d+\^GFA,\d+,\d+,\d+,[0-9A-F,:!G-Yg-z]+\^FS/);
        });

        test('should update orientation to B and change bitmap payload', async ({ page }) => {
            const beforeZpl = await zplOutput.getZPLCode();
            const beforeMatch = beforeZpl.match(/\^GFA,\d+,\d+,\d+,([0-9A-F,:!G-Yg-z]+)\^FS/);
            expect(beforeMatch).not.toBeNull();
            const baselinePayload = beforeMatch![1];

            await page.locator('#properties-panel button[data-orientation="B"][data-tooltip]').click();
            await page.waitForFunction(
                (baseline) => {
                    const el = document.getElementById('zpl-output-raw') as HTMLTextAreaElement | null;
                    if (!el) return false;
                    const m = el.value.match(/\^GFA,\d+,\d+,\d+,([0-9A-F,:!G-Yg-z]+)\^FS/);
                    return m !== null && m[1] !== baseline;
                },
                baselinePayload,
                { timeout: 2000 }
            );

            const zpl = await zplOutput.getZPLCode();
            expect(zpl).not.toContain('^FW');
            expect(zpl).toMatch(/\^FO\d+,\d+\^GFA,\d+,\d+,\d+,[0-9A-F,:!G-Yg-z]+\^FS/);
        });
    });

    // ============== ADDITIONAL ELEMENT PROPERTY COVERAGE ==============
    test.describe('Text Element Orientation', () => {
        test('should update Text element orientation to R and reflect in ZPL', async ({ page }) => {
            await elementsPanel.addTextElement();
            await elementsPanel.selectElementByIndex(0);

            await page.locator('[data-orientation="R"]').click();
            const zpl = await zplOutput.getZPLCode();
            // ^A command format: ^A{fontId}{orientation},{height},{width}
            // e.g. ^A0R,30,30 or ^AR,30,30
            expect(zpl).toMatch(/\^A\S*R,/);
        });
    });

    test.describe('FieldBlock Element Orientation', () => {
        test('should update FieldBlock element orientation to R and reflect in ZPL', async ({ page }) => {
            await elementsPanel.addFieldBlockElement();
            await elementsPanel.selectElementByIndex(0);

            await page.locator('[data-orientation="R"][data-tooltip]').click();
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toMatch(/\^A\S*R,/);
        });

        test('should update FieldBlock element orientation to I and reflect in ZPL', async ({ page }) => {
            await elementsPanel.addFieldBlockElement();
            await elementsPanel.selectElementByIndex(0);

            await page.locator('[data-orientation="I"][data-tooltip]').click();
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toMatch(/\^A\S*I,/);
        });

        test('should update FieldBlock element orientation to B and reflect in ZPL', async ({ page }) => {
            await elementsPanel.addFieldBlockElement();
            await elementsPanel.selectElementByIndex(0);

            await page.locator('[data-orientation="B"][data-tooltip]').click();
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toMatch(/\^A\S*B,/);
        });
    });

    test.describe('Barcode Additional Properties', () => {
        test.beforeEach(async () => {
            await elementsPanel.addBarcodeElement();
            await elementsPanel.selectElementByIndex(0);
        });

        test('should toggle Barcode showText and reflect in ^BC command', async () => {
            // Default HRI=Below → 'Y' in ^BC; choosing Off → 'N'
            await propertiesPanel.panel.locator('[data-hri="off"]').click();
            const zpl = await zplOutput.getZPLCode();
            // ^BC command with Y/N for interpretation line
            expect(zpl).toMatch(/\^BCN,\d+,N/);
        });

        test('should update Barcode ratio and reflect in ^BY command', async () => {
            // Ratio (wide:narrow) only applies to Code 39, so the control is only
            // shown for that symbology.
            await propertiesPanel.setSelectValue('prop-symbology', 'CODE39');
            await propertiesPanel.setProperty('prop-ratio', 3);
            const zpl = await zplOutput.getZPLCode();
            // ^BY{width},{ratio} — ratio is the second parameter
            expect(zpl).toMatch(/\^BY\d+,3/);
        });
    });

    test.describe('QR Code Additional Properties', () => {
        test('should update QR Code model and reflect in ^BQ command', async ({ page }) => {
            await elementsPanel.addQRCodeElement();
            await elementsPanel.selectElementByIndex(0);

            const select = page.locator('#prop-model');
            if (await select.isVisible()) {
                await select.selectOption('1');
                const zpl = await zplOutput.getZPLCode();
                // ^BQN,{model},{magnification} — model=1 should appear
                expect(zpl).toContain('^BQN,1,');
            }
        });
    });

    test.describe('Z-Order Reordering', () => {
        test('should reorder elements with Move Down button and change ZPL output order', async ({ page }) => {
            // Add two text elements with distinct text
            await elementsPanel.addTextElement();
            await elementsPanel.selectElementByIndex(0);
            await page.locator('#prop-content').fill('ElementAlpha');
            await page.locator('#prop-content').dispatchEvent('change');

            await elementsPanel.addTextElement();
            await elementsPanel.selectElementByIndex(1);
            await page.locator('#prop-content').fill('ElementBeta');
            await page.locator('#prop-content').dispatchEvent('change');

            const zplBefore = await zplOutput.getZPLCode();
            expect(zplBefore).toContain('ElementAlpha');
            expect(zplBefore).toContain('ElementBeta');

            // Record the initial order before reordering
            const alphaBeforeBeta = zplBefore.indexOf('ElementAlpha') < zplBefore.indexOf('ElementBeta');

            // Move the element at index 0 down (swaps it with the one at index 1)
            const items = page.locator('#elements-list .element-item');
            await items.nth(0).hover();
            await items.nth(0).locator('.move-down-btn').click();

            const zplAfter = await zplOutput.getZPLCode();
            // Order should have reversed
            const alphaBeforeBetaAfter = zplAfter.indexOf('ElementAlpha') < zplAfter.indexOf('ElementBeta');
            expect(alphaBeforeBetaAfter).toBe(!alphaBeforeBeta);
        });
    });

    // ============== NO ELEMENT SELECTED ==============
    test.describe('No Element Selected', () => {
        test('should show placeholder message when no element is selected', async () => {
            expect(await propertiesPanel.hasNoElementSelected()).toBe(true);
        });

        test('should show placeholder after deleting the only selected element', async () => {
            await elementsPanel.addTextElement();
            await elementsPanel.selectElementByIndex(0);
            expect(await propertiesPanel.hasNoElementSelected()).toBe(false);

            await elementsPanel.deleteElementByIndex(0);
            expect(await propertiesPanel.hasNoElementSelected()).toBe(true);
        });
    });

    // ============== LABEL SETTINGS - FONT SETTINGS ==============
    test.describe('Label Settings - Font Settings', () => {
        test.beforeEach(async ({ page }) => {
            await elementsPanel.addTextElement();
            await openTab(page, 'font');
            await useScalableLabelFont(page);
        });

        test('should clamp negative default font height to 1', async ({ page }) => {
            await openTab(page, 'font');
            await page.locator('#default-font-height').fill('25');
            await page.locator('#default-font-height').dispatchEvent('input');
            await page.locator('#default-font-width').fill('30');
            await page.locator('#default-font-width').dispatchEvent('input');

            await page.locator('#default-font-height').fill('-10');
            await page.locator('#default-font-height').dispatchEvent('input');
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).not.toContain('-10');
            expect(zpl).toContain('^CF0,1,30');
        });

        test('should clamp negative default font width to 0 and omit from ZPL', async ({ page }) => {
            await openTab(page, 'font');
            await page.locator('#default-font-height').fill('25');
            await page.locator('#default-font-height').dispatchEvent('input');
            await page.locator('#default-font-width').fill('30');
            await page.locator('#default-font-width').dispatchEvent('input');

            await page.locator('#default-font-width').fill('-5');
            await page.locator('#default-font-width').dispatchEvent('input');
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).not.toContain('-5');
            expect(zpl).toContain('^CF0,25');
            expect(zpl).not.toContain('^CF0,25,');
        });
    });
});
