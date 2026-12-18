import { test, expect, Page } from '../fixtures';
import { ElementsPanel, ZPLOutput, buildSquarePngBuffer, openTab } from '../page-objects';

const dg = '~DGE:LOGO.GRF,8,1,FF80402010080402';

async function paste(page: Page, zpl: string) {
  await page.goto('/?e2e=1');
  await new ZPLOutput(page).openMoreActions();
  await page.locator('#import-zpl-btn').click();
  await page.locator('#zpl-import-input').fill(zpl);
  await page.locator('#zpl-import-input').dispatchEvent('input');
  await page.locator('#zpl-import-confirm-btn').click();
  if (await page.locator('#zpl-import-warnings').isVisible()) await page.locator('#zpl-import-confirm-btn').click();
  await expect(page.locator('#elements-list .element-item')).toHaveCount(1);
  await openTab(page, 'layers');
  await page.locator('#elements-list .element-item').click();
}

test('imported graphic dimensions cannot create executable markup', async ({ page }) => {
  await page.goto('/?e2e=1');
  const template = { elements: [], labelSettings: { width: 100, height: 50, dpmm: 8,
    storedGraphics: [{ path: 'R:LOGO.GRF', source: {
      widthDots: '<img src="data:," onerror="window.graphicMarkupExecuted=true">', heightDots: 8,
    } }],
  } };
  await page.locator('#import-file').setInputFiles({ name: 'dimensions.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(template)) });
  await expect(page.locator('#stored-graphics-list')).toContainText('R:LOGO.GRF');
  await expect(page.locator('#stored-graphics-list img')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).graphicMarkupExecuted)).toBeUndefined();
});

test('same-size image replacement invalidates every graphic cache', async ({ page }) => {
  await page.goto('/?e2e=1');
  const result = await page.evaluate(async () => {
    // @ts-ignore Browser-native module paths.
    const u = await import('/src/utils/storedGraphics.js');
    // @ts-ignore Browser-native module paths.
    const { StoredGraphicsManager } = await import('/src/ui/StoredGraphicsManager.js');
    const make = (value: number) => ({ path: 'R:CHECK.GRF', source: u.graphicSourceFromBitmap({
      bytes: new Uint8Array(8).fill(value), widthDots: 8, heightDots: 8, bytesPerRow: 1,
    }) });
    const a = make(255), b = make(0);
    const el: any = { graphicPath: a.path, recall: 'XG', magX: 1, magY: 1 };
    const manager = new StoredGraphicsManager({}, {});
    const thumbnail = manager.thumbnail(a), download = u.formatGraphicDownload(a);
    const signature = u.graphicPreambleSignature([el], { storedGraphics: [a] });
    u.syncRecallGraphics([el], { storedGraphics: [a] });
    u.syncRecallGraphics([el], { storedGraphics: [b] });
    return { byte: el.bytes[0], thumbnail: thumbnail !== manager.thumbnail(b),
      download: download !== u.formatGraphicDownload(b),
      signature: signature !== u.graphicPreambleSignature([el], { storedGraphics: [b] }) };
  });
  expect(result).toEqual({ byte: 0, thumbnail: true, download: true, signature: true });
});

