// Stored Graphics Manager
// Manages the graphic storage UI: the ~DG images a label holds, recalled by
// ^XG / ^IM. Mirrors CustomFontsManager — a dumb renderer with no state of its
// own; app.js owns labelSettings and the history commits.

import { GRAPHIC_PATH_RE, graphicBitmap, graphicSourceSignature, normalizeGraphicPath, findGraphic } from '../utils/storedGraphics.js';
import { bitmapToImageData } from '../utils/graphicField.js';
import { escapeHtml } from '../utils/dom-helpers.js';

const THUMB_MAX = 96;

export class StoredGraphicsManager {
  constructor(elements, callbacks) {
    this.elements = elements;
    this.callbacks = callbacks;
    // Thumbnails are regenerated only when the underlying bitmap changes.
    this.thumbCache = new Map();
  }

  /**
   * Normalize and validate a printer graphic path. An omitted drive preserves
   * the printer's search order; a missing extension becomes .GRF.
   * Returns the canonical path, or null (with the error shown) if it doesn't
   * fit the supported grammar.
   */
  validatePath(value, storedGraphics, editedPath = null) {
    const path = normalizeGraphicPath(value);
    if (!GRAPHIC_PATH_RE.test(path)) {
      this.showError('Graphic path must look like R:LOGO.GRF (1-8 letters/digits)');
      return null;
    }
    const conflict = storedGraphics.find(entry => normalizeGraphicPath(entry.path) === path);
    if (conflict && normalizeGraphicPath(conflict.path) !== normalizeGraphicPath(editedPath)) {
      this.showError(`${path} is already used by another graphic`);
      return null;
    }
    return path;
  }

  /** Data URL of a store entry's bitmap, at its own resolution. */
  thumbnail(entry) {
    const key = graphicSourceSignature(entry.source);
    if (this.thumbCache.has(key)) return this.thumbCache.get(key);
    const bitmap = graphicBitmap(entry);
    if (!bitmap) return null;
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.widthDots;
    canvas.height = bitmap.heightDots;
    const ctx = canvas.getContext('2d');
    // The bitmap encodes background as transparent, so paint white behind it —
    // otherwise a dark theme shows the logo as a black-on-black smudge.
    ctx.putImageData(bitmapToImageData(bitmap.bytes, bitmap.widthDots, bitmap.heightDots, bitmap.bytesPerRow), 0, 0);
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL('image/png');
    if (this.thumbCache.size > 32) this.thumbCache.clear();
    this.thumbCache.set(key, url);
    return url;
  }

