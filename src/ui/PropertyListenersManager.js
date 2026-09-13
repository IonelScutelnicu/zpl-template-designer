// Property Listeners Manager
// Attaches event listeners to element property inputs

import { normalizeElementFontSize } from '../utils/zplFontSnap.js';
import { DEFAULT_PREVIEW_DATA } from '../utils/barcodeGeometry.js';
import { getBarcodeSymbology } from '../barcodes/BarcodeSymbologies.js';
import { getQRCodeSymbology } from '../barcodes/QRCodeSymbologies.js';
import { hasEnvelopeCommand, anchorToggleHtml, ANCHOR_TOGGLE_HOST_ID, fieldHexToggleState } from './PropertiesPanelRenderer.js';
import { PlaceholderAutocomplete } from './PlaceholderAutocomplete.js';
import { PlaceholderInsertMenu } from './PlaceholderInsertMenu.js';
import { autoGrowTextarea, focusSelectedOption } from '../utils/dom-helpers.js';
import { attachFontPicker, ensureSpecimenFaces } from './FontPicker.js';
import { clampNumber } from '../utils/geometry.js';
import { clampCharGap, normalizePrintDirection } from '../utils/fieldParameter.js';

/**
 * Manages property panel event listeners
 */
export class PropertyListenersManager {
  constructor(callbacks) {
    this.callbacks = { ...callbacks };
    const onPropertyChange = callbacks.onPropertyChange || (() => {});
    this.callbacks.onPropertyChange = (element) => {
      onPropertyChange(element);
      this._refreshAnchorToggle(element);
      this._refreshFieldHexToggle(element);
    };
  }

  _refreshFieldHexToggle(element) {
    const toggle = document.getElementById('prop-field-hex');
    if (!toggle) return;
    const { enabled, automatic, description } = fieldHexToggleState(element);
    toggle.checked = enabled;
    toggle.disabled = automatic;
    const label = document.getElementById('prop-field-hex-label');
    label?.classList.toggle('cursor-not-allowed', automatic);
    label?.classList.toggle('cursor-pointer', !automatic);
    const help = document.getElementById('prop-field-hex-description');
    if (!help) return;
    help.classList.toggle('hidden', !enabled);
    help.textContent = description;
  }

  /**
   * Refresh anchor-toggle availability without rebuilding the panel and
   * interrupting the focused input. The DOM changes only on show/hide.
   */
  _refreshAnchorToggle(element) {
    const host = document.getElementById(ANCHOR_TOGGLE_HOST_ID);
    if (!host) return;
    const html = anchorToggleHtml(element, this.callbacks.getLabelSettings?.());
    if (!!html === (host.childElementCount > 0)) return;
    host.innerHTML = html;
    if (html) this._attachAnchorButtons(element);
  }

