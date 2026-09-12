import { test, expect } from '../fixtures';
import { Canvas, ZPLOutput } from '../page-objects';
import { PNG } from 'pngjs';
import { findContentBounds } from '../fixtures/image-comparison';

const SAMPLE = '^XA\n^BY3,3,90^FT600,100^BCB^FD>:test^FS\n^XZ';

test.beforeEach(async ({ page }) => { await page.goto('/'); });

test('preserves the clipped barcode anchor in export and preview', async ({ page }) => {
    const result = await page.evaluate(async (source) => {
        const { ZPLParser } = await import('/src/services/ZPLParser.js');
        const { SerializationService } = await import('/src/services/SerializationService.js');
        const { ZPLGenerator } = await import('/src/services/ZPLGenerator.js');
        const parser = new ZPLParser();
        const parsed = parser.parse(source);
        const elements = parsed.elements.map((e: any) => new SerializationService().createElementFromData(e));
        const generator = new ZPLGenerator();
        const exported = generator.generateZPL(elements, parsed.labelSettings);
        return {
            element: parsed.elements[0],
            restored: parser.parse(exported).elements[0],
            outputs: [exported, generator.generatePreviewZPL(elements, parsed.labelSettings),
                generator.generatePreviewZPLWithMap(elements, parsed.labelSettings).zpl],
        };
    }, SAMPLE);
    expect(result.element).toMatchObject({ x: 510, y: -137, orientation: 'B', positionType: 'FT', content: 'test' });
    expect(result.restored).toMatchObject({ x: 510, y: -137, positionType: 'FT' });
    for (const output of result.outputs) expect(output).toContain('^FT600,100');
});

test('selects only visible bounds, nudges, drags and undoes without snapping down', async ({ page }) => {
    await new ZPLOutput(page).openZplFromContent(SAMPLE);
    const canvas = new Canvas(page);
    await canvas.deselect();
    await canvas.clickAtLabelCoords(550, 180);
    expect(await canvas.getSelectionCount()).toBe(0);
    await canvas.clickAtLabelCoords(550, 50);
    expect(await canvas.getSelectionCount()).toBe(1);
    await page.keyboard.press('ArrowRight');
    expect(await canvas.getElementGeometry(0)).toMatchObject({ x: 511, y: -137 });
    await page.keyboard.press('ArrowDown');
    expect(await canvas.getElementGeometry(0)).toMatchObject({ x: 511, y: -136 });
    await page.keyboard.press('Control+z');
    await expect.poll(() => canvas.getElementGeometry(0)).toMatchObject({ x: 511, y: -137 });
    await page.keyboard.press('Control+z');
    await expect.poll(() => canvas.getElementGeometry(0)).toMatchObject({ x: 510, y: -137 });
    await canvas.dragLabelCoords(550, 50, 570, 60);
    expect(await canvas.getElementGeometry(0)).toMatchObject({ x: 530, y: -127 });
    await page.keyboard.press('Control+z');
    await expect.poll(() => canvas.getElementGeometry(0)).toMatchObject({ x: 510, y: -137 });
});

test('mixed selection keeps relative positions during group drag and nudge', async ({ page }) => {
    await new ZPLOutput(page).openZplFromContent(SAMPLE.replace('^XZ', '^FO200,200^GB40,40,2^FS^XZ'));
    const canvas = new Canvas(page);
    await canvas.clickAtLabelCoords(550, 50);
    await page.keyboard.press('Control+a');
    expect(await canvas.getSelectionCount()).toBe(2);
    await page.keyboard.press('ArrowDown');
    expect(await canvas.getElementGeometry(0)).toMatchObject({ x: 510, y: -136 });
    expect(await canvas.getElementGeometry(1)).toMatchObject({ x: 200, y: 201 });
    await canvas.dragLabelCoords(550, 50, 570, 60);
    expect(await canvas.getElementGeometry(0)).toMatchObject({ x: 530, y: -126 });
    expect(await canvas.getElementGeometry(1)).toMatchObject({ x: 220, y: 211 });
});

