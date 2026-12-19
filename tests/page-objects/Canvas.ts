import { Page, Locator } from '@playwright/test';

/**
 * Page Object Model for the Canvas.
 * Handles element selection, drag-and-drop, resizing, and screenshots.
 */
export class Canvas {
    readonly page: Page;
    readonly canvas: Locator;

    constructor(page: Page) {
        this.page = page;
        this.canvas = page.locator('#label-canvas');
    }

    /**
     * Give the canvas the 1205x450 area the pixel baselines were captured in, on
     * top of what the toolbar and left panel cover. The canvas bitmap scales with
     * the Fit zoom, so its size depends on it.
     */
    async useBaselineArea(): Promise<void> {
        const { left, top } = await this.page.evaluate(() => {
            const area = document.querySelector('#preview-container')!.getBoundingClientRect();
            return {
                left: document.querySelector('#elements-card')!.getBoundingClientRect().right - area.left,
                top: document.querySelector('#preview-card > .border-b')!.getBoundingClientRect().bottom - area.top,
            };
        });
        await this.page.addStyleTag({
            content: `#view-editor #preview-card { right: auto; bottom: auto; width: ${1205 + left}px; height: ${450 + top}px; }`,
        });
    }

    /**
     * Wait for the canvas to be visible and ready
     */
    async waitForReady(): Promise<void> {
        await this.canvas.waitFor({ state: 'visible' });
        // Wait a bit for rendering to complete
        await this.page.waitForTimeout(100);
    }

    /**
     * Scroll the page to the top so the canvas sits at its stable position
     * below the sticky header. The editor is a normally-scrolling page; when the
     * side panels are tall, Playwright's auto-scroll on panel interactions can
     * leave the canvas partly (or fully) under the header. Pointer math here is
     * boundingBox()-relative, so a scrolled canvas makes drag/resize coordinates
     * land off-target. Resetting scroll before reading canvas geometry keeps
     * those coordinates accurate.
     */
    private async resetScroll(): Promise<void> {
        await this.page.evaluate(() => window.scrollTo(0, 0));
    }

    /**
     * Get the canvas bounding box
     */
    async getBoundingBox(): Promise<{ x: number; y: number; width: number; height: number } | null> {
        await this.resetScroll();
        return await this.canvas.boundingBox();
    }

    /**
     * Click at a specific position on the canvas (relative to canvas origin)
     */
    async clickAt(x: number, y: number): Promise<void> {
        await this.canvas.click({ position: { x, y } });
    }

    /**
     * Select an element by clicking at its approximate position
     * Note: This requires knowing where the element is rendered on the canvas
     */
    async selectElementAtPosition(x: number, y: number): Promise<void> {
        await this.clickAt(x, y);
    }

    /**
     * Drag from one position to another on the canvas
     */
    async drag(fromX: number, fromY: number, toX: number, toY: number): Promise<void> {
        const box = await this.getBoundingBox();
        if (!box) throw new Error('Canvas not found');

        await this.page.mouse.move(box.x + fromX, box.y + fromY);
        await this.page.mouse.down();
        await this.page.mouse.move(box.x + toX, box.y + toY, { steps: 10 });
        await this.page.mouse.up();
    }

    /**
     * Drag an element by a delta amount
     */
    async dragElement(elementX: number, elementY: number, deltaX: number, deltaY: number): Promise<void> {
        await this.drag(elementX, elementY, elementX + deltaX, elementY + deltaY);
    }

    /**
     * Move the selected element using arrow keys
     */
    async moveSelectedWithArrowKeys(direction: 'up' | 'down' | 'left' | 'right', times: number = 1): Promise<void> {
        const keyMap = {
            up: 'ArrowUp',
            down: 'ArrowDown',
            left: 'ArrowLeft',
            right: 'ArrowRight'
        };

        for (let i = 0; i < times; i++) {
            await this.page.keyboard.press(keyMap[direction]);
        }
    }

    /**
     * Delete the selected element using keyboard
     */
    async deleteSelected(): Promise<void> {
        await this.page.keyboard.press('Delete');
    }

    /**
     * Clear any active canvas selection so screenshots don't include
     * the selection indicator. Requires window.appState and window.canvasRenderer
     * (exposed in tests via window.__E2E__).
     */
    async deselect(): Promise<void> {
        await this.page.evaluate(() => {
            const w = window as unknown as {
                appState?: { selectedElement: unknown; setSelectedElement: (v: null) => void; elements: unknown[]; labelSettings: unknown };
                canvasRenderer?: { renderCanvas: (els: unknown[], ls: unknown, sel: unknown) => void };
            };
            if (!w.appState || !w.canvasRenderer) return;
            if (w.appState.selectedElement) w.appState.setSelectedElement(null);
            w.canvasRenderer.renderCanvas(w.appState.elements, w.appState.labelSettings, null);
        });
    }

