import { ZPLElement } from './ZPLElement.js';
import { bytesToAcsHex, bytesToB64WithCrc, bitmapToImageData, rotateBitmap } from '../utils/graphicField.js';
import { fieldOriginCommand } from '../utils/fieldAnchor.js';
import { clampMagnification, effectiveMagnification, normalizeGraphicPath } from '../utils/storedGraphics.js';

// Graphic Field Element (^GF / ^GFA), or a recall of a stored graphic (^XG / ^IM)
//
// Flavors:
// - "editable": has sourceDataUrl + bytes. Threshold/width are tunable; the
//   element re-rasterizes from the source when those change.
// - "parsed":   no sourceDataUrl, only bytes (decoded from pasted ZPL).
//   Editable=false. Width/threshold inputs disabled in the panel.
// - "opaque":   unsupported encoding (binary B/C, undecodable Z64 or hex). Stores
//   opaqueRaw verbatim and re-emits it on render(). bytes/imageData are absent.
// - "recall":   has graphicPath. The bitmap lives in labelSettings.storedGraphics,
//   not on the element; syncRecallGraphics() pushes it (and the magnified size)
//   onto the element before anything reads widthDots/heightDots.
const RECALL_PLACEHOLDER_DOTS = 100;

export class GraphicFieldElement extends ZPLElement {
    constructor(x = 0, y = 0, options = {}) {
        super(x, y);
        this.type = 'GRAPHIC';

        const validOrientations = ['N', 'R', 'I', 'B'];
        const orientation = validOrientations.includes(options.orientation) ? options.orientation : 'N';

        if (options.opaqueRaw) {
            this.opaqueRaw = options.opaqueRaw;
            this.widthDots = options.widthDots || 0;
            this.heightDots = options.heightDots || 0;
            this.bytesPerRow = options.bytesPerRow || 0;
            this.encodingFormat = options.encodingFormat || 'OPAQUE';
            this.orientation = orientation;
            this.reverse = options.reverse || false; // ^FR (reverse print)
            return;
        }

        // Recall of a stored graphic. The path is the identity; magnification is
        // ^XG-only (^IM has no sizing parameters).
        if (options.graphicPath) {
            this.graphicPath = normalizeGraphicPath(options.graphicPath);
            this.recall = options.recall === 'IM' ? 'IM' : 'XG';
            this.magX = clampMagnification(options.magX ?? 1);
            this.magY = clampMagnification(options.magY ?? 1);
        }

        this.sourceDataUrl = options.sourceDataUrl || null;
        // An unresolved recall has no bitmap to size itself from, so it keeps a
        // reserved box big enough to see and select until one is attached.
        const reserved = this.graphicPath ? RECALL_PLACEHOLDER_DOTS : 0;
        this.widthDots = options.widthDots || reserved;
        this.heightDots = options.heightDots || reserved;
        this.bytesPerRow = options.bytesPerRow || Math.ceil(this.widthDots / 8);
        this.threshold = options.threshold ?? 128;
        this.encodingFormat = options.encodingFormat === 'B64' ? 'B64' : 'A';
        this.bytes = options.bytes || null; // Uint8Array
        this.crcWarning = options.crcWarning || false;
        this.orientation = orientation;
        this.reverse = options.reverse || false; // ^FR (reverse print)

        // ImageData isn't always passed in (e.g. after deserialization). Build it
        // lazily from bytes when first needed via ensureImageData().
        this._imageData = options.imageData || null;

        // Transient UI state — not serialized. Re-initialized to locked on every
        // load. naturalAspectRatio is the source bitmap's height/width and is
        // used to snap height when the user re-locks after free editing.
        this.aspectLocked = true;
        this.naturalAspectRatio = options.naturalAspectRatio || null;
    }

    isOpaque() {
        return !!this.opaqueRaw;
    }

    isEditable() {
        return !this.opaqueRaw && !this.graphicPath && !!this.sourceDataUrl;
    }

    isRecall() {
        return !!this.graphicPath;
    }

    /** True once the store has resolved this recall to a real bitmap. */
    isResolvedRecall() {
        return !!this.graphicPath && !!this.bytes;
    }

    /** Returns the cached ImageData, building it from bytes if needed. */
    ensureImageData() {
        if (this._imageData) return this._imageData;
        if (this.bytes && this.widthDots && this.heightDots && this.bytesPerRow) {
            this._imageData = bitmapToImageData(this.bytes, this.widthDots, this.heightDots, this.bytesPerRow);
        }
        return this._imageData;
    }

