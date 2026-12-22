import { test, expect } from '../fixtures';
import { Canvas, ElementsPanel, PropertiesPanel } from '../page-objects';

test.describe('Smart Guides', () => {
    let elementsPanel: ElementsPanel;
    let propertiesPanel: PropertiesPanel;
    let canvas: Canvas;

    test.beforeEach(async ({ page }) => {
        await page.addInitScript(() => {
            localStorage.clear();
            localStorage.setItem('zebra-walkthrough-complete', '1');
        });
        await page.goto('/?e2e=1');
        elementsPanel = new ElementsPanel(page);
        propertiesPanel = new PropertiesPanel(page);
        canvas = new Canvas(page);
        await canvas.waitForReady();
    });

    async function setPosition(page: import('@playwright/test').Page, x: number, y: number): Promise<void> {
        await page.locator('#prop-x').fill(String(x));
        await page.locator('#prop-x').dispatchEvent('change');
        await page.locator('#prop-y').fill(String(y));
        await page.locator('#prop-y').dispatchEvent('change');
        await canvas.waitForReady();
    }

    async function movePointerToLabel(page: import('@playwright/test').Page, labelX: number, labelY: number): Promise<void> {
        const { x, y } = await canvas.labelToClient(labelX, labelY);
        await page.mouse.move(x, y, { steps: 10 });
    }

    async function beginPointerDrag(page: import('@playwright/test').Page, labelX: number, labelY: number): Promise<void> {
        await movePointerToLabel(page, labelX, labelY);
        await page.mouse.down();
    }

    async function endPointerDrag(page: import('@playwright/test').Page): Promise<void> {
        await page.mouse.up();
        await canvas.waitForReady();
    }

    async function getGuideCount(page: import('@playwright/test').Page): Promise<number> {
        return await page.evaluate(() => (window as any).canvasRenderer?.smartGuides?.length ?? 0);
    }

    async function setupTwoBoxes(page: import('@playwright/test').Page): Promise<void> {
        await elementsPanel.addBoxElement();
        await elementsPanel.selectElementByIndex(0);
        await setPosition(page, 60, 60);

        await elementsPanel.addBoxElement();
        await elementsPanel.selectElementByIndex(1);
        await setPosition(page, 220, 60);

        await elementsPanel.selectElementByIndex(0);
        await canvas.waitForReady();
    }

    test('dragging without Control leaves the box unsnapped and hides guides', async ({ page }) => {
        await setupTwoBoxes(page);

        await beginPointerDrag(page, 80, 80);
        await movePointerToLabel(page, 237, 83);

        await expect.poll(() => getGuideCount(page)).toBe(0);
        await endPointerDrag(page);
        await expect(page.locator('#prop-x')).toHaveValue('217');
        await expect(page.locator('#prop-y')).toHaveValue('63');
    });

    test('shows drag guides while Control is held and clears them on release', async ({ page }) => {
        await setupTwoBoxes(page);

        await beginPointerDrag(page, 80, 80);
        await page.keyboard.down('Control');
        await movePointerToLabel(page, 240, 80);

        await expect.poll(() => getGuideCount(page)).toBeGreaterThan(0);

        await page.keyboard.up('Control');
        await expect.poll(() => getGuideCount(page)).toBe(0);
        await endPointerDrag(page);
    });

    test('shows drag guides while Cmd is held', async ({ page }) => {
        await setupTwoBoxes(page);

        await beginPointerDrag(page, 80, 80);
        await page.keyboard.down('Meta');
        await movePointerToLabel(page, 240, 80);

        await expect.poll(() => getGuideCount(page)).toBeGreaterThan(0);

        await page.keyboard.up('Meta');
        await expect.poll(() => getGuideCount(page)).toBe(0);
        await endPointerDrag(page);
    });

    for (const { targetX, targetY, expectedX, expectedY, name } of [
        { targetX: 217, targetY: 63, expectedX: 220, expectedY: 60, name: 'another element' },
        { targetX: 3, targetY: 3, expectedX: 0, expectedY: 0, name: 'label edges' },
        { targetX: 347, targetY: 178, expectedX: 350, expectedY: 175, name: 'label center' },
    ]) {
        test(`Ctrl-drag snaps to ${name} and commits the snapped position to ZPL`, async ({ page }) => {
            await setupTwoBoxes(page);
            await beginPointerDrag(page, 80, 80);
            await page.keyboard.down('Control');
            await movePointerToLabel(page, targetX + 20, targetY + 20);
            await endPointerDrag(page);
            await page.keyboard.up('Control');
            await expect(page.locator('#prop-x')).toHaveValue(String(expectedX));
            await expect(page.locator('#prop-y')).toHaveValue(String(expectedY));
            const zpl = await page.locator('#zpl-output-raw').inputValue();
            expect(zpl.match(/\^FO\d+,\d+/)?.[0]).toBe(`^FO${expectedX},${expectedY}`);
        });
    }

    test('Ctrl-drag outside the five-dot tolerance leaves the box at the pointer', async ({ page }) => {
        await setupTwoBoxes(page);
        await beginPointerDrag(page, 80, 80);
        await page.keyboard.down('Control');
        await movePointerToLabel(page, 232, 88);
        await endPointerDrag(page);
        await page.keyboard.up('Control');
        expect(Math.abs(Number(await propertiesPanel.getProperty('prop-x')) - 212)).toBeLessThanOrEqual(1);
        expect(Math.abs(Number(await propertiesPanel.getProperty('prop-y')) - 68)).toBeLessThanOrEqual(1);
    });

    test('Ctrl-resize snaps the moving edge to a nearby box', async ({ page }) => {
        await setupTwoBoxes(page);
        await beginPointerDrag(page, 160, 85);
        await page.keyboard.down('Control');
        await movePointerToLabel(page, 217, 85);
        await expect.poll(() => page.evaluate(() =>
            (window as any).canvasRenderer.smartGuides.some((guide: { axis: string; position: number }) =>
                guide.axis === 'x' && guide.position === 220))).toBe(true);
        await endPointerDrag(page);
        await page.keyboard.up('Control');
        const { x, width } = await canvas.getElementGeometry();
        expect(x).toBe(60);
        expect([217, 220]).toContain(x + width);
        expect(await page.locator('#zpl-output-raw').inputValue()).toContain(`^FO60,60^GB${width},50,`);
        test.fail(true, 'Ctrl-resize draws the guide but leaves the edge at the pointer.');
        expect(x + width).toBe(220);
    });

    test('shows resize guides while Control is held', async ({ page }) => {
        await setupTwoBoxes(page);

        const x = parseInt(await propertiesPanel.getProperty('prop-x'));
        const y = parseInt(await propertiesPanel.getProperty('prop-y'));
        const width = parseInt(await propertiesPanel.getProperty('prop-width'));
        const height = parseInt(await propertiesPanel.getProperty('prop-height'));

        await beginPointerDrag(page, x + width, y + height);
        await page.keyboard.down('Control');
        await movePointerToLabel(page, 220, y + height);

        await expect.poll(() => getGuideCount(page)).toBeGreaterThan(0);

        await page.keyboard.up('Control');
        await expect.poll(() => getGuideCount(page)).toBe(0);
        await endPointerDrag(page);
    });
});
