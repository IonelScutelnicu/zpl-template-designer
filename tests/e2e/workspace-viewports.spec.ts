import { test, expect, Page } from '../fixtures';
import { Canvas, ElementsPanel, openTab, ZPLOutput } from '../page-objects';

type Box = { x: number; y: number; width: number; height: number };

const box = async (page: Page, selector: string): Promise<Box> => (await page.locator(selector).boundingBox())!;

const overlaps = (a: Box, b: Box): boolean =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

async function open(page: Page, width: number, height: number): Promise<void> {
    await page.setViewportSize({ width, height });
    await page.goto('/?e2e=1');
    await new Canvas(page).waitForReady();
}

// True when a click at the centre of the element would land on it.
const isOnTop = (page: Page, selector: string): Promise<boolean> =>
    page.locator(selector).evaluate((el) => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    });

test.describe('Workspace on smaller viewports', () => {
    for (const [width, height] of [
        [320, 568], [390, 844], [768, 1024], [820, 1180], [1024, 768], [1280, 800], [1440, 900],
        [480, 320], [568, 320], [667, 375], [844, 390], [1024, 500], [1280, 500],
    ]) {
        test(`Fit keeps the label clear of the panels at ${width}x${height}`, async ({ page }) => {
            await open(page, width, height);
            await new ElementsPanel(page).addBoxElement();

            const label = await box(page, '#label-canvas');
            expect(label.width).toBeGreaterThan(100);
            for (const panel of ['#fs-icon-rail', '#elements-card', '#properties-card', '#zpl-card', '#zoom-controls', '#header-controls']) {
                if (!(await page.locator(panel).isVisible())) continue;
                expect(overlaps(label, await box(page, panel)), panel).toBe(false);
            }
        });
    }

    test('Fit follows the panels, but a zoom the user chose stays put', async ({ page }) => {
        await open(page, 1024, 768);
        const before = await box(page, '#label-canvas');
        await page.locator('#elements-card [data-fs-tab="add"] [data-fs-section-collapse]').click();
        expect((await box(page, '#label-canvas')).width).toBeGreaterThan(before.width);

        await page.locator('#zoom-in-btn').click();
        const zoomed = await box(page, '#label-canvas');
        await openTab(page, 'add');
        expect(await box(page, '#label-canvas')).toEqual(zoomed);
    });

    test('Fit keeps a rotated label clear of the phone zoom controls', async ({ page }) => {
        await open(page, 390, 844);
        await page.locator('#rotate-view-btn').click();
        expect(overlaps(await box(page, '#label-canvas'), await box(page, '#zoom-controls'))).toBe(false);
    });

    test('Fit follows the toolbar when the opacity slider adds a row', async ({ page }) => {
        await open(page, 390, 844);
        await page.locator('#rotate-view-btn').click();
        const edit = await box(page, '#label-canvas');
        await page.locator('#mode-overlay-btn').click();
        await expect.poll(async () => (await box(page, '#label-canvas')).y).toBeGreaterThan(edit.y);

        await page.locator('#mode-canvas-btn').click();
        await expect.poll(() => box(page, '#label-canvas')).toEqual(edit);
    });

    test('a rail panel opens above the ZPL strip', async ({ page }) => {
        await open(page, 844, 390);
        await openTab(page, 'graphics');
        await page.locator('#settings-card').evaluate((el) => el.scrollTo(0, el.scrollHeight));
        expect(await isOnTop(page, '#add-stored-graphic-btn')).toBe(true);
    });

    test('panel changes repaint the canvas only when the label moves', async ({ page }) => {
        const paints = async (action: () => Promise<void>): Promise<number> => {
            await page.evaluate(() => {
                const w = window as any;
                w.realRender ??= w.canvasRenderer.renderCanvas;
                w.paints = 0;
                w.canvasRenderer.renderCanvas = function (...args: unknown[]) {
                    w.paints++;
                    return w.realRender.apply(this, args);
                };
            });
            await action();
            await page.waitForTimeout(150);
            return page.evaluate(() => (window as any).paints);
        };

        await open(page, 1440, 900);
        await openTab(page, 'font');
        expect(await paints(() => openTab(page, 'offsets')), 'equal-width tabs').toBe(0);

        await open(page, 390, 844);
        expect(await paints(() => openTab(page, 'add')), 'panel over the canvas').toBe(0);
        expect(await paints(() => page.locator('#add-text-btn').click()), 'adding an element').toBe(1);
    });

    test('expanded ZPL sits above the phone Properties sheet', async ({ page }) => {
        await open(page, 390, 844);
        await new ElementsPanel(page).addTextElement();
        await page.locator('#zpl-collapse-btn').click();
        expect(await isOnTop(page, '#zpl-output-highlight')).toBe(true);
    });

    for (const width of [320, 360, 390]) {
        test(`Overlay opacity fits the toolbar at ${width}px`, async ({ page }) => {
            await open(page, width, 740);
            await page.locator('#mode-overlay-btn').click();

            const area = await box(page, '#preview-card');
            for (const control of ['#mode-canvas-btn', '#mode-api-btn', '#overlay-opacity-slider']) {
                const b = await box(page, control);
                expect(b.x, control).toBeGreaterThanOrEqual(area.x);
                expect(b.x + b.width, control).toBeLessThanOrEqual(width);
                expect(await isOnTop(page, control), control).toBe(true);
            }
            expect(overlaps(await box(page, '#preview-mode-switch'), await box(page, '#header-controls'))).toBe(false);
            expect(overlaps(await box(page, '#header-controls'), await box(page, '#zoom-controls'))).toBe(false);
        });
    }

    for (const [width, height] of [[568, 320], [844, 390], [667, 375], [1280, 500]]) {
        test(`Properties and the rail stay usable at ${width}x${height} with a warning`, async ({ page }) => {
            await open(page, width, height);
            await new ElementsPanel(page).addTextElement();
            await page.evaluate(() => document.getElementById('warnings-panel')!.classList.remove('hidden'));

            expect((await box(page, '#properties-panel')).height).toBeGreaterThan(height < 360 ? 60 : 90);
            const properties = await box(page, '#properties-card');
            for (const other of ['#warnings-panel', '#zoom-controls', '#zpl-card', '#header-controls']) {
                expect(overlaps(properties, await box(page, other)), other).toBe(false);
            }
            // Scrolls into reach where the rail is taller than the screen.
            await openTab(page, 'preview-data');
            const lastIcon = await box(page, '#fs-icon-rail [data-fs-tab="preview-data"]');
            expect(lastIcon.y + lastIcon.height).toBeLessThanOrEqual(height);
        });
    }

    test('Fit keeps a tall label clear of the phone warnings chip', async ({ page }) => {
        await open(page, 390, 844);
        await openTab(page, 'label-setup');
        await page.locator('#label-height').fill('150');
        await page.locator('#fs-icon-rail [data-fs-tab="label-setup"]').click();

        // Measured in one go: a preview refresh landing in between resets the warnings.
        const { before, label, chip, after } = await page.evaluate(() => {
            const state = (window as any).appState;
            const rect = (s: string): Box => document.querySelector(s)!.getBoundingClientRect().toJSON();
            const before = rect('#label-canvas');
            state.setWarnings([{ elementId: null, message: 'Test warning' }]);
            const label = rect('#label-canvas');
            const chip = rect('#warnings-panel');
            state.clearWarnings();
            return { before, label, chip, after: rect('#label-canvas') };
        });
        expect(chip.height).toBeGreaterThan(0);
        expect(overlaps(before, chip)).toBe(true);
        expect(overlaps(label, chip)).toBe(false);
        expect(after).toEqual(before);
    });

    for (const [width, height] of [[320, 568], [390, 844], [600, 900], [844, 390], [667, 375], [1440, 900]]) {
        test(`the whole zoom menu is reachable at ${width}x${height}`, async ({ page }) => {
            await open(page, width, height);
            await page.locator('#zoom-level-btn').click();
            const menu = await box(page, '#zoom-presets-menu');
            const header = await box(page, 'header');
            expect(menu.y).toBeGreaterThanOrEqual(header.y + header.height);
            expect(menu.y + menu.height).toBeLessThanOrEqual(height);
            expect(await isOnTop(page, '.zoom-preset[data-zoom="fit"]')).toBe(true);
            expect(await isOnTop(page, '.zoom-preset[data-zoom="2"]')).toBe(true);
        });
    }

    test('an embed loaded while hidden clears its header once shown', async ({ page }) => {
        // Any page without the editor's CSP, which forbids framing itself.
        // data-view-ready is what the fixture's goto waits for.
        await page.route('**/embed-host', (route) => route.fulfill({ contentType: 'text/html', body: '<html data-view-ready="host"><body></body></html>' }));
        await page.goto('/embed-host');
        await page.evaluate(() => {
            document.body.innerHTML = '<div id="modal" style="display:none"><iframe id="host" src="/?embed=1" style="width:1200px;height:800px"></iframe></div>';
        });
        const frame = page.frameLocator('#host');
        await expect(frame.locator('html')).toHaveAttribute('data-view-ready', 'editor', { timeout: 15000 });
        await page.evaluate(() => { document.getElementById('modal')!.style.display = 'block'; });

        await expect.poll(async () => {
            const header = (await frame.locator('header').boundingBox())!;
            const tops = await Promise.all(['#header-controls', '#fs-icon-rail', '#label-canvas']
                .map(async (s) => (await frame.locator(s).boundingBox())!.y));
            return Math.min(...tops) >= header.y + header.height;
        }).toBe(true);
    });
});

test('Manage Graphics scrolls a long list to the graphic', async ({ page }) => {
    await open(page, 1920, 700);
    const stored = Array.from({ length: 30 }, (_, i) => `~DGR:IMG${i}.GRF,8,1,FFFFFFFFFFFFFFFF`).join('\n');
    await new ZPLOutput(page).openMoreActions();
    await page.locator('#import-zpl-btn').click();
    await page.locator('#zpl-import-input').fill(`${stored}\n^XA^FO50,50^XGR:IMG29.GRF,1,1^FS^XZ`);
    await page.locator('#zpl-import-confirm-btn').click();
    await expect(page.locator('#zpl-import-modal')).toBeHidden();

    await new ElementsPanel(page).selectElementByIndex(0);
    await page.locator('#prop-graphic-manage').click();

    await expect(page.locator('#stored-graphics-list .stored-graphic-path').last()).toBeInViewport();
});
