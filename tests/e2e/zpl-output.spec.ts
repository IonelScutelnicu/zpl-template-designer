import { test, expect } from '../fixtures';
import { ElementsPanel, ZPLOutput, buildSquarePngBuffer, openTab } from '../page-objects';

// A real-world 200×28 dot logo (25 bytes/row, 700 bytes) using Zebra's ACS
// run-length compression: G-Y/g-z repeat counts and ',' row-fill terminators.
const ACS_LOGO_PAYLOAD =
    'FFI0FF001E0078C01E3007F001E3I0E003FF007800F001C77FC00FF001E0078C01E3007F801E3I0F003FF007801F801E673C0071001C0070801E30079800F3001F003790078039801E271C0071001C0070801E30078800F3001F002790078039C01E271C007I01C0070801E20078I0F3001F002780078039C01F273C007I01C0070800E20078I0FB001FI0780078079E01F27F8007I01C0070800E20078I0FB0017I0780078071E01F27EI07I01C0070800E20079I0BB0017800780078071E017A7EI07E001C0070800E2007BI0BF0013800780078070E013A7FI07E001C0070800E6007FI0BF0017800780078070E013E7780072001C0070800F60079I09F003F800780078070E013E738007I01C0070800F40078I09F00338007800780F0E013E738007I01C0070800F40078I09F0023C007800780F0E011E738007I01C0070800740078I08F0023C00780078070E011E738007I01C0070800740078I08F0021C00780078070E011E73C007I01C00708007C0078I08F0021C00780078070E010E73C007I01C00708007C0078I0870021C00780078071E010E71C007I01C00708007C0078I0870061C00780078071E010E71C007I01C00708007C0078I0870061E00780078071C010671C007I01C0070800780078800830041E00780078039C010671E0071001C0070800780078800830040E00780078039C010671E0071001C0078800380079800830040E007800780198010279E007F001C003FI038007F801810040F0078007801B80182F8E00FF001C001FI038007F8018I0E1F0078007800F0018,00FL01C,007L038,0038K03,001CK06,';

