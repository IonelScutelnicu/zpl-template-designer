import { Page, Locator, expect } from '@playwright/test';

/**
 * Page Object Model for the Properties Panel.
 * Handles getting and setting element properties.
 */
export class PropertiesPanel {
    readonly page: Page;
    readonly panel: Locator;

    constructor(page: Page) {
        this.page = page;
        this.panel = page.locator('#properties-panel');
    }

    /**
     * Check if the properties panel shows the placeholder (no element selected)
     */
    async hasNoElementSelected(): Promise<boolean> {
        const placeholder = this.panel.locator('p.italic');
        return await placeholder.isVisible();
    }

    /**
     * Get the value of a property input by its ID
     */
    async getProperty(propertyId: string): Promise<string> {
        const input = this.panel.locator(`#${propertyId}`);
        return await input.inputValue();
    }

    /**
     * Set the value of a property control by its ID. Works for both <input> and
     * <select> controls (bitmap-font size fields render as dropdowns). For a select,
     * an empty value selects the "Default" (0) option.
     */
    async setProperty(propertyId: string, value: string | number): Promise<void> {
        const input = this.panel.locator(`#${propertyId}`);
        const tag = await input.evaluate((el) => el.tagName);
        if (tag === 'SELECT') {
            const v = (value === '' || value === null || value === undefined) ? '0' : String(value);
            await input.selectOption(v);
        } else {
            await input.fill(String(value));
            // Trigger change event
            await input.dispatchEvent('change');
        }
    }

    /**
     * Verify that a property has the expected value
     */
    async verifyPropertyValue(propertyId: string, expectedValue: string | number): Promise<void> {
        const input = this.panel.locator(`#${propertyId}`);
        await expect(input).toHaveValue(String(expectedValue));
    }

    /**
     * Set the selected option in a select element
     */
    async setSelectValue(selectId: string, value: string): Promise<void> {
        const select = this.panel.locator(`#${selectId}`);
        await select.selectOption(value);
    }

    /**
     * Toggle the Reverse Print (^FR) buttons.
     * 'Y' selects Reverse, 'N' selects Normal.
     */
    async setReverse(value: 'Y' | 'N'): Promise<void> {
        await this.panel.locator(`[data-reverse="${value}"]`).click();
    }

    // Common property accessors for Text elements
    async setFontHeight(value: number): Promise<void> { await this.setProperty('prop-font-size', value); }

    async setFontWidth(value: number): Promise<void> { await this.setProperty('prop-font-width', value); }
}
