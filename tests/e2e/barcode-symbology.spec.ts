import { test, expect } from '../fixtures';
import { ElementsPanel, PropertiesPanel, ZPLOutput } from '../page-objects';

// Symbology -> expected ZPL command emitted by the element's render().
const ONE_D = [
    { symbology: 'CODE128', command: '^BCN' },
    { symbology: 'CODE39', command: '^B3N' },
    { symbology: 'CODE93', command: '^BAN' },
    { symbology: 'CODE11', command: '^B1N' },
    { symbology: 'CODABAR', command: '^BKN' },
    { symbology: 'INTERLEAVED2OF5', command: '^B2N' },
    { symbology: 'INDUSTRIAL2OF5', command: '^BIN' },
    { symbology: 'STANDARD2OF5', command: '^BJN' },
    { symbology: 'LOGMARS', command: '^BLN' },
    { symbology: 'MSI', command: '^BMN' },
    { symbology: 'PLESSEY', command: '^BPN' },
    { symbology: 'PLANET', command: '^B5N' },
    { symbology: 'POSTNET', command: '^BZN' },
    { symbology: 'EAN13', command: '^BEN' },
    { symbology: 'EAN8', command: '^B8N' },
    { symbology: 'UPCA', command: '^BUN' },
    { symbology: 'UPCE', command: '^B9N' },
    { symbology: 'UPCEANEXT', command: '^BSN' },
];
const TWO_D = [
    { symbology: 'QR', command: '^BQN' },
    { symbology: 'DATAMATRIX', command: '^BXN' },
    { symbology: 'PDF417', command: '^B7N' },
    { symbology: 'MICROPDF417', command: '^BFN' },
    { symbology: 'AZTEC', command: '^B0N' },
    { symbology: 'CODE49', command: '^B4N' },
    { symbology: 'CODABLOCK', command: '^BBN' },
    { symbology: 'MAXICODE', command: '^BD4' },
    { symbology: 'GS1DATABAR', command: '^BRN,1' },
    { symbology: 'TLC39', command: '^BTN' },
];

