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
    for (const [width, height] of [[390, 844], [768, 1024], [820, 1180], [1024, 768], [1280, 800], [1440, 900]]) {
        test(`Fit keeps the label clear of the panels at ${width}x${height}`, async ({ page }) => {
            await open(page, width, height);
            await new ElementsPanel(page).addBoxElement();

            const label = await box(page, '#label-canvas');
            for (const panel of ['#fs-icon-rail', '#elements-card', '#properties-card', '#zpl-card']) {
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

    for (const [width, height] of [[844, 390], [667, 375], [1280, 500]]) {
        test(`Properties and the rail stay usable at ${width}x${height} with a warning`, async ({ page }) => {
            await open(page, width, height);
            await new ElementsPanel(page).addTextElement();
            await page.evaluate(() => document.getElementById('warnings-panel')!.classList.remove('hidden'));

            expect((await box(page, '#properties-panel')).height).toBeGreaterThan(90);
            const properties = await box(page, '#properties-card');
            for (const other of ['#warnings-panel', '#zoom-controls', '#zpl-card', '#header-controls']) {
                expect(overlaps(properties, await box(page, other)), other).toBe(false);
            }
            await openTab(page, 'preview-data');
            const lastIcon = await box(page, '#fs-icon-rail [data-fs-tab="preview-data"]');
            expect(lastIcon.y + lastIcon.height).toBeLessThanOrEqual(height);
        });
    }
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
