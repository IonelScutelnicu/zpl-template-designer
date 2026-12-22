import { test, expect } from '../fixtures';
import { readdirSync } from 'fs';
import { join } from 'path';

const TEMPLATE_COUNT = readdirSync(join(__dirname, '../../templates')).filter(f => f.endsWith('.json')).length;

test.describe('Gallery', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/?view=gallery');
        await expect(page.locator('.tcard')).toHaveCount(TEMPLATE_COUNT, { timeout: 15000 });
    });

    test('page loads and shows all template cards', async ({ page }) => {
        await expect(page.locator('.tcard')).toHaveCount(TEMPLATE_COUNT);
        await expect(page.locator('#view-gallery .gallery')).toBeVisible();
        await expect(page.locator('#stat-templates')).toHaveText(String(TEMPLATE_COUNT));
    });

    test('formats an invalid timestamp without throwing', async ({ page }) => {
        const value = await page.evaluate(async () => {
            const { formatDate } = await import('/src/utils/dom-helpers.js');
            return formatDate('not-a-date');
        });

        expect(value).toBe('Invalid Date');
    });

    test('shows a Connect Drive button in the header when disconnected', async ({ page }) => {
        await expect(page.locator('#drive-connect-btn')).toBeVisible();
        await expect(page.locator('#drive-connect-btn')).toHaveText('Connect Drive');
        await expect(page.locator('#drive-profile-btn')).toHaveCount(0);
    });

    test('search filters the grid', async ({ page }) => {
        await page.locator('#search-input').fill('amazon');
        await expect(page.locator('.tcard')).toHaveCount(1);
        await expect(page.locator('.tcard .name')).toHaveText('Amazon FBA · FNSKU');

        await page.locator('#search-input').fill('');
        await expect(page.locator('.tcard')).toHaveCount(TEMPLATE_COUNT);
    });

    test('filter checkbox reduces results', async ({ page }) => {
        await page.locator('[data-filter="use"][data-val="shipping"]').check();
        const filteredCount = await page.locator('.tcard').count();
        expect(filteredCount).toBeGreaterThan(0);
        expect(filteredCount).toBeLessThan(TEMPLATE_COUNT);
    });

    test('combines example filters, handles no matches and resets the search', async ({ page }) => {
        await page.keyboard.press('Control+k');
        const search = page.locator('#search-input');
        await expect(search).toBeFocused();
        await page.locator('[data-filter="source"][data-val="examples"]').check();
        await page.locator('[data-filter="width"][data-val="50"]').check();
        await page.locator('[data-filter="tag"][data-val="Code 128"]').check();
        await page.locator('[data-filter="use"][data-val="shipping"]').check();
        await expect(page.locator('.tcard .name')).toHaveText(['Amazon FBA · FNSKU']);
        await page.locator('[data-filter="dpi"][data-val="600"]').check();
        await expect(page.locator('.tcard')).toHaveCount(0);
        await expect(page.getByText('No templates match those filters.')).toBeVisible();
        await search.fill('Amazon');
        await page.locator('#reset-btn').click();
        await expect(search).toHaveValue('');
        await expect(page.locator('#filters input[type="checkbox"]:checked')).toHaveCount(0);
        await expect(page.locator('.tcard')).toHaveCount(TEMPLATE_COUNT);
    });

    test('sorts examples by printable area, date and name', async ({ page }) => {
        // Give the examples distinct dates so a no-op recent sort cannot pass.
        await page.route('**/templates/*.json', async route => {
            const response = await route.fetch();
            const json = await response.json();
            if (json.metadata.use === 'retail') json.metadata.addedAt = '2099-01-01';
            await route.fulfill({ response, json });
        });
        await page.reload();
        const names = page.locator('.tcard .name');
        await expect(names).toHaveCount(TEMPLATE_COUNT);
        const sort = page.locator('#sort-select');
        await sort.selectOption('size');
        const ordered = await names.allTextContents();
        expect(ordered.slice(0, 2).sort()).toEqual(['Amazon FBA · FNSKU', 'Retail Price Tag']);
        expect(ordered.at(-1)).toContain('DHL');
        await sort.selectOption('recent');
        await expect(names.first()).toHaveText('Retail Price Tag');
        await sort.selectOption('name');
        const alphabetical = await names.allTextContents();
        expect(alphabetical).toEqual([...alphabetical].sort((a, b) => a.localeCompare(b)));
    });

    test('clicking a card opens the modal with correct template name', async ({ page }) => {
        const firstCard = page.locator('.tcard').first();
        const templateName = await firstCard.locator('.name').textContent();

        await firstCard.click();

        await expect(page.locator('#modal-scrim')).toBeVisible();
        await expect(page.locator('#modal-title')).toHaveText(templateName!.trim());
    });

    test('Use template navigates to editor and loads template via sessionStorage', async ({ page }) => {
        await page.locator('.tcard').first().click();
        await expect(page.locator('#modal-scrim')).toBeVisible();

        await page.locator('#use-template-btn').click();

        // npx serve redirects /index.html → /, so check elements directly on the editor page
        await expect(page.locator('#elements-list .element-item')).not.toHaveCount(0, { timeout: 15000 });
    });

    test('Copy ZPL writes ZPL to clipboard and shows confirmation', async ({ page, context }) => {
        await context.grantPermissions(['clipboard-read', 'clipboard-write']);

        await page.locator('.tcard').first().click();
        await expect(page.locator('#modal-scrim')).toBeVisible();

        await page.locator('#copy-zpl-btn').click();
        await expect(page.locator('#copy-zpl-btn .label')).toHaveText('Copied!');

        const text = await page.evaluate(() => navigator.clipboard.readText());
        expect(text).toMatch(/^\^XA/);
        expect(text).toContain('^XZ');

        await expect(page.locator('#copy-zpl-btn .label')).toHaveText('Copy ZPL');
    });

    test('Export JSON triggers download with correct filename', async ({ page }) => {
        const firstCard = page.locator('.tcard').first();
        const templateId = await firstCard.getAttribute('data-id');

        await firstCard.click();
        await expect(page.locator('#modal-scrim')).toBeVisible();

        const downloadPromise = page.waitForEvent('download');
        await page.locator('#export-json-btn').click();
        const download = await downloadPromise;

        expect(download.suggestedFilename()).toBe(templateId + '.json');
    });
});