test.describe('ZPL Output - Generation and Validation', () => {
    let elementsPanel: ElementsPanel;
    let zplOutput: ZPLOutput;

    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        elementsPanel = new ElementsPanel(page);
        zplOutput = new ZPLOutput(page);
    });

    // ============== ZPL FORMAT VALIDATION ==============
    test.describe('ZPL Format', () => {
        test.beforeEach(async () => {
            // Ensure at least one element exists so ZPL is generated
            await elementsPanel.addTextElement();
        });

        test('should generate ZPL starting with ^XA', async () => {
            await zplOutput.verifyValidZPLStart();
        });

        test('should generate ZPL ending with ^XZ', async () => {
            await zplOutput.verifyValidZPLEnd();
        });

        test('should include print width ^PW command in output', async () => {
            await zplOutput.verifyZPLContains('^PW');
        });

        test('should include print rate ^PR command in output', async () => {
            await zplOutput.verifyZPLContains('^PR');
        });

        test('should include print orientation ^PO command in output', async () => {
            await zplOutput.verifyZPLContains('^PO');
        });

        test('should include print mirror ^PM command in output', async () => {
            await zplOutput.verifyZPLContains('^PM');
        });

        test('should include default media darkness ~SD command in output', async () => {
            await zplOutput.verifyZPLContains('~SD15');
        });

        test('should include label home ^LH command in output', async () => {
            await zplOutput.verifyZPLContains('^LH');
        });

        test('should include character encoding ^CI28 in output', async () => {
            await zplOutput.verifyZPLContains('^CI28');
        });
    });

    // ============== ELEMENT ZPL GENERATION ==============
    test.describe('Element ZPL Commands', () => {
        test('should generate ^FO and ^FD commands for Text element', async () => {
            await elementsPanel.addTextElement();
            await zplOutput.verifyZPLContains('^FO');
            await zplOutput.verifyZPLContains('^FD');
            await zplOutput.verifyZPLContains('^FS');
        });

        test('should generate ^TB command for TextBlock element', async () => {
            await elementsPanel.addTextBlockElement();
            await zplOutput.verifyZPLContains('^TB');
        });

        test('should generate ^FB command for FieldBlock element', async () => {
            await elementsPanel.addFieldBlockElement();
            await zplOutput.verifyZPLContains('^FB');
        });

        test('should generate ^BC command for Barcode element', async () => {
            await elementsPanel.addBarcodeElement();
            await zplOutput.verifyZPLContains('^BC');
            await zplOutput.verifyZPLContains('^BY');
        });

        test('should generate ^BQ command for QR Code element', async () => {
            await elementsPanel.addQRCodeElement();
            await zplOutput.verifyZPLContains('^BQ');
        });

        test('should generate ^GB command for Box element', async () => {
            await elementsPanel.addBoxElement();
            await zplOutput.verifyZPLContains('^GB');
        });

        test('should generate ^GC command for Circle element (locked by default)', async () => {
            await elementsPanel.addCircleElement();
            await zplOutput.verifyZPLContains('^GC');
        });

        test('should generate correct ^GC format for Circle element', async () => {
            await elementsPanel.addCircleElement();
            const zpl = await zplOutput.getZPLCode();
            // ^GC format: ^GCdiameter,thickness,color
            expect(zpl).toMatch(/\^GC\d+,\d+,[BW]/);
        });

        test('should generate ^GFA command for uploaded Graphic Field element', async () => {
            await elementsPanel.addGraphicElement(buildSquarePngBuffer());
            const zpl = await zplOutput.getZPLCode();
            // ^GFA format: ^GFA,totalBytes,totalBytes,bytesPerRow,<acs-hex>
            expect(zpl).toMatch(/\^FO\d+,\d+\^GFA,\d+,\d+,\d+,[0-9A-F,:!G-Yg-z]+\^FS/);
        });
    });

    // ============== GRAPHIC FIELD ROUND-TRIP ==============
    test.describe('Graphic Field round-trip', () => {
        test('should round-trip a plain ASCII-hex ^GFA block (parse → re-emit)', async ({ page }) => {
            // Hand-crafted 4-dot-wide × 8-row alternating-stripe bitmap.
            const hex = 'F00FF00FF00FF00F';
            const original = `^XA^FO20,30^GFA,8,8,1,${hex}^FS^XZ`;

            await page.locator('#zpl-more-btn').click();
            await page.locator('#import-zpl-btn').click();
            await page.locator('#zpl-import-input').fill(original);
            await page.locator('#zpl-import-confirm-btn').click();

            // Wait for the element to appear from the parsed import.
            await page.waitForFunction(() => {
                return document.querySelectorAll('#elements-list .element-item').length > 0;
            }, { timeout: 5000 });

            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toContain('^FO20,30');
            expect(zpl).toMatch(new RegExp(`\\^GFA,8,8,1,${hex}\\^FS`));
        });

        test('should pre-rotate the bitmap and emit a vanilla ^GFA when orientation is R', async ({ page }) => {
            await elementsPanel.addGraphicElement(buildSquarePngBuffer());

            // Capture the unrotated baseline payload (the test fixture has a
            // black square in the upper-left, asymmetric across rotation).
            const beforeZpl = await zplOutput.getZPLCode();
            const beforeMatch = beforeZpl.match(/\^GFA,\d+,\d+,\d+,([0-9A-F,:!G-Yg-z]+)\^FS/);
            expect(beforeMatch).not.toBeNull();
            const baselinePayload = beforeMatch![1];

            // Click the R orientation button in the properties panel.
            await page.locator('button[data-orientation="R"]').click();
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
            // No ^FW emitted — real Zebra firmware ignores it for ^GF.
            expect(zpl).not.toContain('^FW');
            expect(zpl).toMatch(/\^FO\d+,\d+\^GFA,\d+,\d+,\d+,[0-9A-F,:!G-Yg-z]+\^FS/);
        });

        test('should not emit ^FW at default orientation N', async () => {
            await elementsPanel.addGraphicElement(buildSquarePngBuffer());
            const zpl = await zplOutput.getZPLCode();
            // Backwards-compatible: an un-rotated graphic must not gain a ^FW token.
            expect(zpl).not.toContain('^FW');
        });

        test('should decode a valid ^GF :Z64: payload and re-emit it as :B64:', async ({ page }) => {
            // 8×4 bitmap FF 81 81 FF, zlib-deflated and base64-encoded, with
            // the standard CRC-16 suffix over the base64 string.
            const original = '^XA^FO16,24^GFA,4,4,1,:Z64:eNr739j4HwAHhAMB:8CE8^FS^XZ';

            await page.locator('#zpl-more-btn').click();
            await page.locator('#import-zpl-btn').click();
            await page.locator('#zpl-import-input').fill(original);
            await page.locator('#zpl-import-confirm-btn').click();

            // Decodes cleanly: no warnings, imports on the first click.
            await page.waitForFunction(() => {
                return document.querySelectorAll('#elements-list .element-item').length > 0;
            }, { timeout: 5000 });

            const el = await page.evaluate(() => {
                const g = (window as unknown as { appState: any }).appState.elements.find((e: any) => e.type === 'GRAPHIC');
                return {
                    w: g.widthDots, h: g.heightDots, bpr: g.bytesPerRow,
                    bytes: Array.from(g.bytes as Uint8Array),
                    opaque: !!g.opaqueRaw, format: g.encodingFormat,
                };
            });
            expect(el).toEqual({
                w: 8, h: 4, bpr: 1,
                bytes: [0xff, 0x81, 0x81, 0xff],
                opaque: false, format: 'B64',
            });

            // Re-export emits the decoded bitmap as :B64: (no sync deflate available).
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toContain('^FO16,24');
            expect(zpl).toContain('^GFA,4,4,1,:B64:/4GB/w==:E754^FS');
        });

        test('should preserve an undecodable ^GF (Z64) verbatim with a parser warning', async ({ page }) => {
            const original = '^XA^FO0,0^GFA,16,16,1,:Z64:somebase64stuff:1234^FS^XZ';

            await page.locator('#zpl-more-btn').click();
            await page.locator('#import-zpl-btn').click();
            await page.locator('#zpl-import-input').fill(original);

            // First click parses and shows warnings; second click confirms import.
            await page.locator('#zpl-import-confirm-btn').click();
            await expect(page.locator('#zpl-import-warnings')).toBeVisible();
            await expect(page.locator('#zpl-import-warnings-list')).toContainText('Z64');
            await page.locator('#zpl-import-confirm-btn').click();

            await page.waitForFunction(() => {
                return document.querySelectorAll('#elements-list .element-item').length > 0;
            }, { timeout: 5000 });

            const zpl = await zplOutput.getZPLCode();
            // Re-export must contain the verbatim opaque payload.
            expect(zpl).toContain(':Z64:somebase64stuff:1234');
        });

        test('should decode an ACS run-length ^GFA payload into an editable bitmap', async ({ page }) => {
            const original = `^XA^FO50,22^GFA,700,700,25,${ACS_LOGO_PAYLOAD}^FS^XZ`;

            await page.locator('#zpl-more-btn').click();
            await page.locator('#import-zpl-btn').click();
            await page.locator('#zpl-import-input').fill(original);
            // Decodes cleanly: no warnings, imports on the first click.
            await page.locator('#zpl-import-confirm-btn').click();

            await page.waitForFunction(() => {
                return document.querySelectorAll('#elements-list .element-item').length > 0;
            }, { timeout: 5000 });

            const el = await page.evaluate(() => {
                const g = (window as unknown as { appState: any }).appState.elements.find((e: any) => e.type === 'GRAPHIC');
                return {
                    w: g.widthDots, h: g.heightDots, bpr: g.bytesPerRow,
                    len: (g.bytes as Uint8Array).length,
                    opaque: !!g.opaqueRaw, format: g.encodingFormat,
                };
            });
            expect(el).toEqual({ w: 200, h: 28, bpr: 25, len: 700, opaque: false, format: 'A' });

            // Re-export is ACS too, and re-parsing it yields the same bitmap.
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toContain('^FO50,22^GFA,700,700,25,');

            const roundTrip = await page.evaluate(async ({ zpl, payload }) => {
                const [{ ZPLParser }, { acsToBytes, bytesToHex }] = await Promise.all([
                    import('/src/services/ZPLParser.js'),
                    import('/src/utils/graphicField.js'),
                ]);
                const parsed = new ZPLParser().parse(zpl, { dpmm: 8, labelHeight: 50 });
                const g = parsed.elements.find((el) => el.type === 'GRAPHIC');
                return {
                    warnings: parsed.warnings.length,
                    reparsed: bytesToHex(g.bytes),
                    source: bytesToHex(acsToBytes(payload, 25, 700)),
                };
            }, { zpl, payload: ACS_LOGO_PAYLOAD });

            expect(roundTrip.warnings).toBe(0);
            expect(roundTrip.reparsed).toBe(roundTrip.source);
        });

        test('should expand the ACS repeat-previous-row token and re-emit it', async ({ page }) => {
            // AB:CD: → rows AB, AB, CD, CD.
            const original = '^XA^FO8,8^GFA,4,4,1,AB:CD:^FS^XZ';

            await page.locator('#zpl-more-btn').click();
            await page.locator('#import-zpl-btn').click();
            await page.locator('#zpl-import-input').fill(original);
            await page.locator('#zpl-import-confirm-btn').click();

            await page.waitForFunction(() => {
                return document.querySelectorAll('#elements-list .element-item').length > 0;
            }, { timeout: 5000 });

            const bytes = await page.evaluate(() => {
                const g = (window as unknown as { appState: any }).appState.elements.find((e: any) => e.type === 'GRAPHIC');
                return Array.from(g.bytes as Uint8Array);
            });
            expect(bytes).toEqual([0xab, 0xab, 0xcd, 0xcd]);

            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toContain('^GFA,4,4,1,AB:CD:^FS');
        });

        test('should preserve a malformed run-length ^GF verbatim with a parser warning', async ({ page }) => {
            // 'Z' is not a valid ACS count char (20 is 'g'), so this decodes as neither.
            const original = '^XA^FO0,0^GFA,3,3,1,FFZ0FF^FS^XZ';

            await page.locator('#zpl-more-btn').click();
            await page.locator('#import-zpl-btn').click();
            await page.locator('#zpl-import-input').fill(original);

            // First click parses and shows warnings; second click confirms import.
            await page.locator('#zpl-import-confirm-btn').click();
            await expect(page.locator('#zpl-import-warnings')).toBeVisible();
            await expect(page.locator('#zpl-import-warnings-list')).toContainText('ACS');
            await page.locator('#zpl-import-confirm-btn').click();

            await page.waitForFunction(() => {
                return document.querySelectorAll('#elements-list .element-item').length > 0;
            }, { timeout: 5000 });

            expect(await zplOutput.getZPLCode()).toContain('^GFA,3,3,1,FFZ0FF');
        });

        test('should round-trip bitmaps through the ACS codec', async ({ page }) => {
            const result = await page.evaluate(async () => {
                const { acsToBytes, bytesToAcsHex, bytesToHex } = await import('/src/utils/graphicField.js');

                const cases: Array<[string, Uint8Array, number]> = [
                    ['all zero', new Uint8Array(700), 25],
                    ['all ink', new Uint8Array(700).fill(0xff), 25],
                    ['run over 419 chars', (() => { const a = new Uint8Array(1000); a.fill(0xaa, 10, 990); return a; })(), 500],
                    ['repeated rows', Uint8Array.from({ length: 40 }, (_, i) => [0x0f, 0xf0, 0x0f, 0xf0][i % 4]), 4],
                    ['noise', Uint8Array.from({ length: 256 }, (_, i) => (i * 37 + 11) & 0xff), 8],
                    ['single byte', new Uint8Array([0xc3]), 1],
                ];

                return cases.map(([name, bytes, bpr]) => {
                    const encoded = bytesToAcsHex(bytes, bpr);
                    const decoded = acsToBytes(encoded, bpr, bytes.length);
                    return { name, ok: !!decoded && bytesToHex(decoded) === bytesToHex(bytes) };
                });
            });
            expect(result.filter((r) => !r.ok)).toEqual([]);
        });
    });

    // ============== FIELD HEX ESCAPES ==============
    test.describe('^FH field hex escapes', () => {
        test('keeps imported underscores literal and updates automatic hex state while editing', async ({ page }) => {
            await zplOutput.openZplFromContent('^XA\n^FO50,50^AAN,72,50^FD____^FS\n^XZ');
            await elementsPanel.selectElementByIndex(0);
            const toggle = page.locator('#prop-field-hex');
            const content = page.locator('#prop-content');

            await expect(content).toHaveValue('____');
            await expect(toggle).not.toBeChecked();
            await expect(page.locator('#prop-field-hex-description')).toBeHidden();
            await zplOutput.verifyZPLContains('^FD____^FS');
            await zplOutput.verifyZPLNotContains('^FH');

            await content.fill('_41^');
            await expect(toggle).toBeChecked();
            await expect(toggle).toBeDisabled();
            await expect(page.locator('#prop-field-hex-description')).toContainText('Enabled automatically');
            await expect(page.locator('#prop-field-hex-description')).toBeVisible();
            await zplOutput.verifyZPLContains('^FH^FD_5F41_5E^FS');
            await expect(content).toHaveValue('_41^');

            await content.fill('_41');
            await expect(toggle).not.toBeChecked();
            await expect(toggle).toBeEnabled();
            await expect(page.locator('#prop-field-hex-description')).toBeHidden();
            await zplOutput.verifyZPLContains('^FD_41^FS');
            await zplOutput.verifyZPLNotContains('^FH');

            await toggle.check({ force: true });
            await zplOutput.verifyZPLContains('^FH^FD_5F41^FS');

            // Content that needs hex locks the toggle even when it was switched on
            // by hand, because switching it back off would not remove the ^FH.
            await content.fill('_41^');
            await expect(toggle).toBeDisabled();
            await expect(page.locator('#prop-field-hex-label')).toHaveClass(/cursor-not-allowed/);
            await content.fill('_41');
            await expect(toggle).toBeEnabled();
            await expect(toggle).toBeChecked();

            await toggle.uncheck({ force: true });
            await zplOutput.verifyZPLContains('^FD_41^FS');
            await zplOutput.verifyZPLNotContains('^FH');
        });

        for (const type of ['barcode', 'QR code']) {
            test(`reflects automatic hex escapes for a ${type}`, async ({ page }) => {
                if (type === 'barcode') await elementsPanel.addBarcodeElement();
                else await elementsPanel.addQRCodeElement();
                await elementsPanel.selectElementByIndex(0);
                const toggle = page.locator('#prop-field-hex');
                await page.locator('#prop-content').fill('____');
                await expect(toggle).not.toBeChecked();
                await zplOutput.verifyZPLNotContains('^FH');

                await page.locator('#prop-content').fill('_41^');
                await expect(toggle).toBeChecked();
                await expect(toggle).toBeDisabled();
                await zplOutput.verifyZPLContains('_5F41_5E^FS');

                await elementsPanel.addTextElement();
                await elementsPanel.selectElementByIndex(0);
                await expect(toggle).toBeChecked();
                await expect(toggle).toBeDisabled();
                await page.locator('#prop-content').fill('_41');
                await expect(toggle).not.toBeChecked();
                await expect(toggle).toBeEnabled();
                await zplOutput.verifyZPLNotContains('^FH');
            });
        }

        test('protects literal indicators only when hex mode is needed or forced', async ({ page }) => {
            const result = await page.evaluate(async () => {
                const { renderFieldDataCommand, decodeFieldData } = await import('/src/utils/zplFieldData.js');
                const cases = [
                    { value: '____', indicator: '_', force: false, expected: '^FD____' },
                    { value: '_41', indicator: '_', force: false, expected: '^FD_41' },
                    { value: '_41^', indicator: '_', force: false, expected: '^FH^FD_5F41_5E' },
                    { value: '^_41', indicator: '_', force: false, expected: '^FH^FD_5E_5F41' },
                    { value: '____', indicator: '_', force: true, expected: '^FH^FD_5F_5F_5F_5F' },
                    { value: '_😀', indicator: '_', force: false, expected: '^FH^FD_5F_F0_9F_98_80' },
                    { value: '#41', indicator: '#', force: false, expected: '^FD#41' },
                    { value: '#41', indicator: '#', force: true, expected: '^FH#^FD#2341' },
                    { value: '%first_name%_', indicator: '_', force: false, expected: '^FD%first_name%_' },
                ];
                return cases.map(({ value, indicator, force, expected }) => {
                    const zpl = renderFieldDataCommand(value, indicator, force);
                    const data = zpl.split('^FD')[1];
                    const decoded = zpl.startsWith('^FH') ? decodeFieldData(data, indicator) : data;
                    return { zpl, expected, decoded, value };
                });
            });
            for (const { zpl, expected, decoded, value } of result) {
                expect(zpl).toBe(expected);
                expect(decoded).toBe(value);
            }
        });

        test('should emit ^FH only when field data needs escaping and parse it back', async ({ page }) => {
            const result = await page.evaluate(async () => {
                const [{ SerializationService }, { ZPLGenerator }, { ZPLParser }] = await Promise.all([
                    import('/src/services/SerializationService.js'),
                    import('/src/services/ZPLGenerator.js'),
                    import('/src/services/ZPLParser.js'),
                ]);

                const settings = { width: 50, height: 30, dpmm: 8 };
                const svc = new SerializationService();
                const elements = [
                    svc.createElementFromData({ type: 'TEXT', x: 10, y: 10, content: 'Plain ASCII', fontSize: 30, fontWidth: 30, fontId: '', orientation: 'N', reverse: false }),
                    svc.createElementFromData({ type: 'TEXT', x: 10, y: 50, content: 'A^B~C_D °é', fontSize: 30, fontWidth: 30, fontId: '', orientation: 'N', reverse: false }),
                ];
                const zpl = new ZPLGenerator().generatePreviewZPL(elements, settings);
                const parsed = new ZPLParser().parse(zpl, settings);

                return {
                    zpl,
                    parsedTexts: parsed.elements
                        .filter((el) => el.type === 'TEXT')
                        .map((el) => el.content),
                };
            });

            expect(result.zpl).toContain('^FDPlain ASCII^FS');
            expect(result.zpl).toContain('^FH^FDA_5EB_7EC_5FD _C2_B0_C3_A9^FS');
            expect(result.parsedTexts).toEqual(['Plain ASCII', 'A^B~C_D °é']);
        });

        test('should decode imported default and custom ^FH indicators for text and barcodes', async ({ page }) => {
            const result = await page.evaluate(async () => {
                const { ZPLParser } = await import('/src/services/ZPLParser.js');
                const zpl = '^XA^CI28' +
                    '^FO10,10^A0N,30,30^FH^FD_5E_C2_B0_zz^FS' +
                    '^FO10,60^A0N,30,30^FH\\^FDTilde \\7E Inserted^FS' +
                    '^FO10,110^BY2,2^BCN,50,Y^FH^FD>:_5E_7E_5F^FS' +
                    '^FO10,180^BQN,2,5^FH^FDQA,URL_5E_C3_A9^FS' +
                    '^XZ';
                return new ZPLParser().parse(zpl, { dpmm: 8, labelHeight: 30 }).elements.map((el) => ({
                    type: el.type,
                    content: el.content ?? null,
                    symbology: el.symbology ?? null,
                }));
            });

            expect(result).toEqual([
                // `_zz` is no escape: Labelary prints it as `zz`, the indicator dropped.
                { type: 'TEXT', content: '^°zz', symbology: null },
                { type: 'TEXT', content: 'Tilde ~ Inserted', symbology: null },
                { type: 'BARCODE', content: '^~_', symbology: 'CODE128' },
                { type: 'QRCODE', content: 'URL^é', symbology: 'QR' },
            ]);
        });

        // ^FH bytes are read in the character set ^CI selected; ^CI0/13 (and every
        // set the printer has no table for) is code page 850, which is also what a
        // label with no ^CI at all prints. Expectations verified against Labelary.
        test('should decode imported ^FH bytes in the ^CI character set', async ({ page }) => {
            const result = await page.evaluate(async () => {
                const { ZPLParser } = await import('/src/services/ZPLParser.js');
                const field = (y: number) => `^FO10,${y}^A0N,30,30^FH^FD_E0_B8_A1_AE^FS`;
                const zpl = '^XA' +
                    field(10) +
                    '^CI13' + field(60) +
                    '^CI27' + field(110) +
                    '^CI31' + field(160) +
                    '^CI33' + field(210) +
                    '^CI37' + field(260) +
                    '^CI28^FO10,310^A0N,30,30^FH^FD_C2_AE_C3_A9^FS' +
                    '^XZ';
                return new ZPLParser().parse(zpl, { dpmm: 8, labelHeight: 50 }).elements.map((el) => el.content);
            });

            expect(result).toEqual([
                'Ó©í«',   // no ^CI -> code page 850
                'Ó©í«',   // ^CI13  -> code page 850
                'à¸¡®',   // ^CI27  -> windows-1252
                'ŕ¸ˇ®',   // ^CI31  -> windows-1250
                'аёЎ®',   // ^CI33  -> windows-1251
                'Ó©í«',   // ^CI37  -> no table, falls back to code page 850
                '®é',     // ^CI28  -> UTF-8
            ]);
        });

        test('should force ^FH for placeholder fields when the UI toggle is enabled', async ({ page }) => {
            await elementsPanel.addTextElement();
            await elementsPanel.selectElementByIndex(0);

            await page.locator('#prop-content').fill('%name%');
            await page.locator('#prop-content').dispatchEvent('input');
            await page.locator('#prop-field-hex').check({ force: true });

            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toContain('^FH^FD%name%^FS');
        });
    });

    // ============== MULTIPLE ELEMENTS ==============
    test.describe('Multiple Elements', () => {
        test('should generate ZPL for multiple elements in correct order', async () => {
            await elementsPanel.addTextElement();
            await elementsPanel.addBarcodeElement();
            await elementsPanel.addBoxElement();

            const zpl = await zplOutput.getZPLCode();

            // All element commands should be present
            expect(zpl).toContain('^FD');
            expect(zpl).toContain('^BC');
            expect(zpl).toContain('^GB');
        });

        test('should update ZPL when element is deleted', async () => {
            await elementsPanel.addTextElement();
            await elementsPanel.addBarcodeElement();

            let zpl = await zplOutput.getZPLCode();
            expect(zpl).toContain('^BC');

            await elementsPanel.deleteElementByIndex(1);
            zpl = await zplOutput.getZPLCode();
            expect(zpl).not.toContain('^BC');
        });

        test('should have one ^FD per Text element', async () => {
            await elementsPanel.addTextElement();
            await elementsPanel.addTextElement();
            await elementsPanel.addTextElement();

            const count = await zplOutput.countPatternOccurrences(/\^FD/g);
            expect(count).toBe(3);
        });
    });

    // ============== COPY TO CLIPBOARD ==============
    test.describe('Copy to Clipboard', () => {
        test('should copy ZPL to clipboard when Copy button is clicked', async ({ page, context }) => {
            // Grant clipboard permissions
            await context.grantPermissions(['clipboard-read', 'clipboard-write']);

            await elementsPanel.addTextElement();
            const expectedZPL = await zplOutput.getZPLCode();

            await zplOutput.copyToClipboard();

            // Wait a bit for clipboard operation
            await page.waitForTimeout(100);

            const clipboardContent = await zplOutput.getClipboardContent();
            // Normalize line endings to avoid issues on Windows
            expect(clipboardContent.replace(/\r\n/g, '\n')).toBe(expectedZPL.replace(/\r\n/g, '\n'));
        });
    });

    // ============== LABEL SETTINGS IN ZPL ==============
    test.describe('Label Settings', () => {
        test.beforeEach(async ({ page }) => {
            // Ensure at least one element exists so ZPL is generated
            await elementsPanel.addTextElement();

            // Expand Printer Configuration section which is closed by default
            await openTab(page, 'print-config');
        });

        test('should update ^PW when label width is changed', async ({ page }) => {
            await openTab(page, 'label-setup');
            const widthInput = page.locator('#label-width');
            await widthInput.fill('50');
            await widthInput.dispatchEvent('change');

            // PW should reflect width in dots (width * dpmm)
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toMatch(/\^PW\d+/);
        });

        test('should update ~SD when media darkness is changed', async ({ page }) => {
            await openTab(page, 'print-config');
            const darknessInput = page.locator('#media-darkness');
            await darknessInput.fill('15');
            await darknessInput.dispatchEvent('change');

            await zplOutput.verifyZPLContains('~SD15');
        });

        test('should update ^PR when print speed is changed', async ({ page }) => {
            await openTab(page, 'print-config');
            const speedInput = page.locator('#print-speed');
            await speedInput.fill('6');
            await speedInput.dispatchEvent('change');

            await zplOutput.verifyZPLContains('^PR6,');
        });

        test('should update ^PO when orientation is changed', async ({ page }) => {
            // Use the label-level orientation button (no data-tooltip) vs element-level (has data-tooltip)
            await openTab(page, 'print-config');
            await page.locator('[data-orientation="I"]:not([data-tooltip])').click();
            await zplOutput.verifyZPLContains('^POI');
        });

        test('should update ^PM when mirror is changed', async ({ page }) => {
            await openTab(page, 'print-config');
            await page.locator('[data-mirror="Y"]').click();
            await zplOutput.verifyZPLContains('^PMY');
        });

        test('should update ^LH value when homeX is changed', async ({ page }) => {
            // Expand the Offsets section (collapsed by default)
            await openTab(page, 'offsets');
            await page.locator('#home-x').fill('20');
            await page.locator('#home-x').dispatchEvent('input');
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toMatch(/\^LH20,/);
        });

        test('should update ^LH value when homeY is changed', async ({ page }) => {
            // Expand the Offsets section (collapsed by default)
            await openTab(page, 'offsets');
            await page.locator('#home-y').fill('30');
            await page.locator('#home-y').dispatchEvent('input');
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toMatch(/\^LH\d+,30/);
        });

        test('should update ^PW when dpmm is changed', async ({ page }) => {
            // label-dpmm is a SELECT in Label Setup (open by default); select 12 dpmm
            // Default label width is 100mm; floor((100/25.4) * floor(12*25.4)) = floor((100/25.4)*304) = 1196 dots
            await openTab(page, 'label-setup');
            await page.locator('#label-dpmm').selectOption('12');
            // A Text element is present, so changing density now prompts to rescale.
            // Keep elements as-is — this test only asserts ^PW tracks the new density.
            await page.locator('#density-rescale-keep-btn').click();
            // Applied on the dialog's close event, which fires after the click.
            await expect.poll(() => zplOutput.getZPLCode()).toContain('^PW1196');
        });

        test('should include slew speed in ^PR when changed', async ({ page }) => {
            await openTab(page, 'print-config');
            await page.locator('#slew-speed').fill('6');
            await page.locator('#slew-speed').dispatchEvent('input');
            const zpl = await zplOutput.getZPLCode();
            // ^PR format: ^PR{printSpeed},{slewSpeed},{backfeedSpeed}
            expect(zpl).toMatch(/\^PR\d+,6/);
        });

        test('should include backfeed speed in ^PR when changed', async ({ page }) => {
            await openTab(page, 'print-config');
            await page.locator('#backfeed-speed').fill('8');
            await page.locator('#backfeed-speed').dispatchEvent('input');
            const zpl = await zplOutput.getZPLCode();
            // ^PR format: ^PR{printSpeed},{slewSpeed},{backfeedSpeed}
            expect(zpl).toMatch(/\^PR\d+,\d+,8/);
        });

        test('should include ^PQ when print quantity is changed', async ({ page }) => {
            await openTab(page, 'print-config');
            await page.locator('#print-quantity').fill('50');
            await page.locator('#print-quantity').dispatchEvent('input');
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toContain('^PQ50,0,0');
        });

        test('should include ^PQ with pause count and replicates', async ({ page }) => {
            await openTab(page, 'print-config');
            await page.locator('#print-quantity').fill('100');
            await page.locator('#print-quantity').dispatchEvent('input');
            await page.locator('#pause-count').fill('10');
            await page.locator('#pause-count').dispatchEvent('input');
            await page.locator('#replicates').fill('3');
            await page.locator('#replicates').dispatchEvent('input');
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toContain('^PQ100,10,3');
        });

        test('should not include ^PQ when all values are default', async ({ page }) => {
            // Default: quantity=1, pause=0, replicates=0 — ^PQ should be omitted
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).not.toContain('^PQ');
        });

        test('should place ^PQ just before ^XZ', async ({ page }) => {
            await openTab(page, 'print-config');
            await page.locator('#print-quantity').fill('5');
            await page.locator('#print-quantity').dispatchEvent('input');
            const zpl = await zplOutput.getZPLCode();
            // ^PQ should appear after all element commands, right before ^XZ
            expect(zpl).toMatch(/\^PQ5,0,0\s*\^XZ$/);
        });

        test('should use placeholder in ^PQ quantity when set', async ({ page }) => {
            await openTab(page, 'print-config');
            await page.locator('#print-quantity').fill('1');
            await page.locator('#print-quantity').dispatchEvent('input');
            await page.locator('#print-quantity-placeholder').fill('qty');
            await page.locator('#print-quantity-placeholder').dispatchEvent('input');
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toContain('^PQ%qty%,0,0');
        });
    });

    // ============== MEDIA TRACKING (^MN / ^LL) ==============
    test.describe('Media Tracking', () => {
        test.beforeEach(async ({ page }) => {
            await elementsPanel.addTextElement();
            // Expand Printer Configuration section which is closed by default
            await openTab(page, 'print-config');
        });

        test('should omit ^MN and ^LL when no media tracking is selected', async ({ page }) => {
            await expect(page.locator('[data-media-tracking="Y"]')).toHaveAttribute('aria-pressed', 'false');
            await expect(page.locator('[data-media-tracking="N"]')).toHaveAttribute('aria-pressed', 'false');
            await expect(page.locator('[data-media-tracking="M"]')).toHaveAttribute('aria-pressed', 'false');
            await expect(page.locator('[data-media-tracking="A"]')).toHaveAttribute('aria-pressed', 'false');
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).not.toContain('^MN');
            expect(zpl).not.toContain('^LL');
        });

        test('thermal transfer and auto tracking survive ZPL import and media type undo', async ({ page }) => {
            await openTab(page, 'label-setup');
            const transfer = page.locator('[data-media-type="T"]');
            const direct = page.locator('[data-media-type="D"]');
            const auto = page.locator('[data-media-tracking="A"]');
            await expect(direct).toHaveAttribute('aria-pressed', 'true');
            await transfer.click();
            await auto.click();
            await zplOutput.verifyZPLContains('^MTT');
            await zplOutput.verifyZPLContains('^MNA');
            await zplOutput.verifyZPLNotContains('^LL');
            const saved = await zplOutput.getZPLCode();
            await direct.click();
            await auto.click();
            await zplOutput.verifyZPLContains('^MTD');
            await zplOutput.verifyZPLNotContains('^MN');
            await zplOutput.openZplFromContent(saved);
            await expect(transfer).toHaveAttribute('aria-pressed', 'true');
            await expect(auto).toHaveAttribute('aria-pressed', 'true');
            await direct.click();
            await zplOutput.verifyZPLContains('^MTD');
            await page.locator('#undo-btn').click();
            await expect(transfer).toHaveAttribute('aria-pressed', 'true');
            await zplOutput.verifyZPLContains('^MTT');
        });

        test('should emit ^MNY when web gap media is selected', async ({ page }) => {
            await openTab(page, 'label-setup');
            await page.locator('[data-media-tracking="Y"]').click();
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toContain('^MNY');
            expect(zpl).not.toContain('^LL');
        });

        test('should emit ^MNN and ^LL for continuous media', async ({ page }) => {
            await openTab(page, 'label-setup');
            await page.locator('[data-media-tracking="N"]').click();
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toContain('^MNN');
            // ^LL is derived from label height in dots (height_mm × dpi)
            expect(zpl).toMatch(/\^LL\d+/);
        });

        test('should emit ^MNM with no ^LL for mark sensing', async ({ page }) => {
            await openTab(page, 'label-setup');
            await page.locator('[data-media-tracking="M"]').click();
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toContain('^MNM');
            expect(zpl).not.toContain('^LL');
        });

        test('should toggle media tracking off when clicking the selected button again', async ({ page }) => {
            await openTab(page, 'label-setup');
            const webGapButton = page.locator('[data-media-tracking="Y"]');
            await webGapButton.click();
            await expect(webGapButton).toHaveAttribute('aria-pressed', 'true');

            await webGapButton.click();
            await expect(webGapButton).toHaveAttribute('aria-pressed', 'false');

            const zpl = await zplOutput.getZPLCode();
            expect(zpl).not.toContain('^MN');
            expect(zpl).not.toContain('^LL');
        });

        test('should round-trip continuous media tracking through ZPL import', async ({ page }) => {
            const original = '^XA^MNN^LL400^FO50,50^A0N,30,30^FDHi^FS^XZ';

            await page.locator('#zpl-more-btn').click();
            await page.locator('#import-zpl-btn').click();
            // A text element exists (from beforeEach), so a confirm modal appears first.
            await page.locator('#confirm-ok-btn').click();
            await page.locator('#zpl-import-input').fill(original);

            // ^MN/^LL are recognised, so no warnings — the first click imports directly.
            await page.locator('#zpl-import-confirm-btn').click();
            const warningsVisible = await page.locator('#zpl-import-warnings').isVisible().catch(() => false);
            if (warningsVisible) {
                await page.locator('#zpl-import-confirm-btn').click();
            }

            await page.waitForFunction(() => {
                return document.querySelectorAll('#elements-list .element-item').length > 0;
            }, { timeout: 5000 });

            await expect(page.locator('[data-media-tracking="N"]')).toHaveAttribute('aria-pressed', 'true');
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toContain('^MNN');
        });
    });

    // ============== FIELDBLOCK ORIENTATION ZPL ==============
    test.describe('FieldBlock Orientation ZPL', () => {
        test('should generate ^A with orientation R for rotated FieldBlock', async ({ page }) => {
            await elementsPanel.addFieldBlockElement();
            await elementsPanel.selectElementByIndex(0);

            await page.locator('[data-orientation="R"]').click();
            const zpl = await zplOutput.getZPLCode();
            // ^A command should contain R orientation: ^A0R, or ^ADR, etc.
            expect(zpl).toMatch(/\^A\w*R,/);
            // Should NOT contain ^A0N (default orientation)
            expect(zpl).not.toMatch(/\^A\w*N,/);
        });

        test('should default to N orientation for new FieldBlock', async () => {
            await elementsPanel.addFieldBlockElement();
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toMatch(/\^A\w*N,/);
        });
    });

    // ============== TEXTBLOCK ORIENTATION ZPL ==============
    test.describe('TextBlock Orientation ZPL', () => {
        test('should generate ^TB with orientation R for rotated TextBlock', async ({ page }) => {
            await elementsPanel.addTextBlockElement();
            await elementsPanel.selectElementByIndex(0);

            await page.locator('[data-orientation="R"]').click();
            const zpl = await zplOutput.getZPLCode();
            // ^TB command should contain R orientation: ^TBR,
            expect(zpl).toMatch(/\^TBR,/);
            // Should NOT contain ^TBN (default orientation)
            expect(zpl).not.toMatch(/\^TBN,/);
        });

        test('should default to N orientation for new TextBlock', async () => {
            await elementsPanel.addTextBlockElement();
            const zpl = await zplOutput.getZPLCode();
            expect(zpl).toMatch(/\^TBN,/);
        });
    });

    // ============== EXACT ZPL VALIDATION ==============
    test.describe('Exact ZPL Strings', () => {
        test('should generate exact Text element ZPL format', async ({ page }) => {
            await elementsPanel.addTextElement();
            await elementsPanel.selectElementByIndex(0);

            // Set known values
            await page.locator('#prop-x').fill('100');
            await page.locator('#prop-x').dispatchEvent('change');
            await page.locator('#prop-y').fill('50');
            await page.locator('#prop-y').dispatchEvent('change');
            await page.locator('#prop-content').fill('TestLabel');
            await page.locator('#prop-content').dispatchEvent('change');

            await zplOutput.verifyZPLContains('^FO100,50');
            await zplOutput.verifyZPLContains('^FDTestLabel^FS');
        });

        test('should generate exact Box element ZPL format', async ({ page }) => {
            await elementsPanel.addBoxElement();
            await elementsPanel.selectElementByIndex(0);

            await page.locator('#prop-x').fill('20');
            await page.locator('#prop-x').dispatchEvent('change');
            await page.locator('#prop-y').fill('30');
            await page.locator('#prop-y').dispatchEvent('change');
            await page.locator('#prop-width').fill('100');
            await page.locator('#prop-width').dispatchEvent('change');
            await page.locator('#prop-height').fill('80');
            await page.locator('#prop-height').dispatchEvent('change');
            await page.locator('#prop-thickness').fill('2');
            await page.locator('#prop-thickness').dispatchEvent('change');

            await zplOutput.verifyZPLContains('^FO20,30');
            await zplOutput.verifyZPLContains('^GB100,80,2,');
        });
    });
});
