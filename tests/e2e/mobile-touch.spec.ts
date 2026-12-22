import { test, expect } from '../fixtures';
import { Canvas, ElementsPanel } from '../page-objects';

test.describe('Mobile touch canvas interactions', () => {
    test.beforeEach(async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
    });

    // The panels float over the canvas, and a phone has no room beside it.
    test('keeps the canvas clear of panels', async ({ page }) => {
        await page.goto('/');
        const elementsPanel = new ElementsPanel(page);
        const card = page.locator('#elements-card');
        await expect(card).toBeHidden();

        await elementsPanel.addBoxElement();
        await expect(card).toBeHidden();

        // What a finger would actually land on at the middle of the label.
        const hit = await page.locator('#label-canvas').evaluate((el) => {
            const r = el.getBoundingClientRect();
            return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.id;
        });
        expect(hit).toBe('label-canvas');

        for (const id of ['preview-mode-switch', 'header-controls', 'zoom-controls', 'zpl-card', 'properties-card']) {
            const box = (await page.locator(`#${id}`).boundingBox())!;
            expect(box.x, id).toBeGreaterThanOrEqual(0);
            expect(box.x + box.width, id).toBeLessThanOrEqual(390);
        }
    });

    test('should select an element with a tap', async ({ page }) => {
        await page.goto('/');
        const elementsPanel = new ElementsPanel(page);
        const canvas = new Canvas(page);

        await elementsPanel.addBoxElement();
        await canvas.clickAtLabelCoords(600, 300);
        expect(await canvas.getSelectionCount()).toBe(0);

        await canvas.touchTapAtLabelCoords(100, 75);

        expect(await canvas.getSelectionCount()).toBe(1);
    });

    test('should drag an element with touch events', async ({ page }) => {
        await page.goto('/');
        const elementsPanel = new ElementsPanel(page);
        const canvas = new Canvas(page);

        await elementsPanel.addBoxElement();
        const before = await canvas.getElementGeometry();

        await canvas.touchDragLabelCoords(75, 65, 155, 110);

        const after = await canvas.getElementGeometry();
        expect(after.x).toBeGreaterThan(before.x);
        expect(after.y).toBeGreaterThan(before.y);
    });

    test('should resize an element with touch events', async ({ page }) => {
        await page.goto('/');
        const elementsPanel = new ElementsPanel(page);
        const canvas = new Canvas(page);

        await elementsPanel.addBoxElement();
        const before = await canvas.getElementGeometry();

        // Grab the bottom-right resize handle at the element's actual corner.
        const cornerX = before.x + before.width;
        const cornerY = before.y + before.height;
        await canvas.touchDragLabelCoords(cornerX, cornerY, cornerX + 40, cornerY + 30);

        const after = await canvas.getElementGeometry();
        expect(after.width).toBeGreaterThan(before.width);
        expect(after.height).toBeGreaterThan(before.height);
    });

    test('touch marquee selects two boxes and a cancelled group drag can be retried', async ({ page }) => {
        await page.goto('/');
        const elements = new ElementsPanel(page);
        const canvas = new Canvas(page);
        await elements.addBoxElement();
        await canvas.touchTapAtLabelCoords(600, 300);
        await canvas.touchDragLabelCoords(100, 75, 300, 175);
        expect(await canvas.getElementGeometry(0)).toMatchObject({ x: 250, y: 150 });
        await elements.addBoxElement();
        const original = await page.locator('#zpl-output-raw').inputValue();
        await canvas.touchTapAtLabelCoords(600, 300);
        await canvas.touchDragLabelCoords(10, 10, 450, 250, true);
        expect(await canvas.isMarqueeOverlayVisible()).toBe(false);
        await canvas.touchTapAtLabelCoords(600, 300);
        expect(await canvas.getSelectionCount()).toBe(0);
        await canvas.touchDragLabelCoords(10, 10, 450, 250);
        expect(await canvas.getSelectionCount()).toBe(2);

        await canvas.touchDragLabelCoords(300, 175, 380, 215, true);
        await expect(page.locator('#zpl-output-raw')).toHaveValue(original);
        expect(await canvas.getSelectionCount()).toBe(2);
        await canvas.touchDragLabelCoords(300, 175, 380, 215);
        expect(await canvas.getElementGeometry(0)).toMatchObject({ x: 330, y: 190 });
        expect(await canvas.getElementGeometry(1)).toMatchObject({ x: 130, y: 90 });
        await page.locator('#undo-btn').click();
        await expect(page.locator('#zpl-output-raw')).toHaveValue(original);
    });

    test('should restore element position when a touch drag is cancelled', async ({ page }) => {
        await page.goto('/');
        const elementsPanel = new ElementsPanel(page);
        const canvas = new Canvas(page);

        await elementsPanel.addBoxElement();
        const before = await canvas.getElementGeometry();

        await canvas.touchDragLabelCoords(75, 65, 155, 110, true);

        const after = await canvas.getElementGeometry();
        expect(after.x).toBe(before.x);
        expect(after.y).toBe(before.y);

        // The cancelled gesture must fully release touch tracking: a fresh
        // tap still selects.
        await canvas.touchTapAtLabelCoords(100, 75);
        expect(await canvas.getSelectionCount()).toBe(1);
    });
});
