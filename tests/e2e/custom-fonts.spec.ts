import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test, expect } from '../fixtures';
import { ElementsPanel, PreviewPanel, ZPLOutput, buildSquarePngBuffer, openTab } from '../page-objects';

// A valid sfnt table directory (head + glyf) padded past the Labelary limit.
// Real fonts that big are CJK families; the bytes only have to satisfy
// isTrueTypeFont — browser preview support is best-effort either way.
function buildOversizeTtf(size = 2.5 * 1024 * 1024): Buffer {
  const buf = Buffer.alloc(size);
  buf.writeUInt32BE(0x00010000, 0);
  buf.writeUInt16BE(2, 4);
  buf.write('head', 12, 'ascii');
  buf.writeUInt32BE(64, 20);
  buf.writeUInt32BE(54, 24);
  buf.write('glyf', 28, 'ascii');
  buf.writeUInt32BE(128, 36);
  buf.writeUInt32BE(size - 128, 40);
  return buf;
}

test.describe('Custom fonts', () => {
  test('recognizes TrueType data independently of browser preview support', async ({ page }) => {
    await page.goto('/?e2e=1');
    const result = await page.evaluate(async () => {
      const { isTrueTypeFont } = await import('/src/utils/customFonts.js');
      const valid = new Uint8Array(60);
      const view = new DataView(valid.buffer);
      view.setUint32(0, 0x00010000);
      view.setUint16(4, 2);
      view.setUint32(12, 0x68656164); // head
      view.setUint32(20, 44);
      view.setUint32(28, 0x676c7966); // glyf
      view.setUint32(36, 44);
      view.setUint32(40, 16);
      return {
        valid: isTrueTypeFont(valid),
        truncated: isTrueTypeFont(valid.subarray(0, 50)),
        renamedData: isTrueTypeFont(new Uint8Array([0, 1, 2, 3])),
      };
    });
    expect(result).toEqual({ valid: true, truncated: false, renamedData: false });
  });

  test('formats embedded TTF bytes as a printer download', async ({ page }) => {
    await page.goto('/?e2e=1');
    const result = await page.evaluate(async () => {
      const fonts = await import('/src/utils/customFonts.js');
      return fonts.formatFontDownload({
        id: 'M',
        fontFile: 'E:TEST.TTF',
        source: { data: fonts.bytesToBase64(new Uint8Array([0, 1, 255, 171])), sha256: 'test' },
      });
    });
    expect(result).toBe('~DYE:TEST,A,T,4,,0001FFAB');

    const imported = await page.evaluate(async () => {
      const { ZPLParser } = await import('/src/services/ZPLParser.js');
      return new ZPLParser().parse('~DYE:TEST,A,T,4,,0001FFAB\n^XA\n^CWM,E:TEST.TTF\n^XZ').labelSettings.customFonts[0];
    });
    expect(imported).toMatchObject({
      id: 'M',
      fontFile: 'E:TEST.TTF',
      source: { size: 4, data: 'AAH/qw==' },
    });
  });

  test('imports real-world ~DY variants and ignores non-font preamble content', async ({ page }) => {
    await page.goto('/?e2e=1');
    const result = await page.evaluate(async () => {
      const { ZPLParser } = await import('/src/services/ZPLParser.js');
      const { normalizeCustomFontSources } = await import('/src/utils/customFonts.js');
      const parser = new ZPLParser();
      // ~DY name already carrying the extension must match the ^CW mapping.
      const withExtension = parser.parse(
        '~DYE:TEST.TTF,A,T,4,,0001FFAB\n^XA\n^CWM,E:TEST.TTF\n^XZ'
      ).labelSettings.customFonts[0];
      // Driveless paths default to R: on both sides and still associate.
      const driveless = parser.parse(
        '~DYTEST,A,T,4,,0001FFAB\n^XA\n^CWM,TEST.TTF\n^XZ'
      ).labelSettings.customFonts[0];
      // Line-wrapped hex payloads are accepted.
      const wrapped = parser.parse(
        '~DYE:TEST,A,T,4,,0001\r\nFFAB\n^XA\n^CWM,E:TEST.TTF\n^XZ'
      ).labelSettings.customFonts[0];
      // Non-font content before ^XA imports silently. The ~DY here is a format
      // this build skips; the ~DG is read into graphic storage (see
      // stored-graphics.spec.ts) and contributes no element and no warning.
      const noise = parser.parse(
        '~DYE:LOGO,B,P,100,,ABCD\n~DGR:IMG.GRF,8,1,FFFF\n^XA\n^FO10,10^GB50,50,2^FS\n^XZ'
      );
      await normalizeCustomFontSources([withExtension]);
      return {
        withExtensionSha256: withExtension.source?.sha256,
        drivelessFontFile: driveless.fontFile,
        drivelessHasSource: Boolean(driveless.source),
        wrappedData: wrapped.source?.data,
        noiseWarnings: noise.warnings,
        noiseElements: noise.elements.length,
      };
    });
    expect(result).toEqual({
      withExtensionSha256: '55fa6a154deb3f30a35f77af58bf5df790d6a8ebe5eb924e6dddfdcacf14bfa4',
      drivelessFontFile: 'R:TEST.TTF',
      drivelessHasSource: true,
      wrappedData: 'AAH/qw==',
      noiseWarnings: [],
      noiseElements: 1,
    });
  });

  test('registers ^A@ font files as custom fonts and rewrites the fields to their IDs', async ({ page }) => {
    await page.goto('/?e2e=1');
    const result = await page.evaluate(async () => {
      const { ZPLParser } = await import('/src/services/ZPLParser.js');
      const parser = new ZPLParser();
      // A path-less ^A@ inherits the file declared by the preceding ^A@.
      const template = parser.parse([
        '^XA',
        '^LH0,0',
        '^PW400',
        '^CI28',
        '^FO160,18^A@N,20,18,fontX.TTF^FDTest^FS',
        '^FO140,35^A@N,20,18^FDTest^FS',
        '^FO30,114^A@N,19,18^FDTest^FS',
        '^PQ%number_of_copies%',
        '^XZ',
      ].join('\n'));
      // A second file gets the next free ID; re-declaring a file reuses its ID.
      const twoFonts = parser.parse([
        '^XA',
        '^FO160,18^A@N,20,18,E:fontA.TTF^FDTest^FS',
        '^FO140,35^A@N,20,18^FDTest^FS',
        '^FO160,60^A@N,20,18,R:fontB.TTF^FDTest^FS',
        '^FO140,80^A@N,20,18^FDTest^FS',
        '^FO140,100^A@N,20,18,E:FONTA.TTF^FDTest^FS',
        '^XZ',
      ].join('\n'));
      // An existing ^CW mapping for the same file is reused rather than duplicated.
      const declared = parser.parse(
        '^XA\n^CWM,R:X.TTF\n^FO10,10^A@N,20,18,X.TTF^FDTest^FS\n^XZ'
      );
      // ^CW after the fields still owns its ID, so the allocator must skip it.
      const lateDeclared = parser.parse(
        '^XA\n^FO10,10^A@N,20,18,A.TTF^FDTest^FS\n^CWI,R:B.TTF\n^XZ'
      );
      // No file declared anywhere: fall back to the label default and warn.
      const orphan = parser.parse('^XA\n^FO10,10^A@N,20,18^FDTest^FS\n^XZ');

      const fontIds = (r: { elements: { type: string, fontId?: string }[] }) =>
        r.elements.filter(el => el.type === 'TEXT').map(el => el.fontId);
      return {
        templateFonts: template.labelSettings.customFonts,
        templateFontIds: fontIds(template),
        templateWarnings: template.warnings.map((w: { command: string }) => w.command),
        twoFonts: twoFonts.labelSettings.customFonts,
        twoFontIds: fontIds(twoFonts),
        declaredFonts: declared.labelSettings.customFonts,
        declaredFontIds: fontIds(declared),
        lateDeclaredFonts: lateDeclared.labelSettings.customFonts,
        lateDeclaredFontIds: fontIds(lateDeclared),
        orphanFontIds: fontIds(orphan),
        orphanWarnings: orphan.warnings.map((w: { command: string }) => w.command),
      };
    });

    // Paths are normalized the same way ^CW normalizes them: driveless → R:, upper-cased.
    expect(result.templateFonts).toEqual([{ id: 'I', fontFile: 'R:FONTX.TTF' }]);
    expect(result.templateFontIds).toEqual(['I', 'I', 'I']);
    // A recognized font is not a warning, so this template imports cleanly.
    expect(result.templateWarnings).toEqual([]);

    expect(result.twoFonts).toEqual([
      { id: 'I', fontFile: 'E:FONTA.TTF' },
      { id: 'K', fontFile: 'R:FONTB.TTF' },
    ]);
    expect(result.twoFontIds).toEqual(['I', 'I', 'K', 'K', 'I']);

    expect(result.declaredFonts).toEqual([{ id: 'M', fontFile: 'R:X.TTF' }]);
    expect(result.declaredFontIds).toEqual(['M']);

    expect(result.lateDeclaredFonts).toEqual([
      { id: 'K', fontFile: 'R:A.TTF' },
      { id: 'I', fontFile: 'R:B.TTF' },
    ]);
    expect(result.lateDeclaredFontIds).toEqual(['K']);

    expect(result.orphanFontIds).toEqual(['']);
    expect(result.orphanWarnings).toEqual(['^A@']);
  });

  test('regenerates an imported ^A@ font as a ^CW mapping', async ({ page }) => {
    await page.goto('/?e2e=1');
    const zpl = await page.evaluate(async () => {
      const { ZPLParser } = await import('/src/services/ZPLParser.js');
      const { ZPLGenerator } = await import('/src/services/ZPLGenerator.js');
      const { SerializationService } = await import('/src/services/SerializationService.js');
      const parsed = new ZPLParser().parse([
        '^XA',
        '^FO160,18^A@N,20,18,fontX.TTF^FDTest^FS',
        '^FO140,35^A@N,20,18^FDTest^FS',
        '^XZ',
      ].join('\n'));
      const svc = new SerializationService();
      const elements = parsed.elements
        .map((d: unknown) => svc.createElementFromData(d, { keepId: true }))
        .filter((el: unknown) => el !== null);
      return new ZPLGenerator().generateZPL(elements, parsed.labelSettings);
    });

    expect(zpl).toContain('^CWI,R:FONTX.TTF');
    expect(zpl).not.toContain('^A@');
    expect(zpl.match(/\^AIN,/g)).toHaveLength(2);
  });

  test('steps text-block lines by the font\'s own line height, field blocks by the font height', async ({ page }) => {
    await page.goto('/?e2e=1');
    const result = await page.evaluate(async () => {
      const { bytesToBase64, sha256Hex, customFontLineHeightRatio } = await import('/src/utils/customFonts.js');
      const { resolveFontLineHeight, resolveFontMetrics } = await import('/src/utils/fontMetrics.js');
      const load = async (file: string) => {
        const bytes = new Uint8Array(await (await fetch(file)).arrayBuffer());
        return { data: bytesToBase64(bytes), sha256: await sha256Hex(bytes), size: bytes.length };
      };
      const labelSettings = {
        fontId: '0',
        defaultFontHeight: 20,
        defaultFontWidth: 0,
        customFonts: [
          { id: 'I', fontFile: 'E:OCRA.TTF', source: await load('/src/fonts/OCRA.ttf') },
          { id: 'K', fontFile: 'E:VERA.TTF', source: await load('/src/fonts/VeraMono.ttf') },
          // Reference-only font: imported ^CW with no ~DY payload to measure.
          { id: 'M', fontFile: 'E:MISSING.TTF' },
        ],
      };
      const metrics = (fontId: string) => resolveFontMetrics({ fontId, fontSize: 40 }, labelSettings, 1);
      const pitches = (fontId: string) => ({
        textBlock: resolveFontLineHeight(metrics(fontId), 1, 1, 'textBlockLineHeightRatio', 'fontSize'),
        fieldBlock: resolveFontLineHeight(metrics(fontId), 1),
      });
      return {
        ocra: pitches('I'),
        vera: pitches('K'),
        // No payload — the font renders as the ^CF font (0), so it steps by
        // Font 0's pitches, not by a generic fallback config.
        missing: pitches('M'),
        ratioIsCached: customFontLineHeightRatio(labelSettings.customFonts[0].source)
          === customFontLineHeightRatio(labelSettings.customFonts[0].source),
      };
    });
    // hhea (ascender - descender + lineGap) / unitsPerEm x the ^A height, matching
    // Labelary's ^TB pitch: OCR-A 1.408, VeraMono 1.1640625. ^FB ignores the metrics.
    expect(result.ocra.textBlock).toBeCloseTo(56.32, 2);
    expect(result.vera.textBlock).toBeCloseTo(46.5625, 2);
    expect(result.ocra.fieldBlock).toBe(40);
    expect(result.vera.fieldBlock).toBe(40);
    // Font 0's ^TB ratio is 1.25; ^FB still steps one font height.
    expect(result.missing).toEqual({ textBlock: 50, fieldBlock: 40 });
    expect(result.ratioIsCached).toBe(true);
  });

  test('offers a newly uploaded font to the selected element without reselecting it', async ({ page }) => {
    await page.goto('/?e2e=1');
    const elements = new ElementsPanel(page);
    await elements.addTextElement();
    // The element stays selected across the upload, so its Font ID (override)
    // dropdown has to pick up the new font in place.
    await expect(page.locator('#prop-font-id')).toBeVisible();
    await expect(page.locator('#prop-font-id option[value="I"]')).toHaveCount(0);

    await page.locator('#custom-font-upload').setInputFiles(path.resolve('src/fonts/OCRA.ttf'));
    await expect(page.locator('#custom-fonts-list')).toContainText('Ready');

    await expect(page.locator('#prop-font-id option[value="I"]')).toHaveCount(1);
    await page.locator('#prop-font-id').selectOption('I');
    await expect(page.locator('#zpl-output-raw')).toHaveValue(/\^AIN,/);
  });

  test('attaches a preview font to a reference-only font without changing its ^CW path', async ({ page }) => {
    await page.goto('/?e2e=1');
    await openTab(page, 'font');
    await page.locator('#new-font-id').fill('M');
    await page.locator('#new-font-file').fill('E:PRESET.TTF');
    await page.locator('#add-custom-font-btn').click();
    await expect(page.locator('.attach-custom-font')).toContainText('Add preview file');

    const chooser = page.waitForEvent('filechooser');
    await page.locator('.attach-custom-font').click();
    await (await chooser).setFiles(path.resolve('src/fonts/OCRA.ttf'));
    await expect(page.locator('#custom-fonts-list')).toContainText('Ready');
    // The printer-resident path is what the printer resolves; only the preview
    // bytes were added.
    await expect(page.locator('#custom-fonts-list')).toContainText('E:PRESET.TTF');
    // The specimen renders in the attached face, not the fallback.
    await expect(page.locator('.replace-preview-font')).toHaveCSS('font-family', /zpl-custom-/);

    await page.locator('#font-id').selectOption('M', { force: true });
    await page.locator('#font-id').dispatchEvent('change');
    const elements = new ElementsPanel(page);
    await elements.addTextElement();

    const output = await page.locator('#zpl-output-raw').inputValue();
    expect(output).toContain('^CWM,E:PRESET.TTF');
    expect(output).not.toContain('~DY');

    let requestBody = '';
    await page.route('**/api.labelary.com/**', async route => {
      requestBody = route.request().postData() || '';
      await route.fulfill({ status: 200, contentType: 'image/png', body: buildSquarePngBuffer() });
    });
    const preview = new PreviewPanel(page);
    await preview.switchToAPIMode();
    await expect.poll(() => requestBody, { timeout: 10000 }).toContain('~DYE:PRESET,A,T,15896,,');
  });

  test('replaces an attached preview file from the specimen, keeping the ^CW path', async ({ page }) => {
    await page.goto('/?e2e=1');
    await openTab(page, 'font');
    await page.locator('#new-font-id').fill('M');
    await page.locator('#new-font-file').fill('E:PRESET.TTF');
    await page.locator('#add-custom-font-btn').click();

    const firstChooser = page.waitForEvent('filechooser');
    await page.locator('.attach-custom-font').click();
    await (await firstChooser).setFiles(path.resolve('src/fonts/OCRA.ttf'));
    const specimen = page.locator('.replace-preview-font');
    await expect(specimen).toHaveCSS('font-family', /zpl-custom-/);
    const firstFace = await specimen.evaluate(el => getComputedStyle(el).fontFamily);

    // Clicking the specimen re-opens the picker; the family is content-hashed,
    // so a different face proves the preview bytes were swapped.
    const secondChooser = page.waitForEvent('filechooser');
    await specimen.click();
    await (await secondChooser).setFiles(path.resolve('src/fonts/OCRB.ttf'));
    await expect(specimen).not.toHaveCSS('font-family', firstFace);
    await expect(page.locator('#custom-fonts-list')).toContainText('E:PRESET.TTF');

    await page.locator('#font-id').selectOption('M', { force: true });
    await page.locator('#font-id').dispatchEvent('change');
    const elements = new ElementsPanel(page);
    await elements.addTextElement();

    const output = await page.locator('#zpl-output-raw').inputValue();
    expect(output).toContain('^CWM,E:PRESET.TTF');
    expect(output).not.toContain('~DY');
  });

  test('drops element overrides to the label default when their font is removed', async ({ page }) => {
    await page.goto('/?e2e=1');
    await openTab(page, 'font');
    await page.locator('#new-font-id').fill('K');
    await page.locator('#new-font-file').fill('E:PRESET.TTF');
    await page.locator('#add-custom-font-btn').click();

    const elements = new ElementsPanel(page);
    await elements.addTextElement();
    await page.locator('#prop-font-id').selectOption('K');
    await expect(page.locator('#zpl-output-raw')).toHaveValue(/\^AKN,/);

    await openTab(page, 'font');
    await page.locator('.remove-custom-font').click();

    // The override can't survive its font: the panel already shows "Use label
    // default", and the output has to agree instead of emitting an unmapped ^AK.
    await expect(page.locator('#prop-font-id')).toHaveValue('');
    const output = await page.locator('#zpl-output-raw').inputValue();
    expect(output).toContain('^AAN,');
    expect(output).not.toContain('^AK');
    expect(output).not.toContain('^CWK');
  });

  test('resets the label default when the font it points at is removed', async ({ page }) => {
    await page.goto('/?e2e=1');
    await openTab(page, 'font');
    await page.locator('#new-font-id').fill('K');
    await page.locator('#new-font-file').fill('E:PRESET.TTF');
    await page.locator('#add-custom-font-btn').click();

    await page.locator('#font-id').selectOption('K', { force: true });
    await page.locator('#font-id').dispatchEvent('change');
    const elements = new ElementsPanel(page);
    await elements.addTextElement();
    expect(await page.locator('#zpl-output-raw').inputValue()).toContain('^CFK,');

    await openTab(page, 'font');
    await page.locator('.remove-custom-font').click();

    await expect(page.locator('#font-id')).toHaveValue('A');
    const output = await page.locator('#zpl-output-raw').inputValue();
    expect(output).toContain('^CFA,');
    expect(output).toContain('^AAN,');
    expect(output).not.toContain('^CWK');
  });

  test('downloads the uploaded font as a separate printer install file', async ({ page }) => {
    await page.goto('/');
    await openTab(page, 'font');
    const chooser = page.waitForEvent('filechooser');
    await page.locator('#upload-custom-font-btn').click();
    const fontPath = path.resolve('src/fonts/OCRA.ttf');
    await (await chooser).setFiles(fontPath);
    const pending = page.waitForEvent('download');
    await page.locator('.export-custom-font').click();
    const file = await pending;
    expect(file.suggestedFilename()).toBe('ocra-install.zpl');
    const bytes = await readFile(fontPath);
    const contents = await readFile(await file.path(), 'utf8');
    expect(contents.trim()).toBe(`~DYE:OCRA,A,T,${bytes.length},,${bytes.toString('hex').toUpperCase()}`);
    await expect(page.locator('#zpl-output-raw')).not.toHaveValue(/~DY/);
  });

  test('rejects empty, corrupt and oversized font uploads without registering a font', async ({ page }) => {
    await page.goto('/');
    await openTab(page, 'font');
    const upload = page.locator('#custom-font-upload');
    const error = page.locator('#custom-font-error');
    for (const [size, message] of [
      [0, 'between 1 byte and 10 MB'],
      [32, 'not a valid TrueType font'],
      [10 * 1024 * 1024 + 1, 'between 1 byte and 10 MB'],
    ] as const) {
      await upload.setInputFiles({ name: 'invalid.ttf', mimeType: 'font/ttf', buffer: Buffer.alloc(size) });
      await expect(error).toBeVisible();
      await expect(error).toContainText(message);
      await expect(page.locator('#custom-fonts-list .custom-font-file')).toHaveCount(0);
    }
    await upload.setInputFiles(path.resolve('src/fonts/OCRA.ttf'));
    await expect(error).toBeHidden();
    await expect(page.locator('#custom-fonts-list')).toContainText('Ready');
  });

  test('takes a font over the Labelary limit as canvas-only', async ({ page }) => {
    await page.goto('/?e2e=1');
    await page.locator('#custom-font-upload').setInputFiles({
      name: 'BIG.ttf', mimeType: 'font/ttf', buffer: buildOversizeTtf(),
    });
    // Accepted — 2 MB is the API preview threshold now, not the upload gate.
    await expect(page.locator('#custom-fonts-list')).toContainText('Canvas only');
    await expect(page.locator('#custom-fonts-list')).toContainText('too large for the Labelary preview');

    await page.locator('#font-id').selectOption('I', { force: true });
    await page.locator('#font-id').dispatchEvent('change');
    const elements = new ElementsPanel(page);
    await elements.addTextElement();
    expect(await page.locator('#zpl-output-raw').inputValue()).toContain('^CWI,E:BIG.TTF');

    let requestBody = '';
    await page.route('**/api.labelary.com/**', async route => {
      requestBody = route.request().postData() || '';
      await route.fulfill({ status: 200, contentType: 'image/png', body: buildSquarePngBuffer() });
    });
    const preview = new PreviewPanel(page);
    await preview.switchToAPIMode();
    await expect.poll(() => requestBody, { timeout: 10000 }).toContain('^XA');
    // Too big to travel: the API preview falls back to its own face.
    expect(requestBody).not.toContain('~DY');
  });

  test('uploads a font, keeps production ZPL compact, and embeds it in API preview', async ({ page }) => {
    await page.goto('/?e2e=1');
    await page.locator('#custom-font-upload').setInputFiles(
      path.resolve('src/fonts/OCRA.ttf'),
    );
    await expect(page.locator('#custom-fonts-list')).toContainText('Ready');
    await expect(page.locator('#font-id option[value="I"]')).toContainText('OCRA.ttf');

    await page.locator('#font-id').selectOption('I', { force: true });
    await page.locator('#font-id').dispatchEvent('change');
    const elements = new ElementsPanel(page);
    await elements.addTextElement();

    const output = await page.locator('#zpl-output-raw').inputValue();
    expect(output).toContain('^CWI,E:OCRA.TTF');
    expect(output).not.toContain('~DY');

    let requestBody = '';
    await page.route('**/api.labelary.com/**', async route => {
      requestBody = route.request().postData() || '';
      await route.fulfill({ status: 200, contentType: 'image/png', body: buildSquarePngBuffer() });
    });
    const preview = new PreviewPanel(page);
    await preview.switchToAPIMode();
    await expect.poll(() => requestBody, { timeout: 10000 }).toContain('~DYE:OCRA,A,T,15896,,');
    expect(requestBody.indexOf('~DY')).toBeLessThan(requestBody.indexOf('^XA'));
  });

  test('picks the label default font from a grouped specimen list', async ({ page }) => {
    await page.goto('/?e2e=1');
    await openTab(page, 'font');
    await page.locator('#font-picker .font-picker-trigger').click();

    const menu = page.locator('[data-menu-for="font-id"]');
    await expect(menu).toBeVisible();
    await expect(menu).toContainText('Scalable');
    await expect(menu).toContainText('Resident bitmap');
    // One row per built-in font, each carrying its cell metrics.
    await expect(menu.locator('.font-picker-option')).toHaveCount(16);
    await expect(menu.locator('[data-font-id="G"]')).toContainText('G · 60×40 · Resident bitmap');
    await expect(menu.locator('[data-font-id="V"]')).toContainText('V · 80×71 · Resident bitmap');
    // The specimen renders in the font's own bundled face, not the page font.
    await expect(menu.locator('[data-font-id="H"] span span').first())
      .toHaveCSS('font-family', /OCRA/);

    // The list scrolls past the fold. Repositioning on scroll must not re-insert the
    // menu — moving the node would snap the list back to the top on every wheel tick.
    const list = menu.locator('.font-picker-list');
    await list.evaluate(el => { el.scrollTop = 180; });
    await expect.poll(() => list.evaluate(el => el.scrollTop)).toBe(180);

    await menu.locator('[data-font-id="G"]').click();
    await expect(menu).toBeHidden();
    await expect(page.locator('#font-id')).toHaveValue('G');
    await expect(page.locator('#font-picker .font-picker-trigger')).toContainText('G · Bitmap');
    // Selecting through the popover runs the same wiring as the select did:
    // G's allowed sizes replace the previous font's grid.
    await expect(page.locator('#default-font-height')).toHaveValue('60');
  });

  test('paints the font picker menu at its final position on the first frame', async ({ page }) => {
    // Short enough that the menu flips above the trigger, which is where an
    // unplaced first frame is visible.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/?e2e=1');
    await openTab(page, 'font');

    const { onShow, settled } = await page.evaluate(async () => {
      const trigger = document.querySelector('#font-picker .font-picker-trigger') as HTMLElement;
      const menu = document.querySelector('#font-picker .font-picker-menu') as HTMLElement;
      const at = () => {
        const r = menu.getBoundingClientRect();
        return `${Math.round(r.x)},${Math.round(r.y)}`;
      };
      trigger.click();
      const onShow = at();
      await new Promise((r) => setTimeout(r, 200));
      return { onShow, settled: at() };
    });

    expect(onShow).toBe(settled);
  });

  test('closes the font picker on re-click, outside click and Escape', async ({ page }) => {
    await page.goto('/?e2e=1');
    await openTab(page, 'font');
    const trigger = page.locator('#font-picker .font-picker-trigger');
    const menu = page.locator('[data-menu-for="font-id"]');
    const chevron = page.locator('#font-picker .font-picker-chevron');

    for (const dismiss of [
      () => trigger.click(),
      () => page.mouse.click(5, 400),
      () => page.keyboard.press('Escape'),
    ]) {
      await trigger.click();
      await expect(menu).toBeVisible();
      await expect(trigger).toHaveAttribute('aria-expanded', 'true');
      await expect(chevron).toHaveClass(/rotate-180/);

      await dismiss();
      await expect(menu).toBeHidden();
      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
      await expect(chevron).not.toHaveClass(/rotate-180/);
    }
  });

  test('focuses the selected option when the font picker opens', async ({ page }) => {
    await page.goto('/?e2e=1');
    await openTab(page, 'font');
    await page.locator('#font-picker .font-picker-trigger').click();

    const focused = page.locator('[data-menu-for="font-id"] .font-picker-option:focus');
    await expect(focused).toHaveAttribute('aria-selected', 'true');
  });

  test('an imported ^CW collision overrides one resident row and removal restores it', async ({ page }) => {
    const zplOutput = new ZPLOutput(page);
    await page.goto('/?e2e=1');
    await zplOutput.openMoreActions();
    await page.locator('#import-zpl-btn').click();
    await page.locator('#zpl-import-input').fill([
      '^XA',
      '^CWP,R:PRESET.TTF',
      '^CFP,20,18',
      '^FO10,10^APN,20,18^FDTest^FS',
      '^XZ',
    ].join('\n'));
    await page.locator('#zpl-import-input').dispatchEvent('input');
    await page.locator('#zpl-import-confirm-btn').click();
    const warnings = page.locator('#zpl-import-warnings');
    if (await warnings.isVisible().catch(() => false)) {
      await page.locator('#zpl-import-confirm-btn').click();
    }

    await openTab(page, 'font');
    await page.locator('#font-picker .font-picker-trigger').click();
    const menu = page.locator('[data-menu-for="font-id"]');
    await expect(menu.locator('.font-picker-option')).toHaveCount(16);
    await expect(menu.locator('[data-font-id="P"]')).toContainText('P · PRESET · Overrides resident');
    await page.keyboard.press('Escape');

    await page.locator('.remove-custom-font[data-font-id="P"]').click();
    await expect(page.locator('#font-id')).toHaveValue('P');
    await page.locator('#font-picker .font-picker-trigger').click();
    await expect(menu.locator('[data-font-id="P"]')).toContainText('P · 20×18 · Resident bitmap');
    const output = await page.locator('#zpl-output-raw').inputValue();
    expect(output).toContain('^CFP,20,18');
    expect(output).not.toContain('^CWP');
  });

  test('flags a font with no preview file in the picker', async ({ page }) => {
    await page.goto('/?e2e=1');
    await openTab(page, 'font');
    await page.locator('#new-font-id').fill('M');
    await page.locator('#new-font-file').fill('E:PRESET.TTF');
    await page.locator('#add-custom-font-btn').click();

    await page.locator('#font-picker .font-picker-trigger').click();
    const row = page.locator('[data-menu-for="font-id"] [data-font-id="M"]');
    await expect(row).toContainText('M · PRESET · Declared ^CW');
    await expect(row).toContainText('No preview');

    // Attaching a preview file clears the chip and moves the row onto the real face.
    await page.keyboard.press('Escape');
    const chooser = page.waitForEvent('filechooser');
    await page.locator('.attach-custom-font').click();
    await (await chooser).setFiles(path.resolve('src/fonts/OCRA.ttf'));
    await expect(page.locator('#custom-fonts-list')).toContainText('Ready');

    await page.locator('#font-picker .font-picker-trigger').click();
    await expect(row).toContainText('M · PRESET · Embedded TTF');
    await expect(row).not.toContainText('No preview');
    await expect(row.locator('span span').first()).toHaveCSS('font-family', /zpl-custom-/);
  });

  test('renaming a font path refreshes both pickers', async ({ page }) => {
    await page.goto('/?e2e=1');
    const elements = new ElementsPanel(page);
    await elements.addTextElement();
    await openTab(page, 'font');
    await page.locator('#new-font-id').fill('M');
    await page.locator('#new-font-file').fill('E:PRESET.TTF');
    await page.locator('#add-custom-font-btn').click();

    await page.locator('.custom-font-file').click();
    await page.locator('#custom-fonts-list input[data-font-id="M"]').fill('E:RENAMED.TTF');
    await page.keyboard.press('Enter');

    // The rows carry the ^CW path, so both pickers have to be rebuilt — not just the list.
    await expect(page.locator('#custom-fonts-list')).toContainText('E:RENAMED.TTF');
    await expect(page.locator('.font-picker[data-select="font-id"] [data-font-id="M"]'))
      .toContainText('M · RENAMED · Declared ^CW');
    await expect(page.locator('.font-picker[data-select="prop-font-id"] [data-font-id="M"]'))
      .toContainText('M · RENAMED · Declared ^CW');
  });

  test('clears an element font override from the picker', async ({ page }) => {
    await page.goto('/?e2e=1');
    const elements = new ElementsPanel(page);
    await elements.addTextElement();

    const trigger = page.locator('.font-picker[data-select="prop-font-id"] .font-picker-trigger');
    const menu = page.locator('[data-menu-for="prop-font-id"]');
    await trigger.click();
    // The menu is parked on <body> while open: #properties-card carries a
    // backdrop-filter, which would otherwise become the containing block for the
    // fixed menu and push it off-screen.
    const viewport = page.viewportSize()!;
    const menuBox = (await menu.boundingBox())!;
    const triggerBox = (await trigger.boundingBox())!;
    const centreOffset = (menuBox.x + menuBox.width / 2) - (triggerBox.x + triggerBox.width / 2);
    expect(Math.abs(centreOffset)).toBeLessThan(1);
    expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(viewport.width);
    expect(menuBox.y).toBeLessThan(viewport.height);

    await menu.locator('[data-font-id="B"]').click();
    await expect(page.locator('#prop-font-id')).toHaveValue('B');
    await expect(page.locator('#zpl-output-raw')).toHaveValue(/\^ABN,/);

    // The first row hands the element back to the label default.
    await trigger.click();
    await expect(menu.locator('.font-picker-option').first()).toContainText('Use label default');
    await menu.locator('.font-picker-option').first().click();
    await expect(page.locator('#prop-font-id')).toHaveValue('');
    await expect(page.locator('#zpl-output-raw')).toHaveValue(/\^AAN,/);
  });

  // A declared-only ^CW font renders in the face the printer substitutes: the ^CF
  // font, or A when that is unresolvable too. Measured against Labelary at 8 dpmm
  // with ^FDHHHHHHHH — ^CFA/^CF0/^CFE each move the substituted face, ^CFI lands
  // on A, and the element's own ^A height always wins.
  test('renders a declared-only font in the substituted face, not a generic fallback', async ({ page }) => {
    await page.goto('/?e2e=1');
    const result = await page.evaluate(async () => {
      const { resolveFontMetrics } = await import('/src/utils/fontMetrics.js');
      const declared = [{ id: 'I', fontFile: 'R:TT0003M_.TTF' }];
      const element = { fontId: 'I', fontSize: 35, fontWidth: 0 };
      const shape = (m: any) => ({
        isBitmap: m.isBitmap,
        snappedHeight: m.snappedHeight,
        snappedWidth: m.snappedWidth,
        family: m.fontConfig.family,
      });
      return {
        // ^CFA,90: font A at magnification round(35/9)=4 → cap 7*4, advance 6*4.
        underA: shape(resolveFontMetrics(element, {
          fontId: 'A', defaultFontHeight: 90, customFonts: declared,
        }, 1)),
        // ^CFE,90: font E at magnification round(35/28)=1 → cap 20, advance 20.
        underE: shape(resolveFontMetrics(element, {
          fontId: 'E', defaultFontHeight: 90, customFonts: declared,
        }, 1)),
        // ^CFI,90 — the label default is declared-only too, so A.
        underSelf: shape(resolveFontMetrics(element, {
          fontId: 'I', defaultFontHeight: 90, customFonts: declared,
        }, 1)),
        // No ^A on the field: the substitute is drawn at the inherited height 90,
        // which is A at magnification 10 → cap 70.
        inherited: shape(resolveFontMetrics({ fontId: '', fontSize: 0, fontWidth: 0 }, {
          fontId: 'I', defaultFontHeight: 90, customFonts: declared,
        }, 1)),
        // ^FT math passes no customFonts on purpose, so the substitution must not
        // reach it — the printer holds a scalable TTF there (fieldAnchor.js).
        withoutCustomFonts: shape(resolveFontMetrics(element, {
          fontId: 'A', defaultFontHeight: 90,
        }, 1)),
      };
    });

    expect(result.underA).toMatchObject({ isBitmap: true, snappedHeight: 28, snappedWidth: 24 });
    expect(result.underA.family).toMatch(/Vera Sans Mono/);
    expect(result.underE).toMatchObject({ isBitmap: true, snappedHeight: 20, snappedWidth: 20 });
    expect(result.underSelf).toMatchObject({ isBitmap: true, snappedHeight: 28, snappedWidth: 24 });
    expect(result.inherited).toMatchObject({ isBitmap: true, snappedHeight: 70, snappedWidth: 60 });
    expect(result.withoutCustomFonts).toMatchObject({ isBitmap: false, snappedHeight: 35 });
  });

  // An id no font answers to (^A1, ^A9, ^AZ) hits the same wall: the printer's font
  // table has no entry, so it substitutes the ^CF font. Measured against Labelary at
  // 8 dpmm — under ^CF0 an ^A1 field is pixel-identical to ^A0, under ^CFE to ^AE.
  test('renders an unknown font id in the substituted face', async ({ page }) => {
    await page.goto('/?e2e=1');
    const result = await page.evaluate(async () => {
      const { resolveFontMetrics } = await import('/src/utils/fontMetrics.js');
      const element = { fontId: '1', fontSize: 20, fontWidth: 0 };
      const shape = (m: any) => ({ isBitmap: m.isBitmap, snappedHeight: m.snappedHeight });
      return {
        // ^CFA,9: font A at magnification round(20/9)=2 → cap 7*2.
        underA: shape(resolveFontMetrics(element, { fontId: 'A', defaultFontHeight: 9, customFonts: [] }, 1)),
        // ^CF0: the scalable model, no bitmap snap.
        under0: shape(resolveFontMetrics(element, { fontId: '0', defaultFontHeight: 9, customFonts: [] }, 1)),
        // ^CFE,28: font E at magnification round(20/28)=1 → cap 20.
        underE: shape(resolveFontMetrics(element, { fontId: 'E', defaultFontHeight: 28, customFonts: [] }, 1)),
        // No ^CW list to check the id against, so the caller gets no substitution
        // — the ^FT path relies on that.
        withoutCustomFonts: shape(resolveFontMetrics(element, { fontId: 'A', defaultFontHeight: 9 }, 1)),
      };
    });

    expect(result.underA).toEqual({ isBitmap: true, snappedHeight: 14 });
    expect(result.under0).toEqual({ isBitmap: false, snappedHeight: 20 });
    expect(result.underE).toEqual({ isBitmap: true, snappedHeight: 20 });
    expect(result.withoutCustomFonts).toEqual({ isBitmap: false, snappedHeight: 20 });
  });

  test('leaves an embedded font on its own face', async ({ page }) => {
    await page.goto('/?e2e=1');
    const result = await page.evaluate(async () => {
      const { resolveFontMetrics } = await import('/src/utils/fontMetrics.js');
      const metrics = resolveFontMetrics({ fontId: 'I', fontSize: 35, fontWidth: 0 }, {
        fontId: 'A',
        defaultFontHeight: 90,
        customFonts: [{
          id: 'I',
          fontFile: 'R:TT0003M_.TTF',
          source: { data: 'AAEAAA==', sha256: 'a'.repeat(64) },
        }],
      }, 1);
      return {
        isBitmap: metrics.isBitmap,
        snappedHeight: metrics.snappedHeight,
        family: metrics.fontConfig.family,
      };
    });

    // Embedded fonts keep the downloaded-TTF model: em sizing, no bitmap snap.
    expect(result).toMatchObject({ isBitmap: false, snappedHeight: 35 });
    expect(result.family).toMatch(/zpl-custom-a{64}/);
  });

  // The substitution is a drawing decision, never an emit decision: the printer
  // really does hold R:TT0003M_.TTF, so 35 must not snap to the substitute's
  // magnification grid (font A would push it to 36).
  test('emits a declared-only font unchanged through a round-trip', async ({ page }) => {
    const zplOutput = new ZPLOutput(page);
    await page.goto('/?e2e=1');
    await zplOutput.openMoreActions();
    await page.locator('#import-zpl-btn').click();
    await expect(page.locator('#zpl-import-modal')).toBeVisible();
    await page.locator('#zpl-import-input').fill([
      '^XA',
      '^CWI,R:TT0003M_.TTF',
      '^CFA,90',
      '^FO5,30^AIN,35^FB634,1,0,C,9999^FD{department}\\&^FS',
      '^XZ',
    ].join('\n'));
    await page.locator('#zpl-import-input').dispatchEvent('input');
    await page.locator('#zpl-import-confirm-btn').click();
    const warnings = page.locator('#zpl-import-warnings');
    if (await warnings.isVisible().catch(() => false)) {
      await page.locator('#zpl-import-confirm-btn').click();
    }
    await expect(page.locator('#elements-list .element-item')).toHaveCount(1);

    const output = await page.locator('#zpl-output-raw').inputValue();
    expect(output).toContain('^CWI,R:TT0003M_.TTF');
    expect(output).toContain('^CFA,90');
    expect(output).toContain('^FO5,30^AIN,35^FB634,1,0,C,9999');
  });

  // A template can come from anywhere the editor doesn't control — a share URL,
  // a file, a gallery handoff — so none of its font metadata may reach the
  // specimen markup as anything but text.
  test('renders a font whose metadata is markup as inert text', async ({ page }) => {
    const breakout = `x'"><img src=x onerror="window.__xss=1">`;
    await page.addInitScript((payload) => {
      sessionStorage.setItem('gallery_template', payload);
    }, JSON.stringify({
      elements: [{ type: 'TEXT', x: 30, y: 30, content: 'hi', fontSize: 20, fontWidth: 20, fontId: 'M' }],
      labelSettings: {
        width: 100, height: 50, dpmm: 8,
        customFonts: [{
          id: 'M',
          fontFile: `E:EVIL.TTF" onmouseover="window.__xss=1`,
          source: { fileName: `evil.ttf${breakout}`, mimeType: 'font/ttf', size: 4, sha256: breakout, data: 'AAEAAA==' },
        }],
      },
    }));
    await page.goto('/?e2e=1');
    await openTab(page, 'font');

    const specimen = page.locator('.replace-preview-font');
    await expect(specimen).toBeVisible();
    expect(await specimen.getAttribute('onmouseover')).toBeNull();
    await expect(page.locator('#custom-fonts-list img')).toHaveCount(0);
    // The hash isn't a digest, so it names no face: the specimen falls back
    // instead of carrying the crafted string into the style attribute.
    await expect(specimen).toHaveCSS('font-family', /^"?zpl-custom-unverified"?, Arial/);
    await page.locator('#custom-fonts-list').hover();
    expect(await page.evaluate(() => (window as any).__xss)).toBeUndefined();
  });
});