for (const anchor of ['^FT50,100', '^FT50,100,1', '^FO50,100,1']) {
  for (const recall of ['^XGE:LOGO.GRF,4,3', '^IME:LOGO.GRF']) {
    test(`preserves ${anchor} with ${recall} and a trailing download`, async ({ page }) => {
      const field = `${anchor}${recall}^FS`;
      await paste(page, `^XA${field}${dg}^XZ`);
      await expect(page.locator('#zpl-output-raw')).toHaveValue(new RegExp(field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      const modelZpl = await page.evaluate(() => (window as any).appState.elements[0].render());
      expect(modelZpl).toBe(field);
    });
  }
}

test('unresolved typeset anchor stays stable when an image is attached', async ({ page }) => {
  const field = '^FT100,100,1^XGR:LOGO.GRF,2,3^FS';
  await paste(page, `^XA${field}^XZ`);
  expect(await page.locator('#zpl-output-raw').inputValue()).toContain(field);
  await page.locator('#prop-graphic-open-panel').click();
  const chooser = page.waitForEvent('filechooser');
  await openTab(page, 'graphics');
  await page.locator('.attach-stored-graphic').click();
  await (await chooser).setFiles({ name: 'logo.png', mimeType: 'image/png', buffer: buildSquarePngBuffer() });
  await expect(page.locator('#stored-graphics-list')).toContainText('Image attached');
  expect(await page.locator('#zpl-output-raw').inputValue()).toContain(field);
  expect(await page.evaluate(() => {
    const el = (window as any).appState.elements[0];
    return [el.x, el.y, el.widthDots, el.heightDots];
  })).toEqual([68, 52, 32, 48]);
});

test('printer-search recalls use E: for preview while omitting the drive in output', async ({ page }) => {
  await paste(page, `${dg}^XA^FO50,50^XGLOGO.GRF,1,1^FS^XZ`);
  expect(await page.locator('#zpl-output-raw').inputValue()).toContain('^XGLOGO.GRF,1,1^FS');
  const result = await page.evaluate(async () => {
    // @ts-ignore Browser-native module paths.
    const { buildGraphicDownloadPreamble } = await import('/src/utils/storedGraphics.js');
    const state = (window as any).appState;
    return { bytes: [...state.elements[0].bytes], preamble: buildGraphicDownloadPreamble(state.elements, state.labelSettings) };
  });
  expect(result.bytes).toEqual([255,128,64,32,16,8,4,2]);
  expect(result.preamble).toMatch(/^~DGE:LOGO.GRF,/);
});

test('inlining preserves unequal magnification and printed pixels', async ({ page }) => {
  await paste(page, `${dg}^XA^FO50,50^XGE:LOGO.GRF,4,3^FS^XZ`);
  await page.locator('#prop-graphic-inline').click();
  const result = await page.evaluate(() => {
    const el = (window as any).appState.elements[0];
    return { width: el.widthDots, height: el.heightDots, row: el.bytesPerRow, bytes: [...el.bytes] };
  });
  expect([result.width, result.height, result.row]).toEqual([32,24,4]);
  expect(result.bytes.slice(0,12)).toEqual(new Array(12).fill(255));
  expect(result.bytes.slice(12,24)).toEqual([240,0,0,0,240,0,0,0,240,0,0,0]);
});

for (const orientation of ['R', 'I', 'B']) {
  test(`moving an image rotated ${orientation} preserves print and editable round-trip`, async ({ page }) => {
    await page.goto('/?e2e=1');
    await new ElementsPanel(page).addGraphicElement(buildSquarePngBuffer());
    await openTab(page, 'layers');
    await page.locator('#elements-list .element-item').click();
    await page.locator(`#properties-panel [data-orientation="${orientation}"]`).click();
    const before = await page.evaluate(() => (window as any).appState.elements[0].render());
    await page.locator('#prop-graphic-to-storage').click();
    const downloadedRaster = await page.evaluate(async () => {
      // @ts-ignore Browser-native module paths.
      const { graphicBitmap } = await import('/src/utils/storedGraphics.js');
      // @ts-ignore Browser-native module paths.
      const { GraphicFieldElement } = await import('/src/elements/GraphicFieldElement.js');
      const state = (window as any).appState, el = state.elements[0];
      return new GraphicFieldElement(el.x, el.y, graphicBitmap(state.labelSettings.storedGraphics[0])).render();
    });
    expect(downloadedRaster).toBe(before);
    await page.locator('#prop-graphic-inline').click();
    expect(await page.evaluate(() => (window as any).appState.elements[0].render())).toBe(before);
    await expect(page.locator('#prop-graphic-width')).toBeEnabled();
  });
}

test('scale editing retains focus, supports 10 and updates physical dimensions', async ({ page }) => {
  await paste(page, `${dg}^XA^FO50,50^XGE:LOGO.GRF,4,4^FS^XZ`);
  const input = page.getByLabel('Horizontal scale', { exact: true });
  await input.focus();
  await input.press('ArrowUp');
  await input.press('ArrowUp');
  await expect(input).toHaveValue('6');
  await expect(input).toBeFocused();
  await input.fill('');
  await input.pressSequentially('10');
  await expect(input).toHaveValue('10');
  await expect(input).toBeFocused();
  await expect(page.locator('#prop-graphic-size-caption')).toContainText('10× horizontal');
  await expect(page.locator('#prop-graphic-size-caption')).toContainText('80×80 dots · 10×10 mm');
});

test('Graphics opens beside the canvas and exposes usage and keyboard actions', async ({ page }, testInfo) => {
  await paste(page, `${dg}^XA^FO50,50^XGE:LOGO.GRF,4,4^FS^XZ`);
  await page.locator('#label-canvas').scrollIntoViewIfNeeded();
  const before = await page.locator('#label-canvas').boundingBox();
  await page.locator('#prop-graphic-manage').click();
  await expect(page.locator('#stored-graphics-list')).toBeVisible();
  const after = await page.locator('#label-canvas').boundingBox();
  expect(after?.y).toBeCloseTo(before!.y, 0);
  const list = page.locator('#stored-graphics-list');
  await expect(list).toContainText('Used by 1 element');
  await expect(list.getByRole('button', { name: 'Download install ZPL' })).toBeVisible();
  await expect(list.getByRole('button', { name: 'Replace image for E:LOGO.GRF' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('graphics-panel.png') });
  await list.getByRole('button', { name: 'Rename E:LOGO.GRF' }).focus();
  await page.keyboard.press('Enter');
  await expect(list.getByLabel('Graphic path')).toBeFocused();
  await list.getByLabel('Graphic path').press('Escape');
  await expect(list.getByRole('button', { name: 'Rename E:LOGO.GRF' })).toBeVisible();
});

test('Manage Graphics reopens a collapsed panel in dark mode', async ({ page }, testInfo) => {
  await paste(page, `${dg}^XA^FO50,50^XGE:LOGO.GRF,4,4^FS^XZ`);
  await page.locator('#theme-toggle-btn').click();
  const railButton = page.locator('#fs-icon-rail [data-fs-tab="graphics"]');
  await railButton.click();
  await railButton.click();
  await expect(page.locator('#view-editor')).toHaveClass(/fs-rail-collapsed/);
  await page.locator('#prop-graphic-manage').click();
  await expect(page.locator('#view-editor')).not.toHaveClass(/fs-rail-collapsed/);
  await expect(page.locator('.export-stored-graphic')).toBeVisible();
  await expect(page.locator('#label-canvas')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('graphics-dark.png') });
});

// ZB64 covers ~DG as it does ^GF; Labelary prints a :Z64: download recalled by ^XG.
for (const payload of [':Z64:eJz73+CgIMDBwgQADgIB/g==', ':B64:/4BAIBAIBAI=']) {
  test(`decodes a ~DG ${payload.slice(0, 5)} download`, async ({ page }) => {
    await page.goto('/?e2e=1');
    const result = await page.evaluate(async (zpl) => {
      // @ts-ignore Browser-native module paths.
      const { ZPLParser } = await import('/src/services/ZPLParser.js');
      const parsed = new ZPLParser().parse(zpl);
      const source = parsed.labelSettings.storedGraphics?.[0]?.source;
      return { warnings: parsed.warnings.length, data: source?.data, heightDots: source?.heightDots };
    }, `~DGE:LOGO.GRF,8,1,${payload}\n^XA^FO0,0^XGE:LOGO.GRF,1,1^FS^XZ`);
    expect(result).toEqual({ warnings: 0, data: '/4BAIBAIBAI=', heightDots: 8 });
  });
}