    /**
     * Wait for all bundled FontFace loads kicked off by previous renders to
     * finish. Capturing before they settle bakes the OS fallback font into the
     * pixels, which differs between Windows and Linux. deselect() re-renders
     * afterwards, so captures pick up the loaded fonts.
     */
    private async waitForFontsSettled(): Promise<void> {
        await this.page.evaluate(async () => {
            const { fontsSettled } = await import('/src/utils/fontLoader.js');
            await fontsSettled();
        });
    }

    /**
     * Take a screenshot of the canvas only (CSS display size — scaled to fit editor)
     */
    async takeScreenshot(): Promise<Buffer> {
        await this.waitForFontsSettled();
        await this.deselect();
        // Reset scroll so the sticky header doesn't occlude the canvas top in the
        // captured image (which would hide content near y=0 and make distinct
        // states compare equal). See resetScroll() for context.
        await this.resetScroll();
        return await this.canvas.screenshot();
    }

    /**
     * Read the canvas pixel data at full label resolution (1px = 1 dot).
     * Uses canvas.toDataURL() so the result is not affected by CSS scaling.
     */
    async takeFullResolutionScreenshot(): Promise<Buffer> {
        await this.waitForFontsSettled();
        await this.deselect();
        const dataUrl = await this.page.evaluate(() => {
            const canvas = document.getElementById('label-canvas') as HTMLCanvasElement;
            return canvas.toDataURL('image/png');
        });
        return Buffer.from(dataUrl.split(',')[1], 'base64');
    }

    /**
     * Take a screenshot and save to a file
     */
    async takeScreenshotToFile(path: string): Promise<void> {
        await this.deselect();
        await this.canvas.screenshot({ path });
    }

    /**
     * Get the canvas dimensions
     */
    async getDimensions(): Promise<{ width: number; height: number }> {
        const box = await this.getBoundingBox();
        if (!box) throw new Error('Canvas not found');
        return { width: box.width, height: box.height };
    }

    /**
     * Check if the canvas is visible
     */
    async isVisible(): Promise<boolean> {
        return await this.canvas.isVisible();
    }

    /**
     * Get canvas pixel data at a specific point (for advanced testing)
     * Note: This evaluates JavaScript in the browser context
     */
    async getPixelColor(x: number, y: number): Promise<{ r: number; g: number; b: number; a: number }> {
        return await this.page.evaluate(({ x, y }) => {
            const canvas = document.getElementById('label-canvas') as HTMLCanvasElement;
            const ctx = canvas.getContext('2d');
            if (!ctx) throw new Error('Could not get canvas context');
            const imageData = ctx.getImageData(x, y, 1, 1);
            return {
                r: imageData.data[0],
                g: imageData.data[1],
                b: imageData.data[2],
                a: imageData.data[3]
            };
        }, { x, y });
    }

    /**
     * Get the current canvas scale factor from the renderer.
     * Note: the canvas internal rendering scale is always 1 (1 dot = 1 pixel).
     * The CSS display scale may differ, but this returns the rendering scale.
     */
    async getScale(): Promise<number> {
        return await this.page.evaluate(() => {
            // @ts-ignore - canvasRenderer is global
            return window.canvasRenderer ? window.canvasRenderer.scale : 1;
        });
    }

    /** The current view-only canvas rotation (0/90/180/270). */
    async getViewRotation(): Promise<number> {
        return await this.page.evaluate(() => {
            // @ts-ignore - canvasRenderer is global
            return window.canvasRenderer ? (window.canvasRenderer.viewRotation || 0) : 0;
        });
    }