    /** Replace the raster (after re-encoding). Invalidates the cached ImageData. */
    setBitmap({ bytes, widthDots, heightDots, bytesPerRow, imageData, naturalAspectRatio }) {
        this.bytes = bytes;
        this.widthDots = widthDots;
        this.heightDots = heightDots;
        this.bytesPerRow = bytesPerRow;
        this._imageData = imageData || null;
        if (naturalAspectRatio) this.naturalAspectRatio = naturalAspectRatio;
    }

    render() {
        if (this.graphicPath) {
            // Reference only: the ~DG that installs the image is downloaded from
            // the Graphics panel, never emitted into the label.
            const fo = `${fieldOriginCommand(this)}${this.reverse ? '^FR' : ''}`;
            if (this.recall === 'IM') return `${fo}^IM${this.graphicPath}^FS`;
            const { magX, magY } = effectiveMagnification(this);
            return `${fo}^XG${this.graphicPath},${magX},${magY}^FS`;
        }
        if (this.opaqueRaw) {
            // Re-emit verbatim. Opaque graphics can't be rotated (we don't
            // have the decoded bitmap); the orientation control is hidden
            // for them in the properties panel.
            // Strip any existing ^FR from the original payload so we control
            // it via the toggle; then re-inject if reverse is enabled.
            const stripped = this.opaqueRaw.replace(/\^FR/g, '');
            const reverseCmd = this.reverse ? '^FR' : '';
            // The stashed span may open with either command.
            const pos = fieldOriginCommand(this);
            return stripped.replace(/^\^F[OT]\d+,\d+(?:,\d+)?/, `${pos}${reverseCmd}`);
        }
        if (!this.bytes || !this.bytesPerRow || !this.heightDots) {
            return '';
        }
        // Real Zebra firmware ignores ^FW for ^GF, so rotation must be baked
        // into the bitmap bytes before emitting ^GFA.
        const rotated = rotateBitmap(this.bytes, this.widthDots, this.heightDots, this.bytesPerRow, this.orientation);
        const total = rotated.bytesPerRow * rotated.heightDots;
        const reverseCmd = this.reverse ? '^FR' : '';
        const fo = `${fieldOriginCommand(this)}${reverseCmd}`;
        const payload = this.encodingFormat === 'B64'
            ? bytesToB64WithCrc(rotated.bytes)
            : bytesToAcsHex(rotated.bytes, rotated.bytesPerRow);
        return `${fo}^GFA,${total},${total},${rotated.bytesPerRow},${payload}^FS`;
    }

    renderPreview() {
        return this.render();
    }

    getDisplayName() {
        if (this.graphicPath) return `Graphic ${this.graphicPath}`;
        if (this.opaqueRaw) return `Graphic (unsupported encoding)`;
        return `Graphic ${this.widthDots}×${this.heightDots}`;
    }

    getBounds() {
        if (this.orientation === 'R' || this.orientation === 'B') {
            return { x: this.x, y: this.y, width: this.heightDots, height: this.widthDots };
        }
        return { x: this.x, y: this.y, width: this.widthDots, height: this.heightDots };
    }

    canMatchLabelSize() { return false; }

    /**
     * JSON form. Strips the regenerable ImageData cache, and stores `bytes`
     * as a plain base64 string under `bytesB64` (default JSON encoding of
     * Uint8Array would yield an unwieldy `{0:..,1:..}` object).
     */
    toJSON() {
        const out = {};
        for (const key of Object.keys(this)) {
            if (key === '_imageData' || key === 'bytes' || key === 'aspectLocked') continue;
            // Derived from the store on every load — persisting them would let a
            // stale copy outlive a renamed or re-imaged stored graphic.
            if (this.graphicPath && (key === '_recallKey' || key === 'srcWidthDots' || key === 'srcHeightDots')) continue;
            out[key] = this[key];
        }
        // A recall element's raster belongs to labelSettings.storedGraphics.
        if (this.bytes && !this.graphicPath) {
            let bin = '';
            for (let i = 0; i < this.bytes.length; i++) bin += String.fromCharCode(this.bytes[i]);
            out.bytesB64 = btoa(bin);
        }
        return out;
    }
}
