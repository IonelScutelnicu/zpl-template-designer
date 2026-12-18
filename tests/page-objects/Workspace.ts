import { FrameLocator, Page, Locator } from '@playwright/test';

/**
 * Open an icon-rail tab so its controls are visible. Idempotent — clicking the
 * already-active icon would collapse the panel instead.
 */
export async function openTab(root: Page | FrameLocator, tab: string): Promise<void> {
    const button = root.locator(`#fs-icon-rail [data-fs-tab="${tab}"]`);
    const cls = (await button.getAttribute('class')) || '';
    if (!cls.split(/\s+/).includes('active')) await button.click();
}

/**
 * Page Object Model for the WorkspaceController editor surface: the icon rail
 * and the panels floating over the canvas.
 */
export class Workspace {
    readonly page: Page;
    readonly viewEditor: Locator;
    readonly zplCollapseBtn: Locator;
    readonly zplCollapseIcon: Locator;
    readonly zplOutputInline: Locator;
    readonly iconRail: Locator;
    readonly zoomControls: Locator;
    readonly elementsCard: Locator;
    readonly propertiesCard: Locator;
    readonly settingsCard: Locator;
    readonly warningsPanel: Locator;

    constructor(page: Page) {
        this.page = page;
        this.viewEditor = page.locator('#view-editor');
        this.zplCollapseBtn = page.locator('#zpl-collapse-btn');
        this.zplCollapseIcon = page.locator('#zpl-collapse-icon');
        this.zplOutputInline = page.locator('#zpl-output-inline');
        this.iconRail = page.locator('#fs-icon-rail');
        this.zoomControls = page.locator('#zoom-controls');
        this.elementsCard = page.locator('#elements-card');
        this.propertiesCard = page.locator('#properties-card');
        this.settingsCard = page.locator('#settings-card');
        this.warningsPanel = page.locator('#warnings-panel');
    }

    /** Locator for an icon-rail button by its data-fs-tab value. */
    iconRailButton(tab: string): Locator {
        return this.iconRail.locator(`.fs-icon-btn[data-fs-tab="${tab}"]`);
    }

    /** Read the --hdr CSS variable set on #view-editor. */
    async getHeaderVar(): Promise<string> {
        return await this.viewEditor.evaluate(
            (el) => getComputedStyle(el).getPropertyValue('--hdr').trim()
        );
    }
}
