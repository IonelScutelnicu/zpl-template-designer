import { test, expect, Page } from '../fixtures';
import { ElementsPanel, ZPLOutput, buildSquarePngBuffer, openTab } from '../page-objects';

// An 8x8 all-black GRF: 8 bytes, 1 byte per row.
const SOLID_DG = '~DGR:LOGO.GRF,8,1,FFFFFFFFFFFFFFFF';

/** Import a ZPL string through the paste modal. */
async function pasteZPL(page: Page, zpl: string, expectedElements: number): Promise<void> {
  const zplOutput = new ZPLOutput(page);
  await zplOutput.openMoreActions();
  await page.locator('#import-zpl-btn').click();
  await expect(page.locator('#zpl-import-modal')).toBeVisible();
  await page.locator('#zpl-import-input').fill(zpl);
  await page.locator('#zpl-import-input').dispatchEvent('input');
  await page.locator('#zpl-import-confirm-btn').click();
  const warnings = page.locator('#zpl-import-warnings');
  if (await warnings.isVisible().catch(() => false)) {
    await page.locator('#zpl-import-confirm-btn').click();
  }
  await expect(page.locator('#elements-list .element-item')).toHaveCount(expectedElements, { timeout: 5000 });
}

async function openGraphicsPanel(page: Page): Promise<void> {
  await openTab(page, 'graphics');
}