  render(storedGraphics = [], elements = []) {
    if (!this.elements.list) return;
    storedGraphics = Array.isArray(storedGraphics) ? storedGraphics.filter(entry => entry && typeof entry.path === 'string') : [];

    if (storedGraphics.length === 0) {
      this.elements.list.innerHTML = '<p class="text-slate-400 text-[10px] italic">No stored graphics</p>';
      return;
    }

    const hint = storedGraphics.some(entry => !entry.source)
      ? '<p class="text-[10px] text-slate-400 italic">A graphic without an image is a reference the printer resolves on its own — add one to see it on the canvas and in the preview.</p>'
      : '';

    this.elements.list.innerHTML = storedGraphics.map(entry => {
      const path = escapeHtml(entry.path);
      const bitmap = graphicBitmap(entry);
      const thumb = bitmap ? this.thumbnail(entry) : null;
      const size = bitmap
        ? `${bitmap.widthDots}×${bitmap.heightDots} dots`
        : 'No image';
      const users = elements.filter(el => el.graphicPath && findGraphic(storedGraphics, el.graphicPath) === entry).length;
      return `
      <div class="bg-slate-50 rounded px-3 py-2 border border-slate-200 space-y-2">
        <button type="button" class="stored-graphic-path w-full flex items-center justify-between gap-2 text-slate-700 text-xs hover:text-blue-600"
          data-path="${path}" aria-label="Rename ${path}">
          <span class="font-mono truncate">${path}</span><span class="text-blue-600">Rename</span>
        </button>
        <p class="text-[11px] ${bitmap ? 'text-emerald-600' : 'text-slate-500'}">${bitmap ? 'Image attached' : 'No image'}</p>
        ${thumb ? `<button type="button" class="replace-stored-graphic w-full flex flex-col gap-2 items-center justify-center rounded border border-slate-200 bg-white p-2 hover:border-blue-300 transition-colors"
          data-path="${path}" aria-label="Replace image for ${path}" title="${escapeHtml(entry.source.fileName || 'Image')}">
          <img src="${thumb}" alt="${path}" class="object-contain" style="max-height:${THUMB_MAX}px" />
          <span class="text-xs text-blue-600">Replace image</span>
        </button>`
        : `<button class="attach-stored-graphic w-full flex items-center justify-center gap-1 py-1 rounded border border-dashed border-blue-300 text-blue-600 hover:bg-blue-50 transition-colors"
          data-path="${path}" title="Attach an image so this graphic previews on the canvas">
          <span class="material-icons-round text-sm">add</span>
          <span>Add image</span>
        </button>`}
        <p class="text-[11px] text-slate-500">${escapeHtml(size)}</p>
        <p class="text-[11px] text-slate-600">Used by ${users} element${users === 1 ? '' : 's'}${users ? ' — replacing updates all; removing deletes them.' : ''}</p>
        <div class="grid grid-cols-2 gap-2">
          <button type="button" class="place-stored-graphic rounded border border-slate-200 bg-white py-1.5 text-xs text-blue-600 hover:border-blue-300"
            data-path="${path}">Place on label</button>
          <button type="button" class="remove-stored-graphic rounded border border-slate-200 bg-white py-1.5 text-xs text-slate-600 hover:text-red-600"
            data-path="${path}" aria-label="Remove ${path}">Remove</button>
        </div>
        ${bitmap ? `<button type="button" class="export-stored-graphic w-full rounded border border-blue-200 bg-white py-1.5 text-xs text-blue-600 hover:bg-blue-50"
          data-path="${path}">Download install ZPL</button>` : ''}
        ${!entry.path.includes(':') ? '<p class="text-[11px] text-slate-500">Searches R:, E:, B:, A:. Install downloads use R:.</p>' : ''}
      </div>
    `;
    }).join('') + hint;

    this.elements.list.querySelectorAll('.stored-graphic-path').forEach(span => {
      span.addEventListener('click', (e) => this.startEdit(e));
    });
    this.elements.list.querySelectorAll('.remove-stored-graphic').forEach(button => {
      button.addEventListener('click', (e) => this.callbacks.onRemove?.(e.currentTarget.dataset.path));
    });
    this.elements.list.querySelectorAll('.export-stored-graphic').forEach(button => {
      button.addEventListener('click', (e) => this.callbacks.onExport?.(e.currentTarget.dataset.path));
    });
    this.elements.list.querySelectorAll('.place-stored-graphic').forEach(button => {
      button.addEventListener('click', (e) => this.callbacks.onPlace?.(e.currentTarget.dataset.path));
    });
    // Attaching and replacing are the same operation: the picked image is
    // rasterized into this entry, leaving its path (and every ^XG that names
    // it) untouched.
    this.elements.list.querySelectorAll('.attach-stored-graphic, .replace-stored-graphic').forEach(button => {
      button.addEventListener('click', (e) => this.callbacks.onAttach?.(e.currentTarget.dataset.path));
    });
  }

  /** Inline rename of a graphic path. */
  startEdit(e) {
    const span = e.currentTarget;
    const currentValue = span.dataset.path;

    const input = document.createElement('input');
    input.type = 'text';
    input.setAttribute('aria-label', 'Graphic path');
    input.value = currentValue;
    input.className = 'flex-1 font-mono text-[11px] px-1 py-0.5 border border-blue-400 rounded outline-none focus:ring-1 focus:ring-blue-500';

    span.replaceWith(input);
    input.focus();
    input.select();

    const saveEdit = () => {
      const newValue = input.value.trim();
      if (newValue && newValue !== currentValue) {
        this.callbacks.onRename?.(currentValue, newValue);
      } else {
        this.callbacks.onRender?.();
      }
    };

    input.addEventListener('blur', saveEdit);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        input.blur();
      } else if (event.key === 'Escape') {
        input.value = currentValue;
        input.blur();
      }
    });
  }

  /**
   * Briefly ring the row for one path, so a graphic that just arrived from
   * "Move to storage" is findable in a long list without the user hunting.
   */
  highlight(path) {
    const key = normalizeGraphicPath(path);
    const row = [...this.elements.list.querySelectorAll('.stored-graphic-path')]
      .find(span => normalizeGraphicPath(span.dataset.path) === key)
      ?.closest('div.bg-slate-50');
    if (!row) return;
    const scroller = row.closest('.graphics-panel-content');
    if (scroller) {
      const top = row.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      scroller.scrollTo({ top: scroller.scrollTop + top - 8, behavior: 'smooth' });
    }
    row.classList.add('stored-graphic-flash');
    setTimeout(() => row.classList.remove('stored-graphic-flash'), 1600);
  }

  showError(message) {
    if (this.elements.error) {
      this.elements.error.textContent = message;
      this.elements.error.classList.remove('hidden');
    }
  }

  hideError() {
    if (this.elements.error) {
      this.elements.error.classList.add('hidden');
    }
  }
}