test.describe('Barcode symbology', () => {
    let elementsPanel: ElementsPanel;
    let propertiesPanel: PropertiesPanel;
    let zplOutput: ZPLOutput;

    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        elementsPanel = new ElementsPanel(page);
        propertiesPanel = new PropertiesPanel(page);
        zplOutput = new ZPLOutput(page);
    });

    test('visible barcode picker focuses the current option and dismisses without changing it', async ({ page }) => {
        await elementsPanel.addBarcodeElement();
        const trigger = page.locator('#symbology-trigger');
        const menu = page.locator('#symbology-menu');
        await trigger.click();
        await expect(menu.locator('[data-symbology="CODE128"]')).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(menu).toBeHidden();
        await trigger.click();
        await page.locator('#elements-card h2:visible').first().click();
        await expect(menu).toBeHidden();
        await zplOutput.verifyZPLContains('^BCN');
        await trigger.click();
        await menu.locator('[data-symbology="CODE39"]').click();
        await expect(trigger).toHaveAttribute('aria-expanded', 'false');
        await zplOutput.verifyZPLContains('^B3N');
    });

    const settings: { symbol: string; fields: Record<string, string>; command: string }[] = [
        { symbol: 'DATAMATRIX', fields: { 'module-size': '3', 'dm-columns': '24', 'dm-rows': '24' }, command: '^BXN,3,200,24,24' },
        { symbol: 'PDF417', fields: { 'module-width': '3', 'row-height': '8', 'security-level': '4', columns: '6' }, command: '^BY3^B7N,8,4,6' },
        { symbol: 'MICROPDF417', fields: { 'micropdf-mode': '12' }, command: '^BFN,4,12' },
        { symbol: 'CODE49', fields: { 'code49-mode': '2' }, command: '^B4N,4,N,2' },
        { symbol: 'CODABLOCK', fields: { 'codablock-mode': 'A' }, command: '^BBN,4,N,,,A' },
        { symbol: 'MAXICODE', fields: { 'maxicode-mode': '5' }, command: '^BD5,1,1' },
        { symbol: 'GS1DATABAR', fields: { 'databar-type': 'stacked', 'row-height': '50' }, command: '^BRN,3,5,2,50' },
        { symbol: 'AZTEC', fields: { 'aztec-error-control': '45' }, command: '^B0N,5,N,45' },
        { symbol: 'AZTEC', fields: { 'aztec-size-mode': 'compact', 'aztec-layers': '2' }, command: '^B0N,5,N,102' },
        { symbol: 'TLC39', fields: {
            'tlc39-code39-width': '3', 'tlc39-ratio': '2', 'tlc39-code39-height': '50',
            'tlc39-micropdf-width': '4', 'tlc39-micropdf-row-height': '5',
        }, command: '^BTN,3,2,50,4,5' },
    ];

    for (const { symbol, fields, command } of settings) {
        test(`visible picker and ${symbol} settings emit ${command}`, async ({ page }) => {
            await elementsPanel.addQRCodeElement();
            await page.locator('#symbology-trigger').click();
            await page.locator(`#symbology-menu [data-symbology="${symbol}"]`).click();
            await expect(page.locator('#symbology-menu')).toBeHidden();
            for (const [field, value] of Object.entries(fields)) {
                await propertiesPanel.setProperty('prop-' + field, value);
            }
            await zplOutput.verifyZPLContains(command + '^FD');
            await elementsPanel.selectElementByIndex(0);
            for (const [field, value] of Object.entries(fields)) {
                await propertiesPanel.verifyPropertyValue('prop-' + field, value);
            }
        });
    }

    // ============== ZPL OUTPUT PER SYMBOLOGY ==============
    test.describe('emits the correct ZPL command', () => {
        for (const { symbology, command } of ONE_D) {
            test(`1D ${symbology} -> ${command}`, async () => {
                await elementsPanel.addBarcodeElement();
                await elementsPanel.selectElementByIndex(0);
                await propertiesPanel.setSelectValue('prop-symbology', symbology);
                await zplOutput.verifyZPLContains(command);
            });
        }

        for (const { symbology, command } of TWO_D) {
            test(`2D ${symbology} -> ${command}`, async () => {
                await elementsPanel.addQRCodeElement();
                await elementsPanel.selectElementByIndex(0);
                await propertiesPanel.setSelectValue('prop-symbology', symbology);
                await zplOutput.verifyZPLContains(command);
            });
        }
    });

    test('2D barcode orientation buttons emit the command orientation parameter', async ({ page }) => {
        await elementsPanel.addQRCodeElement();
        await elementsPanel.selectElementByIndex(0);
        await propertiesPanel.setSelectValue('prop-symbology', 'DATAMATRIX');
        await page.locator('#properties-panel [data-orientation="R"]').click();
        await zplOutput.verifyZPLContains('^BXR,4,200');
    });

    test('QR geometry uses Labelary mask selection for short numeric payloads', async ({ page }) => {
        const masks = await page.evaluate(async () => {
            const [{ getBarcodeGeometry }, { default: bwipjs }] = await Promise.all([
                import('/src/utils/barcodeGeometry.js'),
                import('/src/vendor/bwip-js.mjs'),
            ]);

            return Array.from({ length: 9 }, (_, index) => {
                const text = '1'.repeat(index + 1);
                const geom: any = getBarcodeGeometry({
                    type: 'QRCODE', symbology: 'QR', content: text, errorCorrection: 'Q', magnification: 5,
                } as any);
                for (let mask = 1; mask <= 8; mask++) {
                    const output: any = bwipjs.raw({ bcid: 'qrcode', text, eclevel: 'Q', mask })
                        .find((entry: any) => entry?.pixs);
                    if (output?.pixs.every((value: number, i: number) => value === geom.pixs[i])) return mask;
                }
                return 0;
            });
        });

        expect(masks).toEqual([5, 3, 6, 4, 2, 6, 3, 7, 5]);
    });

    test('QR automatic input uses Zebra mode boundaries for mixed payloads', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const [{ getBarcodeGeometry }, { default: bwipjs }] = await Promise.all([
                import('/src/utils/barcodeGeometry.js'),
                import('/src/vendor/bwip-js.mjs'),
            ]);
            const text = '0123456789ABCD 2D code';
            const geom: any = getBarcodeGeometry({
                type: 'QRCODE', symbology: 'QR', content: text,
                errorCorrection: 'Q', inputMode: 'A', magnification: 5,
            } as any);
            const expected: any = bwipjs.raw({
                bcid: 'qrcode', text, eclevel: 'Q', zplmode: 'N:10,A:5,B:7', mask: 2,
            }).find((entry: any) => entry?.pixs);
            const json = '{"orderId":"528173","pincode":"40259","parcels":1,"parcelId":"7f9753ad-a865-4769-94e9-7b9ef3c500e9"}';
            const jsonGeom: any = getBarcodeGeometry({
                type: 'QRCODE', symbology: 'QR', content: json,
                errorCorrection: 'L', inputMode: 'A', magnification: 5,
            } as any);
            const jsonExpected: any = bwipjs.raw({
                bcid: 'qrcode', text: json, eclevel: 'L',
                zplmode: 'B:12,N:6,B:13,N:5,B:28,N:4,B:4,A:8,B:20', mask: 5,
            }).find((entry: any) => entry?.pixs);
            const alphaText = '114224L5:204904:383MC01AT545:C185:TL:3:8';
            const alphaGeom: any = getBarcodeGeometry({
                type: 'QRCODE', symbology: 'QR', content: alphaText,
                errorCorrection: 'M', inputMode: 'A', magnification: 8,
            } as any);
            const alphaExpected: any = bwipjs.raw({
                bcid: 'qrcode', text: alphaText, eclevel: 'M', zplmode: 'N:6,A:34', mask: 2,
            }).find((entry: any) => entry?.pixs);
            return {
                size: geom.cols,
                matches: expected.pixs.every((value: number, index: number) => value === geom.pixs[index]),
                jsonMatches: jsonExpected.pixs.every((value: number, index: number) => value === jsonGeom.pixs[index]),
                alphaMatches: alphaExpected.pixs.every((value: number, index: number) => value === alphaGeom.pixs[index]),
            };
        });

        expect(result).toEqual({ size: 25, matches: true, jsonMatches: true, alphaMatches: true });
    });

    // Where a numeric run inside a mixed alphanumeric run earns its own segment,
    // and what happens to the characters either side of the break. Every pairing
    // below was measured against Labelary's rendered modules.
    test('QR manual alphanumeric input cleans its data and segments digit runs', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const [{ getBarcodeGeometry }, { default: bwipjs }] = await Promise.all([
                import('/src/utils/barcodeGeometry.js'),
                import('/src/vendor/bwip-js.mjs'),
            ]);
            // [payload, the text and segments Labelary encoded for `MM,A<payload>`]
            const cases: Array<[string, string, string]> = [
                ['abc|123', 'ABC123', 'A:6'],
                ['12345678ABCDEF', '12345678ABCDEF', 'N:8,A:6'],
                ['ABC123456789DEF', 'ABC123456789DEF', 'A:3,N:9,A:3'],
                ['ABCDEF1234', 'ABCDEF1234', 'A:10'],
            ];
            return cases.map(([content, text, zplmode]) => {
                const geom: any = getBarcodeGeometry({
                    type: 'QRCODE', symbology: 'QR', content, errorCorrection: 'M',
                    inputMode: 'M', qrManualMode: 'A', magnification: 4,
                } as any);
                return [1, 2, 3, 4, 5, 6, 7, 8].some((mask) => {
                    const expected: any = bwipjs.raw({ bcid: 'qrcode', text, eclevel: 'M', zplmode, mask })
                        .find((entry: any) => entry?.pixs);
                    return expected.pixs.length === geom.pixs.length
                        && expected.pixs.every((value: number, index: number) => value === geom.pixs[index]);
                });
            });
        });
        expect(result).toEqual([true, true, true, true]);
    });

    test('QR automatic input breaks out numeric runs at the Zebra thresholds', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const [{ getBarcodeGeometry }, { default: bwipjs }] = await Promise.all([
                import('/src/utils/barcodeGeometry.js'),
                import('/src/vendor/bwip-js.mjs'),
            ]);
            const cases: Array<[string, string, string, string]> = [
                // [label, payload, error correction, expected zplmode]
                // Six digits pay for the switch when nothing alphanumeric follows...
                ['tail-5', 'A1B2C:12345', 'M', 'A:11'],
                ['tail-6', 'A1B2C:123456', 'M', 'A:6,N:6'],
                // ...but nine are needed when the run carries on afterwards and the
                // switch back has to be paid too.
                ['mid-8', 'A1B2C:12345678:X1Y', 'M', 'A:18'],
                ['mid-9', 'A1B2C:123456789:X1Y', 'M', 'A:6,N:9,A:4'],
                // The alphanumeric tail before the break stays alphanumeric — it is only
                // folded onward when a byte segment follows it.
                ['weak tail kept', 'A1B2C:ABCDE1X1234567890', 'M', 'A:13,N:10'],
                ['weak tail folded', 'A1B2C:1234abc', 'M', 'A:10,B:3'],
                // A run the thresholds reject is byte only if some character forces it.
                ['all alphanumeric run', ':Z123456789abc', 'M', 'A:2,N:9,B:3'],
                ['run with byte character', 'hello:Z', 'M', 'B:7'],
                // An ^FT-anchored FNSKU: 'HM,B' cannot go alphanumeric (the comma), and
                // the 24-digit tail is far past the run-end threshold.
                ['fnsku', 'HM,B002012345678901234567890', 'Q', 'B:4,N:24'],
                // A byte run already under way is harder to break out of: it takes a
                // numeric run of four or an alphabetic run of five to end it, so the
                // weak '/1Z' stays in bytes and only the digits leave.
                ['byte run keeps weak run', 'https://track.example.com/1Z999', 'H', 'B:28,N:3'],
                // Below four digits a trailing run needs three to be worth leaving for.
                ['two digit tail', 'abcdef12', 'M', 'B:8'],
                ['three digit tail', 'abcdef123', 'M', 'B:6,N:3'],
                // Letters alone leave a byte run at seven when more bytes follow, four at the end.
                ['byte run keeps six letters', 'abQRCODEcd', 'H', 'B:10'],
                ['byte run yields to seven letters', 'abQRCODEXcd', 'H', 'B:2,A:7,B:2'],
                ['byte run keeps three trailing letters', 'abcdefQRC', 'H', 'B:9'],
                ['byte run yields to four trailing letters', 'abcdefQRCO', 'H', 'B:6,A:4'],
                // Digits after a letter run carry it on until they reach the numeric thresholds.
                ['letters carry a short digit tail', 'ABCDEF1234', 'M', 'A:10'],
                ['letters then six trailing digits', 'ABCDEF123456', 'M', 'A:6,N:6'],
                ['letters carry a short digit middle', 'ABCDE1234FG', 'M', 'A:11'],
                // A fresh numeric segment takes six digits before letters, three before bytes.
                ['five leading digits stay in letters', '12345ABCDEF', 'M', 'A:11'],
                ['six leading digits open numeric', '123456ABCDEF', 'M', 'N:6,A:6'],
                ['three leading digits before bytes', '123abc', 'M', 'N:3,B:3'],
                ['two leading digits before bytes', '12abc', 'M', 'B:5'],
                // A fresh letter run takes four before bytes.
                ['four letters before bytes', 'AABBqrcode', 'M', 'A:4,B:6'],
                ['three letters before bytes', 'AABqrcode', 'M', 'B:9'],
            ];
            return cases.map(([label, text, eclevel, zplmode]) => {
                const geom: any = getBarcodeGeometry({
                    type: 'QRCODE', symbology: 'QR', content: text,
                    errorCorrection: eclevel, inputMode: 'A', magnification: 5,
                } as any);
                // The mask only permutes a fixed set of codewords, so a match under any
                // mask means the segmentation agrees; a different one never would.
                const matched = [1, 2, 3, 4, 5, 6, 7, 8].some((mask) => {
                    const expected: any = bwipjs.raw({ bcid: 'qrcode', text, eclevel, zplmode, mask })
                        .find((entry: any) => entry?.pixs);
                    return expected.pixs.length === geom.pixs.length
                        && expected.pixs.every((value: number, index: number) => value === geom.pixs[index]);
                });
                return `${label}: ${matched}`;
            });
        });

        expect(result).toEqual([
            'tail-5: true', 'tail-6: true', 'mid-8: true', 'mid-9: true',
            'weak tail kept: true', 'weak tail folded: true',
            'all alphanumeric run: true', 'run with byte character: true', 'fnsku: true',
            'byte run keeps weak run: true', 'two digit tail: true', 'three digit tail: true',
            'byte run keeps six letters: true', 'byte run yields to seven letters: true',
            'byte run keeps three trailing letters: true', 'byte run yields to four trailing letters: true',
            'letters carry a short digit tail: true', 'letters then six trailing digits: true',
            'letters carry a short digit middle: true',
            'five leading digits stay in letters: true', 'six leading digits open numeric: true',
            'three leading digits before bytes: true', 'two leading digits before bytes: true',
            'four letters before bytes: true', 'three letters before bytes: true',
        ]);
    });

    test('QR import separates and preserves automatic and manual input-mode prefixes', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { ZPLParser } = await import('/src/services/ZPLParser.js');
            const { QRCodeElement } = await import('/src/elements/QRCodeElement.js');
            const elements: any[] = new ZPLParser().parse(
                '^XA' +
                '^FO10,10^BQN,2,5^FDMM,AAC-42^FS' +
                '^FO10,100^BQN,2,5^FDHA,hello^FS' +
                '^FO10,200^BQN,2,5^FDM,{barcode}^FS' +
                '^FO10,300^BQN,2,5^FDhttp://example.com^FS' +
                '^FO10,400^BQN,2,5^FDPackage^FS' +
                '^BY3,3,145^FO10,500^BQN,2,5^FDMM,AABC|123^FS' +
                '^XZ',
                { dpmm: 8, labelHeight: 100 },
            ).elements;
            return elements.map((data: any) => ({
                content: data.content,
                errorCorrection: data.errorCorrection,
                inputMode: data.inputMode,
                qrManualMode: data.qrManualMode,
                byHeight: data.byHeight,
                zpl: new QRCodeElement(data).render(),
            }));
        });

        expect(result).toEqual([
            {
                content: 'AC-42',
                errorCorrection: 'M',
                inputMode: 'M',
                qrManualMode: 'A',
                byHeight: 10,
                zpl: '^FO10,10^BY,,10^BQN,2,5^FDMM,AAC-42^FS',
            },
            {
                content: 'hello',
                errorCorrection: 'H',
                inputMode: 'A',
                qrManualMode: '',
                byHeight: 10,
                zpl: '^FO10,100^BY,,10^BQN,2,5^FDHA,hello^FS',
            },
            {
                content: '{barcode}',
                errorCorrection: 'M',
                inputMode: 'A',
                qrManualMode: '',
                byHeight: 10,
                zpl: '^FO10,200^BY,,10^BQN,2,5^FDMA,{barcode}^FS',
            },
            {
                content: 'p://example.com',
                errorCorrection: 'H',
                inputMode: 'A',
                qrManualMode: '',
                byHeight: 10,
                zpl: '^FO10,300^BY,,10^BQN,2,5^FDHA,p://example.com^FS',
            },
            {
                content: 'kage',
                errorCorrection: 'Q',
                inputMode: 'A',
                qrManualMode: '',
                byHeight: 10,
                zpl: '^FO10,400^BY,,10^BQN,2,5^FDQA,kage^FS',
            },
            {
                content: 'ABC|123',
                errorCorrection: 'M',
                inputMode: 'M',
                qrManualMode: 'A',
                byHeight: 145,
                zpl: '^FO10,500^BY,,145^BQN,2,5^FDMM,AABC|123^FS',
            },
        ]);
    });

    test('1D barcode import uses the ^BY power-up height when no height is supplied', async ({ page }) => {
        const height = await page.evaluate(async () => {
            const { ZPLParser } = await import('/src/services/ZPLParser.js');
            return new ZPLParser().parse('^XA^FO10,10^BCN^FD123456^FS^XZ').elements[0].height;
        });

        expect(height).toBe(10);
    });

    test('^BY height floors zero, ignores the sign, preserves large values, and retains on unreadable input', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { ZPLParser } = await import('/src/services/ZPLParser.js');
            const parser = new ZPLParser();
            const modalHeight = (value: string) => parser.parse(
                `^XA^BY,,100^BY,,${value}^FO10,10^BQN,2,5^FDQA,DATA^FS^XZ`,
            ).elements[0].byHeight;
            const inlineHeight = (value: string) => parser.parse(
                `^XA^BY,,100^FO10,10^BY,,${value}^BCN^FD123456^FS^XZ`,
            ).elements[0].height;
            return {
                zero: modalHeight('0'),
                negative: modalHeight('-5'),
                unreadable: modalHeight('abc'),
                aboveMaximum: modalHeight('40000'),
                inlineZero: inlineHeight('0'),
                inlineNegative: inlineHeight('-5'),
            };
        });

        expect(result).toEqual({
            zero: 1,
            negative: 5,
            unreadable: 100,
            aboveMaximum: 40000,
            inlineZero: 1,
            inlineNegative: 5,
        });
    });

    test('QR ^FO captures modal, inherited, and inline ^BY heights while ^FT ignores them', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const [{ ZPLParser }, { SerializationService }] = await Promise.all([
                import('/src/services/ZPLParser.js'),
                import('/src/services/SerializationService.js'),
            ]);
            const zpl = [
                '^XA',
                '^FO10,10^BQN,2,5^FDQA,default^FS',
                '^BY,,1^FO10,40^BQN,2,5^FDMM,AONE^FS',
                '^BY,,10^FO10,70^BQN,2,5^FDQA,ten^FS',
                '^BY,,50^FO10,100^BQN,2,5^FDQA,fifty^FS',
                '^BY,,100^FO10,130^BQN,2,5^FDQA,hundred^FS',
                '^BY,,240^FO10,160^BQN,2,5^FDQA,two-forty^FS',
                '^BY3,2^FO10,190^BQN,2,5^FDQA,inherited^FS',
                '^FO10,220^BY,,50^BQN,2,5^FDMM,AINLINE^FS',
                '^BY,,10^FT400,500^BQN,2,5^FDQA,typeset^FS',
                '^BY,,240^FT400,500^BQN,2,5^FDQA,typeset^FS',
                '^XZ',
            ].join('');
            const elements: any[] = new ZPLParser().parse(zpl, { dpmm: 8, labelHeight: 100 }).elements;
            const serializer = new SerializationService();
            return elements.map((data: any) => {
                const element: any = serializer.createElementFromData(data);
                return {
                    byHeight: data.byHeight,
                    positionType: data.positionType || 'FO',
                    y: data.y,
                    out: element.render(),
                };
            });
        });

        expect(result.slice(0, 8).map((row) => row.byHeight)).toEqual([10, 1, 10, 50, 100, 240, 240, 50]);
        expect(result.slice(0, 8).map((row) => row.out.match(/\^BY,,(\d+)\^BQ/)?.[1])).toEqual(
            ['10', '1', '10', '50', '100', '240', '240', '50'],
        );
        expect(result[1].out).toContain('^FDMM,AONE');
        expect(result[7].out).toContain('^FDMM,AINLINE');
        expect(result.slice(8)).toHaveLength(2);
        expect(result[8]).toMatchObject({ byHeight: undefined, positionType: 'FT' });
        expect(result[9]).toMatchObject({ byHeight: undefined, positionType: 'FT', y: result[8].y });
        expect(result[8].out).not.toContain('^BY');
        expect(result[9].out).not.toContain('^BY');
    });

    test('^FO QR inherits ^BY height 240, draws at y=290, and round-trips deterministically', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const [{ ZPLParser }, { SerializationService }, { QRCodeRenderer }] = await Promise.all([
                import('/src/services/ZPLParser.js'),
                import('/src/services/SerializationService.js'),
                import('/src/rendering/QRCodeRenderer.js'),
            ]);
            const source = '^XA' +
                '^FO50,480^GB712,2,2^FS' +
                '^FO50,120^BY3,2,240^BCN,100,Y,N,N^FD1234567890^FS' +
                '^FO600,50^BQN,2,5^FDHA,QR DATA^FS' +
                '^XZ';
            const parser = new ZPLParser();
            const parsed: any = parser.parse(source, { dpmm: 8, labelHeight: 100 }).elements
                .find((element: any) => element.type === 'QRCODE');
            const element: any = new SerializationService().createElementFromData(parsed);
            const canvas = document.createElement('canvas');
            canvas.width = 800;
            canvas.height = 500;
            const ctx = canvas.getContext('2d')!;
            new QRCodeRenderer().render(ctx, canvas, element, { dpmm: 8, previewData: {} }, {
                scale: 1, homeX: 0, homeY: 0, labelTop: 0, transparentBackground: true,
            });
            const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
            let minInkY = canvas.height;
            for (let index = 3; index < pixels.length; index += 4) {
                if (pixels[index] > 0) minInkY = Math.min(minInkY, Math.floor((index / 4) / canvas.width));
            }
            const out = element.render();
            const roundTrip: any = parser.parse(`^XA${out}^XZ`, { dpmm: 8, labelHeight: 100 }).elements[0];
            return {
                byHeight: element.byHeight,
                boundsY: element.getBounds().y,
                minInkY,
                out,
                roundTripHeight: roundTrip.byHeight,
            };
        });

        expect(result).toMatchObject({
            byHeight: 240,
            boundsY: 290,
            minInkY: 290,
            roundTripHeight: 240,
        });
        expect(result.out).toBe('^FO600,50^BY,,240^BQN,2,5^FDHA,QR DATA^FS');
    });

    test('QR fields Zebra prints nothing for stay off the canvas', async ({ page }) => {
        // Manual Kanji draws no symbol at all on Labelary (for Shift-JIS byte pairs as
        // much as for ASCII), and neither does a manual byte field missing its four-digit
        // count. Handing either to BWIPP is worse than wrong: its kanji encoder never
        // returns on an odd byte count, so a hang here fails this test on the timeout.
        const result = await page.evaluate(async () => {
            const [{ ZPLParser }, { getBarcodeGeometry }] = await Promise.all([
                import('/src/services/ZPLParser.js'),
                import('/src/utils/barcodeGeometry.js'),
            ]);
            const kinds = (fd: string) => {
                const zpl = '^XA^CI28^FO10,10^BQN,2,5^FD' + fd + '^FS^XZ';
                const parsed: any = new ZPLParser().parse(zpl, { dpmm: 8, labelHeight: 50 }).elements[0];
                return (getBarcodeGeometry(parsed) as any).kind;
            };
            return {
                kanjiAscii: kinds('MM,KABC'),
                kanjiOddBytes: kinds('MM,K漢'),
                byteWithoutCount: kinds('MM,BABCD'),
                byteWithCount: kinds('MM,B0004ABCD'),
            };
        });

        expect(result).toEqual({
            kanjiAscii: 'empty',
            kanjiOddBytes: 'empty',
            byteWithoutCount: 'empty',
            byteWithCount: 'matrix',
        });
    });

    test('QR encodes a non-ASCII payload as single code-page bytes', async ({ page }) => {
        // Expected modules read off the Labelary render of each ZPL at 8dpmm. The printer
        // sends one code-page byte per character (é -> 0xE9, € -> 0x80); bwip left to
        // itself UTF-8 encodes the string and draws a symbol that scans as different data.
        const result = await page.evaluate(async () => {
            const [{ ZPLParser }, { getBarcodeGeometry }] = await Promise.all([
                import('/src/services/ZPLParser.js'),
                import('/src/utils/barcodeGeometry.js'),
            ]);
            const modules = (fd: string) => {
                const zpl = '^XA^CI28^FO50,50^BQN,2,5^FD' + fd + '^FS^XZ';
                const parsed: any = new ZPLParser().parse(zpl, { dpmm: 8, labelHeight: 100 }).elements[0];
                return (getBarcodeGeometry(parsed) as any).pixs.join('');
            };
            return {
                manualByte: modules('MM,B0002é'),
                automatic: modules('MA,é'),
                cp1252Only: modules('MM,B0003€'),
            };
        });

        expect(result).toEqual({
            manualByte: '111111101001001111111100000100001001000001101110101000001011101101110100010001011101101110101101101011101100000100111001000001111111101010101111111000000001001100000000000001100001001010101011101000111101111001010101101110000100000100111000111010101010100110110001011111110000000001010010000101111111100111110011111100000101101101000111101110100001000011100101110100101110101000101110100010011111011100000100100000101000111111100100010100110',
            automatic: '111111101001001111111100000100001001000001101110101000001011101101110100010001011101101110101101101011101100000100111001000001111111101010101111111000000001001100000000000001100001001010101011101000111101111001010101101110000100000100111000111010101010100110110001011111110000000001010010000101111111100111110011111100000101101101000111101110100001000011100101110100101110101000101110100010011111011100000100100000101000111111100100010100110',
            cp1252Only: '111111100010101111111100000101101101000001101110101001101011101101110101010101011101101110101101101011101100000101010101000001111111101010101111111000000000011000000000001001111110010111110000011001101011101100001110111110101111011011010000111011101100111100111000100111111000000001010101000000111111101010011000110100000101010100010010101110100001010000111101110100011010101100101110101011111111011100000100110110101100111111100100110111101',
        });
    });

    test('manual QR byte count is consumed before choosing the matrix', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const [{ ZPLParser }, { getBarcodeGeometry }] = await Promise.all([
                import('/src/services/ZPLParser.js'),
                import('/src/utils/barcodeGeometry.js'),
            ]);
            const zpl = '^XA^FO10,10^BQN,2,10^FDHM,B002012345678901234567890^FS^XZ';
            const parsed: any = new ZPLParser().parse(zpl, { dpmm: 8, labelHeight: 50 }).elements[0];
            const geometry: any = getBarcodeGeometry(parsed);
            return {
                content: parsed.content,
                inputMode: parsed.inputMode,
                manualMode: parsed.qrManualMode,
                cols: geometry.cols,
            };
        });

        expect(result).toEqual({
            content: '002012345678901234567890',
            inputMode: 'M',
            manualMode: 'B',
            cols: 25,
        });
    });

    test('QR Model 1 stays round-trippable without drawing a false Model 2 symbol', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { ZPLParser } = await import('/src/services/ZPLParser.js');
            const { getBarcodeGeometry } = await import('/src/utils/barcodeGeometry.js');
            const { QRCodeElement } = await import('/src/elements/QRCodeElement.js');
            const elements: any[] = new ZPLParser().parse(
                '^XA^FO10,10^BQN,1,1^FDQA,model-one^FS^FO10,100^BQN,2,11^FDQA,large^FS^XZ',
                { dpmm: 8, labelHeight: 100 },
            ).elements;
            return elements.map((data: any) => ({
                kind: (getBarcodeGeometry(data) as any).kind,
                zpl: new QRCodeElement(data).render(),
            }));
        });

        expect(result).toEqual([
            { kind: 'empty', zpl: '^FO10,10^BY,,10^BQN,1,1^FDQA,model-one^FS' },
            { kind: 'matrix', zpl: '^FO10,100^BY,,10^BQN,2,11^FDQA,large^FS' },
        ]);
    });

    test('2D barcode ZPL import preserves orientation by symbology', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { ZPLParser } = await import('/src/services/ZPLParser.js');
            const zpl = '^XA' +
                '^FO10,10^BQR,2,5^FDQA,QR^FS' +
                '^FO10,80^BXI,4,200^FDDM^FS' +
                '^FO10,150^BY2^B7B,4,5^FDPDF^FS' +
                '^FO10,220^BY2^BFR,4,0^FDMICRO^FS' +
                '^FO10,290^BY2^B4I,4,N,A^FDC49^FS' +
                '^FO10,360^BBR,4,N,,,F^FDCB^FS' +
                '^FO10,430^B0B,5,N^FDAZ^FS' +
                '^FO10,500^BRI,1,5,1,40^FD(01)12345678901231^FS' +
                '^FO10,570^BTB,2,3,40,2,2^FDTLC^FS' +
                '^XZ';
            return new ZPLParser().parse(zpl, { dpmm: 8, labelHeight: 100 }).elements.map((el: any) => ({
                symbology: el.symbology,
                orientation: el.orientation,
            }));
        });

        expect(result).toEqual([
            { symbology: 'QR', orientation: 'N' },
            { symbology: 'DATAMATRIX', orientation: 'I' },
            { symbology: 'PDF417', orientation: 'B' },
            { symbology: 'MICROPDF417', orientation: 'R' },
            { symbology: 'CODE49', orientation: 'I' },
            { symbology: 'CODABLOCK', orientation: 'R' },
            { symbology: 'AZTEC', orientation: 'B' },
            { symbology: 'GS1DATABAR', orientation: 'I' },
            { symbology: 'TLC39', orientation: 'B' },
        ]);
    });

    test('Data Matrix ZPL import round-trips ^BX columns, rows, escape and ratio', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { ZPLParser } = await import('/src/services/ZPLParser.js');
            const { QRCodeElement } = await import('/src/elements/QRCodeElement.js');
            const zpl = '^XA^FO592,501^BXN,8,200,22,22,,*^FH^FD_49_54_33_32_35_32_34_33_34_30_39_34^FS^XZ';
            const data: any = new ZPLParser().parse(zpl, { dpmm: 8, labelHeight: 203.25 }).elements[0];
            return {
                dmColumns: data.dmColumns,
                dmRows: data.dmRows,
                dmFormat: data.dmFormat,
                dmEscape: data.dmEscape,
                dmAspect: data.dmAspect,
                zpl: new QRCodeElement({ ...data }).render(),
            };
        });

        expect(result).toEqual({
            dmColumns: 22,
            dmRows: 22,
            dmFormat: 0,
            dmEscape: '*',
            dmAspect: 0,
            zpl: '^FO592,501^BXN,8,200,22,22,,*^FH^FDIT3252434094^FS',
        });
    });

    test('Data Matrix omits the ^BX trailing slots when nothing forces a size', async ({ page }) => {
        const zpl = await page.evaluate(async () => {
            const { QRCodeElement } = await import('/src/elements/QRCodeElement.js');
            return new QRCodeElement({ symbology: 'DATAMATRIX', content: 'Data Matrix' }).render();
        });

        expect(zpl).toBe('^FO0,0^BXN,4,200^FDData Matrix^FS');
    });

    test('Data Matrix ^BX columns/rows size the symbol, and refuse an unusable size', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { QRCodeElement } = await import('/src/elements/QRCodeElement.js');
            const { getBarcodeGeometry } = await import('/src/utils/barcodeGeometry.js');
            const size = (props: any) => {
                const geom: any = getBarcodeGeometry(new QRCodeElement({
                    symbology: 'DATAMATRIX', content: 'IT3252434094', moduleSize: 8, ...props,
                }), {});
                return geom.kind === 'matrix' ? `${geom.rows}x${geom.cols}` : geom.kind;
            };
            return {
                auto: size({}),
                forced: size({ dmColumns: 22, dmRows: 22 }),
                rectangular: size({ dmColumns: 26, dmRows: 12 }),
                aspectOnly: size({ dmAspect: 2 }),
                invalidPair: size({ dmColumns: 21, dmRows: 21 }),
                tooSmall: size({ dmColumns: 10, dmRows: 10 }),
            };
        });

        expect(result).toEqual({
            auto: '14x14',
            forced: '22x22',
            rectangular: '12x26',
            aspectOnly: '8x32',
            // Labelary renders these blank (no valid symbol), so the canvas must not
            // invent an auto-sized one — it falls through to the encode-error placeholder.
            invalidPair: 'error',
            tooSmall: 'error',
        });
    });

    test('Code 39 emits ^BY ratio and a check-digit flag', async () => {
        await elementsPanel.addBarcodeElement();
        await elementsPanel.selectElementByIndex(0);
        await propertiesPanel.setSelectValue('prop-symbology', 'CODE39');
        // Check-digit toggle is only present for Code 39. The checkbox is
        // visually hidden (sr-only) behind a styled track, so force the check.
        await propertiesPanel.panel.locator('#prop-check-digit').check({ force: true });
        await zplOutput.verifyZPLContains('^B3N,Y,');
    });

    test('Code 39 ratio is clamped to the ^B3-supported 2.0:1–3.0:1 range', async () => {
        await elementsPanel.addBarcodeElement();
        await elementsPanel.selectElementByIndex(0);
        await propertiesPanel.setSelectValue('prop-symbology', 'CODE39');

        // Input advertises the spec bounds.
        const ratio = propertiesPanel.panel.locator('#prop-ratio');
        await expect(ratio).toHaveAttribute('min', '2');
        await expect(ratio).toHaveAttribute('max', '3');

        // Above range clamps down to 3.0.
        await propertiesPanel.setProperty('prop-ratio', '10');
        await zplOutput.verifyZPLContains('^BY2,3^B3');

        // Below range clamps up to 2.0.
        await propertiesPanel.setProperty('prop-ratio', '1');
        await zplOutput.verifyZPLContains('^BY2,2^B3');

        // In-range value is kept verbatim.
        await propertiesPanel.setProperty('prop-ratio', '2.5');
        await zplOutput.verifyZPLContains('^BY2,2.5^B3');
    });

    test('Code 39 wide bar is quantized to whole dots (floor(w·r)), matching Labelary', async ({ page }) => {
        // The printer prints whole dots, so the wide bar is floor(w·r) dots and the
        // effective ratio is floor(w·r)/w, not the literal r. Verified against Labelary
        // pixel measurements (w=2 r2.3 prints 2:1; w=9 r2.4 prints 21 dots).
        const r = await page.evaluate(async () => {
            const { getBarcodeGeometry } = await import('/src/utils/barcodeGeometry.js');
            const wideDots = (w: number, ratio: number) => {
                const g = getBarcodeGeometry({ type: 'BARCODE', symbology: 'CODE39', content: 'AB', ratio, width: w, showText: false } as any) as any;
                return Math.round(Math.max(...g.sbs) * w);
            };
            return {
                w2_r20: wideDots(2, 2.0), w2_r23: wideDots(2, 2.3), w2_r25: wideDots(2, 2.5),
                w3_r23: wideDots(3, 2.3), w3_r24: wideDots(3, 2.4), w9_r24: wideDots(9, 2.4),
            };
        });
        expect(r.w2_r20).toBe(4);
        expect(r.w2_r23).toBe(4); // floor(2*2.3)=4 -> same as r2.0 (2:1)
        expect(r.w2_r25).toBe(5);
        expect(r.w3_r23).toBe(6); // floor(3*2.3)=6
        expect(r.w3_r24).toBe(7); // floor(3*2.4)=7
        expect(r.w9_r24).toBe(21); // floor(9*2.4)=21
    });

    test('Code 39 mod-43 check digit widens the symbol and yields the right check char', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const { getBarcodeGeometry, code39CheckChar } = await import('/src/utils/barcodeGeometry.js');
            const geom = (checkDigit: boolean) =>
                getBarcodeGeometry({ type: 'BARCODE', symbology: 'CODE39', content: 'CODE39', showText: true, ratio: 3, checkDigit });
            return {
                checkChar: code39CheckChar('CODE39'),
                noCheck: (geom(false) as any).modules,
                withCheck: (geom(true) as any).modules,
                invalid: code39CheckChar('code39'), // lowercase isn't Code 39 -> ''
            };
        });
        expect(r.checkChar).toBe('W');
        expect(r.withCheck).toBeGreaterThan(r.noCheck);
        expect(r.invalid).toBe('');
    });

    // ============== INTERLEAVED 2 OF 5 (^B2) ==============
    test('Interleaved 2 of 5 emits ^BY ratio and a mod-10 check-digit flag', async () => {
        await elementsPanel.addBarcodeElement();
        await elementsPanel.selectElementByIndex(0);
        await propertiesPanel.setSelectValue('prop-symbology', 'INTERLEAVED2OF5');
        // ^BY ratio is shared with Code 39; default width 2, ratio 2.0.
        await zplOutput.verifyZPLContains('^BY2,2^B2N');
        // The check-digit (e) param trails the g slot once enabled (o,h,f,g,e).
        await propertiesPanel.panel.locator('#prop-check-digit').check({ force: true });
        await zplOutput.verifyZPLContains('^B2N,50,Y,N,Y');
    });

    test('Interleaved 2 of 5 ratio quantizes the wide bar like Code 39 (native 2:1)', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const { getBarcodeGeometry } = await import('/src/utils/barcodeGeometry.js');
            const wideDots = (w: number, ratio: number) => {
                const g = getBarcodeGeometry({ type: 'BARCODE', symbology: 'INTERLEAVED2OF5', content: '1234', ratio, width: w, showText: false } as any) as any;
                return Math.round(Math.max(...g.sbs) * w);
            };
            return { w2_r20: wideDots(2, 2.0), w2_r30: wideDots(2, 3.0), w3_r24: wideDots(3, 2.4) };
        });
        expect(r.w2_r20).toBe(4); // floor(2*2.0)=4 -> 2:1
        expect(r.w2_r30).toBe(6); // floor(2*3.0)=6 -> 3:1
        expect(r.w3_r24).toBe(7); // floor(3*2.4)=7
    });

    test('Interleaved 2 of 5 resolves digits: mod-10 check + even-length leading-zero pad', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const { mod10CheckChar, interleaved2of5Digits, getBarcodeGeometry } = await import('/src/utils/barcodeGeometry.js');
            const geom = (content: string, checkDigit: boolean) =>
                (getBarcodeGeometry({ type: 'BARCODE', symbology: 'INTERLEAVED2OF5', content, showText: true, ratio: 2, width: 2, checkDigit } as any) as any).modules;
            return {
                check1234: mod10CheckChar('1234'),
                evenNoPad: interleaved2of5Digits('1234', false),     // already even
                oddPad: interleaved2of5Digits('12345', false),       // odd -> leading 0
                checkPad: interleaved2of5Digits('1234', true),       // +check -> odd -> pad
                noCheck: geom('1234', false),
                withCheck: geom('1234', true),
            };
        });
        expect(r.check1234).toBe('8');
        expect(r.evenNoPad).toBe('1234');
        expect(r.oddPad).toBe('012345');
        expect(r.checkPad).toBe('012348');
        expect(r.withCheck).toBeGreaterThan(r.noCheck);
    });

    test('Interleaved 2 of 5 round-trips orientation, printTextAbove and check digit', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const [{ BarcodeElement }, { ZPLParser }] = await Promise.all([
                import('/src/elements/BarcodeElement.js'),
                import('/src/services/ZPLParser.js'),
            ]);
            const parser = new ZPLParser();
            const el: any = new BarcodeElement(10, 10, '1234567890', 50, 2, 3, true, false, 'INTERLEAVED2OF5', true, 'I', true);
            const parsed: any = parser.parse('^XA' + el.render() + '^XZ').elements[0];
            return {
                sym: parsed?.symbology,
                orientation: parsed?.orientation,
                above: parsed?.printTextAbove,
                checkDigit: parsed?.checkDigit,
            };
        });
        expect(r.sym).toBe('INTERLEAVED2OF5');
        expect(r.orientation).toBe('I');
        expect(r.above).toBe(true);
        expect(r.checkDigit).toBe(true);
    });

    // ============== CODE 93 (^BA) ==============
    test('Code 93 emits ^BA with the check-digit flag last (o,h,f,g,e)', async () => {
        await elementsPanel.addBarcodeElement();
        await elementsPanel.selectElementByIndex(0);
        await propertiesPanel.setSelectValue('prop-symbology', 'CODE93');
        // No ratio param for Code 93 (fixed ratio); default emits N with no g/e.
        await zplOutput.verifyZPLContains('^BAN,50,Y^FD');
        // Enabling "print check digits" fills the g slot so e lands in position.
        await propertiesPanel.panel.locator('#prop-check-digit').check({ force: true });
        await zplOutput.verifyZPLContains('^BAN,50,Y,N,Y');
    });

    test('Code 93 check chars are always in the bars; e only adds them to the HRI', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const { getBarcodeGeometry, code93CheckChars } = await import('/src/utils/barcodeGeometry.js');
            const geom = (checkDigit: boolean) =>
                getBarcodeGeometry({ type: 'BARCODE', symbology: 'CODE93', content: '12345ABC', showText: true, width: 2, checkDigit } as any) as any;
            return {
                checkChars: code93CheckChars('12345ABC'),
                shiftCheck: code93CheckChars('M0'),  // exercises the 'a'–'d' check values
                fullAscii: code93CheckChars('abc'),  // ^BA is full-ASCII: lowercase encodes
                invalid: code93CheckChars('café'),   // non-ASCII (é > 127) can't encode -> ''
                // Mandatory C+K are encoded regardless of the flag, so module count is equal.
                modulesNoFlag: geom(false).modules,
                modulesWithFlag: geom(true).modules,
            };
        });
        expect(r.checkChars).toBe('37');     // Labelary: ^FD12345ABC -> HRI "12345ABC37"
        expect(r.shiftCheck).toBe('bG');     // Labelary: ^FDM0 -> HRI "M0bG"
        expect(r.fullAscii).toBe('-8');      // ^FDabc -> check chars over the extended encoding
        expect(r.invalid).toBe('');
        expect(r.modulesWithFlag).toBe(r.modulesNoFlag);
    });

    test('Code 93 round-trips orientation, printTextAbove and check digit', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const [{ BarcodeElement }, { ZPLParser }] = await Promise.all([
                import('/src/elements/BarcodeElement.js'),
                import('/src/services/ZPLParser.js'),
            ]);
            const parser = new ZPLParser();
            const el: any = new BarcodeElement(10, 10, 'CODE93', 50, 2, 3, true, false, 'CODE93', true, 'I', true);
            const parsed: any = parser.parse('^XA' + el.render() + '^XZ').elements[0];
            return {
                sym: parsed?.symbology,
                orientation: parsed?.orientation,
                above: parsed?.printTextAbove,
                checkDigit: parsed?.checkDigit,
            };
        });
        expect(r.sym).toBe('CODE93');
        expect(r.orientation).toBe('I');
        expect(r.above).toBe(true);
        expect(r.checkDigit).toBe(true);
    });

    // ============== CODE 11 (^B1) ==============
    test('Code 11 appends 1 or 2 check digits (^B1 e flag) to the bars and HRI', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const { code11CheckDigits, getBarcodeGeometry } = await import('/src/utils/barcodeGeometry.js');
            const modules = (single: boolean) =>
                (getBarcodeGeometry({ type: 'BARCODE', symbology: 'CODE11', content: '123456', checkDigit: single, ratio: 3, width: 2, showText: true } as any) as any).modules;
            return {
                two: code11CheckDigits('123456', false), // e=N -> C+K
                one: code11CheckDigits('123456', true),  // e=Y -> C
                invalid: code11CheckDigits('12.34', false), // '.' not in the Code 11 set -> ''
                modTwo: modules(false),
                modOne: modules(true),
            };
        });
        expect(r.two).toBe('11');  // Labelary: ^FD123456 (e=N) -> "12345611"
        expect(r.one).toBe('1');   // Labelary: ^FD123456 (e=Y) -> "1234561"
        expect(r.invalid).toBe('');
        expect(r.modTwo).toBeGreaterThan(r.modOne); // 2 check digits widen the symbol vs 1
    });

    test('Code 11 emits ^B1 e=Y for a single check digit and round-trips', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const [{ BarcodeElement }, { ZPLParser }] = await Promise.all([
                import('/src/elements/BarcodeElement.js'),
                import('/src/services/ZPLParser.js'),
            ]);
            const parser = new ZPLParser();
            // checkDigit=true (single), orientation I, printTextAbove true.
            const el: any = new BarcodeElement(10, 10, '123456', 50, 2, 3, true, false, 'CODE11', true, 'I', true);
            const zpl = el.render();
            const parsed: any = parser.parse('^XA' + zpl + '^XZ').elements[0];
            return {
                emitsSingle: zpl.includes('^B1I,Y,50,Y,Y'),
                sym: parsed?.symbology,
                orientation: parsed?.orientation,
                above: parsed?.printTextAbove,
                checkDigit: parsed?.checkDigit,
            };
        });
        expect(r.emitsSingle).toBe(true);
        expect(r.sym).toBe('CODE11');
        expect(r.orientation).toBe('I');
        expect(r.above).toBe(true);
        expect(r.checkDigit).toBe(true);
    });

    // ============== INDUSTRIAL 2 OF 5 (^BI) ==============
    test('Industrial 2 of 5 emits ^BIo,h,f,g (no check digit) and round-trips', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const [{ BarcodeElement }, { ZPLParser }, { getBarcodeGeometry }] = await Promise.all([
                import('/src/elements/BarcodeElement.js'),
                import('/src/services/ZPLParser.js'),
                import('/src/utils/barcodeGeometry.js'),
            ]);
            const parser = new ZPLParser();
            // orientation I, printTextAbove true. ^BI has no e/check-digit param.
            const el: any = new BarcodeElement(10, 10, '1234567890', 50, 2, 3, true, false, 'INDUSTRIAL2OF5', false, 'I', true);
            const zpl = el.render();
            const parsed: any = parser.parse('^XA' + zpl + '^XZ').elements[0];
            const geom: any = getBarcodeGeometry({ type: 'BARCODE', symbology: 'INDUSTRIAL2OF5', content: '1234567890', ratio: 3, width: 2, showText: true } as any);
            return {
                emits: zpl.includes('^BII,50,Y,Y'),
                sym: parsed?.symbology,
                orientation: parsed?.orientation,
                above: parsed?.printTextAbove,
                checkDigit: parsed?.checkDigit,
                kind: geom?.kind,
                modules: geom?.modules,
            };
        });
        expect(r.emits).toBe(true);
        expect(r.sym).toBe('INDUSTRIAL2OF5');
        expect(r.orientation).toBe('I');
        expect(r.above).toBe(true);
        expect(r.checkDigit).toBe(false);
        expect(r.kind).toBe('linear');
        expect(r.modules).toBeGreaterThan(0);
    });

    // ============== STANDARD 2 OF 5 (^BJ) ==============
    test('Standard 2 of 5 emits ^BJo,h,f,g (no check digit) and round-trips', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const [{ BarcodeElement }, { ZPLParser }, { getBarcodeGeometry }] = await Promise.all([
                import('/src/elements/BarcodeElement.js'),
                import('/src/services/ZPLParser.js'),
                import('/src/utils/barcodeGeometry.js'),
            ]);
            const parser = new ZPLParser();
            // orientation I, printTextAbove true. ^BJ has no e/check-digit param.
            const el: any = new BarcodeElement(10, 10, '1234567890', 50, 2, 3, true, false, 'STANDARD2OF5', false, 'I', true);
            const zpl = el.render();
            const parsed: any = parser.parse('^XA' + zpl + '^XZ').elements[0];
            const geom: any = getBarcodeGeometry({ type: 'BARCODE', symbology: 'STANDARD2OF5', content: '1234567890', ratio: 3, width: 2, showText: true } as any);
            // Standard 2 of 5 has shorter start/stop bars than Industrial, so the same
            // data encodes to fewer modules (Labelary: 149 vs 159 for "1234567890").
            const industrial: any = getBarcodeGeometry({ type: 'BARCODE', symbology: 'INDUSTRIAL2OF5', content: '1234567890', ratio: 3, width: 2, showText: true } as any);
            return {
                emits: zpl.includes('^BJI,50,Y,Y'),
                sym: parsed?.symbology,
                orientation: parsed?.orientation,
                above: parsed?.printTextAbove,
                checkDigit: parsed?.checkDigit,
                kind: geom?.kind,
                modules: geom?.modules,
                industrialModules: industrial?.modules,
            };
        });
        expect(r.emits).toBe(true);
        expect(r.sym).toBe('STANDARD2OF5');
        expect(r.orientation).toBe('I');
        expect(r.above).toBe(true);
        expect(r.checkDigit).toBe(false);
        expect(r.kind).toBe('linear');
        expect(r.modules).toBe(149); // matches Labelary ^BJ for "1234567890"
        expect(r.modules).toBeLessThan(r.industrialModules); // shorter start/stop than ^BI
    });

    // ============== LOGMARS (^BL) ==============
    test('LOGMARS emits ^BLo,h,g (no f), forces the HRI on and the mandatory mod-43 check', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const [{ BarcodeElement }, { ZPLParser }, { getBarcodeGeometry, code39CheckChar }] = await Promise.all([
                import('/src/elements/BarcodeElement.js'),
                import('/src/services/ZPLParser.js'),
                import('/src/utils/barcodeGeometry.js'),
            ]);
            const parser = new ZPLParser();
            // orientation I, printTextAbove true. ^BL has no f param; check digit mandatory.
            const el: any = new BarcodeElement(10, 10, '12345', 80, 2, 3, true, false, 'LOGMARS', false, 'I', true);
            const zpl = el.render();
            const parsed: any = parser.parse('^XA' + zpl + '^XZ').elements[0];
            // Lowercase ^FD round-trips (printer uppercases); HRI is always on (no f to omit).
            const lower: any = parser.parse('^XA^FO0,0^BLN,80^FDlogmars^FS^XZ').elements[0];
            const geom: any = getBarcodeGeometry({ type: 'BARCODE', symbology: 'LOGMARS', content: '12345', ratio: 3, width: 2 } as any);
            // LOGMARS bars are identical to Code 39 with the mod-43 check digit on.
            const c39: any = getBarcodeGeometry({ type: 'BARCODE', symbology: 'CODE39', content: '12345', checkDigit: true, ratio: 3, width: 2 } as any);
            const c39NoCheck: any = getBarcodeGeometry({ type: 'BARCODE', symbology: 'CODE39', content: '12345', checkDigit: false, ratio: 3, width: 2 } as any);
            return {
                emits: zpl.includes('^BLI,80,Y'),
                hasNoFParam: !/\^BLI,80,Y,/.test(zpl), // only o,h,g — no trailing param after g
                sym: parsed?.symbology,
                orientation: parsed?.orientation,
                above: parsed?.printTextAbove,
                showText: parsed?.showText,
                checkDigit: parsed?.checkDigit,
                lowerShowText: lower?.showText,
                lowerAbove: lower?.printTextAbove,
                checkChar: code39CheckChar('12345'),
                modules: geom?.modules,
                code39CheckModules: c39?.modules,
                code39NoCheckModules: c39NoCheck?.modules,
            };
        });
        expect(r.emits).toBe(true);
        expect(r.hasNoFParam).toBe(true);
        expect(r.sym).toBe('LOGMARS');
        expect(r.orientation).toBe('I');
        expect(r.above).toBe(true);
        expect(r.showText).toBe(true);   // HRI always on
        expect(r.checkDigit).toBe(true); // mod-43 check mandatory
        expect(r.lowerShowText).toBe(true);
        expect(r.lowerAbove).toBe(false);
        expect(r.checkChar).toBe('F');   // mod-43 check digit for "12345"
        expect(r.modules).toBe(r.code39CheckModules);       // identical to Code 39 + check
        expect(r.modules).toBeGreaterThan(r.code39NoCheckModules); // wider than Code 39 without it
    });

    // ============== MSI (^BM) ==============
    test('MSI emits ^BMo,e,h,f with the check-digit mode and round-trips e + e2', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const [{ BarcodeElement }, { ZPLParser }, { msiCheckDigits }] = await Promise.all([
                import('/src/elements/BarcodeElement.js'),
                import('/src/services/ZPLParser.js'),
                import('/src/utils/barcodeGeometry.js'),
            ]);
            const parser = new ZPLParser();
            // mode C (2× mod-10), e2 (show check in HRI) on, orientation I, above true.
            const el: any = new BarcodeElement(10, 10, '1234567', 80, 2, 3, true, false, 'MSI', false, 'I', true, false, 'A', 'A', 'C', true);
            const zpl = el.render();
            const parsed: any = parser.parse('^XA' + zpl + '^XZ').elements[0];
            // default element (mode B, e2 off) emits a clean o,e,h,f with no trailing params.
            const def: any = new BarcodeElement(10, 10, '1234567', 50, 2, 3, true, false, 'MSI');
            return {
                emitsC: zpl.includes('^BMI,C,80,Y,Y,Y'), // o=I,e=C,h=80,f=Y,g=Y,e2=Y
                defEmit: def.render().includes('^BMN,B,50,Y^FD'),
                sym: parsed?.symbology,
                mode: parsed?.msiCheckMode,
                e2: parsed?.msiCheckInText,
                above: parsed?.printTextAbove,
                // check digits per mode (verified against bwip + Labelary)
                ckB: msiCheckDigits('1234567', 'B'),
                ckC: msiCheckDigits('1234567', 'C'),
                ckD: msiCheckDigits('80523', 'D'),
                ckA: msiCheckDigits('1234567', 'A'),
            };
        });
        expect(r.emitsC).toBe(true);
        expect(r.defEmit).toBe(true);
        expect(r.sym).toBe('MSI');
        expect(r.mode).toBe('C');
        expect(r.e2).toBe(true);
        expect(r.above).toBe(true);
        expect(r.ckB).toBe('4');    // 1 mod-10
        expect(r.ckC).toBe('41');   // 2 mod-10
        expect(r.ckD).toBe('83');   // mod-11 + mod-10 for "80523"
        expect(r.ckA).toBe('');     // no check digit
    });

    test('MSI check-digit mode widens the bars; e2 only changes the HRI', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const { getBarcodeGeometry } = await import('/src/utils/barcodeGeometry.js');
            const mod = (mode: string, checkInText = false) =>
                (getBarcodeGeometry({ type: 'BARCODE', symbology: 'MSI', content: '1234567', msiCheckMode: mode, msiCheckInText: checkInText, ratio: 3, width: 2 } as any) as any).modules;
            return { a: mod('A'), b: mod('B'), c: mod('C'), d: mod('D'), bE2: mod('B', true) };
        });
        // Verified against Labelary for "1234567": A=121, B=137, C=D=153.
        expect(r.a).toBe(121);
        expect(r.b).toBe(137);
        expect(r.c).toBe(153);
        expect(r.d).toBe(153);
        expect(r.a).toBeLessThan(r.b);
        expect(r.b).toBeLessThan(r.c);
        expect(r.bE2).toBe(r.b); // e2 (HRI insertion) does not change the bars
    });

    test('MSI drops non-digit field data instead of rejecting the symbol', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { getBarcodeGeometry, normalizeBarcodeData } = await import('/src/utils/barcodeGeometry.js');
            const invalid: any = getBarcodeGeometry({
                type: 'BARCODE', symbology: 'MSI', content: '1234A67@',
                msiCheckMode: 'A', width: 2, ratio: 3,
            });
            const normalized: any = getBarcodeGeometry({
                type: 'BARCODE', symbology: 'MSI', content: '123467',
                msiCheckMode: 'A', width: 2, ratio: 3,
            });
            return {
                normalized: normalizeBarcodeData('MSI', '1234A67@'),
                kind: invalid.kind,
                sameBars: invalid.sbs?.join(',') === normalized.sbs?.join(','),
            };
        });

        expect(result).toEqual({ normalized: '123467', kind: 'linear', sameBars: true });
    });

    // ============== PLESSEY (^BP) ==============
    test('Plessey folds hexadecimal field data and drops unsupported characters', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { getBarcodeGeometry, normalizeBarcodeData } = await import('/src/utils/barcodeGeometry.js');
            const invalid: any = getBarcodeGeometry({
                type: 'BARCODE', symbology: 'PLESSEY', content: '12a4G5$',
                width: 2, ratio: 3,
            });
            const normalized: any = getBarcodeGeometry({
                type: 'BARCODE', symbology: 'PLESSEY', content: '12A45',
                width: 2, ratio: 3,
            });
            return {
                normalized: normalizeBarcodeData('PLESSEY', '12a4G5$'),
                kind: invalid.kind,
                sameBars: invalid.sbs?.join(',') === normalized.sbs?.join(','),
            };
        });

        expect(result).toEqual({ normalized: '12A45', kind: 'linear', sameBars: true });
    });

    test('Plessey emits ^BPo,e,h,f,g and round-trips the print-check-digit (e) flag', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const [{ BarcodeElement }, { ZPLParser }, { plesseyCheckDigits }] = await Promise.all([
                import('/src/elements/BarcodeElement.js'),
                import('/src/services/ZPLParser.js'),
                import('/src/utils/barcodeGeometry.js'),
            ]);
            const parser = new ZPLParser();
            // e (print check digit) on, orientation R, interpretation line above on.
            const el: any = new BarcodeElement(10, 10, '12345', 80, 2, 3, true, false, 'PLESSEY', true, 'R', true);
            const zpl = el.render();
            const parsed: any = parser.parse('^XA' + zpl + '^XZ').elements[0];
            // default element (e off) emits a clean o,e,h,f with no trailing g.
            const def: any = new BarcodeElement(10, 10, '12345', 50, 2, 3, true, false, 'PLESSEY');
            return {
                emitsE: zpl.includes('^BPR,Y,80,Y,Y'), // o=R,e=Y,h=80,f=Y,g=Y
                defEmit: def.render().includes('^BPN,N,50,Y^FD'),
                sym: parsed?.symbology,
                check: parsed?.checkDigit,
                above: parsed?.printTextAbove,
                defCheck: parser.parse('^XA' + def.render() + '^XZ').elements[0]?.checkDigit,
                // hex CRC check chars (verified against bwip + Labelary)
                ck5: plesseyCheckDigits('12345'),
                ck7: plesseyCheckDigits('1234567'),
            };
        });
        expect(r.emitsE).toBe(true);
        expect(r.defEmit).toBe(true);
        expect(r.sym).toBe('PLESSEY');
        expect(r.check).toBe(true);
        expect(r.above).toBe(true);
        expect(r.defCheck).toBe(false);
        expect(r.ck5).toBe('6E'); // "12345" -> 6E
        expect(r.ck7).toBe('0A'); // "1234567" -> 0A
    });

    test('Plessey honours the ^BY ratio; the check-digit (e) flag only changes the HRI', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const { getBarcodeGeometry } = await import('/src/utils/barcodeGeometry.js');
            const mod = (data: string, ratio: number, checkDigit = false) =>
                (getBarcodeGeometry({ type: 'BARCODE', symbology: 'PLESSEY', content: data, ratio, width: 2, checkDigit } as any) as any).modules;
            return {
                r3: mod('12345', 3), r2: mod('12345', 2),
                seven: mod('1234567', 3), abc: mod('ABCDEF', 3),
                withCheck: mod('12345', 3, true),
            };
        });
        // Verified against Labelary: bar count scales with the ^BY ratio (the CRC check
        // chars are always in the bars, so e doesn't change the geometry).
        expect(r.r3).toBe(148);
        expect(r.r2).toBe(111);
        expect(r.seven).toBe(180);
        expect(r.abc).toBe(164);
        expect(r.withCheck).toBe(r.r3); // e (HRI insertion) does not change the bars
    });

    // ============== PLANET CODE (^B5) ==============
    test('Planet Code emits ^B5o,h,f,g and round-trips orientation + interpretation-above', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const [{ BarcodeElement }, { ZPLParser }] = await Promise.all([
                import('/src/elements/BarcodeElement.js'),
                import('/src/services/ZPLParser.js'),
            ]);
            const parser = new ZPLParser();
            // orientation R, interpretation line above on; plain o,h,f,g layout (no ratio/check).
            const el: any = new BarcodeElement(10, 10, '12345678901', 80, 2, 3, true, false, 'PLANET', false, 'R', true);
            const zpl = el.render();
            const parsed: any = parser.parse('^XA' + zpl + '^XZ').elements[0];
            const def: any = new BarcodeElement(10, 10, '12345678901', 50, 2, 3, true, false, 'PLANET');
            return {
                emits: zpl.includes('^B5R,80,Y,Y'), // o=R,h=80,f=Y,g=Y
                defEmit: def.render().includes('^B5N,50,Y^FD'),
                sym: parsed?.symbology,
                orient: parsed?.orientation,
                above: parsed?.printTextAbove,
            };
        });
        expect(r.emits).toBe(true);
        expect(r.defEmit).toBe(true);
        expect(r.sym).toBe('PLANET');
        expect(r.orient).toBe('R');
        expect(r.above).toBe(true);
    });

    test('Planet Code is height-modulated: uniform-width bars at two heights (tall + 0.4·h short)', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const { getBarcodeGeometry } = await import('/src/utils/barcodeGeometry.js');
            const g: any = getBarcodeGeometry({ type: 'BARCODE', symbology: 'PLANET', content: '12345678901', width: 2, ratio: 3 } as any);
            const round = (a: number[]) => [...new Set(a.map((v) => +v.toFixed(4)))].sort((x, y) => x - y);
            const g13: any = getBarcodeGeometry({ type: 'BARCODE', symbology: 'PLANET', content: '1234567890123', width: 2, ratio: 3 } as any);
            const gEmpty: any = getBarcodeGeometry({ type: 'BARCODE', symbology: 'PLANET', content: '', width: 2, ratio: 3 } as any);
            return {
                kind: g.kind,
                bars: g.bhs?.length,
                barHeights: round(g.bhs),  // tall vs short ratios
                barWidths: round(g.sbs),   // bar vs space module widths
                bars13: g13.bhs?.length,
                emptyKind: gEmpty.kind,    // no digits at all -> placeholder
            };
        });
        // Verified against Labelary for "12345678901": 62 bars, short bars = 0.4·tall,
        // bar width = ^BY width with the inter-bar space 1.5× wider (pitch = 2.5·^BY).
        expect(r.kind).toBe('linear');
        expect(r.bars).toBe(62);
        expect(r.barHeights).toEqual([0.4, 1]);
        expect(r.barWidths).toEqual([1, 1.5]);
        expect(r.bars13).toBe(72); // 13-digit variant
        expect(r.emptyKind).toBe('error'); // needs at least 1 digit
    });

    // ============== POSTNET (^BZ) ==============
    test('POSTNET emits ^BZo,h,f,g and round-trips orientation + interpretation-above', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const [{ BarcodeElement }, { ZPLParser }] = await Promise.all([
                import('/src/elements/BarcodeElement.js'),
                import('/src/services/ZPLParser.js'),
            ]);
            const parser = new ZPLParser();
            // orientation R, interpretation line above on; plain o,h,f,g layout (t=0 POSTNET omitted).
            const el: any = new BarcodeElement(10, 10, '12345', 80, 2, 3, true, false, 'POSTNET', false, 'R', true);
            const zpl = el.render();
            const parsed: any = parser.parse('^XA' + zpl + '^XZ').elements[0];
            const def: any = new BarcodeElement(10, 10, '12345', 50, 2, 3, true, false, 'POSTNET');
            return {
                emits: zpl.includes('^BZR,80,Y,Y'), // o=R,h=80,f=Y,g=Y
                defEmit: def.render().includes('^BZN,50,Y^FD'),
                sym: parsed?.symbology,
                orient: parsed?.orientation,
                above: parsed?.printTextAbove,
            };
        });
        expect(r.emits).toBe(true);
        expect(r.defEmit).toBe(true);
        expect(r.sym).toBe('POSTNET');
        expect(r.orient).toBe('R');
        expect(r.above).toBe(true);
    });

    test('POSTNET is height-modulated: uniform-width bars at two heights (tall + 0.4·h short)', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const { getBarcodeGeometry } = await import('/src/utils/barcodeGeometry.js');
            const round = (a: number[]) => [...new Set(a.map((v) => +v.toFixed(4)))].sort((x, y) => x - y);
            const g5: any = getBarcodeGeometry({ type: 'BARCODE', symbology: 'POSTNET', content: '12345', width: 2, ratio: 3 } as any);
            const g9: any = getBarcodeGeometry({ type: 'BARCODE', symbology: 'POSTNET', content: '123456789', width: 2, ratio: 3 } as any);
            const g11: any = getBarcodeGeometry({ type: 'BARCODE', symbology: 'POSTNET', content: '12345678901', width: 2, ratio: 3 } as any);
            const gEmpty: any = getBarcodeGeometry({ type: 'BARCODE', symbology: 'POSTNET', content: '', width: 2, ratio: 3 } as any);
            return {
                kind: g5.kind,
                bars5: g5.bhs?.length,
                barHeights: round(g5.bhs),  // tall vs short ratios
                barWidths: round(g5.sbs),   // bar vs space module widths
                bars9: g9.bhs?.length,
                bars11: g11.bhs?.length,
                emptyKind: gEmpty.kind,     // no digits at all -> placeholder
            };
        });
        // Verified against the POSTNET spec (frame + 5·n + 5-bar check + frame) and Labelary:
        // 5-digit ZIP = 32 bars, 9-digit ZIP+4 = 52, 11-digit DPBC = 62; short bars = 0.4·tall,
        // bar width = ^BY width with the inter-bar space 1.5× wider (pitch = 2.5·^BY; same family as ^B5 Planet).
        expect(r.kind).toBe('linear');
        expect(r.bars5).toBe(32);
        expect(r.barHeights).toEqual([0.4, 1]);
        expect(r.barWidths).toEqual([1, 1.5]);
        expect(r.bars9).toBe(52);
        expect(r.bars11).toBe(62);
        expect(r.emptyKind).toBe('error'); // needs at least 1 digit
    });

    test('Planet Code / POSTNET render any digit count like Labelary (vendor patch guard)', async ({ page }) => {
        // Zebra ^B5/^BZ (and Labelary) encode any number of digits — not just the
        // USPS spec lengths — appending the mod-10 check digit, and drop non-digit
        // ^FD characters from bars and HRI alike. Stock bwip-js rejects non-spec
        // lengths; src/vendor/PATCHES.md #2 relaxes the gates. Bar counts verified
        // against Labelary: (digits + 1 check) × 5 + 2 frame bars.
        const r = await page.evaluate(async () => {
            const [{ getBarcodeGeometry }, { getBarcodeSymbology }] = await Promise.all([
                import('/src/utils/barcodeGeometry.js'),
                import('/src/barcodes/BarcodeSymbologies.js'),
            ]);
            const bars = (symbology: string, content: string) =>
                (getBarcodeGeometry({ type: 'BARCODE', symbology, content, width: 2, ratio: 3 } as any) as any).bhs?.length;
            return {
                planet1: bars('PLANET', '1'),               // 12 bars
                planet5: bars('PLANET', '12345'),           // 32 bars (the reported case)
                planet20: bars('PLANET', '12345678901234567890'), // 107 bars
                planetAlpha: bars('PLANET', '12A45'),       // 'A' dropped -> 4 digits, 27 bars
                postnet4: bars('POSTNET', '1234'),          // 27 bars
                postnet7: bars('POSTNET', '1234567'),       // 42 bars
                planetHri: (getBarcodeSymbology('PLANET') as any).displayText({}, '12A45'),
                postnetHri: (getBarcodeSymbology('POSTNET') as any).displayText({}, '12A45'),
            };
        });
        expect(r.planet1).toBe(12);
        expect(r.planet5).toBe(32);
        expect(r.planet20).toBe(107);
        expect(r.planetAlpha).toBe(27);
        expect(r.postnet4).toBe(27);
        expect(r.postnet7).toBe(42);
        // Labelary prints the digit-stripped data as the HRI (^FD12A45 -> "1245").
        expect(r.planetHri).toBe('1245');
        expect(r.postnetHri).toBe('1245');
    });

    test('PLANET and POSTNET independently round each bar origin at odd module widths', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const { getBarcodeGeometry } = await import('/src/utils/barcodeGeometry.js');
            const positions = (symbology: string, content: string) => {
                const g: any = getBarcodeGeometry({ type: 'BARCODE', symbology, content, width: 3, ratio: 3 } as any);
                return g.barXs.map((x: number) => x * 3);
            };
            return {
                planet: positions('PLANET', '12345678901'),
                postnet: positions('POSTNET', '12345'),
            };
        });
        // ^BY3: 3-dot bars + floor(1.5 * 3)=4-dot spaces, each bar placed from its index
        // rather than a cumulative float cursor. Measured on Labelary (^BY1-13), ^BY3 alone
        // prints the first space a dot narrower, so every bar after the first is at 7i - 1.
        for (const positions of [r.planet, r.postnet]) {
            expect(positions).toEqual(positions.map((_: number, i: number) => (i ? i * 7 - 1 : 0)));
        }
    });

    // ============== CODABAR (^BK) ==============
    test('Codabar emits ^BK with a fixed-N check digit and start/stop chars (o,e,h,f,g,k,l)', async () => {
        await elementsPanel.addBarcodeElement();
        await elementsPanel.selectElementByIndex(0);
        await propertiesPanel.setSelectValue('prop-symbology', 'CODABAR');
        // e is fixed N before height; default start/stop (A/A) omit the k/l params.
        await zplOutput.verifyZPLContains('^BKN,N,50,Y^FD');
        // Non-default start/stop emit k/l, which requires the g slot to be filled.
        await propertiesPanel.setSelectValue('prop-codabar-start', 'B');
        await propertiesPanel.setSelectValue('prop-codabar-stop', 'C');
        await zplOutput.verifyZPLContains('^BKN,N,50,Y,N,B,C');
    });

    test('Codabar encodes a linear symbol wrapped by its start/stop chars', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const { getBarcodeGeometry } = await import('/src/utils/barcodeGeometry.js');
            const geom = (startChar: string, stopChar: string) =>
                getBarcodeGeometry({ type: 'BARCODE', symbology: 'CODABAR', content: '12345', startChar, stopChar, showText: true, ratio: 3, width: 2 } as any) as any;
            const ok = geom('A', 'A');
            // The body keeps digits / - $ : / . + only; a letters-only body encodes
            // nothing, and the printer draws no symbol for it.
            const bad = getBarcodeGeometry({ type: 'BARCODE', symbology: 'CODABAR', content: 'AB', startChar: 'A', stopChar: 'A', showText: true } as any) as any;
            return { kind: ok.kind, modules: ok.modules, badKind: bad.kind };
        });
        expect(r.kind).toBe('linear');
        expect(r.modules).toBeGreaterThan(0);
        expect(r.badKind).not.toBe('linear'); // invalid body falls back, doesn't throw
    });

    test('Codabar round-trips orientation, printTextAbove and start/stop chars', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const [{ BarcodeElement }, { ZPLParser }] = await Promise.all([
                import('/src/elements/BarcodeElement.js'),
                import('/src/services/ZPLParser.js'),
            ]);
            const parser = new ZPLParser();
            // ctor: ...symbology, checkDigit, orientation, printTextAbove, fieldHex, startChar, stopChar
            const el: any = new BarcodeElement(10, 10, '1234567890', 50, 2, 3, true, false, 'CODABAR', false, 'I', true, false, 'B', 'C');
            const parsed: any = parser.parse('^XA' + el.render() + '^XZ').elements[0];
            return {
                sym: parsed?.symbology,
                orientation: parsed?.orientation,
                above: parsed?.printTextAbove,
                startChar: parsed?.startChar,
                stopChar: parsed?.stopChar,
            };
        });
        expect(r.sym).toBe('CODABAR');
        expect(r.orientation).toBe('I');
        expect(r.above).toBe(true);
        expect(r.startChar).toBe('B');
        expect(r.stopChar).toBe('C');
    });

    // ============== UPC/EAN EXTENSION (^BS) ==============
    test('UPC/EAN extension picks the 2- vs 5-digit add-on by data length and left-pads/truncates', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const { normalizeUpcEanExt, getBarcodeGeometry } = await import('/src/utils/barcodeGeometry.js');
            const modules = (d: string) =>
                (getBarcodeGeometry({ type: 'BARCODE', symbology: 'UPCEANEXT', content: d, showText: true, width: 2 } as any) as any).modules;
            return {
                pad1: normalizeUpcEanExt('7'),        // ≤2 -> 2-digit, left-padded
                keep2: normalizeUpcEanExt('12'),
                pad3: normalizeUpcEanExt('123'),      // ≥3 -> 5-digit, left-padded
                keep5: normalizeUpcEanExt('12345'),
                trunc6: normalizeUpcEanExt('123456'), // overflow keeps the leftmost 5
                letters: normalizeUpcEanExt('1a'),    // non-digits -> '0'
                mod2: modules('12'),
                mod5: modules('12345'),
            };
        });
        expect(r.pad1).toBe('07');
        expect(r.keep2).toBe('12');
        expect(r.pad3).toBe('00123');
        expect(r.keep5).toBe('12345');
        expect(r.trunc6).toBe('12345');
        expect(r.letters).toBe('10');
        expect(r.mod5).toBeGreaterThan(r.mod2); // the 5-digit add-on is wider than the 2-digit
    });

    test('^BS interpretation line defaults above (g=Y) when omitted; round-trips otherwise', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const [{ BarcodeElement }, { ZPLParser }] = await Promise.all([
                import('/src/elements/BarcodeElement.js'),
                import('/src/services/ZPLParser.js'),
            ]);
            const parser = new ZPLParser();
            const aboveOmitted: any = parser.parse('^XA^FO10,10^BY2^BSN,80,Y^FD12345^FS^XZ').elements[0];
            const belowExplicit: any = parser.parse('^XA^FO10,10^BY2^BSN,80,Y,N^FD12345^FS^XZ').elements[0];
            // Element render() always emits g explicitly, so canvas and Labelary agree.
            const el: any = new BarcodeElement(10, 10, '12', 50, 2, 2, true, false, 'UPCEANEXT', false, 'N', false);
            return {
                sym: aboveOmitted?.symbology,
                omittedAbove: aboveOmitted?.printTextAbove,
                belowExplicit: belowExplicit?.printTextAbove,
                emittedG: el.render().includes('^BSN,50,Y,N'),
            };
        });
        expect(r.sym).toBe('UPCEANEXT');
        expect(r.omittedAbove).toBe(true);   // ^BS g default is Y (above)
        expect(r.belowExplicit).toBe(false); // explicit ,N keeps it below
        expect(r.emittedG).toBe(true);       // g is always emitted for ^BS
    });

    // ============== ORIENTATION + INTERPRETATION LINE ABOVE ==============
    test.describe('orientation and interpretation line above', () => {
        // Per symbology, the expected command once orientation=R and
        // "interpretation line above" (g) are both enabled.
        const cases = [
            { symbology: 'CODE128', expected: '^BCR,50,Y,Y' },
            { symbology: 'CODE39', expected: '^B3R,N,50,Y,Y' },
            { symbology: 'CODE93', expected: '^BAR,50,Y,Y' },
            { symbology: 'CODE11', expected: '^B1R,N,50,Y,Y' },
            { symbology: 'CODABAR', expected: '^BKR,N,50,Y,Y' },
            { symbology: 'INDUSTRIAL2OF5', expected: '^BIR,50,Y,Y' },
            { symbology: 'STANDARD2OF5', expected: '^BJR,50,Y,Y' },
            { symbology: 'LOGMARS', expected: '^BLR,50,Y' }, // ^BL has no f param: o,h,g
            { symbology: 'MSI', expected: '^BMR,B,50,Y,Y' }, // o,e,h,f,g — e defaults B
            { symbology: 'PLESSEY', expected: '^BPR,N,50,Y,Y' }, // o,e,h,f,g — e defaults N
            { symbology: 'PLANET', expected: '^B5R,50,Y,Y' }, // o,h,f,g — no ratio/check param
            { symbology: 'POSTNET', expected: '^BZR,50,Y,Y' }, // o,h,f,g — t=0 POSTNET omitted
            { symbology: 'EAN13', expected: '^BER,50,Y,Y' },
            { symbology: 'EAN8', expected: '^B8R,50,Y,Y' },
            { symbology: 'UPCA', expected: '^BUR,50,Y,Y' },
            { symbology: 'UPCE', expected: '^B9R,50,Y,Y' },
            { symbology: 'UPCEANEXT', expected: '^BSR,50,Y,Y' },
        ];
        for (const { symbology, expected } of cases) {
            test(`1D ${symbology} -> ${expected}`, async () => {
                await elementsPanel.addBarcodeElement();
                await elementsPanel.selectElementByIndex(0);
                await propertiesPanel.setSelectValue('prop-symbology', symbology);
                await propertiesPanel.panel.locator('[data-orientation="R"]').click();
                await propertiesPanel.panel.locator('[data-hri="above"]').click();
                await zplOutput.verifyZPLContains(expected);
            });
        }

        test('defaults stay N with no g param', async () => {
            await elementsPanel.addBarcodeElement();
            await elementsPanel.selectElementByIndex(0);
            await zplOutput.verifyZPLContains('^BCN,50,Y^FD');
        });

        test('orientation and printTextAbove round-trip through ZPLParser', async ({ page }) => {
            const results = await page.evaluate(async () => {
                const [{ BarcodeElement }, { ZPLParser }] = await Promise.all([
                    import('/src/elements/BarcodeElement.js'),
                    import('/src/services/ZPLParser.js'),
                ]);
                const parser = new ZPLParser();
                const samples = [
                    new BarcodeElement(10, 10, '1234567890', 50, 2, 3, true, false, 'CODE128', false, 'R', true),
                    new BarcodeElement(10, 10, 'CODE39', 50, 2, 3, true, false, 'CODE39', true, 'I', true),
                    new BarcodeElement(10, 10, '123456789012', 50, 2, 3, true, false, 'EAN13', false, 'B', false),
                    new BarcodeElement(10, 10, '12345678901', 50, 2, 3, true, false, 'UPCA', false, 'R', true),
                ];
                return samples.map((el: any) => {
                    const parsed = parser.parse('^XA' + el.render() + '^XZ').elements[0];
                    return {
                        sym: el.symbology,
                        orientationOk: parsed?.orientation === el.orientation,
                        aboveOk: parsed?.printTextAbove === el.printTextAbove,
                    };
                });
            });
            for (const r of results) {
                expect(r.orientationOk, `orientation ${r.sym}`).toBe(true);
                expect(r.aboveOk, `printTextAbove ${r.sym}`).toBe(true);
            }
        });

        test('an omitted orientation takes the ^FW in force at the command, not a later one', async ({ page }) => {
            const orientations = await page.evaluate(async () => {
                const { ZPLParser } = await import('/src/services/ZPLParser.js');
                const parser = new ZPLParser();
                const first = (zpl: string) => parser.parse('^XA' + zpl + '^XZ')
                    .elements.find((e: any) => e.type === 'BARCODE')?.orientation;
                return {
                    // The printer resolves ^BC against the ^FW it has already seen.
                    inherited: first('^FWR^FO10,10^BC,50,Y,N,N^FD1^FS'),
                    // A ^FW after the ^BC governs later fields, never this one.
                    notRetroactive: first('^FWR^FO10,10^BC,50,Y,N,N^FWN^FD1^FS'),
                    // The field's own orientation always wins over the default.
                    explicit: first('^FWR^FO10,10^BCI,50,Y,N,N^FD1^FS'),
                    nextField: parser.parse('^XA^FWR^FO10,10^BC,50,Y^FWN^FD1^FS^FO10,99^BC,50,Y^FD2^FS^XZ')
                        .elements.filter((e: any) => e.type === 'BARCODE').map((e: any) => e.orientation),
                };
            });

            expect(orientations.inherited).toBe('R');
            expect(orientations.notRetroactive).toBe('R');
            expect(orientations.explicit).toBe('I');
            expect(orientations.nextField).toEqual(['R', 'N']);
        });
    });

    test('PDF417 emits ^BY module width before ^B7', async () => {
        await elementsPanel.addQRCodeElement();
        await elementsPanel.selectElementByIndex(0);
        await propertiesPanel.setSelectValue('prop-symbology', 'PDF417');
        await zplOutput.verifyZPLContains('^BY');
        await zplOutput.verifyZPLContains('^B7N');
    });

    test('PDF417 rows change the geometry — the cache keys on them', async ({ page }) => {
        // ^B7's r sizes the stack independently of the column count, so it has to
        // be part of the geometry cache key. Without it these three share whichever
        // rendered first and the Rows property silently does nothing on canvas.
        const rows = await page.evaluate(async () => {
            const { getBarcodeGeometry } = await import('/src/utils/barcodeGeometry.js');
            const base = {
                type: 'QRCODE', symbology: 'PDF417', content: 'HELLO WORLD 123456',
                moduleWidth: 2, rowHeight: 4, securityLevel: 0, columns: 2,
            };
            // Auto first, so a stale entry would pin every later request to it.
            return [0, 12, 0, 12].map((r) => getBarcodeGeometry({ ...base, rows: r } as any).rows);
        });

        expect(rows[1]).toBe(12);
        expect(rows[0]).toBeLessThan(12);
        // ...and the cache still returns the right answer for a repeat of each.
        expect(rows[2]).toBe(rows[0]);
        expect(rows[3]).toBe(12);
    });

    test('PDF417 with r set and c auto takes the narrowest symbol that fits r rows', async ({ page }) => {
        // Zebra's ~2:1 aspect auto-sizing only applies when r is auto as well. Pin r
        // and the firmware instead picks the fewest columns whose codewords still fit,
        // padding the stack out to exactly r rows. Every pair below is what Labelary
        // renders for this payload (widths in modules: 17·columns + 69).
        const geo = await page.evaluate(async () => {
            const { getBarcodeGeometry } = await import('/src/utils/barcodeGeometry.js');
            const base = {
                type: 'QRCODE', symbology: 'PDF417', content: 'HELLO WORLD 123456',
                moduleWidth: 2, rowHeight: 4, securityLevel: 0, columns: 0,
            };
            const at = (rows: number, securityLevel = 0) => {
                const g = getBarcodeGeometry({ ...base, securityLevel, rows } as any);
                return g.kind === 'matrix' ? [g.cols, g.rows] : g.kind;
            };
            return {
                sized: [3, 4, 5, 6, 8, 12, 20].map((r) => at(r)),
                // s=6 is 128 EC codewords — more than 30 columns × 3 rows can hold, so
                // the printer emits no symbol at all and the canvas draws a placeholder.
                overflow: at(3, 6),
            };
        });

        expect(geo.sized).toEqual([
            [154, 3], [137, 4], [120, 5], [120, 6], [103, 8], [103, 12], [86, 20],
        ]);
        expect(geo.overflow).toBe('error');
    });

    test('an unreadable ^BY ratio leaves the current one alone', async ({ page }) => {
        // ^BY parameters persist, and the doc has an out-of-range value ignored
        // rather than reset to the 3.0 power-up default.
        const ratios = await page.evaluate(async () => {
            const { ZPLParser } = await import('/src/services/ZPLParser.js');
            const parse = (zpl: string) => new ZPLParser()
                .parse(zpl, { dpmm: 8, labelHeight: 50 }).elements.map((el: any) => el.ratio);
            return {
                // The second ^BY sets only the width; the 2.0 ratio must survive.
                kept: parse('^XA^BY2,2^FO10,10^B3N,,50^FDA^FS^BY3,0^FO10,80^B3N,,50^FDB^FS^XZ'),
                // Power-up default when nothing ever set one.
                initial: parse('^XA^FO10,10^B3N,,50^FDA^FS^XZ'),
            };
        });

        expect(ratios.kept).toEqual([2, 2]);
        expect(ratios.initial).toEqual([3]);
    });

    // ============== AZTEC (^B0) ==============
    test('Aztec defaults emit ^B0N,{mag},N (d omitted) with raw ^FD (no EC prefix)', async () => {
        await elementsPanel.addQRCodeElement();
        await elementsPanel.selectElementByIndex(0);
        await propertiesPanel.setSelectValue('prop-symbology', 'AZTEC');
        // d=0 ("printer default") isn't a valid ^B0 size, so it is omitted.
        await zplOutput.verifyZPLContains('^B0N,5,N^FDAztec^FS');
    });

    test('Aztec symbol type maps to the ^B0 d parameter', async ({ page }) => {
        const cases = await page.evaluate(async () => {
            const { QRCodeElement } = await import('/src/elements/QRCodeElement.js');
            const d = (mode: string, ec = 0, layers = 0) => {
                const el: any = new QRCodeElement(0, 0, 'X', 2, 5, 'Q', false, 'AZTEC', 4, 200, 2, 4, 5, 0, mode, ec, layers);
                // d=0 (default) is omitted entirely; treat a missing d as '0'.
                return el.render().match(/\^B0N,5,N(?:,(\d+))?\^FD/)?.[1] ?? '0';
            };
            return {
                autoDefault: d('auto', 0),
                autoEc: d('auto', 50),
                compact: d('compact', 0, 2),
                full: d('full', 0, 10),
                rune: d('rune'),
            };
        });
        expect(cases.autoDefault).toBe('0');
        expect(cases.autoEc).toBe('50');
        expect(cases.compact).toBe('102');
        expect(cases.full).toBe('210');
        expect(cases.rune).toBe('300');
    });

    test('Aztec encodes to a matrix geometry (auto, compact, rune)', async ({ page }) => {
        const kinds = await page.evaluate(async () => {
            const { getBarcodeGeometry } = await import('/src/utils/barcodeGeometry.js');
            const kind = (mode: string, data: string) =>
                (getBarcodeGeometry({ type: 'QRCODE', symbology: 'AZTEC', content: data, magnification: 5, aztecSizeMode: mode, aztecErrorControl: 0, aztecLayers: 0 } as any) as any).kind;
            return {
                auto: kind('auto', 'Aztec'),
                compact: kind('compact', 'Hi'),
                rune: kind('rune', '42'),
                // Rune requires a 0–255 number; non-numeric / default data must
                // still render (coerced) rather than fall back to a placeholder.
                runeNonNumeric: kind('rune', 'Aztec'),
                runeEmpty: kind('rune', ''),
            };
        });
        expect(kinds.auto).toBe('matrix');
        expect(kinds.compact).toBe('matrix');
        expect(kinds.rune).toBe('matrix');
        expect(kinds.runeNonNumeric).toBe('matrix');
        expect(kinds.runeEmpty).toBe('matrix');
    });

    test('Aztec uses Zebra mode switching for mixed data', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { zplAztecHighLevelBits } = await import('/src/barcodes/aztecZplEncoder.js');
            const bits = zplAztecHighLevelBits('7. This is testing label 7')!;
            return { length: bits.length, bits };
        });

        expect(result.length).toBe(150);
        expect(result.bits).toBe(
            '111101001000000011111110101111011100010010101010100000010101010100000011010100110101001010101010011110100000001011010001000011001100110100001111101001',
        );
    });

    test('Aztec shifts two uppercase characters out of digit mode', async ({ page }) => {
        const bits = await page.evaluate(async () => {
            const { zplAztecHighLevelBits } = await import('/src/barcodes/aztecZplEncoder.js');
            return zplAztecHighLevelBits('3700.00GR\x1d');
        });

        expect(bits).toBe('11110010110010010001011010010001011110100011111001111101110110001');
    });

    test('Aztec field data ends at an unsupported command prefix', async ({ page }) => {
        const parsed = await page.evaluate(async () => {
            const { ZPLParser } = await import('/src/services/ZPLParser.js');
            const result = new ZPLParser().parse(
                '^XA^FO10,10^B0N,11,N^FD0123456789-abcdefgz/ABSDKFJJWIOWEUT=@#$%^&*(():WWW.COM^FS^XZ',
                { dpmm: 8, labelHeight: 50 },
            );
            return {
                content: result.elements[0]?.content,
                magnification: result.elements[0]?.magnification,
            };
        });

        expect(parsed.content).toBe('0123456789-abcdefgz/ABSDKFJJWIOWEUT=@#$%');
        expect(parsed.magnification).toBe(10);
    });

    test('Aztec rune data is coerced to a valid 0–255 byte (canvas + ZPL)', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const [{ normalizeAztecRune }, { QRCodeElement }] = await Promise.all([
                import('/src/utils/barcodeGeometry.js'),
                import('/src/elements/QRCodeElement.js'),
            ]);
            const rune = (data: string) =>
                new QRCodeElement(0, 0, data, 2, 5, 'Q', false, 'AZTEC', 4, 200, 2, 4, 5, 0, 'rune', 0, 0);
            return {
                norm: ['Aztec', '300', '42', '', '7x9'].map((d) => normalizeAztecRune(d)),
                zplNonNumeric: rune('Aztec').render(),
                zplInRange: rune('200').render(),
                // A placeholder token is left intact for the templating system.
                zplPlaceholder: rune('%tok%').render(),
            };
        });
        expect(r.norm).toEqual(['0', '255', '42', '0', '79']); // '7x9' -> digits '79'
        expect(r.zplNonNumeric).toContain('^B0N,5,N,300^FD0^FS');
        expect(r.zplInRange).toContain('^B0N,5,N,300^FD200^FS');
        expect(r.zplPlaceholder).toContain('^FD%tok%^FS');
    });

    test('Aztec exposes its symbol-type / error / layers controls', async () => {
        await elementsPanel.addQRCodeElement();
        await elementsPanel.selectElementByIndex(0);
        await propertiesPanel.setSelectValue('prop-symbology', 'AZTEC');
        await expect(propertiesPanel.panel.locator('#prop-aztec-size-mode')).toBeVisible();
        await expect(propertiesPanel.panel.locator('#prop-aztec-error-control')).toBeVisible();
        await expect(propertiesPanel.panel.locator('#prop-aztec-layers')).toBeVisible();
        // No QR-only error-correction select for Aztec.
        await expect(propertiesPanel.panel.locator('#prop-error-correction')).toHaveCount(0);
    });

    // ============== SYMBOLOGY SWITCH BEHAVIOUR (decision C) ==============
    test('switching symbology swaps the default data only when untouched', async () => {
        await elementsPanel.addBarcodeElement();
        await elementsPanel.selectElementByIndex(0);
        // Fresh element holds the CODE128 default; switching replaces it with the
        // EAN-13 default (12 digits).
        await propertiesPanel.setSelectValue('prop-symbology', 'EAN13');
        await propertiesPanel.verifyPropertyValue('prop-content', '123456789012');

        // Edit the data, then switch again — the typed value must survive.
        await propertiesPanel.setProperty('prop-content', '111111111111');
        await propertiesPanel.setSelectValue('prop-symbology', 'UPCA');
        await propertiesPanel.verifyPropertyValue('prop-content', '111111111111');
    });

    test('symbology-specific fields appear and disappear', async () => {
        await elementsPanel.addQRCodeElement();
        await elementsPanel.selectElementByIndex(0);

        // QR exposes error correction; Data Matrix exposes quality, not EC.
        await expect(propertiesPanel.panel.locator('#prop-error-correction')).toBeVisible();
        await propertiesPanel.setSelectValue('prop-symbology', 'DATAMATRIX');
        await expect(propertiesPanel.panel.locator('#prop-error-correction')).toHaveCount(0);
        await expect(propertiesPanel.panel.locator('#prop-quality')).toBeVisible();
        await propertiesPanel.setSelectValue('prop-symbology', 'PDF417');
        await expect(propertiesPanel.panel.locator('#prop-security-level')).toBeVisible();
    });

    test('MSI exposes the check-digit mode select + HRI-insertion toggle (not the generic check toggle)', async () => {
        await elementsPanel.addBarcodeElement();
        await elementsPanel.selectElementByIndex(0);
        await propertiesPanel.setSelectValue('prop-symbology', 'MSI');
        // MSI uses a 4-way mode select + an e2 toggle, not the boolean check-digit toggle.
        await expect(propertiesPanel.panel.locator('#prop-msi-check-mode')).toBeVisible();
        await expect(propertiesPanel.panel.locator('#prop-msi-check-intext')).toHaveCount(1);
        await expect(propertiesPanel.panel.locator('#prop-check-digit')).toHaveCount(0);
        // Selecting mode C (2× mod-10) flows into the emitted ^BM e param.
        await propertiesPanel.setSelectValue('prop-msi-check-mode', 'C');
        await zplOutput.verifyZPLContains('^BMN,C,');
    });

    test('Plessey exposes the ratio input + a print-check-digit toggle that drives the ^BP e param', async () => {
        await elementsPanel.addBarcodeElement();
        await elementsPanel.selectElementByIndex(0);
        await propertiesPanel.setSelectValue('prop-symbology', 'PLESSEY');
        // Plessey is ratio-bearing and uses the generic boolean check-digit toggle (not MSI's mode select).
        await expect(propertiesPanel.panel.locator('#prop-ratio')).toBeVisible();
        await expect(propertiesPanel.panel.locator('#prop-check-digit')).toHaveCount(1);
        await expect(propertiesPanel.panel.locator('#prop-msi-check-mode')).toHaveCount(0);
        // Off by default -> e=N; toggling it on flips the e param to Y.
        await zplOutput.verifyZPLContains('^BPN,N,');
        await propertiesPanel.panel.locator('#prop-check-digit').check({ force: true });
        await zplOutput.verifyZPLContains('^BPN,Y,');
    });

    // ============== PLACEHOLDER FALLBACK (encode failure) ==============
    test('invalid data does not crash the renderer', async ({ page }) => {
        const pageErrors: string[] = [];
        page.on('pageerror', (err) => pageErrors.push(err.message));

        await elementsPanel.addBarcodeElement();
        await elementsPanel.selectElementByIndex(0);
        await propertiesPanel.setSelectValue('prop-symbology', 'EAN13');
        // EAN-13 requires 12 digits — letters make bwip-js throw; the renderer
        // must fall back to a placeholder box rather than error out.
        await propertiesPanel.setProperty('prop-content', 'not-a-number');

        // The element remains and ZPL is still produced with the (invalid) data.
        expect(await elementsPanel.getElementCount()).toBe(1);
        await zplOutput.verifyZPLContains('^BEN');
        await zplOutput.verifyZPLContains('not-a-number');
        expect(pageErrors).toEqual([]);
    });

    // ============== FIXED-LENGTH FIELD-DATA NORMALIZATION (^BE / ^BU) ==============
    test('EAN-13 / EAN-8 / UPC-A field data is truncated or left-padded with zeros', async ({ page }) => {
        const cases = await page.evaluate(async () => {
            const { normalizeBarcodeData } = await import('/src/utils/barcodeGeometry.js');
            return {
                ean13Pad: normalizeBarcodeData('EAN13', '123'),
                ean13Complete: normalizeBarcodeData('EAN13', '5901234123457'),
                ean13WrongCheck: normalizeBarcodeData('EAN13', '5901234123450'),
                ean13Truncate: normalizeBarcodeData('EAN13', '1234567890123456'),
                ean13NonDigit: normalizeBarcodeData('EAN13', '12-45-78-01a'),
                ean8Pad: normalizeBarcodeData('EAN8', '12'),
                ean8Truncate: normalizeBarcodeData('EAN8', '123456789'),
                ean8Complete: normalizeBarcodeData('EAN8', '12345678'),
                upcaPad: normalizeBarcodeData('UPCA', '12'),
                upcaComplete: normalizeBarcodeData('UPCA', '123456789302'),
                upcaWrongCheck: normalizeBarcodeData('UPCA', '123456789307'),
                upcePad: normalizeBarcodeData('UPCE', '12'),
                upceSystem1: normalizeBarcodeData('UPCE', '1234567'),
                upceFromUpca: normalizeBarcodeData('UPCE', '1230000045'),
                passthrough: normalizeBarcodeData('CODE128', 'abc'),
            };
        });
        expect(cases.ean13Pad).toBe('000000000123');
        expect(cases.ean13Complete).toBe('590123412345');
        expect(cases.ean13WrongCheck).toBe('590123412345');
        expect(cases.ean13Truncate).toBe('167890123456');
        expect(cases.ean13NonDigit).toBe('120450780010');
        expect(cases.ean8Pad).toBe('0000012');     // 7-digit field, left-padded
        expect(cases.ean8Truncate).toBe('3456789'); // keeps the trailing 7
        expect(cases.ean8Complete).toBe('1234567'); // Labelary recomputes the supplied check digit
        expect(cases.upcaPad).toBe('00000000012');
        expect(cases.upcaComplete).toBe('12345678930');
        expect(cases.upcaWrongCheck).toBe('12345678930');
        expect(cases.upcePad).toBe('0000012'); // number system 0 + six data digits
        expect(cases.upceSystem1).toBe('1234567');
        expect(cases.upceFromUpca).toBe('0123453');
        expect(cases.passthrough).toBe('abc');
    });

    test('EAN-13 complete and overflowing fields match Labelary bars and check digits', async ({ page }) => {
        // Bar modules sampled from Labelary ^BY2^BEN,50,Y,N. A supplied check
        // digit must not shift the data, including the 13-digit field in ean13.zpl.
        const cases = [
            ['590123412345', '5901234123457', '10100010110100111011001100100110111101001110101010110011011011001000010101110010011101000100101'],
            ['5901234123457', '5901234123457', '10100010110100111011001100100110111101001110101010110011011011001000010101110010011101000100101'],
            ['5901234123450', '5901234123457', '10100010110100111011001100100110111101001110101010110011011011001000010101110010011101000100101'],
            ['12345678901234', '1456789012342', '10101000110110001000010101110110001001001011101010111001011001101101100100001010111001101100101'],
            ['123456789012345', '1567890123459', '10101100010101111001000101101110010111010011101010110011011011001000010101110010011101110100101'],
            ['1234567890123456', '1678901234566', '10101011110111011000100100010110100111011001101010110110010000101011100100111010100001010000101'],
            ['12', '0000000000123', '10100011010001101000110100011010001101000110101010111001011100101110010110011011011001000010101'],
        ];
        const actual = await page.evaluate(async (inputs) => {
            const { getBarcodeGeometry } = await import('/src/utils/barcodeGeometry.js');
            const { ZPLParser } = await import('/src/services/ZPLParser.js');
            return inputs.map(content => {
                const element = new ZPLParser().parse(`^XA^BY2^FO50,50^BEN,50,Y,N^FD${content}^FS^XZ`).elements[0];
                const g: any = getBarcodeGeometry(element);
                return [element.content, g.txt?.map((t: any[]) => t[0]).join(''),
                    g.sbs?.map((width: number, i: number) => (i % 2 ? '0' : '1').repeat(width)).join('')];
            });
        }, cases.map(([input]) => input));
        expect(actual).toEqual(cases);
    });

    test('UPC-E defaults six-digit input to number system 0 and encodes guard bars + HRI', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const { getBarcodeGeometry } = await import('/src/utils/barcodeGeometry.js');
            const g: any = getBarcodeGeometry({ type: 'BARCODE', symbology: 'UPCE', content: '123456', showText: true, width: 2 });
            return {
                kind: g.kind,
                hasGuardBars: Array.isArray(g.bhs) && g.bhs.some((v: number) => v > 1),
                fragments: Array.isArray(g.txt) ? g.txt.map((t: any[]) => t[0]).join('') : null,
            };
        });
        expect(r.kind).toBe('linear');
        expect(r.hasGuardBars).toBe(true);
        expect(r.fragments).toBe('01234565'); // number-system 0 + 123456 + check 5
    });

    test('UPC-E short and long inputs match Labelary bar patterns and check digits', async ({ page }) => {
        // Sampled from Labelary ^BY2^B9N,30,Y,N,Y, including every ^B9 field
        // in binarykits/tests/BarcodeUpcE.zpl. Long fields use the first ten
        // manufacturer/product digits; they do not carry a number-system prefix.
        const cases = [
            ['981231', '09812312', '101001011100010010011001001001101000010011001010101'],
            ['1981231', '19812319', '101000101100010010110011001001101000010011001010101'],
            ['9810000123', '09812312', '101001011100010010011001001001101000010011001010101'],
            ['19810000123', '01981245', '101011001100010110110111011001100110110100011010101'],
            ['7000002198', '07019807', '101001000100011010110011000101100010010001101010101'],
            ['19812319', '19812319', '101000101100010010110011001001101000010011001010101'],
            ['09812312', '09812312', '101001011100010010011001001001101000010011001010101'],
            ['12345678', '12345670', '101001001101111010100011011100100001010010001010101'],
            ['123456789', '01234558', '101011001100100110100001010001101100010111001010101'],
            ['1230000045', '01234531', '101011001100110110111101001110101100010111101010101'],
            ['1234000008', '01234844', '101011001100100110100001001110101101110100011010101'],
            ['1234500003', '01234558', '101011001100100110100001010001101100010111001010101'],
            ['1234500009', '01234596', '101011001100100110111101010001101110010010111010101'],
            ['12', '00000125', '101010011100011010001101010011101100110010011010101'],
        ];
        const actual = await page.evaluate(async (inputs) => {
            const { getBarcodeGeometry } = await import('/src/utils/barcodeGeometry.js');
            const { ZPLParser } = await import('/src/services/ZPLParser.js');
            return inputs.map(content => {
                const element = new ZPLParser().parse(`^XA^BY2^FO60,30^B9N,30,Y,N,Y^FD${content}^FS^XZ`).elements[0];
                const g: any = getBarcodeGeometry(element);
                return [element.content, g.txt?.map((t: any[]) => t[0]).join(''),
                    g.sbs?.map((width: number, i: number) => (i % 2 ? '0' : '1').repeat(width)).join('')];
            });
        }, cases.map(([input]) => input));
        expect(actual).toEqual(cases);
    });

    // ============== MICRO-PDF417 (^BF) ==============
    test('Micro-PDF417 maps the ^BF mode to a fixed rows×columns variant and round-trips', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const [{ QRCodeElement }, { ZPLParser }, geo] = await Promise.all([
                import('/src/elements/QRCodeElement.js'),
                import('/src/services/ZPLParser.js'),
                import('/src/utils/barcodeGeometry.js'),
            ]);
            // ctor: ...symbology, moduleSize, quality, moduleWidth, rowHeight, securityLevel,
            //       columns, aztecSizeMode, aztecErrorControl, aztecLayers, fieldHex, microPdfMode
            const make = (mode: number) =>
                new QRCodeElement(10, 10, '12345', 2, 5, 'Q', false, 'MICROPDF417', 4, 200, 2, 4, 5, 0, 'auto', 0, 0, false, mode);
            const cols = (mode: number) => {
                const g: any = geo.getBarcodeGeometry(make(mode));
                return g.kind === 'matrix' ? g.cols : -1;
            };
            const parser = new ZPLParser();
            const zpl = make(7).render();
            const parsed: any = parser.parse('^XA' + zpl + '^XZ').elements[0];
            return {
                versionMode0: geo.microPdf417Version(0),   // 1 col × 11 rows
                // Measured on Labelary: the 4-column modes run 6..44 rows, then 33 is 4 rows.
                versionMode23: geo.microPdf417Version(23), // 4 cols × 6 rows
                versionMode32: geo.microPdf417Version(32), // 4 cols × 44 rows
                versionMode33: geo.microPdf417Version(33), // 4 cols × 4 rows
                zplHasMode: zpl.includes('^BY2^BFN,4,7'),
                cols1: cols(0),   // 1 data column (narrowest)
                cols4: cols(33),  // 4 data columns (widest)
                // Data too long for the fixed mode prints nothing on Labelary, so no placeholder.
                overflow: geo.getBarcodeGeometry(new QRCodeElement(10, 10, 'iD1234567890ABCDEFGHIJKLMNOPQRSTUV', 2, 5, 'Q', false, 'MICROPDF417', 4, 200, 2, 5, 5, 0, 'auto', 0, 0, false, 1)).kind,
                sym: parsed?.symbology,
                mode: parsed?.microPdfMode,
                data: parsed?.content,
            };
        });
        expect(r.versionMode0).toBe('11x1');
        expect(r.versionMode23).toBe('6x4');
        expect(r.versionMode32).toBe('44x4');
        expect(r.versionMode33).toBe('4x4');
        expect(r.zplHasMode).toBe(true);
        expect(r.cols1).toBeGreaterThan(0);
        expect(r.cols4).toBeGreaterThan(r.cols1); // more data columns -> wider symbol
        expect(r.overflow).toBe('empty');
        expect(r.sym).toBe('MICROPDF417');
        expect(r.mode).toBe(7);
        expect(r.data).toBe('12345');
    });

    // ============== CODE 49 (^B4) ==============
    test('Code 49 emits ^B4o,h,f,m, keeps matrix geometry, and renders the API text fallback', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const [{ QRCodeElement }, { ZPLParser }, geo, { QRCodeRenderer }] = await Promise.all([
                import('/src/elements/QRCodeElement.js'),
                import('/src/services/ZPLParser.js'),
                import('/src/utils/barcodeGeometry.js'),
                import('/src/rendering/QRCodeRenderer.js'),
            ]);
            // ctor: ...symbology, moduleSize, quality, moduleWidth, rowHeight, securityLevel,
            //       columns, aztecSizeMode, aztecErrorControl, aztecLayers, fieldHex, microPdfMode, code49Mode
            const make = (mode: string, data = 'CODE 49') =>
                new QRCodeElement(10, 10, data, 2, 5, 'Q', false, 'CODE49', 4, 200, 3, 6, 5, 0, 'auto', 0, 0, false, 0, mode);
            const parser = new ZPLParser();
            const zpl = make('2').render();
            const parsed: any = parser.parse('^XA' + zpl + '^XZ').elements[0];
            const def: any = make('A');
            const g: any = geo.getBarcodeGeometry(make('A'));
            const gBad: any = geo.getBarcodeGeometry(make('A', ''));
            const canvas = document.createElement('canvas');
            canvas.width = 300;
            canvas.height = 200;
            const ctx = canvas.getContext('2d')!;
            const previewElement: any = make('A');
            previewElement.orientation = 'R';
            previewElement.rowHeight = 20;
            new QRCodeRenderer().render(ctx, canvas, previewElement, {
                dpmm: 8,
                fontId: 'A',
                defaultFontHeight: 9,
                defaultFontWidth: 0,
                previewData: {},
            }, { scale: 1, homeX: 0, homeY: 0, labelTop: 0 });
            const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
            let inkPixels = 0;
            let maxInkY = -1;
            for (let i = 3; i < pixels.length; i += 4) {
                if (pixels[i] === 0) continue;
                inkPixels++;
                maxInkY = Math.max(maxInkY, Math.floor((i / 4) / canvas.width));
            }
            return {
                // ^BY module width then ^B4 with o=N, h=rowHeight, f=N, m=2
                emits: zpl.includes('^BY3^B4N,6,N,2'),
                defEmits: def.render().includes('^BY3^B4N,6,N,A'), // default starting mode A
                kind: g.kind,
                cols: g.cols,
                rows: g.rows,
                badKind: gBad.kind, // empty data fails to encode
                type: parsed?.type,
                sym: parsed?.symbology,
                mode: parsed?.code49Mode,
                mw: parsed?.moduleWidth,
                rh: parsed?.rowHeight,
                data: parsed?.content,
                inkPixels,
                maxInkY,
            };
        });
        expect(r.emits).toBe(true);
        expect(r.defEmits).toBe(true);
        expect(r.kind).toBe('matrix'); // Code 49 is stacked: bwip emits a module matrix
        expect(r.cols).toBeGreaterThan(0);
        expect(r.rows).toBeGreaterThan(1); // multiple stacked rows
        expect(r.badKind).toBe('error');
        expect(r.type).toBe('QRCODE');
        expect(r.sym).toBe('CODE49');
        expect(r.mode).toBe('2');
        expect(r.mw).toBe(3);
        expect(r.rh).toBe(6);
        expect(r.data).toBe('CODE 49');
        expect(r.inkPixels).toBeGreaterThan(0);
        expect(r.maxInkY).toBeLessThan(30); // API ignores ^B4 sizing/orientation and prints the raw field data
    });

    // ============== TLC39 (^BT) ==============
    // Labelary renders ^BT as plain text (no bars), so the on-canvas bwip composite — a
    // MicroPDF417 of the serial/data stacked ON TOP of a Code 39 of the ECI (per the
    // ATIS/TCIF spec), with the MicroPDF417 fixed at 4 data columns — is the design
    // reference here, like ^B4 Code 49. It is therefore excluded from the visual-parity specs.
    test('TLC39 emits ^BTN,w,r,h,w,h and encodes a Code 39 + MicroPDF417 composite', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const [{ QRCodeElement }, { ZPLParser }, geo] = await Promise.all([
                import('/src/elements/QRCodeElement.js'),
                import('/src/services/ZPLParser.js'),
                import('/src/utils/barcodeGeometry.js'),
            ]);
            const make = (data: string) => {
                const e = new QRCodeElement(10, 10, data, 2, 5, 'Q', false, 'TLC39');
                e.moduleWidth = 2; e.rowHeight = 40; return e;
            };
            const parser = new ZPLParser();
            const zpl = make('123456,17234,1A').render();
            const parsed: any = parser.parse('^XA' + zpl + '^XZ').elements[0];
            const customParsed: any = parser.parse('^XA^FO10,10^BTN,3,2,55,4,6^FD123456,17234,1A^FS^XZ').elements[0];
            const custom = new QRCodeElement({
                x: 10, y: 10, content: '123456,17234,1A', symbology: 'TLC39',
                tlc39Code39Width: 3, tlc39Ratio: 2, tlc39Code39Height: 55,
                tlc39MicroPdfWidth: 4, tlc39MicroPdfRowHeight: 6,
            });
            const both: any = geo.getBarcodeGeometry(make('123456,17234,1A'));
            const eciOnly: any = geo.getBarcodeGeometry(make('123456')); // no comma -> Code 39 only
            return {
                emits: zpl.includes('^BTN,2,3,40,2,2'),
                customEmits: custom.render().includes('^BTN,3,2,55,4,6'),
                customParsed: {
                    w1: customParsed?.tlc39Code39Width,
                    r1: customParsed?.tlc39Ratio,
                    h1: customParsed?.tlc39Code39Height,
                    w2: customParsed?.tlc39MicroPdfWidth,
                    h2: customParsed?.tlc39MicroPdfRowHeight,
                },
                kind: both.kind,
                code39Kind: both.code39.kind,
                hasMicropdf: both.micropdf != null,
                micropdfCols: both.micropdf?.cols, // 4-column MicroPDF417 module width per TLC39 spec
                eciOnlyMicropdf: eciOnly.micropdf, // null when there is no serial/data part
                type: parsed?.type,
                sym: parsed?.symbology,
                mw: parsed?.moduleWidth,
                h: parsed?.rowHeight,
                data: parsed?.content,
            };
        });
        expect(r.emits).toBe(true);
        expect(r.customEmits).toBe(true);
        expect(r.customParsed).toEqual({ w1: 3, r1: 2, h1: 55, w2: 4, h2: 6 });
        expect(r.kind).toBe('tlc39');
        expect(r.code39Kind).toBe('linear');
        expect(r.hasMicropdf).toBe(true);
        // TLC39 pins the linked MicroPDF417 to 4 columns: bwip reports a 99-module-wide
        // symbol (a single-column auto-fit would be 38), which regression-guards the pin.
        expect(r.micropdfCols).toBe(99);
        expect(r.eciOnlyMicropdf).toBeNull();
        expect(r.type).toBe('QRCODE');
        expect(r.sym).toBe('TLC39');
        expect(r.mw).toBe(2);
        expect(r.h).toBe(40);
        expect(r.data).toBe('123456,17234,1A');
    });

    // ============== GS1 DATABAR (^BR) ==============
    test('GS1 DataBar emits ^BRN,t,m,2,h, encodes linear/stacked per variant, and round-trips', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const [{ QRCodeElement }, { ZPLParser }, geo] = await Promise.all([
                import('/src/elements/QRCodeElement.js'),
                import('/src/services/ZPLParser.js'),
                import('/src/utils/barcodeGeometry.js'),
            ]);
            // ctor: ...symbology, ..., microPdfMode, code49Mode, codablockMode, maxicodeMode, databarType
            const make = (type: string, data: string) =>
                new QRCodeElement(10, 10, data, 2, 5, 'Q', false, 'GS1DATABAR', 4, 200, 2, 40, 5, 0, 'auto', 0, 0, false, 0, 'A', 'F', '4', type);
            const parser = new ZPLParser();
            const omni = make('omni', '0001234567890');
            const omniZpl = omni.render();
            const omniParsed: any = parser.parse('^XA' + omniZpl + '^XZ').elements[0];
            const omniGeom: any = geo.getBarcodeGeometry(omni);
            const stackedGeom: any = geo.getBarcodeGeometry(make('stackedomni', '0001234567890'));
            const stacked2Geom: any = geo.getBarcodeGeometry(make('stacked', '0001234567890'));
            const expandedGeom: any = geo.getBarcodeGeometry(make('expanded', '(01)00012345678905(3103)001234'));
            // Linear variants render at the GS1 nominal height (X-multiple of the
            // magnification), NOT the ^BR height param, matching Labelary. Height is
            // therefore independent of rowHeight.
            const height = (type: string, data: string, mag = 5, rowHeight = 40) => Math.round(
                new QRCodeElement(10, 10, data, 2, mag, 'Q', false, 'GS1DATABAR', 4, 200, 2, rowHeight, 5, 0, 'auto', 0, 0, false, 0, 'A', 'F', '4', type).getBounds().height
            );
            return {
                omniEmits: omniZpl.includes('^BRN,1,5,2,40'),
                stackedEmits: make('stacked', '0001234567890').render().includes('^BRN,3,'),
                omniKind: omniGeom.kind,
                omniNoBhs: omniGeom.bhs == null, // full-height bars (Labelary ^BR h)
                stackedKind: stackedGeom.kind,
                // Stacked variants have non-uniform row heights (bwip collapses them);
                // the geometry expands to true module resolution so the canvas matches
                // Labelary. stacked = 5+2+7 = 14X tall, stackedomni = 33+2+2+2+33 = 72X.
                stacked2Rows: stacked2Geom.rows,
                stackedomniRows: stackedGeom.rows,
                stacked2H: height('stacked', '0001234567890'),        // 14 * 5
                stackedomniH: height('stackedomni', '0001234567890'), // 72 * 5
                expandedKind: expandedGeom.kind,
                // Unbracketed Expanded data is the element string itself (measured on Labelary).
                unbracketedSame: JSON.stringify(geo.getBarcodeGeometry(make('expanded', '01000123456789053103001234')))
                    === JSON.stringify(geo.getBarcodeGeometry(make('expanded', '(01)00012345678905(3103)001234'))),
                type: omniParsed?.type,
                sym: omniParsed?.symbology,
                dbType: omniParsed?.databarType,
                mag: omniParsed?.magnification,
                h: omniParsed?.rowHeight,
                omniH: height('omni', '0001234567890'),           // 33 * 5
                omniHBigMag: height('omni', '0001234567890', 10),  // 33 * 10
                omniHTallParam: height('omni', '0001234567890', 5, 500), // rowHeight ignored -> 33 * 5
                truncH: height('truncated', '0001234567890'),      // 13 * 5
                limitH: height('limited', '0001234567890'),        // 10 * 5
                expandH: height('expanded', '(01)00012345678905'), // 34 * 5
            };
        });
        expect(r.omniEmits).toBe(true);
        expect(r.stackedEmits).toBe(true);
        expect(r.omniKind).toBe('linear');
        expect(r.omniNoBhs).toBe(true);
        expect(r.stackedKind).toBe('matrix'); // stacked variants encode as a module matrix
        expect(r.stacked2Rows).toBe(14);      // 5 (top) + 2 (sep) + 7 (bottom)
        expect(r.stackedomniRows).toBe(72);   // 33 + 2 + 2 + 2 + 33
        expect(r.stacked2H).toBe(70);         // 14 * 5
        expect(r.stackedomniH).toBe(360);     // 72 * 5
        expect(r.expandedKind).toBe('linear');
        expect(r.unbracketedSame).toBe(true);
        expect(r.type).toBe('QRCODE');
        expect(r.sym).toBe('GS1DATABAR');
        expect(r.dbType).toBe('omni');
        expect(r.mag).toBe(5);
        expect(r.h).toBe(40);
        // Nominal GS1 heights (X-multiple * magnification), independent of ^BR height.
        expect(r.omniH).toBe(165);        // 33 * 5
        expect(r.omniHBigMag).toBe(330);  // 33 * 10
        expect(r.omniHTallParam).toBe(165); // rowHeight=500 ignored
        expect(r.truncH).toBe(65);        // 13 * 5
        expect(r.limitH).toBe(50);        // 10 * 5
        expect(r.expandH).toBe(170);      // 34 * 5
    });

    // ============== MAXICODE (^BD) ==============
    test('MaxiCode emits ^BDm,1,1, encodes the hex grid, and round-trips mode', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const [{ QRCodeElement }, { ZPLParser }, geo, { maxicodeScmText }] = await Promise.all([
                import('/src/elements/QRCodeElement.js'),
                import('/src/services/ZPLParser.js'),
                import('/src/utils/barcodeGeometry.js'),
                import('/src/barcodes/maxicodeGeometry.js'),
            ]);
            // ctor: ...symbology, ..., fieldHex, microPdfMode, code49Mode, codablockMode, maxicodeMode
            const make = (mode: string, data = 'This is a test') =>
                new QRCodeElement(10, 10, data, 2, 6, 'Q', false, 'MAXICODE', 4, 200, 2, 4, 5, 0, 'auto', 0, 0, false, 0, 'A', 'F', mode);
            const parser = new ZPLParser();
            const zpl = make('5').render();
            const parsed: any = parser.parse('^XA' + zpl + '^XZ').elements[0];
            const def: any = make('4');
            const g: any = geo.getBarcodeGeometry(make('4'));
            // Postal modes 2/3 carry a Structured Carrier Message; arbitrary data must
            // still encode to a symbol on canvas (synthesised SCM), not a placeholder.
            const postal2: any = geo.getBarcodeGeometry(make('2'));
            const postal3: any = geo.getBarcodeGeometry(make('3'));
            // Modes 2/3 read the ^FD as fixed-width SCM fields: 3-digit service class +
            // 3-digit country + 9-digit (mode 2) / 6-char (mode 3) postcode + message,
            // re-joined with GS for bwip (matches the Labelary primary encoding).
            const GS = '\x1d';
            const scm2 = maxicodeScmText('001840152382802Test message', 2);
            const scm3 = maxicodeScmText('001840ABC123Test message', 3);
            const scmShort = maxicodeScmText('', 2); // too short for a secondary
            // ^BD has no size parameter: the symbol is a fixed 25 mm square that
            // scales only with density, never with magnification (matches Labelary).
            const boundsAt = (mag: number, dpmm: number) =>
                new QRCodeElement(10, 10, 'This is a test', 2, mag, 'Q', false, 'MAXICODE', 4, 200, 2, 4, 5, 0, 'auto', 0, 0, false, 0, 'A', 'F', '4').getBounds(dpmm);
            const wAt = (mag: number, dpmm: number) => Math.round(boundsAt(mag, dpmm).width);
            return {
                emits: zpl.includes('^BD5,1,1'),
                defEmits: def.render().includes('^BD4,1,1'), // default mode 4 (standard)
                kind: g.kind,
                cols: g.cols,
                rows: g.rows,
                moduleCount: g.modules?.length,
                type: parsed?.type,
                sym: parsed?.symbology,
                mode: parsed?.maxicodeMode,
                data: parsed?.content,
                w8: wAt(5, 8),
                h8: Math.round(boundsAt(5, 8).height),
                w8BigMag: wAt(20, 8), // magnification ignored -> same width as w8
                w12: wAt(5, 12),
                w24: wAt(5, 24),
                postal2Kind: postal2.kind,
                postal2Modules: postal2.modules?.length || 0,
                postal3Kind: postal3.kind,
                postal3Modules: postal3.modules?.length || 0,
                scm2Ok: scm2 === `152382802${GS}840${GS}001${GS}Test message`,
                scm3Ok: scm3 === `ABC123${GS}840${GS}001${GS}Test message`,
                scmShortOk: scmShort === `0${GS}000${GS}000${GS} `, // padded fields + space secondary
            };
        });
        expect(r.emits).toBe(true);
        expect(r.defEmits).toBe(true);
        expect(r.kind).toBe('maxicode');
        expect(r.cols).toBe(30);
        expect(r.rows).toBe(33);
        expect(r.moduleCount).toBeGreaterThan(0);
        expect(r.type).toBe('QRCODE');
        expect(r.sym).toBe('MAXICODE');
        expect(r.mode).toBe('5');
        expect(r.data).toBe('This is a test');
        // Fixed 25 mm width (200 dots @ 8 dpmm), density-scaled, magnification-independent.
        // Column pitch spans the width over 30 modules so the hex grid fills the symbol
        // box and matches the Labelary API ink (200×193 @ 8 dpmm); ÷30.5 undersized it.
        expect(r.w8).toBe(200);
        expect(r.h8).toBe(192);
        expect(r.w8BigMag).toBe(200);
        expect(r.w12).toBe(300);
        expect(r.w24).toBe(600);
        // Postal modes render a symbol from arbitrary data, not a placeholder.
        expect(r.postal2Kind).toBe('maxicode');
        expect(r.postal2Modules).toBeGreaterThan(0);
        expect(r.postal3Kind).toBe('maxicode');
        expect(r.postal3Modules).toBeGreaterThan(0);
        // Fixed-width SCM field parsing (mode 2 = 9-digit postcode, mode 3 = 6-char).
        expect(r.scm2Ok).toBe(true);
        expect(r.scm3Ok).toBe(true);
        expect(r.scmShortOk).toBe(true);
    });

    // ============== CODABLOCK (^BB) ==============
    test('Codablock emits ^BBN,h,N,,,m, encodes a stacked matrix, and round-trips mode', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const [{ QRCodeElement }, { ZPLParser }, geo] = await Promise.all([
                import('/src/elements/QRCodeElement.js'),
                import('/src/services/ZPLParser.js'),
                import('/src/utils/barcodeGeometry.js'),
            ]);
            // ctor: ...symbology, moduleSize, quality, moduleWidth, rowHeight, securityLevel,
            //       columns, aztecSizeMode, aztecErrorControl, aztecLayers, fieldHex, microPdfMode, code49Mode, codablockMode
            const make = (mode: string, data = 'Codablock') =>
                new QRCodeElement(10, 10, data, 2, 5, 'Q', false, 'CODABLOCK', 4, 200, 3, 8, 5, 0, 'auto', 0, 0, false, 0, 'A', mode);
            const parser = new ZPLParser();
            const zpl = make('E').render();
            const parsed: any = parser.parse('^XA' + zpl + '^XZ').elements[0];
            const def: any = make('F');
            const g: any = geo.getBarcodeGeometry(make('F'));
            // The canvas frame sizes each module via matrixModuleDots; for Codablock it
            // must come from moduleWidth/rowHeight (mw=3, rh=8 here), not magnification —
            // otherwise Module Width / Row Height edits don't change the drawn symbol.
            const pitch: any = geo.matrixModuleDots(make('F'));
            return {
                // ^BY module width then ^BB with o=N, h=rowHeight, s=N, c/r blank, m=E
                emits: zpl.includes('^BY3^BBN,8,N,,,E'),
                defEmits: def.render().includes('^BY3^BBN,8,N,,,F'), // default mode F
                kind: g.kind,
                cols: g.cols,
                rows: g.rows,
                pitchMx: pitch.mx,
                pitchMy: pitch.my,
                type: parsed?.type,
                sym: parsed?.symbology,
                mode: parsed?.codablockMode,
                mw: parsed?.moduleWidth,
                rh: parsed?.rowHeight,
                data: parsed?.content,
            };
        });
        expect(r.emits).toBe(true);
        expect(r.defEmits).toBe(true);
        expect(r.kind).toBe('matrix'); // Codablock is stacked: bwip emits a module matrix
        expect(r.cols).toBeGreaterThan(0);
        expect(r.rows).toBeGreaterThan(1); // multiple stacked rows
        expect(r.pitchMx).toBe(3); // module pitch from moduleWidth, not magnification
        expect(r.pitchMy).toBe(8); // row pitch from rowHeight
        expect(r.type).toBe('QRCODE');
        expect(r.sym).toBe('CODABLOCK');
        expect(r.mode).toBe('E');
        expect(r.mw).toBe(3);
        expect(r.rh).toBe(8);
        expect(r.data).toBe('Codablock');
    });

    // Guards the local bwip-js patch (see src/vendor/PATCHES.md): bwipp_micropdf417's
    // numeric-compaction threshold is lowered so an all-digit ^FD uses numeric
    // compaction like Zebra/Labelary. Stock bwip uses text compaction for short
    // all-digit data, which both mis-encodes the bars AND overflows the 1-column
    // variant for 7 digits (encode error -> kind !== 'matrix'). If a future re-vendor
    // drops the patch, this test fails.
    test('Micro-PDF417 uses numeric compaction for all-digit data (vendor patch guard)', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const geo = await import('/src/utils/barcodeGeometry.js');
            const { QRCodeElement } = await import('/src/elements/QRCodeElement.js');
            const { default: bwip } = await import('/src/vendor/bwip-js.mjs');
            // mode 0 = 1 data column × 11 rows (the narrowest, lowest-capacity variant).
            const make = (data: string) =>
                new QRCodeElement(10, 10, data, 2, 5, 'Q', false, 'MICROPDF417', 4, 200, 2, 4, 5, 0, 'auto', 0, 0, false, 0);
            const kind = (data: string) => (geo.getBarcodeGeometry(make(data)) as any).kind;
            const vendor = bwip.raw({ bcid: 'micropdf417', text: '1234567', version: '11x1' })[0];
            return { sevenDigits: kind('1234567'), alpha: kind('ABCDE'), vendorPixels: vendor.pixs.length };
        });
        // Numeric compaction packs 7 digits into the 1-column variant; text would overflow.
        expect(r.sevenDigits).toBe('matrix');
        expect(r.alpha).toBe('matrix');
        expect(r.vendorPixels).toBeGreaterThan(0);
    });

    // ============== PARSER ROUND-TRIP ==============
    test('all symbologies round-trip through ZPLParser', async ({ page }) => {
        const results = await page.evaluate(async () => {
            const [{ BarcodeElement }, { QRCodeElement }, { ZPLParser }] = await Promise.all([
                import('/src/elements/BarcodeElement.js'),
                import('/src/elements/QRCodeElement.js'),
                import('/src/services/ZPLParser.js'),
            ]);
            const parser = new ZPLParser();
            const make1D = (data: string, sym: string, checkDigit = false) =>
                new BarcodeElement(10, 10, data, 50, 2, 3, true, false, sym, checkDigit);
            const make2D = (data: string, sym: string) =>
                new QRCodeElement(10, 10, data, 2, 5, 'Q', false, sym);

            const samples = [
                make1D('1234567890', 'CODE128'),
                make1D('CODE39', 'CODE39', true),
                make1D('CODE93', 'CODE93'),
                make1D('123456', 'CODE11'),
                make1D('1234567890', 'CODABAR'),
                make1D('1234567890', 'INDUSTRIAL2OF5'),
                make1D('1234567890', 'STANDARD2OF5'),
                make1D('LOGMARS', 'LOGMARS'),
                make1D('1234567', 'MSI'),
                make1D('12345', 'PLESSEY'),
                make1D('12345678901', 'PLANET'),
                make1D('12345', 'POSTNET'),
                make1D('123456789012', 'EAN13'),
                make1D('1234567', 'EAN8'),
                make1D('12345678901', 'UPCA'),
                make1D('123456', 'UPCE'),
                make1D('12345', 'UPCEANEXT'),
                make2D('https://example.com', 'QR'),
                make2D('Data Matrix', 'DATAMATRIX'),
                make2D('PDF417', 'PDF417'),
                make2D('12345', 'MICROPDF417'),
                make2D('Aztec', 'AZTEC'),
                make2D('CODE 49', 'CODE49'),
            ];

            return samples.map((el: any) => {
                const parsed = parser.parse('^XA' + el.render() + '^XZ').elements[0];
                return {
                    expected: el.symbology,
                    gotSymbology: parsed?.symbology,
                    dataOk: parsed?.content === el.content,
                };
            });
        });

        for (const r of results) {
            expect(r.gotSymbology, `symbology ${r.expected}`).toBe(r.expected);
            expect(r.dataOk, `data for ${r.expected}`).toBe(true);
        }
    });

    test('Aztec size fields round-trip through ZPLParser', async ({ page }) => {
        const results = await page.evaluate(async () => {
            const [{ QRCodeElement }, { ZPLParser }] = await Promise.all([
                import('/src/elements/QRCodeElement.js'),
                import('/src/services/ZPLParser.js'),
            ]);
            const parser = new ZPLParser();
            const make = (mode: string, ec: number, layers: number) =>
                new QRCodeElement(10, 10, 'Aztec', 2, 5, 'Q', false, 'AZTEC', 4, 200, 2, 4, 5, 0, mode, ec, layers);
            const samples = [
                make('auto', 0, 0),
                make('auto', 50, 0),
                make('compact', 0, 2),
                make('full', 0, 10),
                make('rune', 0, 0),
            ];
            return samples.map((el: any) => {
                const parsed: any = parser.parse('^XA' + el.render() + '^XZ').elements[0];
                return {
                    mode: el.aztecSizeMode,
                    modeOk: parsed?.aztecSizeMode === el.aztecSizeMode,
                    ecOk: parsed?.aztecErrorControl === el.aztecErrorControl,
                    layersOk: parsed?.aztecLayers === el.aztecLayers,
                };
            });
        });
        for (const r of results) {
            expect(r.modeOk, `mode ${r.mode}`).toBe(true);
            expect(r.ecOk, `errorControl ${r.mode}`).toBe(true);
            expect(r.layersOk, `layers ${r.mode}`).toBe(true);
        }
    });

    // Template export → import (JSON serialize/deserialize), the path used by the
    // download/upload buttons and by saved app state.
    test('Aztec fields survive template serialize → deserialize', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const [{ QRCodeElement }, { SerializationService }] = await Promise.all([
                import('/src/elements/QRCodeElement.js'),
                import('/src/services/SerializationService.js'),
            ]);
            const svc = new SerializationService();
            const el = new QRCodeElement(10, 10, '%tok%', 2, 5, 'Q', false, 'AZTEC', 4, 200, 2, 4, 5, 0, 'compact', 33, 3);
            // Round-trip through the same JSON the export writes.
            const data = JSON.parse(JSON.stringify(svc.serializeElement(el)));
            const restored: any = svc.createElementFromData(data, { keepId: false });
            return {
                type: restored?.type,
                symbology: restored?.symbology,
                mode: restored?.aztecSizeMode,
                ec: restored?.aztecErrorControl,
                layers: restored?.aztecLayers,
                content: restored?.content,
            };
        });
        expect(r.type).toBe('QRCODE');
        expect(r.symbology).toBe('AZTEC');
        expect(r.mode).toBe('compact');
        expect(r.ec).toBe(33);
        expect(r.layers).toBe(3);
        expect(r.content).toBe('%tok%');
    });

    // ZPL paste/import path: parser output → createElementFromData (as app.js
    // importTemplate does), confirming Aztec fields survive into a real element.
    test('Aztec survives ZPL import (parse → createElementFromData)', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const [{ QRCodeElement }, { ZPLParser }, { SerializationService }] = await Promise.all([
                import('/src/elements/QRCodeElement.js'),
                import('/src/services/ZPLParser.js'),
                import('/src/services/SerializationService.js'),
            ]);
            const src = new QRCodeElement(20, 30, 'Aztec', 2, 7, 'Q', false, 'AZTEC', 4, 200, 2, 4, 5, 0, 'full', 0, 5);
            const parsed = new ZPLParser().parse('^XA' + src.render() + '^XZ').elements[0];
            const el: any = new SerializationService().createElementFromData(parsed, { keepId: false });
            return {
                symbology: el?.symbology,
                x: el?.x, y: el?.y,
                magnification: el?.magnification,
                mode: el?.aztecSizeMode,
                layers: el?.aztecLayers,
                // Re-render must reproduce the same ^B0 command.
                zpl: el?.render?.(),
            };
        });
        expect(r.symbology).toBe('AZTEC');
        expect(r.x).toBe(20);
        expect(r.y).toBe(30);
        expect(r.magnification).toBe(7);
        expect(r.mode).toBe('full');
        expect(r.layers).toBe(5);
        expect(r.zpl).toContain('^B0N,7,N,205');
    });

    // Density (DPI) rescale: Aztec sizes via magnification, scaled by the QRCODE
    // branch of applyRescale (clamped to the shared 2D magnification bound).
    test('Aztec magnification scales on density change', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const { applyRescale } = await import('/src/services/DensityRescaleService.js');
            const el: any = { type: 'QRCODE', symbology: 'AZTEC', x: 10, y: 20, magnification: 4 };
            applyRescale({ elements: [el], labelSettings: {}, oldDpmm: 8, newDpmm: 12 }); // s = 1.5
            const elClamp: any = { type: 'QRCODE', symbology: 'AZTEC', x: 0, y: 0, magnification: 8 };
            applyRescale({ elements: [elClamp], labelSettings: {}, oldDpmm: 8, newDpmm: 16 }); // s = 2 → 16 clamps to 10
            return { x: el.x, y: el.y, mag: el.magnification, clampedMag: elClamp.magnification };
        });
        expect(r.x).toBe(15);            // 10 * 1.5
        expect(r.y).toBe(30);            // 20 * 1.5
        expect(r.mag).toBe(6);           // round(4 * 1.5)
        expect(r.clampedMag).toBe(10);   // round(8 * 2)=16 clamped to max 10
    });
});