test.describe('Stored graphics (~DG / ^XG / ^IM)', () => {
  test('decodes ~DG into graphic storage and recalls it with ^XG', async ({ page }) => {
    await page.goto('/?e2e=1');
    await pasteZPL(page, `${SOLID_DG}\n^XA\n^FO50,50^XGR:LOGO.GRF,4,4^FS\n^XZ`, 1);

    await openGraphicsPanel(page);
    await expect(page.locator('#stored-graphics-list')).toContainText('R:LOGO.GRF');
    await expect(page.locator('#stored-graphics-list')).toContainText('8×8 dots');
    await expect(page.locator('#stored-graphics-list')).toContainText('Image attached');

    // The reference round-trips; the payload is never re-emitted into the label.
    const zpl = await page.locator('#zpl-output-raw').inputValue();
    expect(zpl).toContain('^FO50,50^XGR:LOGO.GRF,4,4^FS');
    expect(zpl).not.toContain('~DG');
    expect(zpl).not.toContain('^GFA');

    // Magnification drives the element's size on the canvas: 8x8 at 4x.
    const bounds = await page.evaluate(() => {
      const el = (window as any).appState.elements[0];
      return { w: el.widthDots, h: el.heightDots, path: el.graphicPath, recall: el.recall };
    });
    expect(bounds).toEqual({ w: 32, h: 32, path: 'R:LOGO.GRF', recall: 'XG' });
  });

  test('turns an unresolved ^XG into a placeholder the user can fill in later', async ({ page }) => {
    await page.goto('/?e2e=1');
    await pasteZPL(page, '^XA\n^FO10,10^XGR:DHL.GRF,1,1^FS\n^XZ', 1);

    await openGraphicsPanel(page);
    const list = page.locator('#stored-graphics-list');
    await expect(list).toContainText('R:DHL.GRF');
    await expect(list).toContainText('No image');
    await expect(list.locator('.attach-stored-graphic')).toBeVisible();
    // Nothing was dropped: the reference survives a round-trip unchanged.
    expect(await page.locator('#zpl-output-raw').inputValue()).toContain('^XGR:DHL.GRF,1,1^FS');

    // Attaching an image resolves every element that names it.
    const chooser = page.waitForEvent('filechooser');
    await list.locator('.attach-stored-graphic').click();
    await (await chooser).setFiles({ name: 'dhl.png', mimeType: 'image/png', buffer: buildSquarePngBuffer() });
    await expect(list).toContainText('Image attached');
    await expect(list).toContainText('16×16 dots');

    const resolved = await page.evaluate(() => {
      const el = (window as any).appState.elements[0];
      return { w: el.widthDots, h: el.heightDots, hasBytes: !!el.bytes };
    });
    expect(resolved).toEqual({ w: 16, h: 16, hasBytes: true });
  });

  test('round-trips ^IM without magnification parameters', async ({ page }) => {
    await page.goto('/?e2e=1');
    await pasteZPL(page, `${SOLID_DG}\n^XA\n^FO20,20^IMR:LOGO.GRF^FS\n^XZ`, 1);

    expect(await page.locator('#zpl-output-raw').inputValue()).toContain('^FO20,20^IMR:LOGO.GRF^FS');

    // ^IM recalls at 1:1, so the element takes the stored bitmap's own size.
    await openTab(page, 'layers');
    await page.locator('#elements-list .element-item').first().click();
    await expect(page.locator('#prop-graphic-recall')).toHaveValue('IM');
    await expect(page.locator('#prop-graphic-mag-x')).toHaveCount(0);
    expect(await page.evaluate(() => {
      const el = (window as any).appState.elements[0];
      return [el.widthDots, el.heightDots];
    })).toEqual([8, 8]);

    // Switching to ^XG brings the magnification controls back.
    await page.locator('#prop-graphic-recall').selectOption('XG');
    await expect(page.locator('#prop-graphic-mag-x')).toBeVisible();
    expect(await page.locator('#zpl-output-raw').inputValue()).toContain('^XGR:LOGO.GRF,1,1^FS');
  });

  test('switching the recall source keeps its scale and updates dimensions and usage', async ({ page }) => {
    await page.goto('/');
    await pasteZPL(page, SOLID_DG + '\n~DGR:WIDE.GRF,8,2,FFFFFFFFFFFFFFFF\n' +
      '^XA^FO50,50^XGR:LOGO.GRF,2,2^FS^XZ', 1);
    await new ElementsPanel(page).selectElementByIndex(0);
    const source = page.locator('#prop-graphic-source');
    const size = page.locator('#prop-graphic-size-caption');
    await expect(size).toContainText('16×16 dots');
    await source.selectOption('R:WIDE.GRF');
    await expect(size).toContainText('32×8 dots');
    await expect(page.locator('#zpl-output-raw')).toHaveValue(/\^FO50,50\^XGR:WIDE\.GRF,2,2/);
    await openGraphicsPanel(page);
    await expect(page.locator('#stored-graphics-list')).toContainText(/WIDE\.GRF.*Used by 1 element/s);
  });

  test('clamps magnification to the 1-10 ^XG range', async ({ page }) => {
    await page.goto('/?e2e=1');
    await pasteZPL(page, `${SOLID_DG}\n^XA\n^FO50,50^XGR:LOGO.GRF,4,4^FS\n^XZ`, 1);
    await openTab(page, 'layers');
    await page.locator('#elements-list .element-item').first().click();

    await page.locator('#prop-graphic-mag-x').fill('7');
    await expect(page.locator('#zpl-output-raw')).toHaveValue(/\^XGR:LOGO\.GRF,7,7\^FS/);
    // Locked by default, so Y followed X.
    await expect(page.locator('#prop-graphic-mag-y')).toHaveValue('7');

    await page.locator('#prop-graphic-mag-x').fill('99');
    await expect(page.locator('#zpl-output-raw')).toHaveValue(/\^XGR:LOGO\.GRF,10,10\^FS/);
  });

  test('uploads, renames and exports a stored graphic', async ({ page }) => {
    await page.goto('/?e2e=1');
    await openGraphicsPanel(page);

    const chooser = page.waitForEvent('filechooser');
    await openTab(page, 'graphics');
    await page.locator('#upload-stored-graphic-btn').click();
    await (await chooser).setFiles({ name: 'MyLogo.png', mimeType: 'image/png', buffer: buildSquarePngBuffer() });

    const list = page.locator('#stored-graphics-list');
    await expect(list).toContainText('R:MYLOGO.GRF');
    await expect(list).toContainText('16×16 dots');

    // Placing it creates a ^XG element.
    await list.locator('.place-stored-graphic').click();
    await expect(page.locator('#zpl-output-raw')).toHaveValue(/\^XGR:MYLOGO\.GRF,1,1\^FS/);

    // A rename travels to every element that recalls the graphic.
    await list.locator('.stored-graphic-path').click();
    await list.locator('input[type="text"]').fill('E:BRAND.GRF');
    await list.locator('input[type="text"]').press('Enter');
    await expect(page.locator('#zpl-output-raw')).toHaveValue(/\^XGE:BRAND\.GRF,1,1\^FS/);

    // The download is the printer-install command, and only that.
    const download = page.waitForEvent('download');
    await list.locator('.export-stored-graphic').click();
    const saved = await download;
    expect(saved.suggestedFilename()).toBe('brand-install.zpl');
    const stream = await saved.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    const contents = Buffer.concat(chunks).toString('utf8');
    expect(contents.startsWith('~DGE:BRAND.GRF,32,2,')).toBe(true);
    expect(contents).not.toContain('^XA');
  });

  test('removing a shared graphic confirms all recalls and restores them in one undo', async ({ page }) => {
    await page.goto('/');
    await pasteZPL(page, SOLID_DG + '\n^XA^FO20,20^XGR:LOGO.GRF,2,2^FS' +
      '^FO60,60^IMR:LOGO.GRF^FS^FO100,100^GB80,40,2^FS^XZ', 3);
    await openGraphicsPanel(page);
    const list = page.locator('#stored-graphics-list');
    const remove = list.getByRole('button', { name: 'Remove R:LOGO.GRF' });
    const output = page.locator('#zpl-output-raw');
    const original = await output.inputValue();
    const layers = page.locator('#elements-list .element-item');

    await remove.click();
    await expect(page.locator('#confirm-message')).toContainText('2 elements on this label recall R:LOGO.GRF');
    await page.locator('#confirm-cancel-btn').click();
    await expect(list).toContainText('Used by 2 elements');
    await expect(layers).toHaveCount(3);
    await expect(output).toHaveValue(original);
    await expect(page.locator('#undo-btn')).toBeDisabled();

    await remove.click();
    await page.locator('#confirm-ok-btn').click();
    await expect(list).toContainText('No stored graphics');
    await expect(layers).toHaveCount(1);
    await expect(output).toHaveValue(/\^FO100,100\^GB80,40,2/);
    await expect(output).not.toHaveValue(/LOGO\.GRF/);

    await page.locator('#undo-btn').click();
    await expect(list).toContainText('Used by 2 elements');
    await expect(list).toContainText('Image attached');
    await expect(layers).toHaveCount(3);
    await expect(output).toHaveValue(original);
    await page.locator('#redo-btn').click();
    await expect(layers).toHaveCount(1);
    await expect(list).toContainText('No stored graphics');
  });

  test('rejects a path that is not a valid printer graphic path', async ({ page }) => {
    await page.goto('/?e2e=1');
    await openGraphicsPanel(page);
    await page.locator('#new-graphic-path').fill('not a path!');
    await openTab(page, 'graphics');
    await page.locator('#add-stored-graphic-btn').click();
    await expect(page.locator('#stored-graphic-error')).toContainText('R:LOGO.GRF');
    await expect(page.locator('#stored-graphics-list')).toContainText('No stored graphics');
  });

  test('moves an inline ^GF image into storage as one undoable step', async ({ page }) => {
    await page.goto('/?e2e=1');
    const elements = new ElementsPanel(page);
    await elements.addGraphicElement(buildSquarePngBuffer());
    await expect(page.locator('#zpl-output-raw')).toHaveValue(/\^GFA,/);

    await openTab(page, 'layers');
    await page.locator('#elements-list .element-item').first().click();
    await page.locator('#prop-graphic-to-storage').click();

    await expect(page.locator('#zpl-output-raw')).toHaveValue(/\^XGR:IMAGE\.GRF,1,1\^FS/);
    expect(await page.locator('#zpl-output-raw').inputValue()).not.toContain('^GFA');
    await openGraphicsPanel(page);
    await expect(page.locator('#stored-graphics-list')).toContainText('R:IMAGE.GRF');

    // One history entry covers both the store write and the element rewrite.
    // The commit is debounced, so wait for it to land before undoing.
    await expect.poll(() => page.evaluate(
      () => (window as any).appState.history.entries.at(-1)?.label
    ), { timeout: 5000 }).toContain('R:IMAGE.GRF');
    await page.keyboard.press('Control+z');
    await expect(page.locator('#zpl-output-raw')).toHaveValue(/\^GFA,/);
    await expect(page.locator('#stored-graphics-list')).toContainText('No stored graphics');
  });

  test('opens the Graphics panel on the graphic it just stored', async ({ page }) => {
    await page.goto('/?e2e=1');
    const elements = new ElementsPanel(page);
    await elements.addGraphicElement(buildSquarePngBuffer());
    await openTab(page, 'layers');
    await page.locator('#elements-list .element-item').first().click();

    // Another tab is showing; moving to storage is what opens Graphics.
    const list = page.locator('#stored-graphics-list');
    await expect(list).toBeHidden();
    await page.locator('#prop-graphic-to-storage').click();

    await expect(list).toBeVisible();
    await expect(page.locator('#stored-graphics-list')).toContainText('R:IMAGE.GRF');
    // The new row is flagged so it is findable in a long list.
    await expect(page.locator('#stored-graphics-list .stored-graphic-flash')).toHaveCount(1);
    await expect(page.locator('#toast-host')).toContainText('R:IMAGE.GRF');
  });

  test('inlines a stored graphic back onto the element without a file', async ({ page }) => {
    await page.goto('/?e2e=1');
    const elements = new ElementsPanel(page);
    await elements.addGraphicElement(buildSquarePngBuffer());
    await openTab(page, 'layers');
    await page.locator('#elements-list .element-item').first().click();
    const before = await page.locator('#zpl-output-raw').inputValue();

    await page.locator('#prop-graphic-to-storage').click();
    await expect(page.locator('#zpl-output-raw')).toHaveValue(/\^XGR:IMAGE\.GRF,1,1\^FS/);

    // Reverting needs no upload: no file chooser, and the ^GF bytes come back
    // byte for byte from the store.
    await page.locator('#prop-graphic-inline').click();
    await expect(page.locator('#zpl-output-raw')).toHaveValue(/\^GFA,/);
    expect(await page.locator('#zpl-output-raw').inputValue()).toBe(before);

    // The graphic itself stays in storage, and the element is editable again.
    await expect(page.locator('#stored-graphics-list')).toContainText('R:IMAGE.GRF');
    await expect(page.locator('#prop-graphic-threshold')).toBeEnabled();
    await expect(page.locator('#prop-graphic-width')).toBeEnabled();
  });

  test('inlines a ~DG-only graphic as a fixed bitmap and says so', async ({ page }) => {
    await page.goto('/?e2e=1');
    await pasteZPL(page, `${SOLID_DG}
^XA
^FO50,50^XGR:LOGO.GRF,1,1^FS
^XZ`, 1);
    await openTab(page, 'layers');
    await page.locator('#elements-list .element-item').first().click();

    // No original image behind an imported ~DG, so the panel warns before the click.
    await expect(page.locator('#prop-graphic-inline')).toBeVisible();
    await expect(page.locator('#properties-panel')).toContainText('width and threshold stay fixed');

    await page.locator('#prop-graphic-inline').click();
    await expect(page.locator('#zpl-output-raw')).toHaveValue(/\^GFA,8,8,1,/);
    // Bitmap preserved, tuning disabled — a parsed graphic, not a broken one.
    await expect(page.locator('#properties-panel input[type="range"]')).toBeDisabled();
    await expect(page.locator('#properties-panel')).toContainText('original image unavailable');
  });

  test('snaps a handle drag to whole magnification steps', async ({ page }) => {
    await page.goto('/?e2e=1');
    // Start at 5x so the drag can go both up and down: an 8x8 source reaches
    // 8, 16, 24 ... 80 dots and nothing in between.
    await pasteZPL(page, `${SOLID_DG}
^XA
^FO50,50^XGR:LOGO.GRF,5,5^FS
^XZ`, 1);
    await openTab(page, 'layers');
    await page.locator('#elements-list .element-item').first().click();

    const canvas = page.locator('#label-canvas');
    await canvas.scrollIntoViewIfNeeded();
    const box = (await canvas.boundingBox())!;
    // The canvas is sized in dots x zoom but laid out in CSS pixels, so the
    // on-screen pixels-per-dot comes from the rendered box, not from `scale`.
    const labelDots = await page.evaluate(() => {
      const ls = (window as any).appState.labelSettings;
      return ls.width * ls.dpmm;
    });
    const perDot = box.width / labelDots;
    const at = (dx: number, dy: number) => ({ x: box.x + dx * perDot, y: box.y + dy * perDot });

    // Grab the bottom-right handle of the 40x40 element at 50,50.
    const start = at(90, 90);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    const end = at(74, 74); // drag inward, toward 3x
    await page.mouse.move(end.x, end.y, { steps: 10 });

    // Mid-drag the readout names the step, so a drag that lands on the same
    // magnification does not read as a dead handle.
    const badge = await page.evaluate(() => (window as any).canvasRenderer.resizeBadge?.text);
    expect(badge).toMatch(/^\dx · \d+x\d+ dots/);

    await page.mouse.up();

    const mag = await page.evaluate(() => {
      const el = (window as any).appState.elements[0];
      return { magX: el.magX, magY: el.magY, w: el.widthDots, h: el.heightDots };
    });
    expect(mag.magX).toBe(3);                  // snapped, not 24.x dots
    expect(mag.magY).toBe(3);                  // aspect locked by default
    expect(mag.w).toBe(8 * mag.magX);          // exactly a whole multiple
    expect(mag.h).toBe(8 * mag.magY);
    await expect(page.locator('#zpl-output-raw')).toHaveValue(/\^XGR:LOGO\.GRF,3,3\^FS/);
    // The readout is transient — it must not survive the drag.
    expect(await page.evaluate(() => (window as any).canvasRenderer.resizeBadge)).toBeNull();
  });

  test('keeps the opposite corner pinned when dragging a top handle', async ({ page }) => {
    await page.goto('/?e2e=1');
    // 5x of an 8x8 source: a 40x40 element with its bottom-right corner at 90,240.
    // Placed well down the label so the top handles clear the sticky header.
    await pasteZPL(page, `${SOLID_DG}
^XA
^FO50,200^XGR:LOGO.GRF,5,5^FS
^XZ`, 1);
    await openTab(page, 'layers');
    await page.locator('#elements-list .element-item').first().click();

    const canvas = page.locator('#label-canvas');
    await canvas.scrollIntoViewIfNeeded();
    const box = (await canvas.boundingBox())!;
    const labelDots = await page.evaluate(() => {
      const ls = (window as any).appState.labelSettings;
      return ls.width * ls.dpmm;
    });
    const perDot = box.width / labelDots;
    const at = (dx: number, dy: number) => ({ x: box.x + dx * perDot, y: box.y + dy * perDot });
    const read = () => page.evaluate(() => {
      const e = (window as any).appState.elements[0];
      return { x: e.x, y: e.y, w: e.widthDots, h: e.heightDots, magX: e.magX };
    });

    // Drag the top-left handle in by 10 dots — deliberately not a whole step,
    // so the snapped size differs from the dragged size. Without re-pinning the
    // origin the anchored corner drifts by that difference.
    await page.mouse.move(at(50, 200).x, at(50, 200).y);
    await page.mouse.down();
    await page.mouse.move(at(60, 210).x, at(60, 210).y, { steps: 10 });
    await page.mouse.up();

    const tl = await read();
    expect(tl.magX).toBe(4);        // 30 dots dragged snaps up to 4x = 32
    expect(tl.w).toBe(32);
    expect(tl.x).toBe(58);          // 50 + 40 - 32, not the dragged 60
    expect(tl.y).toBe(208);
    expect(tl.x + tl.w).toBe(90);   // bottom-right corner exactly where it was
    expect(tl.y + tl.h).toBe(240);

    // Top-right handle: the left edge and the bottom edge are the anchors.
    await page.mouse.move(at(tl.x + tl.w, tl.y).x, at(tl.x + tl.w, tl.y).y);
    await page.mouse.down();
    await page.mouse.move(at(tl.x + tl.w + 10, tl.y - 10).x, at(tl.x + tl.w + 10, tl.y - 10).y, { steps: 10 });
    await page.mouse.up();

    const tr = await read();
    expect(tr.magX).toBeGreaterThan(tl.magX);
    expect(tr.x).toBe(tl.x);                      // left edge pinned
    expect(tr.y + tr.h).toBe(tl.y + tl.h);        // bottom edge pinned
  });

  test('sends ~DG to the preview but never to the exported label', async ({ page }) => {
    await page.goto('/?e2e=1');
    const bodies: string[] = [];
    await page.route('**/api.labelary.com/**', async (route) => {
      bodies.push(route.request().postData() || '');
      await route.abort();
    });

    await pasteZPL(page, `${SOLID_DG}\n^XA\n^FO50,50^XGR:LOGO.GRF,4,4^FS\n^XZ`, 1);
    await page.locator('#mode-api-btn').click();
    await expect.poll(() => bodies.length, { timeout: 10000 }).toBeGreaterThan(0);

    const body = bodies[bodies.length - 1];
    expect(body.startsWith('~DGR:LOGO.GRF,')).toBe(true);
    expect(body).toContain('^XGR:LOGO.GRF,4,4^FS');
    // Exactly one download for one referenced graphic.
    expect(body.match(/~DG/g)).toHaveLength(1);
    expect(await page.locator('#zpl-output-raw').inputValue()).not.toContain('~DG');
  });

  test('resamples stored bitmaps when the print density changes', async ({ page }) => {
    await page.goto('/?e2e=1');
    await pasteZPL(page, `${SOLID_DG}\n^XA\n^FO50,50^XGR:LOGO.GRF,1,1^FS\n^XZ`, 1);

    await openTab(page, 'label-setup');
    await page.locator('#label-dpmm').selectOption('24'); // 8 -> 24 dpmm (x3)
    await page.locator('#density-rescale-scale-btn').click();

    // 8 dots at 8 dpmm is 1 mm; at 24 dpmm the same millimetre is 24 dots.
    await expect.poll(async () => page.evaluate(() => {
      const g = (window as any).appState.labelSettings.storedGraphics[0];
      return g.source.heightDots;
    }), { timeout: 5000 }).toBe(24);
  });
});
