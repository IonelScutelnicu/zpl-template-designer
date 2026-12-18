import { test, expect } from '../fixtures';
import { ElementsPanel, ZPLOutput, buildSquarePngBuffer, openTab } from '../page-objects';

// Density rescale (DPI - Print Density change) — see
// src/services/DensityRescaleService.js. The dialog appears when the user
// changes dpmm with content on the label; "Scale elements" multiplies every
// dot-valued field by newDpmm/oldDpmm as a single history entry.
//
// `window.appState` is exposed in the e2e build (see fixtures), so these tests
// seed exact dot values and read the rescaled results back directly.
test.describe('Density rescale', () => {
  let elementsPanel: ElementsPanel;

  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    elementsPanel = new ElementsPanel(page);
  });

  test.describe('Scale elements — field coverage', () => {
    test('rescales every element type and label dot setting as one history entry', async ({ page }) => {
      await elementsPanel.addBoxElement();
      await elementsPanel.addLineElement();
      await elementsPanel.addCircleElement();
      await elementsPanel.addDiagonalLineElement();
      await elementsPanel.addTextElement();
      await elementsPanel.addTextBlockElement();
      await elementsPanel.addFieldBlockElement();
      await elementsPanel.addBarcodeElement();
      await elementsPanel.addQRCodeElement();
      await page.waitForTimeout(350); // let the element adds settle in history

      // Seed deterministic dot values. x3 (8 -> 24 dpmm) keeps barcode width and
      // QR magnification in range (<=3 so x3 stays <=10), so nothing clamps here.
      await page.evaluate(() => {
        const s = (window as unknown as { appState: any }).appState;
        const t = (type: string) => s.elements.find((e: any) => e.type === type);
        Object.assign(t('BOX'), { x: 10, y: 12, width: 40, height: 20, thickness: 4 });
        Object.assign(t('LINE'), { x: 6, y: 8, width: 50, thickness: 3 });
        Object.assign(t('CIRCLE'), { x: 4, y: 4, width: 30, height: 30, thickness: 2 });
        Object.assign(t('DIAGONALLINE'), { x: 2, y: 2, width: 24, height: 16, thickness: 3 });
        Object.assign(t('TEXT'), { x: 5, y: 5, fontId: '0', fontSize: 30, fontWidth: 20 });
        Object.assign(t('TEXTBLOCK'), { x: 7, y: 9, fontId: '0', fontSize: 28, fontWidth: 18, blockWidth: 100, blockHeight: 60 });
        Object.assign(t('FIELDBLOCK'), { x: 3, y: 3, fontId: '0', fontSize: 26, fontWidth: 16, blockWidth: 90, lineSpacing: 4, hangingIndent: 8 });
        Object.assign(t('BARCODE'), { x: 1, y: 1, width: 3, height: 50 });
        Object.assign(t('QRCODE'), { x: 0, y: 0, symbology: 'QR', magnification: 3, byHeight: 10 });
        Object.assign(s.labelSettings, { fontId: '0', defaultFontHeight: 20, defaultFontWidth: 10, homeX: 10, homeY: 6, labelTop: 4, labelShift: -12 });
      });

      const before = await page.evaluate(() => (window as unknown as { appState: any }).appState.getHistoryEntries().length);

      await openTab(page, 'label-setup');
      await page.locator('#label-dpmm').selectOption('24'); // 8 -> 24 dpmm (x3)
      await page.locator('#density-rescale-scale-btn').click();
      await page.waitForTimeout(150);

      const r = await page.evaluate(() => {
        const s = (window as unknown as { appState: any }).appState;
        const t = (type: string) => s.elements.find((e: any) => e.type === type);
        const entries = s.getHistoryEntries();
        const ls = s.labelSettings;
        return {
          dpmm: ls.dpmm,
          historyLen: entries.length,
          latestLabel: entries[entries.length - 1].label,
          box: t('BOX'), line: t('LINE'), circle: t('CIRCLE'), diagonal: t('DIAGONALLINE'),
          text: t('TEXT'), textblock: t('TEXTBLOCK'), fieldblock: t('FIELDBLOCK'),
          barcode: t('BARCODE'), qrcode: t('QRCODE'),
          label: { defaultFontHeight: ls.defaultFontHeight, defaultFontWidth: ls.defaultFontWidth, homeX: ls.homeX, homeY: ls.homeY, labelTop: ls.labelTop, labelShift: ls.labelShift },
        };
      });

      expect(r.dpmm).toBe(24);
      expect(r.historyLen).toBe(before + 1); // the whole rescale is ONE entry
      expect(r.latestLabel).toContain('scaled');

      expect(r.box).toMatchObject({ x: 30, y: 36, width: 120, height: 60, thickness: 12 });
      expect(r.line).toMatchObject({ x: 18, y: 24, width: 150, thickness: 9 });
      expect(r.circle).toMatchObject({ x: 12, y: 12, width: 90, height: 90, thickness: 6 });
      expect(r.diagonal).toMatchObject({ x: 6, y: 6, width: 72, height: 48, thickness: 9 });
      expect(r.text).toMatchObject({ x: 15, y: 15, fontSize: 90, fontWidth: 60 });
      expect(r.textblock).toMatchObject({ fontSize: 84, fontWidth: 54, blockWidth: 300, blockHeight: 180 });
      expect(r.fieldblock).toMatchObject({ fontSize: 78, fontWidth: 48, blockWidth: 270, lineSpacing: 12, hangingIndent: 24 });
      expect(r.barcode).toMatchObject({ width: 9, height: 150 });
      expect(r.qrcode).toMatchObject({ magnification: 9, byHeight: 30 });
      expect(r.label).toEqual({ defaultFontHeight: 60, defaultFontWidth: 30, homeX: 30, homeY: 18, labelTop: 4, labelShift: -12 });
    });

    test('updates the ZPL output to the new density and dimensions', async ({ page }) => {
      await elementsPanel.addBoxElement();
      await page.evaluate(() => {
        Object.assign((window as unknown as { appState: any }).appState.elements.find((e: any) => e.type === 'BOX'),
          { x: 50, y: 50, width: 100, height: 50, thickness: 3 });
      });
      await openTab(page, 'label-setup');
      await page.locator('#label-dpmm').selectOption('24'); // 8 -> 24 dpmm (x3)
      await page.locator('#density-rescale-scale-btn').click();
      await page.waitForTimeout(150);

      const zpl = await page.locator('#zpl-output-raw').inputValue();
      expect(zpl).toContain('"dpmm":24');
      expect(zpl).toContain('^FO150,150'); // position x3
      expect(zpl).toContain('^GB300,150,9'); // box w,h,thickness x3
    });

    test('clamps BOX and LINE dimensions to the ^GB maximum', async ({ page }) => {
      const result = await page.evaluate(async () => {
        const { applyRescale } = await import('/src/services/DensityRescaleService.js');
        const box = { type: 'BOX', x: 0, y: 0, width: 20000, height: 15000, thickness: 12000 };
        const line = { type: 'LINE', x: 0, y: 0, width: 20000, thickness: 16000 };

        applyRescale({ elements: [box, line], labelSettings: {}, oldDpmm: 8, newDpmm: 24 });
        return { box, line };
      });

      expect(result.box).toMatchObject({ width: 32000, height: 32000, thickness: 32000 });
      expect(result.line).toMatchObject({ width: 32000, thickness: 32000 });
    });

    test('materializes and rescales the effective QR ^BY height, but leaves ^FT independent', async ({ page }) => {
      const result = await page.evaluate(async () => {
        const { applyRescale } = await import('/src/services/DensityRescaleService.js');
        const fieldOrigin: any = { type: 'QRCODE', symbology: 'QR', x: 10, y: 20, magnification: 3 };
        const fieldTypeset: any = { type: 'QRCODE', symbology: 'QR', x: 10, y: 20, magnification: 3, positionType: 'FT' };
        applyRescale({ elements: [fieldOrigin, fieldTypeset], labelSettings: {}, oldDpmm: 8, newDpmm: 24 });
        return { fieldOrigin, fieldTypeset };
      });

      expect(result.fieldOrigin).toMatchObject({ x: 30, y: 60, magnification: 9, byHeight: 30 });
      expect(result.fieldTypeset).toMatchObject({ x: 30, y: 60, magnification: 9, positionType: 'FT' });
      expect(result.fieldTypeset.byHeight).toBeUndefined();
    });
  });

  test.describe('Scale elements — barcode clamping', () => {
    test('clamps 1D barcode module width to its 1..10 bound', async ({ page }) => {
      await elementsPanel.addBarcodeElement();
      // 5 * (24/8) = 15, which exceeds ^BY's hard limit of 10.
      await page.evaluate(() => {
        (window as unknown as { appState: any }).appState.elements.find((e: any) => e.type === 'BARCODE').width = 5;
      });
      await openTab(page, 'label-setup');
      await page.locator('#label-dpmm').selectOption('24'); // 8 -> 24 dpmm (x3)
      await page.locator('#density-rescale-scale-btn').click();
      await page.waitForTimeout(150);

      const width = await page.evaluate(
        () => (window as unknown as { appState: any }).appState.elements.find((e: any) => e.type === 'BARCODE').width
      );
      expect(width).toBe(10);
    });

    test('clamps QR, Data Matrix, and PDF417 module fields to their bounds', async ({ page }) => {
      await elementsPanel.addQRCodeElement();
      await elementsPanel.addQRCodeElement();
      await elementsPanel.addQRCodeElement();
      await page.evaluate(() => {
        const qrs = (window as unknown as { appState: any }).appState.elements.filter((e: any) => e.type === 'QRCODE');
        Object.assign(qrs[0], { symbology: 'QR', magnification: 5 });        // 15 -> clamp 10
        Object.assign(qrs[1], { symbology: 'DATAMATRIX', moduleSize: 12 });  // 36 -> clamp 30
        Object.assign(qrs[2], { symbology: 'PDF417', moduleWidth: 8, rowHeight: 40 }); // 24 -> 20, 120 -> 100
      });

      await openTab(page, 'label-setup');
      await page.locator('#label-dpmm').selectOption('24'); // x3
      // The dialog warns that barcodes will hit a module-size limit.
      const note = page.locator('#density-rescale-notes');
      await expect(note).toBeVisible();
      await expect(note).toContainText('barcode');

      await page.locator('#density-rescale-scale-btn').click();
      await page.waitForTimeout(150);

      const r = await page.evaluate(() => {
        const qrs = (window as unknown as { appState: any }).appState.elements.filter((e: any) => e.type === 'QRCODE');
        return {
          qr: qrs.find((e: any) => e.symbology === 'QR').magnification,
          dm: qrs.find((e: any) => e.symbology === 'DATAMATRIX').moduleSize,
          pdfW: qrs.find((e: any) => e.symbology === 'PDF417').moduleWidth,
          pdfH: qrs.find((e: any) => e.symbology === 'PDF417').rowHeight,
        };
      });
      expect(r).toEqual({ qr: 10, dm: 30, pdfW: 20, pdfH: 100 });
    });
  });

  test.describe('Scale elements — bitmap font snapping', () => {
    test('keeps the Font A default and inherited element sizes on their allowed grids', async ({ page }) => {
      await elementsPanel.addTextElement();
      await page.evaluate(() => {
        const text = (window as unknown as { appState: any }).appState.elements.find((e: any) => e.type === 'TEXT');
        Object.assign(text, { fontId: '', fontSize: 36, fontWidth: 20 });
      });

      await openTab(page, 'label-setup');
      await page.locator('#label-dpmm').selectOption('6'); // 8 -> 6 dpmm (x0.75)
      await page.locator('#density-rescale-scale-btn').click();
      await page.waitForTimeout(150);

      const result = await page.evaluate(() => {
        const state = (window as unknown as { appState: any }).appState;
        const text = state.elements.find((e: any) => e.type === 'TEXT');
        return {
          defaultHeight: state.labelSettings.defaultFontHeight,
          fontSize: text.fontSize,
          fontWidth: text.fontWidth,
        };
      });
      expect(result).toEqual({ defaultHeight: 18, fontSize: 27, fontWidth: 15 });

      const zpl = await page.locator('#zpl-output-raw').inputValue();
      expect(zpl).toContain('^CFA,18');
      expect(zpl).toContain('^AAN,27,15');
    });

    test('keeps proportional resident Font P on its independent height and width grids', async ({ page }) => {
      const result = await page.evaluate(async () => {
        const { applyRescale } = await import('/src/services/DensityRescaleService.js');
        const text = { type: 'TEXT', x: 5, y: 6, fontId: 'P', fontSize: 40, fontWidth: 36 };
        const labelSettings = { fontId: 'P', defaultFontHeight: 40, defaultFontWidth: 36 };
        const { labelSettingsPatch } = applyRescale({
          elements: [text], labelSettings, oldDpmm: 8, newDpmm: 24,
        });
        return { text, labelSettingsPatch };
      });

      expect(result.text).toMatchObject({ x: 15, y: 18, fontId: 'P', fontSize: 120, fontWidth: 108 });
      expect(result.labelSettingsPatch).toMatchObject({ dpmm: 24, defaultFontHeight: 120, defaultFontWidth: 108 });
    });
  });

  test.describe('Editable graphic re-rasterization', () => {
    test('re-encodes an editable graphic at the scaled dot dimensions', async ({ page }) => {
      await elementsPanel.addGraphicElement(buildSquarePngBuffer());
      // Pin to multiples of 8 so the byte-aligned re-raster width is exact.
      await page.evaluate(() => {
        const g = (window as unknown as { appState: any }).appState.elements.find((e: any) => e.type === 'GRAPHIC');
        g.widthDots = 80; g.heightDots = 80;
      });

      await openTab(page, 'label-setup');
      await page.locator('#label-dpmm').selectOption('24'); // 8 -> 24 dpmm (x3)
      await page.locator('#density-rescale-scale-btn').click();
      await page.waitForTimeout(400); // imageToBitmap is async; handler awaits it before committing

      const after = await page.evaluate(() => {
        const g = (window as unknown as { appState: any }).appState.elements.find((e: any) => e.type === 'GRAPHIC');
        return { w: g.widthDots, h: g.heightDots, hasBytes: !!g.bytes };
      });
      expect(after.w).toBe(240); // 80 * 3, byte-aligned
      expect(after.h).toBe(240);
      expect(after.hasBytes).toBe(true); // bitmap was re-encoded, not left stale
    });
  });

  test.describe('Parsed graphic resampling', () => {
    // Paste-import ZPL so the graphic arrives as a "parsed" element: decoded
    // bytes but no sourceDataUrl to re-rasterize from.
    async function importZpl(page, zpl: string) {
      const zplOutput = new ZPLOutput(page);
      await zplOutput.openMoreActions();
      await page.locator('#import-zpl-btn').click();
      await expect(page.locator('#zpl-import-modal')).toBeVisible();
      await page.locator('#zpl-import-input').fill(zpl);
      await page.locator('#zpl-import-input').dispatchEvent('input');
      await page.locator('#zpl-import-confirm-btn').click();
      // If warnings show, click again to import anyway.
      const warnings = page.locator('#zpl-import-warnings');
      if (await warnings.isVisible().catch(() => false)) {
        await page.locator('#zpl-import-confirm-btn').click();
      }
    }

    test('nearest-neighbor resamples a ZPL-imported ^GFA bitmap in place', async ({ page }) => {
      // 8×4 bitmap: solid top/bottom rows, hollow middle (FF, 81, 81, FF).
      await importZpl(page, '^XA^FO16,24^GFA,4,4,1,FF8181FF^FS^XZ');
      await page.waitForTimeout(350); // let the import history entry settle

      const before = await page.evaluate(() => {
        const g = (window as unknown as { appState: any }).appState.elements.find((e: any) => e.type === 'GRAPHIC');
        return { w: g.widthDots, h: g.heightDots, parsed: !g.sourceDataUrl && !g.opaqueRaw && !!g.bytes };
      });
      expect(before).toEqual({ w: 8, h: 4, parsed: true });

      await openTab(page, 'label-setup');
      await page.locator('#label-dpmm').selectOption('24'); // 8 -> 24 dpmm (x3)
      // A parsed graphic is scalable now, so no "can't be resized" note.
      await expect(page.locator('#density-rescale-modal')).toBeVisible();
      await expect(page.locator('#density-rescale-notes')).toBeHidden();
      await page.locator('#density-rescale-scale-btn').click();
      await page.waitForTimeout(150);

      const after = await page.evaluate(() => {
        const g = (window as unknown as { appState: any }).appState.elements.find((e: any) => e.type === 'GRAPHIC');
        return { x: g.x, y: g.y, w: g.widthDots, h: g.heightDots, bpr: g.bytesPerRow, bytes: Array.from(g.bytes as Uint8Array) };
      });
      expect(after.x).toBe(48); // 16 * 3
      expect(after.y).toBe(72); // 24 * 3
      expect(after.w).toBe(24);
      expect(after.h).toBe(12);
      expect(after.bpr).toBe(3);
      // Each source pixel becomes a 3×3 block: FF -> FF FF FF, 81 -> E0 00 07.
      const solid = [0xff, 0xff, 0xff];
      const hollow = [0xe0, 0x00, 0x07];
      expect(after.bytes).toEqual([
        ...solid, ...solid, ...solid,
        ...hollow, ...hollow, ...hollow,
        ...hollow, ...hollow, ...hollow,
        ...solid, ...solid, ...solid,
      ]);

      // The ZPL output re-emits the resampled bitmap.
      const zpl = await page.locator('#zpl-output-raw').inputValue();
      expect(zpl).toContain('^FO48,72^GFA,36,36,3,');
    });
  });

  test.describe('Dialog choices', () => {
    test('"Keep as-is" changes only the density, leaving elements unscaled', async ({ page }) => {
      await elementsPanel.addBoxElement();
      await page.evaluate(() => {
        Object.assign((window as unknown as { appState: any }).appState.elements.find((e: any) => e.type === 'BOX'),
          { width: 40, height: 20 });
      });
      const before = await page.evaluate(() => (window as unknown as { appState: any }).appState.getHistoryEntries().length);

      await openTab(page, 'label-setup');
      await page.locator('#label-dpmm').selectOption('12');
      await page.locator('#density-rescale-keep-btn').click();
      await page.waitForTimeout(50);

      const r = await page.evaluate(() => {
        const s = (window as unknown as { appState: any }).appState;
        const box = s.elements.find((e: any) => e.type === 'BOX');
        const entries = s.getHistoryEntries();
        return { dpmm: s.labelSettings.dpmm, w: box.width, h: box.height, historyLen: entries.length, latest: entries[entries.length - 1].label };
      });
      expect(r.dpmm).toBe(12);
      expect(r.w).toBe(40); // unchanged
      expect(r.h).toBe(20);
      expect(r.historyLen).toBe(before + 1);
      expect(r.latest).toContain('Changed density');
    });

    test('an empty default label applies the density with no dialog', async ({ page }) => {
      await openTab(page, 'label-setup');
      await page.locator('#label-dpmm').selectOption('12');
      await page.waitForTimeout(80);
      await expect(page.locator('#density-rescale-modal')).toBeHidden();
      const dpmm = await page.evaluate(() => (window as unknown as { appState: any }).appState.labelSettings.dpmm);
      expect(dpmm).toBe(12);
    });

    test('Escape closes the dialog as a cancel and reverts the density', async ({ page }) => {
      await elementsPanel.addBoxElement();
      await openTab(page, 'label-setup');
      await page.locator('#label-dpmm').selectOption('12');
      await expect(page.locator('#density-rescale-modal')).toBeVisible();
      await page.keyboard.press('Escape');
      await page.waitForTimeout(50);

      const r = await page.evaluate(() => ({
        dpmm: (window as unknown as { appState: any }).appState.labelSettings.dpmm,
        dropdown: (document.getElementById('label-dpmm') as HTMLSelectElement).value,
      }));
      expect(r.dpmm).toBe(8);
      expect(r.dropdown).toBe('8');
    });

    test('clicking the backdrop cancels the dialog', async ({ page }) => {
      await elementsPanel.addBoxElement();
      await openTab(page, 'label-setup');
      await page.locator('#label-dpmm').selectOption('12');
      await expect(page.locator('#density-rescale-modal')).toBeVisible();
      await page.mouse.click(8, 8); // backdrop, far from the centered modal
      await page.waitForTimeout(50);

      const dpmm = await page.evaluate(() => (window as unknown as { appState: any }).appState.labelSettings.dpmm);
      expect(dpmm).toBe(8);
    });
  });

  test.describe('Dialog notes', () => {
    test('warns about graphics that cannot be resized', async ({ page }) => {
      await elementsPanel.addGraphicElement(buildSquarePngBuffer());
      // Make it opaque so it is treated as unscalable (keeps its dot dimensions).
      await page.evaluate(() => {
        (window as unknown as { appState: any }).appState.elements.find((e: any) => e.type === 'GRAPHIC').opaqueRaw = true;
      });
      await openTab(page, 'label-setup');
      await page.locator('#label-dpmm').selectOption('12');

      const note = page.locator('#density-rescale-notes');
      await expect(note).toBeVisible();
      await expect(note).toContainText("can't be resized");
    });
  });

  test.describe('Pending edit safety', () => {
    test('cancelling the dialog keeps a pending label-settings edit in history', async ({ page }) => {
      await elementsPanel.addBoxElement();
      await page.waitForTimeout(350); // let the box's own history commit settle

      const before = await page.evaluate(() => (window as unknown as { appState: any }).appState.getHistoryEntries().length);
      const startDpmm = await page.evaluate(() => (window as unknown as { appState: any }).appState.labelSettings.dpmm);
      const target = startDpmm === 8 ? '12' : '8';

      // Edit label width -> schedules a debounced "label-settings" history commit.
      await openTab(page, 'label-setup');
      const widthInput = page.locator('#label-width');
      const startWidth = Number(await widthInput.inputValue());
      await widthInput.fill(String(startWidth + 6));
      await widthInput.dispatchEvent('input');

      // Within the debounce window, change density. The handler must flush the
      // pending width edit as its own entry before opening the dialog.
      await page.locator('#label-dpmm').selectOption(target);
      await page.locator('#density-rescale-cancel-btn').click();
      await page.waitForTimeout(400); // past the 300ms debounce

      const r = await page.evaluate(() => {
        const s = (window as unknown as { appState: any }).appState;
        return { len: s.getHistoryEntries().length, dpmm: s.labelSettings.dpmm, width: s.labelSettings.width };
      });
      expect(r.len).toBe(before + 1); // flushed edit is the only new entry
      expect(r.dpmm).toBe(startDpmm); // cancel did not apply the density change
      expect(r.width).toBe(startWidth + 6); // the width edit survived
    });
  });
});