  /**
   * Attach all property listeners for an element
   * @param {Object} element - The selected element
   * @param {HTMLElement} propertiesPanel - The properties panel element
   */
  attachListeners(element, propertiesPanel) {
    // Common interactions
    const attach = (id, field, parser = (v) => v) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', (e) => {
        const parsed = parser(e.target.value);
        element[field] = parsed;
        // Reflect clamped/parsed value back to the input
        if (String(parsed) !== e.target.value) {
          e.target.value = parsed;
        }
        this.callbacks.onPropertyChange(element);
      });
    };

    const attachAction = (id, action) => {
      const button = document.getElementById(id);
      if (!button) return;
      button.addEventListener("click", () => {
        this.callbacks.onAlignmentAction(action, element);
      });
    };

    // Alignment actions
    attachAction("prop-center-x", "center-x");
    attachAction("prop-center-y", "center-y");
    attachAction("prop-match-width", "match-width");
    attachAction("prop-match-height", "match-height");

    // Common position properties
    attach("prop-x", "x", (v) => parseInt(v) || 0);
    attach("prop-y", "y", (v) => parseInt(v) || 0);
    this._attachAnchorButtons(element);

    // Element-specific properties
    switch (element.type) {
      case "TEXT":
        this.attachTextProperties(element, attach);
        break;
      case "BARCODE":
        this.attachBarcodeProperties(element, attach);
        break;
      case "QRCODE":
        this.attachQRCodeProperties(element, attach);
        break;
      case "BOX":
        this.attachBoxProperties(element, attach);
        break;
      case "LINE":
        this.attachLineProperties(element, attach);
        break;
      case "DIAGONALLINE":
        this.attachDiagonalLineProperties(element, attach);
        break;
      case "CIRCLE":
        this.attachCircleProperties(element);
        break;
      case "FIELDBLOCK":
        this.attachFieldBlockProperties(element, attach);
        break;
      case "TEXTBLOCK":
        this.attachTextBlockProperties(element, attach);
        break;
      case "GRAPHIC":
        this.attachGraphicProperties(element);
        break;
      case "GRAPHICSYMBOL":
        this.attachGraphicSymbolProperties(element, attach);
        break;
      case "RAW":
        this.attachRawProperties(element, attach);
        break;
    }

    // Content placeholders: inline Preview Value editing + name completion
    this._attachContentPlaceholders(element, propertiesPanel);

    // Attach section toggle listeners for state persistence
    this.attachSectionToggleListeners(propertiesPanel);
  }

  /**
   * Wire the Preview Value rows and the %name% autocomplete on the Content field.
   * Preview values are label-wide, not element state, so they go through their own
   * callback — routing them via onPropertyChange would re-render this panel and
   * steal focus on every keystroke.
   */
  _attachContentPlaceholders(element, propertiesPanel) {
    // The rows are rebuilt as the Content is typed, so their listeners are
    // delegated. The panel node itself outlives every re-render — hence the flag,
    // which keeps attachListeners from stacking a duplicate on each render.
    if (!propertiesPanel.dataset.placeholderRowsBound) {
      propertiesPanel.dataset.placeholderRowsBound = "1";
      propertiesPanel.addEventListener("input", (e) => {
        const name = e.target.dataset?.contentPlaceholder;
        if (!name) return;
        autoGrowTextarea(e.target);
        this.callbacks.onPreviewValueChange?.(name, e.target.value);
      });
      propertiesPanel.addEventListener("click", (e) => {
        if (e.target.closest("#prop-show-preview-data")) this.callbacks.onRevealPreviewData?.();
      });
    }

    for (const field of propertiesPanel.querySelectorAll("[data-content-placeholder]")) {
      autoGrowTextarea(field);
    }

    const content = document.getElementById("prop-content");
    if (!content) return;

    const list = document.getElementById("prop-content-autocomplete");
    if (list && this.callbacks.getPlaceholderNames) {
      new PlaceholderAutocomplete(content, list, this.callbacks.getPlaceholderNames);
    }

    const insertBtn = document.getElementById("prop-insert-placeholder");
    const insertMenu = document.getElementById("prop-insert-placeholder-menu");
    if (insertBtn && insertMenu && this.callbacks.getPlaceholderNames) {
      new PlaceholderInsertMenu(
        { button: insertBtn, panel: insertMenu, input: content },
        {
          getNames: this.callbacks.getPlaceholderNames,
          getValues: this.callbacks.getPreviewData,
          onDefine: this.callbacks.onDefinePlaceholder,
        },
      );
    }

    // Refresh only the rows. Re-rendering the whole panel would move focus out of
    // the Content field the user is still typing in.
    content.addEventListener("input", () => {
      this.callbacks.onContentPlaceholdersChanged?.(element);
    });
  }

  /**
   * Attach Font ID + Font Size (Height)/Width listeners shared by TEXT, TEXTBLOCK and
   * FIELDBLOCK. The size inputs are dropdowns for bitmap fonts (A–H) and numeric inputs
   * for scalable fonts; both yield an integer value. Changing the font normalizes the
   * stored size to the new font's allowed grid and re-renders the panel so the size
   * controls swap type / repopulate.
   */
  _attachFontControls(element, attach) {
    const fontIdEl = document.getElementById("prop-font-id");
    if (fontIdEl) {
      fontIdEl.addEventListener("change", (e) => {
        element.fontId = e.target.value;
        const labelSettings = this.callbacks.getLabelSettings?.();
        normalizeElementFontSize(element, labelSettings?.fontId, labelSettings?.customFonts);
        this.callbacks.onPropertyChange(element);
        this.callbacks.onRerenderProperties?.();
      });
      // The panel is rebuilt on every render, so the picker markup is new each time
      // and its popover has to be re-wired. Faces load once per process.
      const customFonts = this.callbacks.getLabelSettings?.()?.customFonts || [];
      attachFontPicker(fontIdEl.closest(".font-picker"));
      ensureSpecimenFaces(customFonts);
    }
    attach("prop-font-size", "fontSize", (v) => Math.max(0, parseInt(v) || 0));
    attach("prop-font-width", "fontWidth", (v) => Math.max(0, parseInt(v) || 0));

    // ^FP. Switching to vertical re-renders the panel so the gap input disables:
    // the printer ignores the gap there, and a live-looking control that does
    // nothing is worse than one that says so.
    const directionEl = document.getElementById("prop-print-direction");
    if (directionEl) {
      directionEl.addEventListener("change", (e) => {
        const previous = element.printDirection || "H";
        element.printDirection = normalizePrintDirection(e.target.value);
        this.callbacks.onPropertyChange(element);
        if (previous === "V" || element.printDirection === "V") {
          this.callbacks.onRerenderProperties?.();
        }
      });
    }
    attach("prop-char-gap", "charGap", (v) => clampCharGap(v));
  }

  /**
   * Attach TEXT element property listeners
   */
  attachTextProperties(element, attach) {
    attach("prop-content", "content");
    this._attachToggle("prop-field-hex", element, "fieldHex");
    this._attachFontControls(element, attach);
    this._attachOrientationButtons(element);

    this._attachReverseToggle(element);
  }

  /**
   * Wire the custom symbology picker. The canonical value lives on the hidden
   * <select id="prop-symbology"> — its `change` event (fired by the popover or
   * directly in tests) runs the swap logic: switching symbology replaces the
   * preview data only when it's the previous symbology's untouched default
   * (decision C), then re-renders the panel so type-specific fields update.
   * The trigger button opens/closes the popover; option clicks set the select.
   */
  _attachSymbologyPicker(element) {
    // Tear down any popover listener left over from a previous render.
    this._closeSymbologyPopover();

    const symEl = document.getElementById("prop-symbology");
    if (!symEl) return;

    symEl.addEventListener("change", (e) => {
      const prev = element.symbology;
      const next = e.target.value;
      if (element.content === DEFAULT_PREVIEW_DATA[prev] && DEFAULT_PREVIEW_DATA[next] !== undefined) {
        element.content = DEFAULT_PREVIEW_DATA[next];
      }
      // GS1 DataBar reuses rowHeight as the bar height; the 2D default (4) is far too
      // short for a linear barcode, so give it a usable height on first switch.
      if ((next === "GS1DATABAR" || next === "TLC39") && (element.rowHeight ?? 4) <= 4) {
        element.rowHeight = 40;
      }
      element.symbology = next;
      this.callbacks.onPropertyChange(element);
      this.callbacks.onRerenderProperties?.();
    });

    const picker = document.querySelector(".symbology-picker");
    const trigger = document.getElementById("symbology-trigger");
    const menu = document.getElementById("symbology-menu");
    if (!picker || !trigger || !menu) return;

    const open = () => {
      menu.classList.remove("hidden");
      picker.dataset.open = "true";
      trigger.setAttribute("aria-expanded", "true");
      trigger.querySelector(".symbology-chevron")?.classList.add("rotate-180");
      this._symbologyOutsideClose = (e) => {
        if (!picker.contains(e.target)) this._closeSymbologyPopover();
        else if (e.key === "Escape") this._closeSymbologyPopover();
      };
      document.addEventListener("click", this._symbologyOutsideClose, true);
      document.addEventListener("keydown", this._symbologyOutsideClose, true);
      focusSelectedOption(menu);
    };

    trigger.addEventListener("click", () => {
      if (picker.dataset.open === "true") this._closeSymbologyPopover();
      else open();
    });

    menu.querySelectorAll(".symbology-option").forEach((opt) => {
      opt.addEventListener("click", () => {
        this._closeSymbologyPopover();
        const next = opt.dataset.symbology;
        if (next && next !== symEl.value) {
          symEl.value = next;
          symEl.dispatchEvent(new Event("change", { bubbles: true }));
        }
      });
    });
  }

  /** Hide the symbology popover and detach its document listeners (if any). */
  _closeSymbologyPopover() {
    if (this._symbologyOutsideClose) {
      document.removeEventListener("click", this._symbologyOutsideClose, true);
      document.removeEventListener("keydown", this._symbologyOutsideClose, true);
      this._symbologyOutsideClose = null;
    }
    const picker = document.querySelector(".symbology-picker");
    const menu = document.getElementById("symbology-menu");
    const trigger = document.getElementById("symbology-trigger");
    if (menu) menu.classList.add("hidden");
    if (picker) picker.dataset.open = "false";
    if (trigger) {
      trigger.setAttribute("aria-expanded", "false");
      trigger.querySelector(".symbology-chevron")?.classList.remove("rotate-180");
    }
  }

  /**
   * Attach a checkbox toggle bound to a boolean property.
   */
  _attachToggle(id, element, field) {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener("change", (e) => {
      element[field] = e.target.checked;
      this.callbacks.onPropertyChange(element);
      if (id === "prop-field-hex") {
        this.callbacks.onRerenderProperties?.();
      }
    });
  }

  /**
   * Wire the ^FO/^FT emit-style toggle; model geometry stays unchanged.
   */
  _attachAnchorButtons(element) {
    // Scoped to the toggle's own host, as the orientation buttons beside it are:
    // a document-wide query would also pick up any other panel mounted at once.
    const host = document.getElementById(ANCHOR_TOGGLE_HOST_ID);
    const buttons = host ? host.querySelectorAll('[data-position-type]') : [];
    const setActive = (value) => {
      buttons.forEach((button) => {
        const isActive = button.getAttribute('data-position-type') === value;
        button.setAttribute('aria-pressed', String(isActive));
        button.classList.toggle('bg-white', isActive);
        button.classList.toggle('text-blue-600', isActive);
        button.classList.toggle('shadow', isActive);
        button.classList.toggle('text-slate-500', !isActive);
        button.classList.toggle('hover:bg-slate-200', !isActive);
      });
    };
    setActive(element.positionType === 'FT' ? 'FT' : 'FO');
    buttons.forEach((button) => {
      button.addEventListener('click', () => {
        const value = button.getAttribute('data-position-type');
        if (!value) return;
        // Store only the non-default, so untouched elements and older saves
        // stay byte-identical.
        if (value === 'FT') {
          element.positionType = 'FT';
          // An explicit left value makes this field independent of a preserved
          // ^FW...,1 command that may precede it in imported ZPL.
          if (!element.fieldJustify) element.fieldJustify = 'L';
        } else {
          delete element.positionType;
          // ^FO writes no z, so a left justify is dead weight on the element and
          // in the saved template. 'R' stays: it is the non-default the user (or
          // the source ZPL) actually chose.
          if (element.fieldJustify === 'L') delete element.fieldJustify;
        }
        setActive(value);
        this.callbacks.onPropertyChange(element);
      });
    });
  }

  /**
   * Wire the N/R/I/B orientation icon buttons to element.orientation. Scoped to
   * the mounted element panel via [data-orientation][data-tooltip] (only one
   * panel is shown at a time). Shared by TEXT and BARCODE.
   */
  _attachOrientationButtons(element) {
    const orientationButtons = document.querySelectorAll('[data-orientation][data-tooltip]');
    const setOrientationActive = (value) => {
      orientationButtons.forEach((button) => {
        const isActive = button.getAttribute('data-orientation') === value;
        button.classList.toggle('bg-white', isActive);
        button.classList.toggle('text-blue-600', isActive);
        button.classList.toggle('shadow-sm', isActive);
        button.classList.toggle('text-slate-400', !isActive);
        button.classList.toggle('hover:bg-white', !isActive);
        button.classList.toggle('hover:text-slate-600', !isActive);
        button.classList.toggle('hover:shadow-sm', !isActive);
      });
    };
    setOrientationActive(element.orientation || "N");
    orientationButtons.forEach((button) => {
      button.addEventListener('click', () => {
        const value = button.getAttribute('data-orientation');
        if (!value) return;
        element.orientation = value;
        setOrientationActive(value);
        this.callbacks.onPropertyChange(element);
      });
    });
  }

  /**
   * Attach BARCODE (1D) element property listeners
   */
  attachBarcodeProperties(element, attach) {
    this._attachSymbologyPicker(element);
    attach("prop-content", "content");
    this._attachToggle("prop-field-hex", element, "fieldHex");
    attach("prop-height", "height", (v) => parseInt(v) || 50);
    attach("prop-width", "width", (v) => parseInt(v) || 2);
    attach("prop-ratio", "ratio", (v) => {
      const r = parseFloat(v);
      return Number.isNaN(r) ? 2.0 : Math.min(3, Math.max(2, r));
    });
    this._attachToggle("prop-check-digit", element, "checkDigit");
    getBarcodeSymbology(element.symbology).attachProperties(this, element, attach);
    this._attachHriControl(element);
    this._attachOrientationButtons(element);

    this._attachReverseToggle(element);
  }

  /**
   * Wire the Off/Below/Above HRI segmented control to showText + printTextAbove.
   * Scoped to the mounted panel via [data-hri].
   */
  _attachHriControl(element) {
    const buttons = document.querySelectorAll('[data-hri]');
    const setActive = (value) => {
      buttons.forEach((button) => {
        const isActive = button.getAttribute('data-hri') === value;
        button.setAttribute('aria-pressed', String(isActive));
        button.classList.toggle('bg-white', isActive);
        button.classList.toggle('text-blue-600', isActive);
        button.classList.toggle('shadow-sm', isActive);
        button.classList.toggle('text-slate-500', !isActive);
        button.classList.toggle('hover:bg-white', !isActive);
        button.classList.toggle('hover:text-slate-700', !isActive);
        button.classList.toggle('hover:shadow-sm', !isActive);
      });
    };
    buttons.forEach((button) => {
      button.addEventListener('click', () => {
        const value = button.getAttribute('data-hri');
        if (!value) return;
        element.showText = value !== 'off';
        element.printTextAbove = value === 'above';
        setActive(value);
        this.callbacks.onPropertyChange(element);
      });
    });
  }

  /**
   * Attach QRCODE (2D) element property listeners
   */
  attachQRCodeProperties(element, attach) {
    this._attachSymbologyPicker(element);
    attach("prop-content", "content");
    this._attachToggle("prop-field-hex", element, "fieldHex");
    const barcodeType = getQRCodeSymbology(element.symbology);
    barcodeType.attachProperties(this, element, attach);
    if (barcodeType.supportsOrientation()) {
      this._attachOrientationButtons(element);
    }

    this._attachReverseToggle(element);
  }

  /**
   * Attach BOX element property listeners
   */
  attachBoxProperties(element, attach) {
    const widthInput = document.getElementById('prop-width');
    const heightInput = document.getElementById('prop-height');
    const thicknessInput = document.getElementById('prop-thickness');

    // ^GB width/height are 1..32000 but never below the border thickness, which
    // a printer grows them up to. Clamp the stored value on every keystroke so
    // the ZPL stays in range, but only normalise the visible text on blur —
    // rewriting mid-type would make values whose leading digits are below the
    // thickness (e.g. 1500 on a thickness-100 box) unreachable.
    if (widthInput) {
      widthInput.addEventListener('input', (e) => {
        element.width = clampNumber(parseInt(e.target.value) || element.thickness, element.thickness, 32000);
        this.callbacks.onPropertyChange(element);
      });
      widthInput.addEventListener('change', (e) => { e.target.value = element.width; });
    }
    if (heightInput) {
      heightInput.addEventListener('input', (e) => {
        element.height = clampNumber(parseInt(e.target.value) || element.thickness, element.thickness, 32000);
        this.callbacks.onPropertyChange(element);
      });
      heightInput.addEventListener('change', (e) => { e.target.value = element.height; });
    }

    // Raising thickness past a side grows that side to match, mirroring the
    // grown value into its input the way the Circle aspect lock does.
    if (thicknessInput) {
      thicknessInput.addEventListener('input', (e) => {
        element.thickness = clampNumber(parseInt(e.target.value) || 1, 1, 32000);
        if (element.width < element.thickness) {
          element.width = element.thickness;
          if (widthInput) widthInput.value = element.width;
        }
        if (element.height < element.thickness) {
          element.height = element.thickness;
          if (heightInput) heightInput.value = element.height;
        }
        this.callbacks.onPropertyChange(element);
      });
      thicknessInput.addEventListener('change', (e) => { e.target.value = element.thickness; });
    }

    this._attachColorToggle(element);
    attach("prop-rounding", "rounding", (v) => Math.max(0, Math.min(8, parseInt(v) || 0)));
    this._attachReverseToggle(element);
  }

  /**
   * Attach CIRCLE element property listeners
   */
  attachCircleProperties(element) {
    const widthInput = document.getElementById('prop-width');
    const heightInput = document.getElementById('prop-height');

    // ^GE/^GC dimensions are 3–4095 dots, thickness 2–4095. Clamp the stored
    // value on every keystroke so the ZPL stays in range, but only normalise
    // the visible text on blur — rewriting mid-type would make values whose
    // leading digit is below the minimum (e.g. 1500 → 3) unreachable.
    const clampDim = (v) => clampNumber(parseInt(v) || 3, 3, 4095);

    // Width is authoritative: while locked, editing width mirrors to height
    // (1:1 Circle / ^GC).
    if (widthInput) {
      widthInput.addEventListener('input', (e) => {
        const v = clampDim(e.target.value);
        element.width = v;
        if (element.aspectLocked) {
          element.height = v;
          if (heightInput) heightInput.value = v;
        }
        this.callbacks.onPropertyChange(element);
      });
      widthInput.addEventListener('change', (e) => { e.target.value = element.width; });
    }
    if (heightInput) {
      heightInput.addEventListener('input', (e) => {
        if (element.aspectLocked) return; // height input is disabled while locked
        element.height = clampDim(e.target.value);
        this.callbacks.onPropertyChange(element);
      });
      heightInput.addEventListener('change', (e) => { e.target.value = element.height; });
    }

    // ^GE/^GC border thickness is 2–4095 dots (same blur-normalise approach).
    const thicknessInput = document.getElementById('prop-thickness');
    if (thicknessInput) {
      thicknessInput.addEventListener('input', (e) => {
        element.thickness = clampNumber(parseInt(e.target.value) || 2, 2, 4095);
        this.callbacks.onPropertyChange(element);
      });
      thicknessInput.addEventListener('change', (e) => { e.target.value = element.thickness; });
    }

    this._attachColorToggle(element);
    this._attachReverseToggle(element);
    this._attachCircleAspectLock(element);
  }

  /**
   * Aspect Lock toggle for circular elements. Locked → Circle (^GC, 1:1);
   * unlocked → Ellipse (^GE). Mirrors the GRAPHIC lock UI but snaps to a fixed
   * 1:1 ratio rather than a source bitmap's natural ratio.
   */
  _attachCircleAspectLock(element) {
    const lockBtn = document.getElementById('prop-circle-aspect-lock');
    if (!lockBtn) return;
    const heightInput = document.getElementById('prop-height');
    const heightLabel = document.getElementById('prop-circle-height-label');
    const lockedInputClasses = ['bg-slate-50', 'text-slate-400', 'cursor-not-allowed'];
    const unlockedInputClasses = ['text-slate-700', 'focus:ring-1', 'focus:ring-blue-500', 'focus:border-blue-500'];

    const applyLockUI = (locked) => {
      const iconSpan = lockBtn.querySelector('.material-icons-round');
      if (iconSpan) iconSpan.textContent = locked ? 'link' : 'link_off';
      const title = locked ? 'Aspect ratio locked — click to unlock' : 'Aspect ratio unlocked — click to relock';
      lockBtn.dataset.tooltip = title;
      lockBtn.classList.toggle('bg-white', locked);
      lockBtn.classList.toggle('text-blue-600', locked);
      lockBtn.classList.toggle('shadow-sm', locked);
      lockBtn.classList.toggle('bg-slate-100', !locked);
      lockBtn.classList.toggle('text-slate-400', !locked);
      lockBtn.classList.toggle('hover:text-blue-600', !locked);

      if (heightInput) {
        heightInput.disabled = locked;
        for (const c of lockedInputClasses) heightInput.classList.toggle(c, locked);
        for (const c of unlockedInputClasses) heightInput.classList.toggle(c, !locked);
      }
      if (heightLabel) {
        heightLabel.classList.toggle('text-slate-400', locked);
        heightLabel.classList.toggle('text-slate-700', !locked);
      }
    };

    lockBtn.addEventListener('click', () => {
      element.aspectLocked = !element.aspectLocked;
      applyLockUI(element.aspectLocked);
      if (element.aspectLocked) {
        // Re-lock: snap height to width (1:1). Width is authoritative.
        element.height = element.width;
        if (heightInput) heightInput.value = element.width;
      }
      this.callbacks.onPropertyChange(element);
    });
  }

  /**
   * Attach LINE element property listeners
   */
  attachLineProperties(element, attach) {
    attach("prop-width", "width", (v) => clampNumber(parseInt(v) || 1, 1, 32000));
    attach("prop-thickness", "thickness", (v) => clampNumber(parseInt(v) || 1, 1, 32000));
    attach("prop-orientation", "orientation");
    this._attachColorToggle(element);
    attach("prop-rounding", "rounding", (v) => Math.max(0, Math.min(8, parseInt(v) || 0)));
    this._attachReverseToggle(element);
  }

  /**
   * Attach GRAPHICSYMBOL (^GS) element property listeners
   */
  attachGraphicSymbolProperties(element, attach) {
    attach("prop-symbol", "symbol");
    attach("prop-height", "height", (v) => Math.min(32000, Math.max(1, parseInt(v) || 100)));
    attach("prop-width", "width", (v) => Math.min(32000, Math.max(1, parseInt(v) || 100)));
    this._attachOrientationButtons(element);
    this._attachReverseToggle(element);
  }

  attachDiagonalLineProperties(element, attach) {
    attach("prop-width", "width", (v) => parseInt(v) || 100);
    attach("prop-height", "height", (v) => parseInt(v) || 100);
    attach("prop-thickness", "thickness", (v) => parseInt(v) || 3);
    this._attachOrientationToggle(element);
    this._attachColorToggle(element);
    this._attachReverseToggle(element);
  }

  /**
   * Attach orientation toggle button listeners (data-orientation + data-tooltip).
   * Mirrors _attachColorToggle's active/inactive classes so the diagonal-line
   * orientation control reads identically to the Color and Reverse Print toggles.
   */
  _attachOrientationToggle(element) {
    const orientationButtons = document.querySelectorAll('[data-orientation][data-tooltip]');
    const setOrientationActive = (value) => {
      orientationButtons.forEach((button) => {
        const isActive = button.getAttribute('data-orientation') === value;
        button.classList.toggle('bg-white', isActive);
        button.classList.toggle('text-blue-600', isActive);
        button.classList.toggle('shadow', isActive);
        button.classList.toggle('text-slate-500', !isActive);
        button.classList.toggle('hover:bg-slate-200', !isActive);
        button.setAttribute('aria-pressed', String(isActive));
      });
    };
    setOrientationActive(element.orientation || "R");
    orientationButtons.forEach((button) => {
      button.addEventListener('click', () => {
        const value = button.getAttribute('data-orientation');
        if (!value) return;
        element.orientation = value;
        setOrientationActive(value);
        this.callbacks.onPropertyChange(element);
      });
    });
  }

  /**
   * Attach GRAPHIC element property listeners. Width and threshold changes
   * are debounced and dispatched as a re-encode request; the replace button
   * delegates to the host so it can re-open the file picker.
   */
  attachGraphicProperties(element) {
    if (element.graphicPath) return this._attachRecallGraphicProperties(element);
    const replaceBtn = document.getElementById('prop-graphic-replace');
    if (replaceBtn) {
      replaceBtn.addEventListener('click', () => {
        if (this.callbacks.onGraphicReplace) this.callbacks.onGraphicReplace(element);
      });
    }

    // Orientation toggle buttons (scoped to element panel via [data-tooltip])
    const orientationButtons = document.querySelectorAll('[data-orientation][data-tooltip]');
    const setOrientationActive = (value) => {
      orientationButtons.forEach((button) => {
        const isActive = button.getAttribute('data-orientation') === value;
        button.classList.toggle('bg-white', isActive);
        button.classList.toggle('text-blue-600', isActive);
        button.classList.toggle('shadow-sm', isActive);
        button.classList.toggle('text-slate-400', !isActive);
        button.classList.toggle('hover:bg-white', !isActive);
        button.classList.toggle('hover:text-slate-600', !isActive);
        button.classList.toggle('hover:shadow-sm', !isActive);
      });
    };
    setOrientationActive(element.orientation || "N");
    orientationButtons.forEach((button) => {
      button.addEventListener('click', () => {
        const value = button.getAttribute('data-orientation');
        if (!value) return;
        element.orientation = value;
        setOrientationActive(value);
        this.callbacks.onPropertyChange(element);
      });
    });

    this._attachReverseToggle(element);

    const toStorageBtn = document.getElementById('prop-graphic-to-storage');
    if (toStorageBtn) {
      toStorageBtn.addEventListener('click', () => this.callbacks.onGraphicToStorage?.(element));
    }

    if (!element.isEditable || !element.isEditable()) return;

    const widthInput = document.getElementById('prop-graphic-width');
    const heightInput = document.getElementById('prop-graphic-height');
    const thresholdInput = document.getElementById('prop-graphic-threshold');
    const thresholdValue = document.getElementById('prop-graphic-threshold-value');
    const lockBtn = document.getElementById('prop-graphic-aspect-lock');

    let timer = null;
    const schedule = (opts) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        if (this.callbacks.onGraphicReencode) this.callbacks.onGraphicReencode(element, opts);
      }, 150);
    };

    if (widthInput) {
      widthInput.addEventListener('input', (e) => {
        const v = Math.max(8, Math.min(32000, parseInt(e.target.value) || 8));
        schedule({ widthDots: v });
      });
    }
    if (heightInput) {
      heightInput.addEventListener('input', (e) => {
        if (element.aspectLocked) return;
        const v = Math.max(8, Math.min(32000, parseInt(e.target.value) || 8));
        schedule({ heightDots: v });
      });
    }
    if (thresholdInput) {
      thresholdInput.addEventListener('input', (e) => {
        const v = Math.max(1, Math.min(255, parseInt(e.target.value) || 128));
        if (thresholdValue) thresholdValue.textContent = String(v);
        schedule({ threshold: v });
      });
    }
    if (lockBtn) {
      const heightLabel = document.getElementById('prop-graphic-height-label');
      const lockedInputClasses = ['bg-slate-50', 'text-slate-400', 'cursor-not-allowed'];
      const unlockedInputClasses = ['text-slate-700', 'focus:ring-1', 'focus:ring-blue-500', 'focus:border-blue-500'];

      const applyLockUI = (locked) => {
        const iconSpan = lockBtn.querySelector('.material-icons-round');
        if (iconSpan) iconSpan.textContent = locked ? 'link' : 'link_off';
        const title = locked ? 'Aspect ratio locked — click to unlock' : 'Aspect ratio unlocked — click to relock';
        lockBtn.dataset.tooltip = title;
        lockBtn.classList.toggle('bg-white', locked);
        lockBtn.classList.toggle('text-blue-600', locked);
        lockBtn.classList.toggle('shadow-sm', locked);
        lockBtn.classList.toggle('bg-slate-100', !locked);
        lockBtn.classList.toggle('text-slate-400', !locked);
        lockBtn.classList.toggle('hover:text-blue-600', !locked);

        if (heightInput) {
          heightInput.disabled = locked;
          for (const c of lockedInputClasses) heightInput.classList.toggle(c, locked);
          for (const c of unlockedInputClasses) heightInput.classList.toggle(c, !locked);
        }
        if (heightLabel) {
          heightLabel.classList.toggle('text-slate-400', locked);
          heightLabel.classList.toggle('text-slate-700', !locked);
        }
      };

      lockBtn.addEventListener('click', () => {
        element.aspectLocked = !element.aspectLocked;
        applyLockUI(element.aspectLocked);
        if (element.aspectLocked) {
          // Re-lock: snap height to width × natural aspect ratio. If we don't
          // have a cached natural ratio (legacy element), fall back to the
          // current ratio so behavior is at least stable.
          const ratio = element.naturalAspectRatio || (element.widthDots > 0 ? element.heightDots / element.widthDots : 1);
          const snappedHeight = Math.max(1, Math.round(element.widthDots * ratio));
          schedule({ widthDots: element.widthDots, heightDots: snappedHeight });
        } else if (this.callbacks.onPropertyChange) {
          this.callbacks.onPropertyChange(element);
        }
      });
    }
  }

  /**
   * Attach listeners for a recall graphic (^XG / ^IM). Every change here is a
   * property change, not a re-encode: the raster belongs to graphic storage and
   * is re-resolved by syncRecallGraphics on the next render.
   */
  _attachRecallGraphicProperties(element) {
    this._attachReverseToggle(element);

    document.getElementById('prop-graphic-open-panel')
      ?.addEventListener('click', () => this.callbacks.onRevealGraphicsPanel?.(element.graphicPath));

    document.getElementById('prop-graphic-inline')
      ?.addEventListener('click', () => this.callbacks.onGraphicInline?.(element));

    document.getElementById('prop-graphic-manage')
      ?.addEventListener('click', () => this.callbacks.onRevealGraphicsPanel?.(element.graphicPath));

    document.getElementById('prop-graphic-source')?.addEventListener('change', (e) => {
      element.graphicPath = e.target.value;
      element._recallKey = null;
      this.callbacks.onRecallGraphicChange?.(element);
    });

    document.getElementById('prop-graphic-recall')?.addEventListener('change', (e) => {
      element.recall = e.target.value === 'IM' ? 'IM' : 'XG';
      element._recallKey = null;
      this.callbacks.onRecallGraphicChange?.(element);
    });

    const magXInput = document.getElementById('prop-graphic-mag-x');
    const magYInput = document.getElementById('prop-graphic-mag-y');
    const applyMag = (axis, raw) => {
      if (raw === '') return;
      const value = clampNumber(Math.round(parseInt(raw, 10) || 1), 1, 10);
      element.magX = axis === 'x' || element.aspectLocked !== false ? value : element.magX;
      element.magY = axis === 'y' || element.aspectLocked !== false ? value : element.magY;
      if (magXInput) magXInput.value = element.magX;
      if (magYInput) magYInput.value = element.magY;
      element._recallKey = null;
      this.callbacks.onRecallGraphicChange?.(element, { rerenderPanel: false });
    };
    magXInput?.addEventListener('input', (e) => applyMag('x', e.target.value));
    magYInput?.addEventListener('input', (e) => applyMag('y', e.target.value));
    magXInput?.addEventListener('change', (e) => { if (!e.target.value) applyMag('x', '1'); });
    magYInput?.addEventListener('change', (e) => { if (!e.target.value) applyMag('y', '1'); });

    const lockBtn = document.getElementById('prop-graphic-aspect-lock');
    lockBtn?.addEventListener('click', () => {
      element.aspectLocked = element.aspectLocked === false;
      // Re-locking squares the two factors up on the X value, the same way the
      // inline graphic's lock snaps height to width.
      if (element.aspectLocked) applyMag('x', element.magX);
      lockBtn.setAttribute('aria-pressed', String(element.aspectLocked));
      lockBtn.dataset.tooltip = element.aspectLocked ? 'Magnification locked — click to unlock' : 'Magnification unlocked — click to relock';
      lockBtn.querySelector('span').textContent = element.aspectLocked ? 'link' : 'link_off';
      lockBtn.classList.toggle('text-blue-600', element.aspectLocked);
      lockBtn.classList.toggle('text-slate-400', !element.aspectLocked);
    });
  }

  /**
   * Attach reverse-print toggle listeners. Used by every element type.
   */
  _attachReverseToggle(element) {
    const reverseButtons = document.querySelectorAll('[data-reverse]');
    if (reverseButtons.length === 0) return;
    const setReverseActive = (value) => {
      reverseButtons.forEach((button) => {
        const isActive = button.getAttribute('data-reverse') === value;
        button.classList.toggle('bg-white', isActive);
        button.classList.toggle('text-blue-600', isActive);
        button.classList.toggle('shadow', isActive);
        button.classList.toggle('text-slate-500', !isActive);
        button.classList.toggle('hover:bg-slate-200', !isActive);
      });
    };
    setReverseActive(element.reverse ? 'Y' : 'N');
    reverseButtons.forEach((button) => {
      button.addEventListener('click', () => {
        const value = button.getAttribute('data-reverse');
        if (!value) return;
        element.reverse = value === 'Y';
        setReverseActive(value);
        this.callbacks.onPropertyChange(element);
      });
    });
  }

  /**
   * Attach color toggle button listeners for Box/Line elements
   */
  _attachColorToggle(element) {
    const colorButtons = document.querySelectorAll('[data-color]');
    const setColorActive = (value) => {
      colorButtons.forEach((button) => {
        const isActive = button.getAttribute('data-color') === value;
        button.classList.toggle('bg-white', isActive);
        button.classList.toggle('text-blue-600', isActive);
        button.classList.toggle('shadow', isActive);
        button.classList.toggle('text-slate-500', !isActive);
        button.classList.toggle('hover:bg-slate-200', !isActive);
      });
    };
    setColorActive(element.color || "B");
    colorButtons.forEach((button) => {
      button.addEventListener('click', () => {
        const value = button.getAttribute('data-color');
        if (!value) return;
        element.color = value;
        setColorActive(value);
        this.callbacks.onPropertyChange(element);
      });
    });
  }

  /**
   * Attach FIELDBLOCK element property listeners
   */
  attachFieldBlockProperties(element, attach) {
    attach("prop-content", "content");
    this._attachToggle("prop-field-hex", element, "fieldHex");
    this._attachFontControls(element, attach);
    attach("prop-block-width", "blockWidth", (v) => parseInt(v) || 200);
    attach("prop-max-lines", "maxLines", (v) => parseInt(v) || 1);
    attach("prop-line-spacing", "lineSpacing", (v) => parseInt(v) || 0);
    attach("prop-hanging-indent", "hangingIndent", (v) => parseInt(v) || 0);

    // Orientation toggle buttons (scoped to element panel via [data-tooltip])
    const orientationButtons = document.querySelectorAll('[data-orientation][data-tooltip]');
    const setOrientationActive = (value) => {
      orientationButtons.forEach((button) => {
        const isActive = button.getAttribute('data-orientation') === value;
        button.classList.toggle('bg-white', isActive);
        button.classList.toggle('text-blue-600', isActive);
        button.classList.toggle('shadow-sm', isActive);
        button.classList.toggle('text-slate-400', !isActive);
        button.classList.toggle('hover:bg-white', !isActive);
        button.classList.toggle('hover:text-slate-600', !isActive);
        button.classList.toggle('hover:shadow-sm', !isActive);
      });
    };
    setOrientationActive(element.orientation || "N");
    orientationButtons.forEach((button) => {
      button.addEventListener('click', () => {
        const value = button.getAttribute('data-orientation');
        if (!value) return;
        element.orientation = value;
        setOrientationActive(value);
        this.callbacks.onPropertyChange(element);
      });
    });

    this._attachReverseToggle(element);

    // Justification toggle buttons
    const justificationButtons = document.querySelectorAll('[data-justification]');
    const setJustificationActive = (value) => {
      justificationButtons.forEach((button) => {
        const isActive = button.getAttribute('data-justification') === value;
        button.classList.toggle('bg-white', isActive);
        button.classList.toggle('text-blue-600', isActive);
        button.classList.toggle('shadow', isActive);
        button.classList.toggle('text-slate-500', !isActive);
        button.classList.toggle('hover:bg-slate-200', !isActive);
      });
    };
    setJustificationActive(element.justification);
    justificationButtons.forEach((button) => {
      button.addEventListener('click', () => {
        const value = button.getAttribute('data-justification');
        if (!value) return;
        element.justification = value;
        setJustificationActive(value);
        this.callbacks.onPropertyChange(element);
      });
    });
  }

  /**
   * Attach RAW element property listeners
   */
  attachRawProperties(element, attach) {
    attach("prop-raw-text", "text");

    // A property edit doesn't re-render this panel, so keep the envelope
    // warning in step with what's actually in the textarea.
    const textarea = document.getElementById("prop-raw-text");
    const warning = document.getElementById("prop-raw-envelope-warning");
    if (!textarea || !warning) return;
    textarea.addEventListener("input", (e) => {
      warning.classList.toggle("hidden", !hasEnvelopeCommand(e.target.value));
    });
  }

  /**
   * Attach TEXTBLOCK element property listeners
   */
  attachTextBlockProperties(element, attach) {
    attach("prop-content", "content");
    this._attachToggle("prop-field-hex", element, "fieldHex");
    this._attachFontControls(element, attach);
    attach("prop-block-width", "blockWidth", (v) => parseInt(v) || 300);
    attach("prop-block-height", "blockHeight", (v) => parseInt(v) || 200);

    // Orientation toggle buttons (scoped to element panel via [data-tooltip])
    const orientationButtons = document.querySelectorAll('[data-orientation][data-tooltip]');
    const setOrientationActive = (value) => {
      orientationButtons.forEach((button) => {
        const isActive = button.getAttribute('data-orientation') === value;
        button.classList.toggle('bg-white', isActive);
        button.classList.toggle('text-blue-600', isActive);
        button.classList.toggle('shadow-sm', isActive);
        button.classList.toggle('text-slate-400', !isActive);
        button.classList.toggle('hover:bg-white', !isActive);
        button.classList.toggle('hover:text-slate-600', !isActive);
        button.classList.toggle('hover:shadow-sm', !isActive);
      });
    };
    setOrientationActive(element.orientation || "N");
    orientationButtons.forEach((button) => {
      button.addEventListener('click', () => {
        const value = button.getAttribute('data-orientation');
        if (!value) return;
        element.orientation = value;
        setOrientationActive(value);
        this.callbacks.onPropertyChange(element);
      });
    });

    this._attachReverseToggle(element);
  }

  /**
   * Attach section toggle listeners for collapsible sections
   */
  attachSectionToggleListeners(propertiesPanel) {
    const detailsElements = propertiesPanel.querySelectorAll('details.section-collapsible');

    detailsElements.forEach(details => {
      const elementType = details.getAttribute('data-element-type');
      const sectionTitle = details.getAttribute('data-section-title');

      if (!elementType || !sectionTitle) return;

      // Save state when user toggles section
      const toggleHandler = () => {
        // Use setTimeout to ensure 'open' attribute is updated
        setTimeout(() => {
          const isOpen = details.hasAttribute('open');
          this.callbacks.onSectionToggle(elementType, sectionTitle, isOpen);
        }, 0);
      };

      details.addEventListener('toggle', toggleHandler);
    });
  }
}
