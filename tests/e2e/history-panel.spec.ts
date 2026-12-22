import { test, expect } from '../fixtures';
import { openTab } from '../page-objects';

test('history panel mutes redoable entries while preserving applied and active styling', async ({ page }) => {
    await page.goto('/');

    await openTab(page, 'add');
    await page.locator('#add-text-btn').click();
    await page.locator('#add-box-btn').click();
    await expect(page.locator('#undo-btn')).toBeEnabled();
    await page.locator('#undo-btn').click();
    await page.locator('#history-toggle-btn').click();

    const applied = page.locator('[data-history-state="applied"]').last();
    const active = page.locator('[data-history-state="active"]');
    const redoable = page.locator('[data-history-state="redoable"]');

    await expect(applied.locator('.text-xs')).toHaveClass(/text-slate-700/);
    await expect(active.locator('.text-xs')).toHaveClass(/text-blue-600/);
    await expect(redoable.locator('.text-xs')).toHaveClass(/text-slate-400/);
    await expect(redoable.locator('.rounded-full')).toHaveClass(/text-slate-400/);
});

test('jumping between history entries restores the label and editing replaces the redo branch', async ({ page }) => {
    await page.goto('/');
    const output = page.locator('#zpl-output-raw');
    const layers = page.locator('#elements-list .element-item');
    const entries = page.locator('#history-list [data-history-index]');
    await page.locator('#add-box-btn').click();
    const boxOnly = await output.inputValue();
    await page.locator('#add-text-btn').click();
    const both = await output.inputValue();

    await page.locator('#history-toggle-btn').click();
    await entries.nth(1).click();
    await expect(entries.nth(1)).toHaveAttribute('data-history-state', 'active');
    await expect(layers).toHaveCount(1);
    await expect(output).toHaveValue(boxOnly);
    await entries.nth(2).click();
    await expect(layers).toHaveCount(2);
    await expect(output).toHaveValue(both);

    await entries.nth(1).click();
    await page.locator('#history-close-btn').click();
    await expect(page.locator('#redo-btn')).toBeEnabled();
    await page.locator('#add-circle-btn').click();
    await expect(page.locator('#redo-btn')).toBeDisabled();
    await expect(output).toHaveValue(/\^GC/);
    await expect(output).not.toHaveValue(/\^FD/);
    await page.locator('#history-toggle-btn').click();
    await expect(entries).toHaveCount(3);
    await expect(entries.last()).toContainText(/circle/i);
});

test('clearing history keeps the current label as the new undo baseline', async ({ page }) => {
    await page.goto('/');
    await page.locator('#add-box-btn').click();
    await page.locator('#add-text-btn').click();
    await page.locator('#undo-btn').click();
    const output = page.locator('#zpl-output-raw');
    const baseline = await output.inputValue();
    await page.locator('#history-toggle-btn').click();
    await page.locator('#history-clear-btn').click();
    const entries = page.locator('#history-list [data-history-index]');
    await expect(entries).toHaveCount(1);
    await expect(entries).toContainText('History cleared');
    await page.keyboard.press('Escape');
    await expect(page.locator('#undo-btn')).toBeDisabled();
    await expect(page.locator('#redo-btn')).toBeDisabled();
    await expect(output).toHaveValue(baseline);
    await page.locator('#add-circle-btn').click();
    await page.keyboard.press('Control+z');
    await expect(output).toHaveValue(baseline);
    await expect(page.locator('#undo-btn')).toBeDisabled();
});
