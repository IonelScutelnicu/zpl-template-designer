import { test, expect } from '../fixtures';
import { Canvas, ElementsPanel, Workspace, PropertiesPanel } from '../page-objects';

test.describe('Editor workspace', () => {
    let workspace: Workspace;
    let canvas: Canvas;
    let elementsPanel: ElementsPanel;
    let propertiesPanel: PropertiesPanel;

    test.beforeEach(async ({ page }) => {
        await page.goto('/?e2e=1');
        workspace = new Workspace(page);
        canvas = new Canvas(page);
        elementsPanel = new ElementsPanel(page);
        propertiesPanel = new PropertiesPanel(page);
        await canvas.waitForReady();
    });

    test.describe('Launch state', () => {
        test('opens on Add element, with ZPL and warnings collapsed and Properties open', async ({ page }) => {
            await expect(workspace.viewEditor).toHaveAttribute('data-fs-active-tab', 'add');
            await expect(workspace.iconRailButton('add')).toHaveClass(/\bactive\b/);
            await expect(workspace.elementsCard).toBeVisible();
            await expect(workspace.settingsCard).toBeHidden();
            await expect(page.locator('#properties-panel')).toBeVisible();
            await expect(page.locator('#zpl-output-body')).toBeHidden();
            await expect(workspace.warningsPanel).not.toHaveClass(/\bfs-chip-expanded\b/);
        });

        // Links and stored preferences from when there were two layouts.
        test('ignores the retired fullscreen param and preference', async ({ page }) => {
            await page.evaluate(() => localStorage.setItem('fullscreen', '0'));
            await page.goto('/?e2e=1&fullscreen=0');
            await canvas.waitForReady();

            await expect(workspace.iconRail).toBeVisible();
            await expect(workspace.elementsCard).toHaveCSS('position', 'fixed');
        });

        test('the canvas fills everything below the header', async ({ page }) => {
            const header = (await page.locator('header').boundingBox())!;
            const card = (await page.locator('#preview-card').boundingBox())!;
            expect(await workspace.getHeaderVar()).toBe(`${Math.round(header.height)}px`);
            expect(card.y).toBe(Math.round(header.height));
            expect(card.y + card.height).toBe(page.viewportSize()!.height);
        });
    });

    test.describe('Collapsible panels', () => {
        test('the Properties chevron hides and restores the panel body', async ({ page }) => {
            const chevron = page.locator('[data-fs-chevron="properties"]');
            await chevron.click();
            await expect(page.locator('#properties-panel')).toBeHidden();
            await expect(chevron).toContainText('expand_more');

            await chevron.click();
            await expect(page.locator('#properties-panel')).toBeVisible();
            await expect(chevron).toContainText('expand_less');
        });

        test('the warnings chip toggles from its header and its button', async ({ page }) => {
            const list = page.locator('#warnings-list');
            await workspace.warningsPanel.evaluate((el) => el.classList.remove('hidden'));
            await expect(list).toBeHidden();

            await workspace.warningsPanel.getByText('ZPL Warnings').click();
            await expect(workspace.warningsPanel).toHaveClass(/\bfs-chip-expanded\b/);
            await page.locator('#warnings-dismiss-btn').click();
            await expect(workspace.warningsPanel).not.toHaveClass(/\bfs-chip-expanded\b/);
        });

        test('the warnings chip comes back collapsed after the warnings clear', async ({ page }) => {
            const setWarnings = (warnings: object[]) => page.evaluate((w) => {
                (window as unknown as { appState: { setWarnings: (w: object[]) => void } }).appState.setWarnings(w);
            }, warnings);
            const warning = { message: 'Test warning' };

            await setWarnings([warning]);
            await workspace.warningsPanel.getByText('ZPL Warnings').click();
            await expect(page.locator('#warnings-list')).toBeVisible();

            await setWarnings([]);
            await setWarnings([warning]);
            await expect(workspace.warningsPanel).toBeVisible();
            await expect(page.locator('#warnings-list')).toBeHidden();
        });

        test('the section-title chevron collapses to just the rail', async ({ page }) => {
            await page.locator('.fs-section-title[data-fs-tab="add"] [data-fs-section-collapse]').click();
            await expect(workspace.elementsCard).toBeHidden();
            await expect(workspace.iconRail).toBeVisible();
        });
    });

    test.describe('Icon-rail active tab', () => {
        test('places Preview Data last in the rail', async () => {
            const tabs = await workspace.iconRail
                .locator('.fs-icon-btn')
                .evaluateAll((btns) => btns.map((b) => (b as HTMLElement).dataset.fsTab));

            expect(tabs.at(-1)).toBe('preview-data');
        });

        test('clicking another icon switches the active tab', async () => {
            await workspace.iconRailButton('layers').click();

            await expect(workspace.viewEditor).toHaveAttribute('data-fs-active-tab', 'layers');
            await expect(workspace.iconRailButton('layers')).toHaveClass(/\bactive\b/);
            await expect(workspace.iconRailButton('add')).not.toHaveClass(/\bactive\b/);
        });

        test('clicking the active icon collapses the panel to just the rail; clicking again re-opens', async () => {
            await workspace.iconRailButton('add').click();

            await expect(workspace.viewEditor).toHaveClass(/\bfs-rail-collapsed\b/);
            await expect(workspace.elementsCard).not.toBeVisible();
            await expect(workspace.iconRailButton('add')).not.toHaveClass(/\bactive\b/);

            await workspace.iconRailButton('add').click();

            await expect(workspace.viewEditor).not.toHaveClass(/\bfs-rail-collapsed\b/);
            await expect(workspace.elementsCard).toBeVisible();
            await expect(workspace.iconRailButton('add')).toHaveClass(/\bactive\b/);
        });

        // Each tab name has to be listed in three separate CSS rule blocks in
        // index.html. A name missing from them still switches the active tab but
        // renders an empty panel, so assert every rail button reveals content.
        test('every rail tab reveals its section content', async ({ page }) => {
            const tabs = await workspace.iconRail
                .locator('.fs-icon-btn')
                .evaluateAll((btns) => btns.map((b) => (b as HTMLElement).dataset.fsTab));

            for (const tab of tabs) {
                // Clicking the already-active icon collapses the rail instead.
                const active = await workspace.viewEditor.getAttribute('data-fs-active-tab');
                if (active !== tab) await workspace.iconRailButton(tab!).click();
                await expect(workspace.viewEditor).toHaveAttribute('data-fs-active-tab', tab!);

                // The section title alone does not count;
                // it is the content block that has to become visible.
                const section = page.locator(
                    `#elements-card [data-fs-tab="${tab}"]:not(.fs-section-title),` +
                    ` #settings-card [data-fs-tab="${tab}"]:not(.fs-section-title)`
                ).first();
                await expect(section, `tab "${tab}" should reveal its section`).toBeVisible();
            }
        });

    });

    test.describe('ZPL collapse toggle', () => {
        test('starts collapsed; click toggles class, icon, and tooltip', async () => {
            await expect(workspace.viewEditor).toHaveClass(/\bzpl-collapsed\b/);
            await expect(workspace.zplCollapseIcon).toHaveText('expand_more');
            await expect(workspace.zplCollapseBtn).toHaveAttribute('data-tooltip', 'Expand');

            await workspace.zplCollapseBtn.click();
            await expect(workspace.viewEditor).not.toHaveClass(/\bzpl-collapsed\b/);
            await expect(workspace.zplCollapseIcon).toHaveText('expand_less');
            await expect(workspace.zplCollapseBtn).toHaveAttribute('data-tooltip', 'Collapse');

            await workspace.zplCollapseBtn.click();
            await expect(workspace.viewEditor).toHaveClass(/\bzpl-collapsed\b/);
            await expect(workspace.zplCollapseIcon).toHaveText('expand_more');
            await expect(workspace.zplCollapseBtn).toHaveAttribute('data-tooltip', 'Expand');
        });
    });

    test.describe('Inline ZPL preview', () => {
        test('reflects current ZPL on a single line and updates on element edits', async () => {
            await elementsPanel.addTextElement();
            await canvas.waitForReady();
            const initial = (await workspace.zplOutputInline.textContent()) || '';
            expect(initial.length).toBeGreaterThan(0);
            expect(initial).not.toContain('\n');
            expect(initial).toMatch(/\^XA/);

            // Edit the text content so the ZPL must regenerate.
            await propertiesPanel.setProperty('prop-content', 'INLINE-PROBE');

            await expect(workspace.zplOutputInline).toContainText('INLINE-PROBE');
            const updated = (await workspace.zplOutputInline.textContent()) || '';
            expect(updated).not.toContain('\n');
        });
    });

    test('theme and collapsed properties persist per element type after reload', async ({ page }) => {
        await page.locator('#theme-toggle-btn').click();
        await elementsPanel.addTextElement();
        await page.locator('[data-section-title="Appearance"] summary').click();
        await expect(page.locator('[data-reverse="Y"]')).toBeHidden();
        await elementsPanel.addBoxElement();
        await expect(page.locator('[data-reverse="Y"]')).toBeVisible();
        await page.reload();
        await expect(page.locator('html')).toHaveAttribute('data-view-ready', 'editor');
        await expect(page.locator('html')).toHaveClass(/\bdark\b/);
        await expect(page.locator('#theme-toggle-btn')).toHaveAttribute('data-tooltip', 'Switch to light mode');
        await elementsPanel.addTextElement();
        await expect(page.locator('[data-section-title="Appearance"]')).toHaveJSProperty('open', false);
        await page.locator('[data-section-title="Appearance"] summary').click();
        await expect(page.locator('[data-reverse="Y"]')).toBeVisible();
        await page.locator('#theme-toggle-btn').click();
        await page.reload();
        await expect(page.locator('html')).toHaveAttribute('data-view-ready', 'editor');
        await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
    });

    test('zoom shortcuts, zoom-out and Fit restore the original canvas', async ({ page }) => {
        const zoom = page.locator('#zoom-level-label');
        const fit = await canvas.getBoundingBox();
        await page.keyboard.press('Control+-');
        await expect(zoom).toHaveText('75%');
        await page.keyboard.press('Control+1');
        await expect(zoom).toHaveText('100%');
        await page.keyboard.press('Control+=');
        await expect(zoom).toHaveText('150%');
        await page.locator('#zoom-out-btn').click();
        await expect(zoom).toHaveText('100%');
        await page.keyboard.press('Control+-');
        await expect(zoom).toHaveText('75%');
        await page.keyboard.press('Control+0');
        await expect(zoom).toHaveText(/^Fit /);
        expect(await canvas.getBoundingBox()).toEqual(fit);
    });

    test('wheel zoom keeps the label point under the cursor and panning preserves hit testing', async ({ page }) => {
        await elementsPanel.addBoxElement();
        await page.locator('#prop-x').fill('240');
        await page.locator('#prop-y').fill('120');
        await canvas.clickAtLabelCoords(400, 200);
        const point = await canvas.labelToClient(290, 145);
        const before = (await canvas.getBoundingBox())!;
        await page.mouse.move(point.x, point.y);
        await page.keyboard.down('Control');
        await page.mouse.wheel(0, -500);
        await expect.poll(async () => (await canvas.getDimensions()).width).toBeGreaterThan(before.width * 2);
        await page.keyboard.up('Control');
        const anchored = await canvas.labelToClient(290, 145);
        expect(Math.abs(anchored.x - point.x)).toBeLessThan(2);
        expect(Math.abs(anchored.y - point.y)).toBeLessThan(2);

        await page.mouse.wheel(0, 40);
        await expect.poll(async () => (await canvas.labelToClient(290, 145)).y).toBeCloseTo(anchored.y - 40, 0);
        await page.keyboard.down('Shift');
        await page.mouse.wheel(0, 60);
        await expect.poll(async () => (await canvas.labelToClient(290, 145)).x).toBeCloseTo(anchored.x - 60, 0);
        await page.keyboard.up('Shift');
        await page.mouse.down({ button: 'middle' });
        await page.mouse.move(point.x + 30, point.y + 20);
        await page.mouse.up({ button: 'middle' });
        const moved = await canvas.labelToClient(290, 145);
        expect(moved.x).toBeCloseTo(anchored.x - 30, 0);
        expect(moved.y).toBeCloseTo(anchored.y - 20, 0);
        await page.mouse.click(moved.x, moved.y);
        await expect(page.locator('#prop-x')).toHaveValue('240');
        await expect(page.locator('#prop-y')).toHaveValue('120');
    });

    test('Back and Forward preserve the open selection and gallery search', async ({ page }) => {
        await elementsPanel.addTextElement();
        await page.locator('#prop-content').fill('Navigation test');
        await page.locator('#view-tab-gallery').click();
        await expect(page.locator('html')).toHaveAttribute('data-view-ready', 'gallery');
        await page.locator('#search-input').fill('Amazon');
        await expect(page.locator('.tcard')).toHaveCount(1);
        await page.goBack();
        await expect(page.locator('#view-tab-editor')).toHaveAttribute('aria-selected', 'true');
        await expect(page.locator('#prop-content')).toHaveValue('Navigation test');
        await page.goForward();
        await expect(page.locator('#view-tab-gallery')).toHaveAttribute('aria-selected', 'true');
        await expect(page.locator('#search-input')).toHaveValue('Amazon');
        await expect(page.locator('.tcard')).toHaveCount(1);
    });

    test('localhost restores a saved draft including later property edits and label settings', async ({ page }) => {
        await elementsPanel.addTextElement();
        await page.locator('#prop-content').fill('Original');
        await workspace.iconRailButton('label-setup').click();
        await page.locator('#label-width').fill('76');
        await expect.poll(() => page.evaluate(() => localStorage.getItem('zebra-local-draft'))).toContain('Original');
        await page.locator('#prop-content').fill('Revised');
        await expect.poll(() => page.evaluate(() => localStorage.getItem('zebra-local-draft'))).toContain('Revised');
        await page.reload();
        await expect(page.locator('#zpl-output-raw')).toHaveValue(/\^FDRevised\^FS/);
        await expect(page.locator('#label-width')).toHaveValue('76');
        await expect(page.locator('#undo-btn')).toBeDisabled();
    });

    test('an invalid localhost draft does not block a fresh label', async ({ page }) => {
        await page.evaluate(() => localStorage.setItem('zebra-local-draft', '{broken'));
        await page.reload();
        await expect(page.locator('html')).toHaveAttribute('data-view-ready', 'editor');
        expect(await elementsPanel.getElementCount()).toBe(0);
        await elementsPanel.addBoxElement();
        await expect(page.locator('#zpl-output-raw')).toHaveValue(/\^GB/);
        await expect.poll(() => page.evaluate(() => localStorage.getItem('zebra-local-draft'))).toContain('"BOX"');
    });

    test.describe('Templates view', () => {
        test('hides the floating panels and brings them back as they were', async ({ page }) => {
            await workspace.iconRailButton('layers').click();

            await page.locator('#view-tab-gallery').click();
            await page.waitForFunction(() => document.documentElement.dataset.viewReady === 'gallery');
            await expect(workspace.iconRail).toBeHidden();
            await expect(workspace.zoomControls).toBeHidden();

            await page.locator('#view-tab-editor').click();
            await page.waitForFunction(() => document.documentElement.dataset.viewReady === 'editor');
            await expect(workspace.zoomControls).toBeVisible();
            await expect(workspace.viewEditor).toHaveAttribute('data-fs-active-tab', 'layers');
            await expect(page.locator('#elements-list')).toBeVisible();
        });
    });
});