test.describe('Labelary clipping parity', () => {
    test.describe.configure({ mode: 'default' });
    const cases = [
        { name: 'supplied sample', zpl: SAMPLE, hri: true },
        ...['N', 'R', 'I', 'B'].map(orientation => ({
            name: `${orientation} at top and left edges`,
            zpl: `^XA^BY3,3,90^FT50,20^BC${orientation},90,N^FD>:test^FS^XZ`,
        })),
        { name: 'B exactly at top', zpl: '^XA^BY3,3,90^FT600,237^BCB,90,N^FD>:test^FS^XZ' },
        { name: 'B one dot above top', zpl: '^XA^BY3,3,90^FT600,236^BCB,90,N^FD>:test^FS^XZ' },
        { name: 'B Code 39', zpl: '^XA^BY3,3,90^FT50,20^B3B,N,90,N^FDTEST^FS^XZ' },
        { name: 'B interpretation above', zpl: '^XA^BY3,3,90^FT600,100^BCB,90,Y,Y^FD>:test^FS^XZ', hri: true },
        { name: 'B Label Home', zpl: '^XA^LH0,200^BY3,3,90^FT600,100^BCB,90,N^FD>:test^FS^XZ' },
        ...[-50, -100, -101, 50].map(top => ({
            name: `B Label Top ${top}`,
            zpl: `^XA^LT${top}^BY3,3,90^FT600,100^BCB,90,N^FD>:test^FS^XZ`,
        })),
    ];
    for (const c of cases) {
        test(c.name, async ({ page }, testInfo) => {
            const result = await page.evaluate(async (source) => {
                const { ZPLParser } = await import('/src/services/ZPLParser.js');
                const { SerializationService } = await import('/src/services/SerializationService.js');
                const { ZPLGenerator } = await import('/src/services/ZPLGenerator.js');
                const { CanvasRenderer } = await import('/src/canvas-renderer.js');
                const { ensureFontLoaded } = await import('/src/utils/fontLoader.js');
                const parsed = new ZPLParser().parse(source);
                const settings = { ...parsed.labelSettings, width: 101.6, height: 76.2, dpmm: 8 };
                const elements = parsed.elements.map((e: any) => new SerializationService().createElementFromData(e));
                await ensureFontLoaded('A');
                const canvas = document.createElement('canvas');
                const renderer = new CanvasRenderer(canvas);
                renderer.setTransparentBackground(true);
                renderer.renderCanvas(elements, settings);
                const ctx = canvas.getContext('2d')!;
                ctx.globalCompositeOperation = 'destination-over';
                ctx.fillStyle = '#fff';
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                const exported = new ZPLGenerator().generateZPL(elements, settings);
                const render = async (zpl: string) => {
                    for (let attempt = 0; attempt < 5; attempt++) {
                        await new Promise(r => setTimeout(r, 400));
                        const response = await fetch('https://api.labelary.com/v1/printers/8dpmm/labels/4x3/0/', {
                            method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: zpl,
                        });
                        if (response.status === 429) { await new Promise(r => setTimeout(r, 1500)); continue; }
                        if (!response.ok) throw new Error(`Labelary ${response.status}: ${await response.text()}`);
                        const bytes = new Uint8Array(await response.arrayBuffer());
                        return btoa(Array.from(bytes, b => String.fromCharCode(b)).join(''));
                    }
                    throw new Error('Labelary rate limit');
                };
                return { canvas: canvas.toDataURL().split(',')[1], original: await render(source), exported: await render(exported) };
            }, c.zpl);
            const images = Object.fromEntries(Object.entries(result).map(([k, v]) => [k, Buffer.from(v, 'base64')]));
            for (const [name, body] of Object.entries(images)) await testInfo.attach(name, { body, contentType: 'image/png' });
            expect(PNG.sync.read(images.exported).data.equals(PNG.sync.read(images.original).data), 'export preserves Labelary pixels').toBe(true);
            const expected = findContentBounds(images.original), actual = findContentBounds(images.canvas);
            if (!('hri' in c && c.hri)) {
                expect(actual, 'canvas bar placement and clipped extent').toEqual(expected);
                // Compare ink, not alpha: browser and API PNGs can encode white differently.
                const a = PNG.sync.read(images.canvas), b = PNG.sync.read(images.original);
                expect([a.width, a.height]).toEqual([b.width, b.height]);
                let different = 0;
                for (let i = 0; i < a.data.length; i += 4) if ((a.data[i] < 128) !== (b.data[i] < 128)) different++;
                expect(different, 'bar pixels').toBe(0);
            } else {
                // HRI uses browser fonts; placement is pinned independently of glyph rasterization.
                for (const edge of ['left', 'right', 'top', 'bottom'] as const) expect(Math.abs(actual[edge] - expected[edge]), edge).toBeLessThanOrEqual(2);
            }
            if (c.name === 'supplied sample') expect(actual).toMatchObject({ left: 510, top: 0, bottom: 99 });
        });
    }
});
