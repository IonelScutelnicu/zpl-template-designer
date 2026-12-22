import { test, expect } from '../fixtures';
import { ElementsPanel, PropertiesPanel, ZPLOutput, buildSquarePngBuffer, openTab } from '../page-objects';
import * as path from 'path';
import * as fs from 'fs';

test.describe('Import/Export - Template Persistence', () => {
    let elementsPanel: ElementsPanel;
    let propertiesPanel: PropertiesPanel;
    let zplOutput: ZPLOutput;

    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        elementsPanel = new ElementsPanel(page);
        propertiesPanel = new PropertiesPanel(page);
        zplOutput = new ZPLOutput(page);
    });

    // ============== EXPORT ==============
    test.describe('Export', () => {
        test('should trigger download when Export button is clicked', async ({ page }) => {
            await elementsPanel.addTextElement();

            // Setup download listener
            const downloadPromise = page.waitForEvent('download');
            await zplOutput.exportTemplate();
            const download = await downloadPromise;

            expect(download.suggestedFilename()).toMatch(/\.json$/);
        });

        test('should download generated ZPL as a .zpl file', async ({ page }) => {
            await elementsPanel.addTextElement();

            const downloadPromise = page.waitForEvent('download');
            await zplOutput.downloadZpl();
            const download = await downloadPromise;

            expect(download.suggestedFilename()).toMatch(/\.zpl$/);

            const tempPath = path.join(__dirname, '../fixtures/temp-download.zpl');
            await download.saveAs(tempPath);
            const content = fs.readFileSync(tempPath, 'utf-8');
            expect(content.startsWith('^XA')).toBe(true);
            expect(content.trimEnd().endsWith('^XZ')).toBe(true);
            expect(content).toBe(await zplOutput.getZPLCode());
            fs.unlinkSync(tempPath);
        });

        test('should disable Download ZPL when the canvas is empty', async () => {
            await zplOutput.openMoreActions();
            await expect(zplOutput.downloadZplBtn).toBeDisabled();
        });

        test('should export valid JSON containing elements array', async ({ page }) => {
            await elementsPanel.addTextElement();
            await elementsPanel.addBarcodeElement();

            const downloadPromise = page.waitForEvent('download');
            await zplOutput.exportTemplate();
            const download = await downloadPromise;

            // Save to temp file and read
            const tempPath = path.join(__dirname, '../fixtures/temp-export-valid.json');
            await download.saveAs(tempPath);

            const content = fs.readFileSync(tempPath, 'utf-8');
            const json = JSON.parse(content);

            expect(json).toHaveProperty('elements');
            expect(Array.isArray(json.elements)).toBe(true);
            expect(json.elements.length).toBe(2);

            // Cleanup
            fs.unlinkSync(tempPath);
        });

        test('should preserve Text element properties in export', async ({ page }) => {
            await elementsPanel.addTextElement();
            await elementsPanel.selectElementByIndex(0);

            await page.locator('#prop-x').fill('123');
            await page.locator('#prop-x').dispatchEvent('change');
            await page.locator('#prop-y').fill('456');
            await page.locator('#prop-y').dispatchEvent('change');
            await page.locator('#prop-content').fill('Export Test');
            await page.locator('#prop-content').dispatchEvent('change');

            const downloadPromise = page.waitForEvent('download');
            await zplOutput.exportTemplate();
            const download = await downloadPromise;

            const tempPath = path.join(__dirname, '../fixtures/temp-export-text.json');
            await download.saveAs(tempPath);

            const content = fs.readFileSync(tempPath, 'utf-8');
            const json = JSON.parse(content);

            const textElement = json.elements[0];
            expect(textElement.x).toBe(123);
            expect(textElement.y).toBe(456);
            expect(textElement.content).toBe('Export Test');

            fs.unlinkSync(tempPath);
        });

        test('should preserve Box element properties in export', async ({ page }) => {
            await elementsPanel.addBoxElement();
            await elementsPanel.selectElementByIndex(0);

            await page.locator('#prop-width').fill('200');
            await page.locator('#prop-width').dispatchEvent('change');
            await page.locator('#prop-height').fill('150');
            await page.locator('#prop-height').dispatchEvent('change');

            const downloadPromise = page.waitForEvent('download');
            await zplOutput.exportTemplate();
            const download = await downloadPromise;

            const tempPath = path.join(__dirname, '../fixtures/temp-export-box.json');
            await download.saveAs(tempPath);

            const content = fs.readFileSync(tempPath, 'utf-8');
            const json = JSON.parse(content);

            const boxElement = json.elements[0];
            expect(boxElement.width).toBe(200);
            expect(boxElement.height).toBe(150);

            fs.unlinkSync(tempPath);
        });

        test('should preserve Barcode element properties in export', async ({ page }) => {
            await elementsPanel.addBarcodeElement();
            await elementsPanel.selectElementByIndex(0);

            await page.locator('#prop-content').fill('ABC123');
            await page.locator('#prop-content').dispatchEvent('change');
            await page.locator('#prop-height').fill('80');
            await page.locator('#prop-height').dispatchEvent('change');
            await page.locator('#properties-panel [data-orientation="R"]').click();

            const downloadPromise = page.waitForEvent('download');
            await zplOutput.exportTemplate();
            const download = await downloadPromise;

            const tempPath = path.join(__dirname, '../fixtures/temp-export-barcode.json');
            await download.saveAs(tempPath);

            const content = fs.readFileSync(tempPath, 'utf-8');
            const json = JSON.parse(content);

            const el = json.elements[0];
            expect(el.type).toBe('BARCODE');
            expect(el.content).toBe('ABC123');
            expect(el.height).toBe(80);
            expect(el.orientation).toBe('R');

            fs.unlinkSync(tempPath);
        });

        test('should preserve QR Code element properties in export', async ({ page }) => {
            await elementsPanel.addQRCodeElement();
            await elementsPanel.selectElementByIndex(0);
            await propertiesPanel.setSelectValue('prop-symbology', 'DATAMATRIX');

            await page.locator('#prop-content').fill('https://example.com');
            await page.locator('#prop-content').dispatchEvent('change');
            await page.locator('#prop-module-size').fill('4');
            await page.locator('#prop-module-size').dispatchEvent('change');
            await page.locator('#properties-panel [data-orientation="B"]').click();

            const downloadPromise = page.waitForEvent('download');
            await zplOutput.exportTemplate();
            const download = await downloadPromise;

            const tempPath = path.join(__dirname, '../fixtures/temp-export-qrcode.json');
            await download.saveAs(tempPath);

            const content = fs.readFileSync(tempPath, 'utf-8');
            const json = JSON.parse(content);

            const el = json.elements[0];
            expect(el.type).toBe('QRCODE');
            expect(el.symbology).toBe('DATAMATRIX');
            expect(el.content).toBe('https://example.com');
            expect(el.moduleSize).toBe(4);
            expect(el.orientation).toBe('B');

            fs.unlinkSync(tempPath);
        });

        test('should preserve FieldBlock element properties in export', async ({ page }) => {
            await elementsPanel.addFieldBlockElement();
            await elementsPanel.selectElementByIndex(0);

            await page.locator('#prop-block-width').fill('250');
            await page.locator('#prop-block-width').dispatchEvent('change');
            await page.locator('#prop-max-lines').fill('3');
            await page.locator('#prop-max-lines').dispatchEvent('change');
            await page.locator('#prop-line-spacing').fill('5');
            await page.locator('#prop-line-spacing').dispatchEvent('change');
            await page.locator('[data-orientation="R"]').click();

            const downloadPromise = page.waitForEvent('download');
            await zplOutput.exportTemplate();
            const download = await downloadPromise;

            const tempPath = path.join(__dirname, '../fixtures/temp-export-fieldblock.json');
            await download.saveAs(tempPath);

            const content = fs.readFileSync(tempPath, 'utf-8');
            const json = JSON.parse(content);

            const el = json.elements[0];
            expect(el.type).toBe('FIELDBLOCK');
            expect(el.blockWidth).toBe(250);
            expect(el.maxLines).toBe(3);
            expect(el.lineSpacing).toBe(5);
            expect(el.orientation).toBe('R');

            fs.unlinkSync(tempPath);
        });

        test('should preserve LINE element properties in export', async ({ page }) => {
            await elementsPanel.addLineElement();
            await elementsPanel.selectElementByIndex(0);

            await page.locator('#prop-x').fill('30');
            await page.locator('#prop-x').dispatchEvent('change');
            await page.locator('#prop-y').fill('40');
            await page.locator('#prop-y').dispatchEvent('change');
            await page.locator('#prop-width').fill('150');
            await page.locator('#prop-width').dispatchEvent('change');
            await page.locator('[data-color="W"]').click();
            await page.locator('#prop-rounding').fill('5');
            await page.locator('#prop-rounding').dispatchEvent('change');

            const downloadPromise = page.waitForEvent('download');
            await zplOutput.exportTemplate();
            const download = await downloadPromise;

            const tempPath = path.join(__dirname, '../fixtures/temp-export-line.json');
            await download.saveAs(tempPath);

            const content = fs.readFileSync(tempPath, 'utf-8');
            const json = JSON.parse(content);

            const el = json.elements[0];
            expect(el.type).toBe('LINE');
            expect(el.x).toBe(30);
            expect(el.y).toBe(40);
            expect(el.width).toBe(150);
            expect(el.color).toBe('W');
            expect(el.rounding).toBe(5);

            fs.unlinkSync(tempPath);
        });

        test('should preserve extended label settings in export', async ({ page }) => {
            await elementsPanel.addBoxElement(); // Export requires at least one element

            await openTab(page, 'label-setup');
            await page.locator('#label-width').fill('100');
            await page.locator('#label-width').dispatchEvent('change');

            // Expand Printer Configuration section
            await openTab(page, 'print-config');

            await page.locator('#media-darkness').fill('20');
            await page.locator('#media-darkness').dispatchEvent('change');
            await page.locator('#print-speed').fill('6');
            await page.locator('#print-speed').dispatchEvent('change');
            await page.locator('[data-mirror="Y"]').click();

            // Set Print Quantity (^PQ) fields
            await page.locator('#print-quantity').fill('50');
            await page.locator('#print-quantity').dispatchEvent('change');
            await page.locator('#pause-count').fill('10');
            await page.locator('#pause-count').dispatchEvent('change');
            await page.locator('#replicates').fill('2');
            await page.locator('#replicates').dispatchEvent('change');
            await page.locator('#print-quantity-placeholder').fill('qty');
            await page.locator('#print-quantity-placeholder').dispatchEvent('change');

            const downloadPromise = page.waitForEvent('download');
            await zplOutput.exportTemplate();
            const download = await downloadPromise;

            const tempPath = path.join(__dirname, '../fixtures/temp-export-settings-ext.json');
            await download.saveAs(tempPath);

            const content = fs.readFileSync(tempPath, 'utf-8');
            const json = JSON.parse(content);

            expect(json.labelSettings.mediaDarkness).toBe(20);
            expect(json.labelSettings.printSpeed).toBe(6);
            expect(json.labelSettings.printMirror).toBe('Y');
            expect(json.labelSettings.printQuantity).toBe(50);
            expect(json.labelSettings.pauseCount).toBe(10);
            expect(json.labelSettings.replicates).toBe(2);
            expect(json.labelSettings.printQuantityPlaceholder).toBe('qty');

            fs.unlinkSync(tempPath);
        });

        test('should preserve label settings in export', async ({ page }) => {
            await elementsPanel.addBoxElement(); // Export requires at least one element

            await openTab(page, 'label-setup');
            await page.locator('#label-width').fill('75');
            await page.locator('#label-width').dispatchEvent('change');
            await page.locator('#label-height').fill('40');
            await page.locator('#label-height').dispatchEvent('change');

            const downloadPromise = page.waitForEvent('download');
            await zplOutput.exportTemplate();
            const download = await downloadPromise;

            const tempPath = path.join(__dirname, '../fixtures/temp-export-settings.json');
            await download.saveAs(tempPath);

            const content = fs.readFileSync(tempPath, 'utf-8');
            const json = JSON.parse(content);

            expect(json).toHaveProperty('labelSettings');
            expect(json.labelSettings.width).toBe(75);
            expect(json.labelSettings.height).toBe(40);

            fs.unlinkSync(tempPath);
        });
    });

    // ============== IMPORT ==============
    test.describe('Import', () => {
        test('should import template and restore elements', async ({ page }) => {
            // Create a valid template JSON
            const template = {
                labelSettings: { width: 100, height: 50, dpmm: 8 },
                elements: [
                    { type: 'TEXT', x: 100, y: 100, placeholder: '{data}', content: 'Imported Text', fontSize: 30, fontWidth: 30, fontId: '' }
                ]
            };

            // Create temp file
            const tempPath = path.join(__dirname, '../fixtures/import-restore.json');
            fs.writeFileSync(tempPath, JSON.stringify(template));

            await zplOutput.importTemplate(tempPath);

            // Wait for import to complete
            await page.waitForTimeout(500);

            expect(await elementsPanel.getElementCount()).toBe(1);

            fs.unlinkSync(tempPath);
        });

        test('should restore element properties after import', async ({ page }) => {
            const template = {
                labelSettings: { width: 100, height: 50, dpmm: 8 },
                elements: [
                    { type: 'TEXT', x: 150, y: 200, placeholder: '{data}', content: 'Property Test', fontSize: 40, fontWidth: 35, fontId: '', id: Date.now(), orientation: 'N', reverse: false }
                ]
            };

            const tempPath = path.join(__dirname, '../fixtures/import-props.json');
            fs.writeFileSync(tempPath, JSON.stringify(template));

            await zplOutput.importTemplate(tempPath);
            await expect(page.locator('#elements-list .element-item')).toHaveCount(1, { timeout: 5000 });

            await elementsPanel.selectElementByIndex(0);

            await propertiesPanel.verifyPropertyValue('prop-x', '150');
            await propertiesPanel.verifyPropertyValue('prop-y', '200');
            await propertiesPanel.verifyPropertyValue('prop-content', 'Property Test');
            await propertiesPanel.verifyPropertyValue('prop-font-size', '36');
            await zplOutput.verifyZPLContains('^AAN,36,35');

            fs.unlinkSync(tempPath);
        });

        test('should import multiple elements of different types', async ({ page }) => {
            const template = {
                labelSettings: { width: 100, height: 50, dpmm: 8 },
                elements: [
                    { type: 'TEXT', x: 50, y: 50, placeholder: '{data}', content: 'Text 1', fontSize: 20, fontWidth: 20, fontId: '' },
                    { type: 'BARCODE', x: 50, y: 100, placeholder: '{barcode}', content: '12345', height: 50, width: 2, ratio: 2 },
                    { type: 'BOX', x: 50, y: 200, width: 100, height: 80, thickness: 2, color: 'B', rounding: 0 }
                ]
            };

            const tempPath = path.join(__dirname, '../fixtures/import-multi.json');
            fs.writeFileSync(tempPath, JSON.stringify(template));

            await zplOutput.importTemplate(tempPath);
            await page.waitForTimeout(500);

            expect(await elementsPanel.getElementCount()).toBe(3);

            fs.unlinkSync(tempPath);
        });

        test('should import DIAGONALLINE elements', async ({ page }) => {
            const template = {
                labelSettings: { width: 100, height: 50, dpmm: 8 },
                elements: [
                    { type: 'DIAGONALLINE', x: 50, y: 60, width: 200, height: 150, thickness: 4, color: 'B', orientation: 'L', reverse: false }
                ]
            };

            const tempPath = path.join(__dirname, '../fixtures/import-diagonalline.json');
            fs.writeFileSync(tempPath, JSON.stringify(template));

            await zplOutput.importTemplate(tempPath);
            await expect(page.locator('#elements-list .element-item')).toHaveCount(1, { timeout: 5000 });

            const el = await page.evaluate(() => {
                const element = (window as any).appState?.elements?.[0];
                return element ? {
                    type: element.type,
                    x: element.x,
                    y: element.y,
                    width: element.width,
                    height: element.height,
                    thickness: element.thickness,
                    color: element.color,
                    orientation: element.orientation,
                } : null;
            });
            expect(el).toMatchObject({
                type: 'DIAGONALLINE',
                x: 50,
                y: 60,
                width: 200,
                height: 150,
                thickness: 4,
                color: 'B',
                orientation: 'L',
            });
            await zplOutput.verifyZPLContains('^FO50,60^GD200,150,4,B,L');

            fs.unlinkSync(tempPath);
        });

        test('should update ZPL output after import', async ({ page }) => {
            const template = {
                labelSettings: { width: 100, height: 50, dpmm: 8 },
                elements: [
                    { type: 'TEXT', x: 100, y: 100, content: 'ZPL Test', fontSize: 30, fontWidth: 30, fontId: '' }
                ]
            };

            const tempPath = path.join(__dirname, '../fixtures/import-zpl.json');
            fs.writeFileSync(tempPath, JSON.stringify(template));

            await zplOutput.importTemplate(tempPath);
            await page.waitForTimeout(500);

            await zplOutput.verifyZPLContains('^FDZPL Test^FS');

            fs.unlinkSync(tempPath);
        });

        test('should import barcode orientations from JSON and emit them in ZPL', async ({ page }) => {
            const template = {
                labelSettings: { width: 100, height: 50, dpmm: 8 },
                elements: [
                    { type: 'BARCODE', x: 50, y: 100, content: 'ABC123', height: 80, width: 2, ratio: 2, showText: true, symbology: 'CODE128', orientation: 'I' },
                    { type: 'QRCODE', x: 150, y: 100, content: 'https://example.com', moduleSize: 4, quality: 200, symbology: 'DATAMATRIX', orientation: 'R' }
                ]
            };

            const tempPath = path.join(__dirname, '../fixtures/import-barcode-orientation.json');
            fs.writeFileSync(tempPath, JSON.stringify(template));

            await zplOutput.importTemplate(tempPath);
            await expect(page.locator('#elements-list .element-item')).toHaveCount(2, { timeout: 5000 });

            const orientations = await page.evaluate(() => (window as any).appState.elements.map((el: any) => ({
                type: el.type,
                symbology: el.symbology,
                orientation: el.orientation,
            })));
            expect(orientations).toEqual([
                { type: 'BARCODE', symbology: 'CODE128', orientation: 'I' },
                { type: 'QRCODE', symbology: 'DATAMATRIX', orientation: 'R' },
            ]);
            await zplOutput.verifyZPLContains('^BCI,80,Y');
            await zplOutput.verifyZPLContains('^BXR,4,200');

            fs.unlinkSync(tempPath);
        });
    });

    // ============== INVALID JSON HANDLING ==============
    test.describe('Invalid JSON Handling', () => {
        for (const [name, content] of [
            ['malformed JSON', 'not valid json {{{'],
            ['missing elements array', JSON.stringify({ labelSettings: { width: 70, height: 50, dpmm: 8 } })],
        ]) {
            test(`rejects ${name} without changing existing work`, async ({ page }) => {
                await elementsPanel.addBoxElement();
                const original = await zplOutput.getZPLCode();
                await zplOutput.importTemplateFromJSON(content);
                await expect(page.locator('#toast-host')).toContainText('Invalid template format');
                await expect(zplOutput.output).toHaveValue(original);
                await elementsPanel.addTextElement();
                expect(await elementsPanel.getElementCount()).toBe(2);
                await zplOutput.verifyZPLContains('^GB');
                await zplOutput.verifyZPLContains('^FD');
            });
        }

        test('should handle empty elements array', async ({ page }) => {
            const template = {
                labelSettings: { width: 100, height: 50, dpmm: 8 },
                elements: []
            };

            const tempPath = path.join(__dirname, '../fixtures/empty-elements.json');
            fs.writeFileSync(tempPath, JSON.stringify(template));

            await zplOutput.importTemplate(tempPath);
            await page.waitForTimeout(500);

            expect(await elementsPanel.getElementCount()).toBe(0);

            fs.unlinkSync(tempPath);
        });
    });

    // ============== CONFIRM MODAL ==============
    test.describe('Confirm Modal (destructive-import guard)', () => {
        test('should show in-app confirm modal (not window.confirm) when canvas has elements', async ({ page }) => {
            await elementsPanel.addTextElement();

            // Intercept window.confirm to detect if it fires (it must NOT)
            let nativeConfirmCalled = false;
            await page.exposeFunction('__onNativeConfirm', () => { nativeConfirmCalled = true; return true; });
            await page.evaluate(() => { window.confirm = (window as any).__onNativeConfirm; });

            await zplOutput.openMoreActions();
            await page.locator('#import-btn').click();

            // In-app modal must be visible
            await expect(page.locator('#confirm-modal')).toBeVisible();
            expect(nativeConfirmCalled).toBe(false);
        });

        test('should keep canvas unchanged when Cancel is clicked', async ({ page }) => {
            await elementsPanel.addTextElement();
            const countBefore = await elementsPanel.getElementCount();

            await zplOutput.openMoreActions();
            await page.locator('#import-btn').click();
            await expect(page.locator('#confirm-modal')).toBeVisible();

            await page.locator('#confirm-cancel-btn').click();

            await expect(page.locator('#confirm-modal')).toBeHidden();
            expect(await elementsPanel.getElementCount()).toBe(countBefore);
        });

        test('should keep confirm modal open on backdrop click', async ({ page }) => {
            await elementsPanel.addTextElement();

            await zplOutput.openMoreActions();
            await page.locator('#import-btn').click();
            await expect(page.locator('#confirm-modal')).toBeVisible();

            await page.mouse.click(5, 5);

            await expect(page.locator('#confirm-modal')).toBeVisible();
            await page.locator('#confirm-cancel-btn').click();
        });

        test('should proceed with import when Replace is clicked', async ({ page }) => {
            await elementsPanel.addTextElement();

            const template = {
                labelSettings: { width: 100, height: 50, dpmm: 8 },
                elements: [
                    { type: 'TEXT', x: 50, y: 50, content: 'REPLACED', placeholder: '', fontSize: 20, fontWidth: 0, fontId: '', orientation: 'N', reverse: false }
                ]
            };

            // Open the confirm modal
            await zplOutput.openMoreActions();
            await page.locator('#import-btn').click();
            await expect(page.locator('#confirm-modal')).toBeVisible();

            // Race the file-chooser listener with the Replace click — clicking
            // Replace calls importFile.click() synchronously, so the listener
            // must already be registered to avoid a deadlock.
            const buffer = Buffer.from(JSON.stringify(template));
            const [fileChooser] = await Promise.all([
                page.waitForEvent('filechooser'),
                page.locator('#confirm-ok-btn').click(),
            ]);
            await fileChooser.setFiles({ name: 'replace.json', mimeType: 'application/json', buffer });

            await expect(page.locator('#elements-list .element-item')).toHaveCount(1, { timeout: 5000 });
            await zplOutput.verifyZPLContains('^FDREPLACED');
        });
    });

    test('editing ZPL after a warning discards the pending import', async ({ page }) => {
        await zplOutput.openMoreActions();
        await page.locator('#import-zpl-btn').click();
        const input = page.locator('#zpl-import-input');
        const confirm = page.locator('#zpl-import-confirm-btn');
        await input.fill('^XA^FO0,0^GFA,16,16,1,:Z64:somebase64stuff:1234^FS^XZ');
        await confirm.click();
        await expect(confirm).toHaveText('Import Anyway');
        await expect(page.locator('#zpl-import-warnings')).toBeVisible();
        await input.fill('^XA^FO20,40^GB120,50,2^FS^XZ');
        await expect(confirm).toHaveText('Import');
        await expect(page.locator('#zpl-import-warnings')).toBeHidden();
        await confirm.click();
        await expect(page.locator('#zpl-import-modal')).toBeHidden();
        await zplOutput.verifyZPLContains('^FO20,40^GB120,50,2');
        await zplOutput.verifyZPLNotContains('^GF');
    });

    test('Export for Gallery validates metadata and downloads a reusable template', async ({ page }) => {
        await elementsPanel.addBoxElement();
        const original = await zplOutput.getZPLCode();
        await zplOutput.openMoreActions();
        await page.locator('#export-gallery-btn').click();
        const confirm = page.locator('#export-gallery-confirm-btn');
        await page.locator('#gallery-name').fill(' Retail / A-42 ');
        await confirm.click();
        await expect(page.locator('#toast-host')).toContainText('Name and description are required');
        await expect(page.locator('#export-gallery-modal')).toBeVisible();
        await page.locator('#gallery-use').selectOption('retail');
        await page.locator('#gallery-tags').fill(' EAN-13, , QR Code, ');
        await page.locator('#gallery-desc').fill(' Price tag ');
        const pending = page.waitForEvent('download');
        await confirm.click();
        const file = await pending;
        expect(file.suggestedFilename()).toBe('retail-a-42.json');
        const json = fs.readFileSync(await file.path(), 'utf8');
        expect(JSON.parse(json).metadata).toEqual({
            name: 'Retail / A-42', use: 'retail', tags: ['EAN-13', 'QR Code'], desc: 'Price tag', media: '100×50 mm',
        });
        await elementsPanel.addCircleElement();
        await zplOutput.importTemplateFromJSON(json);
        await expect(zplOutput.output).toHaveValue(original);
        await zplOutput.openMoreActions();
        await page.locator('#export-gallery-btn').click();
        await expect(page.locator('#gallery-name')).toHaveValue('Retail / A-42');
        await expect(page.locator('#gallery-tags')).toHaveValue('EAN-13, QR Code');
    });

    test('mixed JSON round-trip restores editable font, graphic, raw command and preview data', async ({ page }) => {
        await elementsPanel.addTextElement();
        await page.locator('#prop-content').fill('Lot %lot%');
        await openTab(page, 'preview-data');
        await page.locator('#preview-data-panel [data-placeholder="lot"]').fill('A-42');
        await openTab(page, 'font');
        await page.locator('#custom-font-upload').setInputFiles(path.resolve('src/fonts/OCRA.ttf'));
        await expect(page.locator('#custom-fonts-list')).toContainText('Ready');
        await page.locator('#font-picker .font-picker-trigger').click();
        await page.locator('[data-menu-for="font-id"] [data-font-id="I"]').click();
        await openTab(page, 'add');
        await page.locator('#add-raw-btn').click();
        await page.locator('#prop-raw-text').fill('^RFW,H^FDABCD^FS');
        await elementsPanel.addGraphicElement(buildSquarePngBuffer());
        await page.locator('#prop-graphic-to-storage').click();
        await zplOutput.verifyZPLContains('^XG');
        const original = await zplOutput.getZPLCode();
        expect(original).toContain('^CWI,E:OCRA.TTF');
        expect(original).toContain('Lot %lot%');
        expect(original).toContain('^RFW,H^FDABCD^FS');
        expect(original).not.toMatch(/~DY|~DG/);

        const pending = page.waitForEvent('download');
        await zplOutput.exportTemplate();
        const json = fs.readFileSync(await (await pending).path(), 'utf8');
        await page.keyboard.press('Control+Alt+n');
        await page.locator('#confirm-ok-btn').click();
        await expect(page.locator('#elements-list .element-item')).toHaveCount(0);
        await zplOutput.importTemplateFromJSON(json);
        await expect(zplOutput.output).toHaveValue(original);
        await openTab(page, 'preview-data');
        await expect(page.locator('#preview-data-panel [data-placeholder="lot"]')).toHaveValue('A-42');
        await openTab(page, 'font');
        await expect(page.locator('#custom-fonts-list')).toContainText('Ready');
        await openTab(page, 'graphics');
        await expect(page.locator('#stored-graphics-list')).toContainText('Image attached');
        await elementsPanel.selectElementByIndex(2);
        await page.locator('#prop-graphic-inline').click();
        await expect(page.locator('#prop-graphic-threshold')).toBeEnabled();
        await zplOutput.verifyZPLContains('^GFA');
        await elementsPanel.selectElementByIndex(1);
        await expect(page.locator('#prop-raw-text')).toHaveValue('^RFW,H^FDABCD^FS');
    });

    // ============== ROUND-TRIP ==============
    test.describe('Round-Trip', () => {
        test('should preserve all data through export then import cycle', async ({ page }) => {
            // Create element with specific values
            await elementsPanel.addTextElement();
            await elementsPanel.selectElementByIndex(0);
            await page.locator('#prop-content').fill('Round Trip Test');
            await page.locator('#prop-content').dispatchEvent('change');
            await page.locator('#prop-x').fill('175');
            await page.locator('#prop-x').dispatchEvent('change');
            await page.locator('#prop-y').fill('225');
            await page.locator('#prop-y').dispatchEvent('change');

            // Export
            const downloadPromise = page.waitForEvent('download');
            await zplOutput.exportTemplate();
            const download = await downloadPromise;

            const tempPath = path.join(__dirname, '../fixtures/roundtrip.json');
            await download.saveAs(tempPath);

            // Clear elements
            await elementsPanel.deleteElementByIndex(0);
            expect(await elementsPanel.getElementCount()).toBe(0);

            // Import
            await zplOutput.importTemplate(tempPath);

            // Wait for import to complete using element count assertion
            await expect(page.locator('#elements-list .element-item')).toHaveCount(1, { timeout: 5000 });

            // Verify via ZPL output — the imported element's data should be in the ZPL
            await zplOutput.verifyZPLContains('^FDRound Trip Test^FS');
            await zplOutput.verifyZPLContains('^FO175,225');

            fs.unlinkSync(tempPath);
        });
    });

    // ============== ZPL IMPORT - PLACEHOLDERS ==============
    // Every placeholder-supporting element should round-trip its %placeholder%
    // through production ZPL generation and re-import. We drive each element from
    // its real data shape, generate the production ZPL (which substitutes the
    // %placeholder% the field name carries), parse it back, and assert both the
    // placeholder and the preview value (placeholder name) survive.
    test.describe('Open ZPL file', () => {
        test('should import elements from an opened .zpl file', async () => {
            await zplOutput.openZplFromContent('^XA^FO100,100^GB200,100,2^FS^XZ');

            expect(await elementsPanel.getElementCount()).toBe(1);
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toContain('^GB200,100,2');
        });

        test('should confirm before replacing existing work with an opened .zpl file', async () => {
            await elementsPanel.addTextElement();

            // openZplFromContent detects and accepts the confirm modal itself;
            // afterwards the opened file must have replaced the text element.
            await zplOutput.openZplFromContent('^XA^FO50,50^GB300,150,3^FS^XZ');

            expect(await elementsPanel.getElementCount()).toBe(1);
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toContain('^GB300,150,3');
            expect(zpl).not.toContain('^A0N');
        });

        // ^GB width/height are clamped up to the thickness on import, the way a
        // printer does — the box prints as a solid t x t block.
        test('should grow an over-thick imported box to its thickness', async () => {
            await zplOutput.openZplFromContent('^XA^FO50,50^GB10,10,100,B^FS^XZ');

            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toContain('^GB100,100,100,B');
        });

        test('should import a zero-width ^GB as a solid vertical bar', async () => {
            // Zebra's own vertical-line example: w=0 is raised to the thickness
            await zplOutput.openZplFromContent('^XA^FO50,50^GB0,203,20^FS^XZ');

            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toContain('^GB20,203,20');
        });
    });

    test.describe('ZPL import placeholders', () => {
        const CASES = [
            {
                name: 'TEXT',
                data: { type: 'TEXT', x: 10, y: 10, content: '%name%', fontSize: 30, fontWidth: 30, fontId: '', orientation: 'N', reverse: false },
            },
            {
                name: 'TEXTBLOCK',
                data: { type: 'TEXTBLOCK', x: 10, y: 10, content: '%address%', fontSize: 30, fontWidth: 30, blockWidth: 200, blockHeight: 50, fontId: '', orientation: 'N', reverse: false },
            },
            {
                name: 'FIELDBLOCK',
                data: { type: 'FIELDBLOCK', x: 10, y: 10, content: '%description%', fontSize: 30, fontWidth: 30, blockWidth: 200, maxLines: 2, lineSpacing: 0, justification: 'L', hangingIndent: 0, fontId: '', orientation: 'N', reverse: false },
            },
            {
                name: 'BARCODE',
                data: { type: 'BARCODE', x: 7, y: 0, content: '%barcode%', height: 20, width: 2, ratio: 3, showText: true, reverse: false },
            },
            {
                name: 'QRCODE',
                data: { type: 'QRCODE', x: 10, y: 10, content: '%url%', model: 2, magnification: 5, errorCorrection: 'Q', reverse: false },
            },
        ];

        for (const { name, data } of CASES) {
            test(`reads ${name} placeholder on import`, async ({ page }) => {
                const parsed = await page.evaluate(async (elementData) => {
                    const [{ SerializationService }, { ZPLGenerator }, { ZPLParser }] = await Promise.all([
                        import('/src/services/SerializationService.js'),
                        import('/src/services/ZPLGenerator.js'),
                        import('/src/services/ZPLParser.js'),
                    ]);
                    const settings = { width: 50, height: 30, dpmm: 8 };
                    const element = new SerializationService().createElementFromData(elementData, { keepId: true });
                    const zpl = new ZPLGenerator().generateZPL([element], settings);
                    return new ZPLParser().parse(zpl, { dpmm: settings.dpmm, labelHeight: settings.height });
                }, data);

                const el = parsed.elements.find((e: { type: string }) => e.type === name);
                expect(el, `${name} element should be parsed`).toBeTruthy();
                // Content round-trips verbatim: the token is never collapsed to its name.
                expect(el.content).toBe(data.content);
            });
        }
    });

    test.describe('JSON import/export field data escaping', () => {
        test('ignores the zero-only legacy QR qrYOffset field', async ({ page }) => {
            const result = await page.evaluate(async () => {
                const { SerializationService } = await import('/src/services/SerializationService.js');
                const service = new SerializationService();
                const element: any = service.createElementFromData({
                    type: 'QRCODE', x: 10, y: 20, content: 'legacy', symbology: 'QR',
                    model: 2, magnification: 5, errorCorrection: 'Q', qrYOffset: 0,
                }, { keepId: true });
                const serialized: any = service.serializeElementWithId(element);
                return {
                    byHeight: element.byHeight,
                    hasLegacyField: Object.prototype.hasOwnProperty.call(element, 'qrYOffset'),
                    boundsY: element.getBounds().y,
                    zpl: element.render(),
                    serialized,
                };
            });

            expect(result).toMatchObject({
                hasLegacyField: false,
                boundsY: 30,
                zpl: '^FO10,20^BY,,10^BQN,2,5^FDQA,legacy^FS',
            });
            expect(result.byHeight).toBeUndefined();
            expect(result.serialized.byHeight).toBeUndefined();
            expect(result.serialized.qrYOffset).toBeUndefined();
        });

        test('should preserve special characters as plain JSON and regenerate escaped ZPL', async ({ page }) => {
            const result = await page.evaluate(async () => {
                const [{ SerializationService }, { ZPLGenerator }, { ZPLParser }] = await Promise.all([
                    import('/src/services/SerializationService.js'),
                    import('/src/services/ZPLGenerator.js'),
                    import('/src/services/ZPLParser.js'),
                ]);

                const settings = { width: 50, height: 30, dpmm: 8 };
                const svc = new SerializationService();
                const source = [
                    { type: 'TEXT', x: 10, y: 10, content: 'Text ^~_ °é', fontSize: 30, fontWidth: 30, fontId: '', orientation: 'N', reverse: false },
                    { type: 'TEXT', x: 10, y: 30, content: '%name%', fieldHex: true, fontSize: 30, fontWidth: 30, fontId: '', orientation: 'N', reverse: false },
                    { type: 'FIELDBLOCK', x: 10, y: 50, content: 'Block ^~_ °é', fontSize: 30, fontWidth: 30, blockWidth: 200, maxLines: 2, lineSpacing: 0, justification: 'L', hangingIndent: 0, fontId: '', orientation: 'N', reverse: false },
                    { type: 'TEXTBLOCK', x: 10, y: 90, content: 'TB ^~_ °é', fontSize: 30, fontWidth: 30, blockWidth: 200, blockHeight: 50, fontId: '', orientation: 'N', reverse: false },
                    { type: 'BARCODE', x: 10, y: 130, content: 'BC^~_', height: 50, width: 2, ratio: 2, showText: true, reverse: false, symbology: 'CODE128', orientation: 'N' },
                    { type: 'QRCODE', x: 10, y: 200, content: 'QR^~_é', model: 2, magnification: 5, errorCorrection: 'Q', reverse: false, symbology: 'QR' },
                ];
                const elements = source.map((data) => svc.createElementFromData(data, { keepId: true }));
                const json = svc.exportTemplate(elements, settings);
                const imported = svc.importTemplate(json);
                const rehydrated = imported.elements.map((data) => svc.createElementFromData(data, { keepId: true }));
                const generator = new ZPLGenerator();
                const zpl = generator.generatePreviewZPL(rehydrated, imported.labelSettings);
                const productionZpl = generator.generateZPL(rehydrated, imported.labelSettings);
                const parsed = new ZPLParser().parse(productionZpl, settings);

                return {
                    json,
                    values: rehydrated.map((el) => el.content),
                    zpl,
                    productionZpl,
                    parsedValues: parsed.elements.map((el) => el.content),
                };
            });

            expect(result.json).toContain('Text ^~_ °é');
            expect(result.json).toContain('"fieldHex": true');
            expect(result.json).toContain('QR^~_é');
            expect(result.json).not.toContain('_5E_7E_5F');
            expect(result.values).toEqual(['Text ^~_ °é', '%name%', 'Block ^~_ °é', 'TB ^~_ °é', 'BC^~_', 'QR^~_é']);
            expect(result.zpl).toContain('^FH');
            expect(result.productionZpl).toContain('^FH^FD%name%^FS');
            expect(result.parsedValues).toEqual(result.values);
        });
    });

    test.describe('ZPL import print width', () => {
        // ^PW is 2 dots minimum, and a sub-mm width used to round to a 0 mm label
        // (1px canvas, illegal ^PW0 on re-export). See docs/ZPL.rst "Print Width".
        const CASES = [
            { name: 'floors a sub-mm ^PW at 1 mm and warns', pw: '2', width: 1, warns: true },
            { name: 'ignores an out-of-range ^PW and warns', pw: '1', width: 100, warns: true },
            { name: 'ignores an unparseable ^PW and warns', pw: 'abc', width: 100, warns: true },
            { name: 'accepts an ordinary ^PW silently', pw: '300', width: 38, warns: false },
        ];

        for (const { name, pw, width, warns } of CASES) {
            test(name, async ({ page }) => {
                const result = await page.evaluate(async (printWidth) => {
                    const { ZPLParser } = await import('/src/services/ZPLParser.js');
                    const zpl = ['^XA', `^PW${printWidth}`, '^FO0,34^AEN^FD1ABC^FS', '^XZ'].join('\n');
                    const parsed = new ZPLParser().parse(zpl, { dpmm: 8, labelHeight: 50 });
                    return {
                        width: parsed.labelSettings.width,
                        pwWarnings: parsed.warnings.filter((w: { command: string }) => w.command === '^PW').length,
                    };
                }, pw);

                expect(result.width).toBe(width);
                expect(result.pwWarnings).toBe(warns ? 1 : 0);
            });
        }
    });
});