    /**
     * Convert label coordinates (dots) to viewport client pixels — the exact
     * inverse of CanvasRenderer.mouseToLabelCoords, including the canvas view
     * rotation. Under a rotated view the canvas bounding rect is the
     * axis-aligned box of the rotated canvas, so this works from its centre
     * (which the rotation leaves fixed) rather than from its corner.
     *
     * At 0 degrees it reduces to rect.left + labelX * zoom * cssScale, which is
     * what the unrotated helpers always used.
     */
    private async labelToClient(labelX: number, labelY: number): Promise<{ x: number; y: number }> {
        await this.resetScroll();
        return await this.canvas.evaluate((el, { lx, ly }) => {
            const canvas = el as HTMLCanvasElement;
            const renderer = (window as unknown as {
                canvasRenderer?: { scale: number; viewRotation?: number };
            }).canvasRenderer;
            const zoom = renderer?.scale || 1;
            const rot = renderer?.viewRotation || 0;
            const swapped = rot === 90 || rot === 270;
            const rect = canvas.getBoundingClientRect();
            const cssScale = (swapped ? rect.height : rect.width) / canvas.width || 1;
            const u = (lx * zoom - canvas.width / 2) * cssScale;
            const v = (ly * zoom - canvas.height / 2) * cssScale;
            // CSS rotate(t), y-down: (u,v) -> (u cos t - v sin t, u sin t + v cos t)
            const d = rot === 90 ? [-v, u] : rot === 180 ? [-u, -v] : rot === 270 ? [v, -u] : [u, v];
            return { x: rect.left + rect.width / 2 + d[0], y: rect.top + rect.height / 2 + d[1] };
        }, { lx: labelX, ly: labelY });
    }

    /**
     * Label coordinates (dots) as an offset inside the canvas bounding box, for
     * Playwright's position option (which is bounding-box relative).
     */
    private async labelToBoxPosition(labelX: number, labelY: number): Promise<{ x: number; y: number }> {
        const box = await this.getBoundingBox();
        if (!box) throw new Error('Canvas not found');
        const client = await this.labelToClient(labelX, labelY);
        return { x: client.x - box.x, y: client.y - box.y };
    }

    /**
     * Click at a specific position using label coordinates (dots)
     * Handles scaling and canvas rotation automatically
     */
    async clickAtLabelCoords(labelX: number, labelY: number): Promise<void> {
        await this.canvas.click({ position: await this.labelToBoxPosition(labelX, labelY) });
    }

    /**
     * Right-click at a specific position on the canvas (relative to canvas origin)
     */
    async rightClickAt(x: number, y: number): Promise<void> {
        await this.canvas.click({ position: { x, y }, button: 'right' });
    }

    // ===== Multi-select helpers (require ?e2e=1 for selection introspection) =====

    /** Shift+Click at label coordinates (toggles selection membership). */
    async shiftClickAtLabelCoords(labelX: number, labelY: number): Promise<void> {
        await this.canvas.click({ position: await this.labelToBoxPosition(labelX, labelY), modifiers: ['Shift'] });
    }

    /**
     * Drag a marquee rectangle (label coords) over empty canvas. Pass
     * additive=true to hold Shift and add to the existing selection.
     */
    async marqueeDrag(fromX: number, fromY: number, toX: number, toY: number, additive = false): Promise<void> {
        const from = await this.labelToClient(fromX, fromY);
        const to = await this.labelToClient(toX, toY);
        if (additive) await this.page.keyboard.down('Shift');
        await this.page.mouse.move(from.x, from.y);
        await this.page.mouse.down();
        await this.page.mouse.move(to.x, to.y, { steps: 10 });
        await this.page.mouse.up();
        if (additive) await this.page.keyboard.up('Shift');
    }

    /**
     * Drag a marquee that STARTS in the workspace (the area around the label,
     * outside the canvas) and ends at a label coordinate. The start point is the
     * preview container's origin plus a small offset, which is always outside
     * the canvas box (the container pads the label by 24px at minimum).
     */
    async marqueeDragFromWorkspace(offsetX: number, offsetY: number, toX: number, toY: number, additive = false): Promise<void> {
        const workspaceBox = await this.page.locator('#preview-container').boundingBox();
        if (!workspaceBox) throw new Error('Preview container not found');
        const to = await this.labelToClient(toX, toY);
        if (additive) await this.page.keyboard.down('Shift');
        await this.page.mouse.move(workspaceBox.x + offsetX, workspaceBox.y + offsetY);
        await this.page.mouse.down();
        await this.page.mouse.move(to.x, to.y, { steps: 10 });
        await this.page.mouse.up();
        if (additive) await this.page.keyboard.up('Shift');
    }

    /** Whether the marquee rubber-band overlay is currently shown. */
    async isMarqueeOverlayVisible(): Promise<boolean> {
        return await this.page.locator('#marquee-overlay').isVisible();
    }

    /** Bounding box of the marquee rubber-band overlay (null when hidden). */
    async getMarqueeOverlayBox(): Promise<{ x: number; y: number; width: number; height: number } | null> {
        return await this.page.locator('#marquee-overlay').boundingBox();
    }

    /** Select all elements via Ctrl+A. */
    async selectAll(): Promise<void> {
        await this.page.keyboard.press('Control+a');
    }

    /** Number of currently selected elements (reads window.appState). */
    async getSelectionCount(): Promise<number> {
        return await this.page.evaluate(() =>
            (window as unknown as { appState: { selectionCount: number } }).appState.selectionCount);
    }

    /** Currently selected element ids (reads window.appState). */
    async getSelectionIds(): Promise<string[]> {
        return await this.page.evaluate(() =>
            [...(window as unknown as { appState: { selectedIds: string[] } }).appState.selectedIds]);
    }

    /** Number of undo/redo history entries (reads window.appState). */
    async getHistoryCount(): Promise<number> {
        return await this.page.evaluate(() =>
            (window as unknown as { appState: { getHistoryEntries: () => unknown[] } }).appState.getHistoryEntries().length);
    }

    // ===== Touch helpers (synthesized TouchEvents; desktop Playwright has no native touch) =====

    /**
     * Dispatch a synthesized single-finger touch gesture at label coordinates
     * (dots). The whole gesture runs in one evaluate, and each event converts
     * label→client coordinates at dispatch time (the exact inverse of
     * CanvasRenderer.mouseToLabelCoords, including CSS display scaling), so
     * mid-gesture layout shifts can't skew the coordinates.
     * touches/targetTouches are empty for end/cancel (the finger is gone);
     * changedTouches always carries the finger, matching browser semantics.
     */
    private async dispatchTouchGesture(
        events: Array<{ type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel'; labelX: number; labelY: number }>
    ): Promise<void> {
        await this.canvas.evaluate((el, events) => {
            const canvas = el as HTMLCanvasElement;
            const renderer = (window as unknown as {
                canvasRenderer?: { scale: number; viewRotation?: number };
            }).canvasRenderer;
            const zoom = renderer?.scale || 1;
            const rot = renderer?.viewRotation || 0;
            const swapped = rot === 90 || rot === 270;
            for (const { type, labelX, labelY } of events) {
                const rect = canvas.getBoundingClientRect();
                const cssScale = (swapped ? rect.height : rect.width) / canvas.width || 1;
                const u = (labelX * zoom - canvas.width / 2) * cssScale;
                const v = (labelY * zoom - canvas.height / 2) * cssScale;
                const d = rot === 90 ? [-v, u] : rot === 180 ? [-u, -v] : rot === 270 ? [v, -u] : [u, v];
                const clientX = rect.left + rect.width / 2 + d[0];
                const clientY = rect.top + rect.height / 2 + d[1];
                const touch = { identifier: 1, target: canvas, clientX, clientY };
                const ended = type === 'touchend' || type === 'touchcancel';
                const event = new Event(type, { bubbles: true, cancelable: true });
                Object.defineProperties(event, {
                    touches: { value: ended ? [] : [touch] },
                    targetTouches: { value: ended ? [] : [touch] },
                    changedTouches: { value: [touch] },
                });
                canvas.dispatchEvent(event);
            }
        }, events);
    }

    /** Tap at label coordinates using synthesized touch events. */
    async touchTapAtLabelCoords(labelX: number, labelY: number): Promise<void> {
        await this.dispatchTouchGesture([
            { type: 'touchstart', labelX, labelY },
            { type: 'touchend', labelX, labelY },
        ]);
    }

    /**
     * Drag between label coordinates using synthesized touch events. Pass
     * cancel=true to end the gesture with touchcancel instead of touchend
     * (as when the OS interrupts the touch).
     */
    async touchDragLabelCoords(fromX: number, fromY: number, toX: number, toY: number, cancel = false): Promise<void> {
        await this.dispatchTouchGesture([
            { type: 'touchstart', labelX: fromX, labelY: fromY },
            { type: 'touchmove', labelX: toX, labelY: toY },
            { type: cancel ? 'touchcancel' : 'touchend', labelX: toX, labelY: toY },
        ]);
    }

    /** Geometry of an element in appState by index (reads window.appState). */
    async getElementGeometry(index = 0): Promise<{ x: number; y: number; width: number; height: number }> {
        return await this.page.evaluate((i) => {
            const el = (window as unknown as {
                appState: { elements: Array<{ x: number; y: number; width: number; height: number }> }
            }).appState.elements[i];
            return { x: el.x, y: el.y, width: el.width, height: el.height };
        }, index);
    }

    /**
     * Drag using label coordinates
     */
    async dragLabelCoords(fromX: number, fromY: number, toLabelX: number, toLabelY: number): Promise<void> {
        const from = await this.labelToClient(fromX, fromY);
        const to = await this.labelToClient(toLabelX, toLabelY);
        await this.page.mouse.move(from.x, from.y);
        await this.page.mouse.down();
        await this.page.mouse.move(to.x, to.y, { steps: 10 });
        await this.page.mouse.up();
    }
}
