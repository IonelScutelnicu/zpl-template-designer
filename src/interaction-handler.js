// Interaction Handler for Canvas
// Handles mouse clicks, drag-to-move, and keyboard events

import { getBarcodeGeometry, linearFallbackModules, BARCODE_2D_SIZE_BOUNDS } from './utils/barcodeGeometry.js';
import { resolvePlaceholders } from './utils/placeholders.js';
import { LINE_HEIGHT_RATIO, clampNumber, fieldBlockExtents, isSpatial } from './utils/geometry.js';
import { resolveFontLineHeight, resolveFontMetrics } from './utils/fontMetrics.js';
import { snapRequestedToAllowed, proportionalRequestedWidth } from './utils/zplFontSnap.js';
import { GRAPHIC_SYMBOL_INK_RATIOS } from './elements/GraphicSymbolElement.js';
import { DEFAULT_FONT_ID, DEFAULT_FONT_HEIGHT } from './config/constants.js';
import { unrotateViewVector } from './canvas-renderer.js';
import { effectiveMagnification } from './utils/storedGraphics.js';

/**
 * What to show while a recall graphic is being resized. ^XG only takes whole
 * magnification steps, so the drag can sit on the same size for a long stretch;
 * naming the step and the next reachable size is what makes that legible
 * instead of looking like the handle stopped responding.
 */
function recallResizeBadge(element, srcW, srcH, magX, magY) {
  const factor = magX === magY ? `${magX}x` : `${magX}x/${magY}x`;
  const next = magX < 10 ? ` · next ${srcW * (magX + 1)}` : ' · max';
  return {
    text: `${factor} · ${srcW * magX}x${srcH * magY} dots${next}`,
    x: element.x,
    y: element.y,
  };
}

// Resize handles in visual order, clockwise from the top-left corner. Used to
// map a handle onto the one that sits where it *appears* under a rotated view.
const HANDLE_RING = ['tl', 't', 'tr', 'r', 'br', 'b', 'bl', 'l'];

export class InteractionHandler {
  constructor(canvasRenderer, elements, labelSettings, callbacks) {
    this.renderer = canvasRenderer;
    this.canvas = canvasRenderer.canvas;
    this.elements = elements;
    this.labelSettings = labelSettings;
    this.callbacks = callbacks;

    // Drag state
    this.isDragging = false;
    this.dragStartX = 0;
    this.dragStartY = 0;
    this.dragOffsetX = 0;
    this.dragOffsetY = 0;
    this.dragElement = null;

    // Click detection
    this.mouseDownTime = 0;
    this.mouseDownX = 0;
    this.mouseDownY = 0;

    // Resize state
    this.isResizing = false;
    this.resizeHandle = null; // 'br' only for now
    this.clipboardData = null;
    this.hasNotifiedDragStart = false;
    this.keyboardMoveActive = false;
    this.keyboardMoveTimer = null;
    this.keyboardMoveTargets = null;
    this.smartGuideService = null;

    // Multi-select state
    this.dragGroup = null;          // [{el, dx, dy}] offsets vs the primary drag element
    this.dragGroupOriginSpan = null; // min/max member-origin offsets relative to the primary
    this.pendingCollapseElement = null; // member of a multi-selection clicked without dragging
    this.isMarquee = false;         // drag-select rectangle in progress
    this.marqueeStart = null;       // {x, y} in label dots
    this.marqueeStartClient = null; // {x, y} in client px — drives the screen-space band
    this.marqueeAdditive = false;   // Shift held → add to existing selection
    this.marqueeBase = [];          // selection that existed when an additive marquee began
    this.marqueeSelection = null;   // latest hits computed during the marquee drag
    // While a marquee is active these are bound to window so the drag keeps
    // tracking past the canvas edge and finalizes on release anywhere.
    this._boundMarqueeMove = this.handleMarqueeMove.bind(this);
    this._boundMarqueeUp = this.handleMarqueeUp.bind(this);
    // While an element drag/resize is active, moves and the release are tracked
    // at window level so the interaction keeps working past the canvas edge
    // (elements are allowed to hang off the label).
    this._pointerTracking = false;
    this._boundPointerMove = this.handleMouseMove.bind(this);
    this._boundPointerUp = this.handleMouseUp.bind(this);
    this._activeTouchId = null;
    this._boundTouchStart = this.handleTouchStart.bind(this);
    this._boundTouchMove = this.handleTouchMove.bind(this);
    this._boundTouchEnd = this.handleTouchEnd.bind(this);

    this.setupEventListeners();
  }

  setupEventListeners() {
    // The canvas-level move/up handlers stand down while window-level pointer
    // tracking is active (the same event would otherwise be processed twice).
    this._boundCanvasMove = (e) => { if (!this._pointerTracking) this.handleMouseMove(e); };
    this._boundCanvasUp = (e) => { if (!this._pointerTracking) this.handleMouseUp(e); };
    // All handlers are bound once and kept on the instance so destroy() can
    // detach the exact same references.
    this._boundMouseDown = this.handleMouseDown.bind(this);
    this._boundDoubleClick = this.handleDoubleClick.bind(this);
    this._boundMouseLeave = this.handleMouseLeave.bind(this);
    this._boundContextMenu = this.handleContextMenu.bind(this);
    this._boundKeyDown = this.handleKeyDown.bind(this);
    this._boundKeyUp = this.handleKeyUp.bind(this);
    this._boundSurfaceMouseDown = this.handleSurfaceMouseDown.bind(this);
    this.canvas.addEventListener('mousedown', this._boundMouseDown);
    this.canvas.addEventListener('dblclick', this._boundDoubleClick);
    this.canvas.addEventListener('mousemove', this._boundCanvasMove);
    this.canvas.addEventListener('mouseup', this._boundCanvasUp);
    this.canvas.addEventListener('mouseleave', this._boundMouseLeave);
    this.canvas.addEventListener('contextmenu', this._boundContextMenu);
    this.canvas.addEventListener('touchstart', this._boundTouchStart, { passive: false });
    this.canvas.style.touchAction = 'none';

    // Blank areas around the label (the workspace) start a marquee too, so a
    // drag-select doesn't need empty canvas to begin on.
    this.marqueeSurfaces = [...document.querySelectorAll('[data-marquee-surface]')];
    for (const surface of this.marqueeSurfaces) {
      surface.addEventListener('mousedown', this._boundSurfaceMouseDown);
    }

    // Keyboard events (needs to be on document for arrow keys)
    document.addEventListener('keydown', this._boundKeyDown);
    document.addEventListener('keyup', this._boundKeyUp);
  }

  shouldUseSmartGuides(event) {
    return Boolean(this.smartGuideService && !event.altKey && (event.ctrlKey || event.metaKey));
  }

  syncSmartGuidesForDrag(proposedX, proposedY, event, applySnap = true) {
    if (!this.dragElement || !this.shouldUseSmartGuides(event)) {
      this.renderer.clearSmartGuides();
      return { snapX: null, snapY: null };
    }

    const guideResult = this.smartGuideService.detectGuides(
      this.dragElement, proposedX, proposedY,
      this.elements, this.labelSettings, this.renderer
    );

    this.renderer.setSmartGuides(guideResult.guides);
    return applySnap ? guideResult : { snapX: null, snapY: null };
  }

  syncSmartGuidesForResize(event) {
    if (!this.dragElement || !this.shouldUseSmartGuides(event)) {
      this.renderer.clearSmartGuides();
      return;
    }

    const guideResult = this.smartGuideService.detectGuides(
      this.dragElement, this.dragElement.x, this.dragElement.y,
      this.elements, this.labelSettings, this.renderer
    );

    this.renderer.setSmartGuides(guideResult.guides);
  }

  refreshSmartGuidesForActiveTransform(event) {
    if (!this.dragElement || (!this.isDragging && !this.isResizing)) {
      return;
    }

    if (this.isResizing) {
      this.syncSmartGuidesForResize(event);
    } else {
      this.syncSmartGuidesForDrag(this.dragElement.x, this.dragElement.y, event, false);
    }

    if (this.callbacks.onElementDragging) {
      this.callbacks.onElementDragging(this.dragElement);
    }
  }

  getFieldBlockLineHeight(element) {
    const fontMetrics = resolveFontMetrics(element, this.labelSettings || {}, 1);
    return resolveFontLineHeight(fontMetrics, LINE_HEIGHT_RATIO);
  }

  /**
   * Route pointer moves and the release through window-level listeners for the
   * length of a drag/resize, so the interaction keeps tracking when the pointer
   * leaves the canvas (elements may be dragged partly off the label).
   */
  beginPointerTracking() {
    if (this._pointerTracking) return;
    this._pointerTracking = true;
    window.addEventListener('mousemove', this._boundPointerMove);
    window.addEventListener('mouseup', this._boundPointerUp);
  }

  endPointerTracking() {
    if (!this._pointerTracking) return;
    this._pointerTracking = false;
    window.removeEventListener('mousemove', this._boundPointerMove);
    window.removeEventListener('mouseup', this._boundPointerUp);
  }

  beginTouchTracking() {
    window.addEventListener('touchmove', this._boundTouchMove, { passive: false });
    window.addEventListener('touchend', this._boundTouchEnd, { passive: false });
    window.addEventListener('touchcancel', this._boundTouchEnd, { passive: false });
  }

  endTouchTracking() {
    window.removeEventListener('touchmove', this._boundTouchMove);
    window.removeEventListener('touchend', this._boundTouchEnd);
    window.removeEventListener('touchcancel', this._boundTouchEnd);
    this._activeTouchId = null;
  }

  getActiveTouch(touchList) {
    for (const touch of touchList) {
      if (touch.identifier === this._activeTouchId) return touch;
    }
    return null;
  }

  createTouchPointerEvent(touch, sourceEvent) {
    return {
      button: 0,
      isTouch: true,
      clientX: touch.clientX,
      clientY: touch.clientY,
      altKey: Boolean(sourceEvent.altKey),
      shiftKey: Boolean(sourceEvent.shiftKey),
      ctrlKey: Boolean(sourceEvent.ctrlKey),
      metaKey: Boolean(sourceEvent.metaKey),
      preventDefault: () => sourceEvent.preventDefault(),
      stopImmediatePropagation: () => sourceEvent.stopImmediatePropagation?.()
    };
  }

  handleTouchStart(e) {
    if (this._activeTouchId !== null || e.changedTouches.length !== 1 || e.touches.length !== 1) return;
    // A mouse interaction in progress owns the state machine; a stray touch
    // must not restart it mid-gesture (hybrid touchscreen + mouse devices).
    if (this._pointerTracking || this.isDragging || this.isResizing || this.isMarquee) return;

    const touch = e.changedTouches[0];
    this._activeTouchId = touch.identifier;
    this.beginTouchTracking();
    e.preventDefault();
    this.handleMouseDown(this.createTouchPointerEvent(touch, e));
  }

  handleTouchMove(e) {
    const touch = this.getActiveTouch(e.touches);
    if (!touch) return;

    e.preventDefault();
    const pointerEvent = this.createTouchPointerEvent(touch, e);
    if (this.isMarquee) this.handleMarqueeMove(pointerEvent);
    else this.handleMouseMove(pointerEvent);
  }

  handleTouchEnd(e) {
    if (this._activeTouchId === null) return;

    if (e.type === 'touchcancel') {
      // Browsers disagree on which touches a cancel lists (some omit the
      // tracked touch entirely), so key off the surviving touches instead:
      // bail only if the tracked touch is still alive, otherwise abort the
      // gesture. Returning early here would strand _activeTouchId and leave
      // the canvas touch-dead.
      if (this.getActiveTouch(e.touches)) return;
      this.cancelActiveInteraction();
      this.endTouchTracking();
      return;
    }

    const touch = this.getActiveTouch(e.changedTouches);
    if (!touch) return; // a different finger lifted

    e.preventDefault();
    if (this.isMarquee) {
      this.endMarquee(true);
    } else {
      this.handleMouseUp(this.createTouchPointerEvent(touch, e));
    }
    this.endTouchTracking();
  }

  handleMouseDown(e) {
    // Only left-button starts an element interaction; middle/right are reserved
    // for viewport pan and context menu.
    if (e.button !== 0) return;

    // A real mouse press while a touch gesture owns the interaction would
    // corrupt its state (hybrid touchscreen + mouse devices).
    if (!e.isTouch && this._activeTouchId !== null) return;

    const coords = this.renderer.mouseToLabelCoords(e.clientX, e.clientY);
    this.mouseDownTime = Date.now();
    this.mouseDownX = coords.x;
    this.mouseDownY = coords.y;
    this.pendingCollapseElement = null;

    // Check for resize handle click first — only with a single selection
    // (group resize is out of scope; handles aren't drawn for multi-selections).
    const selectedElement = this.callbacks.getSelectedElement();
    const selectionList = this.callbacks.getSelectedElements ? this.callbacks.getSelectedElements() : (selectedElement ? [selectedElement] : []);
    if (selectionList.length === 1 && selectedElement && (selectedElement.type === 'FIELDBLOCK' || selectedElement.type === 'TEXTBLOCK' || selectedElement.type === 'BOX' || selectedElement.type === 'LINE' || selectedElement.type === 'BARCODE' || selectedElement.type === 'QRCODE' || selectedElement.type === 'CIRCLE' || selectedElement.type === 'DIAGONALLINE' || selectedElement.type === 'TEXT' || selectedElement.type === 'GRAPHIC' || selectedElement.type === 'GRAPHICSYMBOL')) {
      const handle = this.getHandleAtPosition(coords.x, coords.y, selectedElement);
      if (handle) {
        if (selectedElement.locked) return;
        this.isResizing = true;
        this.resizeHandle = handle;
        this.dragElement = selectedElement; // Use same drag element ref
        this.hasNotifiedDragStart = false;
        if (this.callbacks.onElementTransformStart) {
          this.callbacks.onElementTransformStart(selectedElement, 'resize');
        }

        // Store original position and size for resize calculations
        this.resizeStartX = selectedElement.x;
        this.resizeStartY = selectedElement.y;

        if (selectedElement.type === 'LINE' || selectedElement.type === 'BARCODE' || selectedElement.type === 'QRCODE') {
          const bounds = selectedElement.getBounds(this.labelSettings?.dpmm, this.labelSettings?.previewData);
          this.resizeStartWidth = bounds.width;
          this.resizeStartHeight = bounds.height;
        } else if (selectedElement.type === 'CIRCLE' || selectedElement.type === 'DIAGONALLINE') {
          this.resizeStartWidth = selectedElement.width;
          this.resizeStartHeight = selectedElement.height;
        } else if (selectedElement.type === 'GRAPHIC') {
          const graphicRotated90 = selectedElement.orientation === 'R' || selectedElement.orientation === 'B';
          this.resizeStartWidth = graphicRotated90 ? selectedElement.heightDots : selectedElement.widthDots;
          this.resizeStartHeight = graphicRotated90 ? selectedElement.widthDots : selectedElement.heightDots;
        } else if (selectedElement.type === 'GRAPHICSYMBOL') {
          // The handles wrap the visible ink (getBounds), not the ^GS command
          // box, so the whole resize basis lives in ink coordinates — origin
          // included, since for R/I/B the ink sits at a size-dependent offset
          // from ^FO. Write-back converts both back to stored dims/origin.
          const bounds = selectedElement.getBounds();
          this.resizeStartX = bounds.x;
          this.resizeStartY = bounds.y;
          this.resizeStartWidth = bounds.width;
          this.resizeStartHeight = bounds.height;
        } else if (selectedElement.type === 'TEXT') {
          const resolvedFontId = selectedElement.fontId || this.labelSettings?.fontId || DEFAULT_FONT_ID;
          this.resizeStartHeight = selectedElement.fontSize || this.labelSettings?.defaultFontHeight || DEFAULT_FONT_HEIGHT;
          this.resizeStartFontWidth = selectedElement.fontWidth
            || this.labelSettings?.defaultFontWidth
            || proportionalRequestedWidth(resolvedFontId, this.resizeStartHeight, this.labelSettings?.customFonts);
          // Store the measured text width so horizontal drag tracks the right edge 1:1
          const measuredBounds = this.renderer.measureTextBounds(selectedElement, this.labelSettings);
          this.resizeStartWidth = measuredBounds.width;
          this.resizeStartMeasuredWidth = measuredBounds.width;
          this.resizeStartMeasuredHeight = measuredBounds.height;
        } else if (selectedElement.type === 'TEXTBLOCK') {
          this.resizeStartWidth = selectedElement.blockWidth;
          this.resizeStartHeight = selectedElement.blockHeight;
        } else {
          this.resizeStartWidth = selectedElement.type === 'BOX' ? selectedElement.width : selectedElement.blockWidth;
          if (selectedElement.type === 'FIELDBLOCK') {
            // Unrotated block height: the drag maps to maxLines, which is what the
            // lines occupy, not the rotation box.
            this.resizeStartHeight = fieldBlockExtents(selectedElement, this.labelSettings).blockHeight;
          } else {
            this.resizeStartHeight = selectedElement.type === 'BOX' ? selectedElement.height : (selectedElement.fontSize || this.labelSettings?.defaultFontHeight || 30) * (selectedElement.maxLines || 1);
          }
        }
        this.resizeStartX += this.leftPinShift(selectedElement);
        this.resizeMouseStartX = coords.x;
        this.resizeMouseStartY = coords.y;

        // Touch gestures are tracked by the touch listeners; window-level
        // mouse tracking would let stray mouse events hijack them.
        if (!e.isTouch) this.beginPointerTracking();

        // Set cursor based on handle
        this.canvas.style.cursor = this.getCursorForHandle(handle);
        return; // Skip drag/select logic
      }
    }

    // Find element at position (Alt = ignore topmost)
    let element = null;
    if (e.altKey) {
      const hits = this.getElementsAtPosition(coords.x, coords.y);
      if (hits.length > 0) {
        const current = this.callbacks.getSelectedElement();
        const currentIndex = hits.findIndex((item) => current && item.id === current.id);
        const nextIndex = currentIndex === -1 ? 0 : (currentIndex + 1) % hits.length;
        element = hits[nextIndex];
      }
    } else {
      element = this.getElementAtPosition(coords.x, coords.y);
    }

    if (element) {
      // Shift+Click toggles membership (Alt overrides Shift and stays single-replace).
      if (e.shiftKey && !e.altKey) {
        if (this.callbacks.toggleSelection) this.callbacks.toggleSelection(element);
        return;
      }

      const inMulti = selectionList.length > 1 && selectionList.some(el => String(el.id) === String(element.id));
      if (inMulti) {
        // Keep the group so it can be dragged as a unit; a click without a drag
        // collapses to just this element (resolved in handleMouseUp).
        this.pendingCollapseElement = element;
      } else {
        // Replace selection with this single element.
        this.callbacks.onElementSelected(element);
      }

      if (!element.locked) {
        this.dragElement = element;
        this.dragOffsetX = coords.x - element.x - this.leftPinShift(element);
        this.dragOffsetY = coords.y - element.y;
        this.dragStartX = element.x;
        this.dragStartY = element.y;
        this.buildDragGroup(element, inMulti);
        if (!e.isTouch) this.beginPointerTracking();

        // Update cursor
        this.canvas.style.cursor = 'grab';
      } else {
        this.dragGroup = null;
      }
    } else {
      // Empty canvas → start a marquee drag-select.
      this.startMarquee(coords, e);
    }
  }

  /**
   * Begin a marquee drag-select at the given label coordinates. Shift adds to
   * the current selection; without Shift we deselect (a plain empty click
   * clears). Shared by the canvas and the workspace surfaces.
   */
  startMarquee(coords, e) {
    this.isMarquee = true;
    this.marqueeStart = { x: coords.x, y: coords.y };
    this.marqueeStartClient = { x: e.clientX, y: e.clientY };
    this.marqueeSelection = null;
    this.marqueeAdditive = e.shiftKey;
    this.marqueeBase = e.shiftKey && this.callbacks.getSelectedElements
      ? this.callbacks.getSelectedElements()
      : [];
    if (!e.shiftKey) {
      this.callbacks.onElementSelected(null);
    }
    // Track the marquee at the window level so it survives the pointer leaving
    // the canvas and finalizes on release wherever that happens. A touch
    // marquee is tracked by the touch listeners instead — mouse listeners
    // would let stray mouse events move or finalize it mid-gesture.
    if (!e.isTouch) {
      window.addEventListener('mousemove', this._boundMarqueeMove);
      window.addEventListener('mouseup', this._boundMarqueeUp);
    }
  }

  /**
   * Start a marquee from a blank workspace surface (the area around the label).
   * Element hit-testing is deliberately skipped: nothing is drawn out here, so a
   * press must never grab an element whose bounds hang off the label.
   */
  handleSurfaceMouseDown(e) {
    // Left button only; middle/right stay with pan and the native menu.
    if (e.button !== 0) return;
    // Only the bare surface starts a marquee — the canvas, the rendering
    // island and the error card all bubble through here.
    if (e.target !== e.currentTarget) return;
    // An interaction in progress owns the state machine.
    if (this._activeTouchId !== null || this._pointerTracking) return;
    if (this.isDragging || this.isResizing || this.isMarquee) return;
    // The canvas is hidden in api preview mode — there is nothing to select on.
    if (this.canvas.classList.contains('hidden')) return;

    e.preventDefault(); // suppress the native text-selection drag
    this.startMarquee(this.renderer.mouseToLabelCoords(e.clientX, e.clientY), e);
  }

  /**
   * Double-click on a text element jumps straight to editing its Content in the
   * properties panel (the element is already selected by the preceding mousedown).
   */
  handleDoubleClick(e) {
    if (e.button !== 0) return;

    const coords = this.renderer.mouseToLabelCoords(e.clientX, e.clientY);
    const element = this.getElementAtPosition(coords.x, coords.y);
    if (!element) return;
    if (element.type !== 'TEXT' && element.type !== 'TEXTBLOCK' && element.type !== 'FIELDBLOCK') return;

    if (this.callbacks.onElementEditContent) {
      this.callbacks.onElementEditContent(element);
    }
  }

  /**
   * Update the marquee from a window-level mouse move (pointer may be off-canvas).
   */
  handleMarqueeMove(e) {
    if (!this.isMarquee) return;
    const coords = this.renderer.mouseToLabelCoords(e.clientX, e.clientY);
    const rect = this.normalizeRect(this.marqueeStart, coords);

    const hits = this.getElementsInRect(rect);
    let selection = hits;
    if (this.marqueeAdditive) {
      const byId = new Map();
      [...this.marqueeBase, ...hits].forEach(el => byId.set(String(el.id), el));
      selection = [...byId.values()];
    }
    this.marqueeSelection = selection;
    // Lightweight live update: set the band + selection and redraw the canvas
    // only (panels are refreshed once on release to avoid per-frame DOM churn).
    // The band is reported in client px so it can be drawn in screen space,
    // where the workspace and anything past the card edge are reachable.
    const clientRect = this.normalizeRect(this.marqueeStartClient, { x: e.clientX, y: e.clientY });
    if (this.callbacks.onMarqueeSelect) this.callbacks.onMarqueeSelect(selection, clientRect);
  }

  /**
   * Finalize a marquee on window-level mouse up (release may be off-canvas).
   */
  handleMarqueeUp() {
    if (!this.isMarquee) return;
    this.endMarquee(true);
  }

  /**
   * Tear down an active marquee. When `apply` is true the final hit set becomes
   * the selection; otherwise the selection is left as-is (used on cancel).
   */
  endMarquee(apply) {
    if (!this.isMarquee) return;
    this.isMarquee = false;
    window.removeEventListener('mousemove', this._boundMarqueeMove);
    window.removeEventListener('mouseup', this._boundMarqueeUp);

    if (this.callbacks.onMarqueeUpdate) this.callbacks.onMarqueeUpdate(null);
    if (apply && this.marqueeSelection && this.callbacks.onSelectionChanged) {
      this.callbacks.onSelectionChanged(this.marqueeSelection);
    }

    this.marqueeStart = null;
    this.marqueeStartClient = null;
    this.marqueeBase = [];
    this.marqueeSelection = null;
    this.dragElement = null;
    this.canvas.style.cursor = 'default';
  }

  /**
   * Abort whatever interaction is in progress (marquee, drag, or resize),
   * restoring pre-transform element state via the cancel callbacks. Shared by
   * the Escape key and touchcancel paths so both cancel identically.
   */
  cancelActiveInteraction() {
    if (this.isMarquee) {
      this.endMarquee(false);
      return;
    }

    this.renderer.clearSmartGuides();
    this.renderer.clearResizeBadge();
    if ((this.isDragging || this.isResizing) && this.dragElement) {
      if (this.isDragging && this.dragGroup && this.dragGroup.length > 1) {
        if (this.callbacks.onGroupTransformCancel) {
          this.callbacks.onGroupTransformCancel(this.dragGroup.map(m => m.el));
        }
      } else if (this.callbacks.onElementTransformCancel) {
        this.callbacks.onElementTransformCancel(this.dragElement);
      }
    }

    this.endPointerTracking();
    this.isDragging = false;
    this.isResizing = false;
    this.resizeHandle = null;
    this.dragElement = null;
    this.dragGroup = null;
    this.dragGroupOriginSpan = null;
    this.pendingCollapseElement = null;
    this._aspectLockBrokenByShift = false;
    this.canvas.style.cursor = 'default';
    this.hasNotifiedDragStart = false;
  }

  /**
   * Snapshot the set of elements that will move together on drag, with each
   * member's offset from the primary (clicked) element, plus the span of the
   * members' origins relative to the primary for boundary clamping.
   */
  buildDragGroup(primary, inMulti) {
    const selection = this.callbacks.getSelectedElements ? this.callbacks.getSelectedElements() : [];
    // Non-spatial members would contribute a phantom origin to the span below,
    // clamping how far the real elements can move.
    const members = (inMulti ? selection : [primary]).filter(el => !el.locked && isSpatial(el));
    const primaryX = primary.x + this.leftPinShift(primary);
    this.dragGroup = members.map(el => ({ el, dx: el.x + this.leftPinShift(el) - primaryX, dy: el.y - primary.y }));

    let minDx = Infinity, minDy = Infinity, maxDx = -Infinity, maxDy = -Infinity;
    for (const m of this.dragGroup) {
      minDx = Math.min(minDx, m.dx);
      minDy = Math.min(minDy, m.dy);
      maxDx = Math.max(maxDx, m.dx);
      maxDy = Math.max(maxDy, m.dy);
    }
    this.dragGroupOriginSpan = { minDx, minDy, maxDx, maxDy };
  }

  /**
   * Move every member of the drag group, keeping their relative offsets.
   * Content may hang past the label edges (clipped, like a real printer), but
   * every member's origin stays on the label: ^FO coordinates cannot be
   * negative, and an on-label origin keeps the element reachable. A negative
   * ^LT raises that floor — see minOriginY.
   */
  handleGroupDrag(coords) {
    let newX = coords.x - this.dragOffsetX;
    let newY = coords.y - this.dragOffsetY;

    const labelH = this.labelSettings.height * this.labelSettings.dpmm;
    const gb = this.dragGroupOriginSpan;

    const minX = this.dragGroup.reduce((min, m) => Math.max(min, this.minOriginX(m.el) - m.dx), -Infinity);
    const maxX = this.dragGroup.reduce((max, m) => Math.min(max, this.maxOriginX(m.el) - m.dx), Infinity);
    const minY = this.dragGroup.reduce((min, m) => Math.max(min, this.minOriginY(m.el) - m.dy), -Infinity);
    const maxY = labelH - 1 - gb.maxDy;

    newX = Math.max(minX, Math.min(newX, maxX));
    newY = Math.max(minY, Math.min(newY, maxY));

    const px = Math.round(newX);
    const py = Math.round(newY);
    for (const m of this.dragGroup) {
      m.el.x = px + m.dx;
      m.el.y = py + m.dy;
    }

    if (this.callbacks.onElementsDragging) {
      this.callbacks.onElementsDragging(this.dragGroup.map(m => m.el));
    }
  }

  /**
   * Elements whose selection bounds intersect the marquee rectangle (touch
   * semantics), excluding locked elements.
   */
  getElementsInRect(rect) {
    const rx2 = rect.x + rect.width;
    const ry2 = rect.y + rect.height;
    return this.elements.filter(el => {
      if (el.locked || !isSpatial(el)) return false;
      const b = this.getSelectionBounds(el);
      const bx = b.x + this.leftPinShift(el);
      const by = b.y + this.topPinShift(el);
      return !(bx > rx2 || bx + b.width < rect.x || by > ry2 || by + b.height < rect.y);
    });
  }

  handleMouseMove(e) {
    const coords = this.renderer.mouseToLabelCoords(e.clientX, e.clientY);

    // A marquee in progress is driven by window-level listeners (so it keeps
    // tracking off-canvas); the canvas move handler stays out of the way.
    if (this.isMarquee) return;

    // Handle Resize
    if (this.isResizing && this.dragElement) {
      if (this.dragElement.type === 'TEXTBLOCK') {
        // TEXTBLOCK supports bottom-right resize for both blockWidth and blockHeight
        const isRotated = this.dragElement.orientation === 'R' || this.dragElement.orientation === 'B';
        const newWidth = isRotated
          ? Math.max(50, coords.y - this.dragElement.y)
          : Math.max(50, coords.x - this.dragElement.x);
        const newHeight = isRotated
          ? Math.max(20, coords.x - this.dragElement.x)
          : Math.max(20, coords.y - this.dragElement.y);

        this.dragElement.blockWidth = Math.round(newWidth);
        this.dragElement.blockHeight = Math.round(newHeight);

        this.syncSmartGuidesForResize(e);
        this.callbacks.onElementDragging(this.dragElement);
      } else if (this.dragElement.type === 'FIELDBLOCK') {
        // FIELDBLOCK only supports bottom-right resize
        const lineSpacing = this.dragElement.lineSpacing || 0;
        const baseLineHeight = this.getFieldBlockLineHeight(this.dragElement);
        const minHeight = baseLineHeight; // Minimum height is one line
        const isRotated = this.dragElement.orientation === 'R' || this.dragElement.orientation === 'B';
        // When rotated, visual width comes from Y axis, visual height from X axis
        const newWidth = isRotated
          ? Math.max(50, coords.y - this.dragElement.y)
          : Math.max(50, coords.x - this.dragElement.x);
        const newHeight = isRotated
          ? Math.max(minHeight, coords.x - this.dragElement.x)
          : Math.max(minHeight, coords.y - this.dragElement.y);

        this.dragElement.blockWidth = Math.round(newWidth);
        // Calculate maxLines considering line spacing between lines
        const effectiveLineHeight = baseLineHeight + lineSpacing;
        this.dragElement.maxLines = Math.max(1, Math.round((newHeight + lineSpacing) / effectiveLineHeight));

        this.syncSmartGuidesForResize(e);
        this.callbacks.onElementDragging(this.dragElement);
      } else if (this.dragElement.type === 'QRCODE') {
        // 2D barcodes support bottom-right resize by adjusting their module size.
        const el = this.dragElement;
        const newWidth = Math.max(10, coords.x - el.x);
        const newHeight = Math.max(10, coords.y - el.y);
        const geom = getBarcodeGeometry(el, this.labelSettings?.previewData);
        const b = BARCODE_2D_SIZE_BOUNDS;
        if (el.symbology === 'GS1DATABAR') {
          // GS1 DataBar sizing is driven by magnification (the module width).
          // Linear variants are a single row (width = modules × magnification,
          // height derived from magnification); stacked variants are a matrix of
          // square modules, so drive magnification from both axes.
          const mag = b.GS1DATABAR.magnification;
          if (geom.kind === 'linear') {
            el.magnification = clampNumber(Math.round(newWidth / geom.modules), mag.min, mag.max);
          } else if (geom.kind === 'matrix') {
            el.magnification = clampNumber(Math.round(Math.min(newWidth / geom.cols, newHeight / geom.rows)), mag.min, mag.max);
          }
        } else if (geom.kind === 'matrix') {
          if (el.symbology === 'PDF417' || el.symbology === 'MICROPDF417' || el.symbology === 'CODE49') {
            el.moduleWidth = clampNumber(Math.round(newWidth / geom.cols), b[el.symbology].moduleWidth.min, b[el.symbology].moduleWidth.max);
            el.rowHeight = clampNumber(Math.round(newHeight / geom.rows), b[el.symbology].rowHeight.min, b[el.symbology].rowHeight.max);
          } else if (el.symbology === 'DATAMATRIX') {
            el.moduleSize = clampNumber(Math.round(Math.min(newWidth, newHeight) / geom.cols), b.DATAMATRIX.moduleSize.min, b.DATAMATRIX.moduleSize.max);
          } else {
            el.magnification = clampNumber(Math.round(Math.min(newWidth, newHeight) / geom.cols), b.QR.magnification.min, b.QR.magnification.max);
          }
        }
        this.syncSmartGuidesForResize(e);
        this.callbacks.onElementDragging(this.dragElement);
      } else if (this.dragElement.type === 'TEXT') {
        const dx = coords.x - this.resizeMouseStartX;
        const dy = coords.y - this.resizeMouseStartY;
        const isRotated = this.dragElement.orientation === 'R' || this.dragElement.orientation === 'B';
        const fontSizeDelta = isRotated ? dx : dy;
        const resolvedFontId = this.dragElement.fontId || this.labelSettings?.fontId || DEFAULT_FONT_ID;
        const rawFontSize = Math.max(1, Math.round(this.resizeStartHeight + fontSizeDelta));
        // Scale fontWidth so the right edge of the selection box tracks the mouse 1:1.
        // measuredWidth = charPixels * fontWidth / fontSize, so fontWidth scales proportionally.
        const startMeasure = isRotated ? this.resizeStartMeasuredHeight : this.resizeStartMeasuredWidth;
        const deltaMeasure = isRotated ? dy : dx;
        const targetWidth = Math.max(1, startMeasure + deltaMeasure);
        const safeStart = Math.max(1, startMeasure);
        // Floor at 1 (not 8) so snapping can reach a font's smallest magnification —
        // e.g. Font A width 5 needs a requested value ≤7; snapRequestedToAllowed clamps
        // the magnification to ≥1 anyway, so no separate minimum is needed here.
        const rawFontWidth = Math.max(1, Math.round(this.resizeStartFontWidth * targetWidth / safeStart));
        // Snap live to the font's allowed grid (no-op for scalable fonts).
        const snapped = snapRequestedToAllowed(resolvedFontId, rawFontSize, rawFontWidth, this.labelSettings?.customFonts);
        this.dragElement.fontSize = snapped.height;
        this.dragElement.fontWidth = snapped.width;
        this.syncSmartGuidesForResize(e);
        this.callbacks.onElementDragging(this.dragElement);
      } else if (this.dragElement.type === 'BOX' || this.dragElement.type === 'LINE' || this.dragElement.type === 'BARCODE' || this.dragElement.type === 'CIRCLE' || this.dragElement.type === 'DIAGONALLINE' || this.dragElement.type === 'GRAPHIC' || this.dragElement.type === 'GRAPHICSYMBOL') {
        // Calculate mouse delta from resize start
        const dx = coords.x - this.resizeMouseStartX;
        const dy = coords.y - this.resizeMouseStartY;

        let newX = this.resizeStartX;
        let newY = this.resizeStartY;
        let newWidth = this.resizeStartWidth;
        let newHeight = this.resizeStartHeight;

        // Apply resize based on handle type
        switch (this.resizeHandle) {
          case 'tl': // Top-left
            newX = this.resizeStartX + dx;
            newY = this.resizeStartY + dy;
            newWidth = this.resizeStartWidth - dx;
            newHeight = this.resizeStartHeight - dy;
            break;
          case 'tr': // Top-right
            newY = this.resizeStartY + dy;
            newWidth = this.resizeStartWidth + dx;
            newHeight = this.resizeStartHeight - dy;
            break;
          case 'bl': // Bottom-left
            newX = this.resizeStartX + dx;
            newWidth = this.resizeStartWidth - dx;
            newHeight = this.resizeStartHeight + dy;
            break;
          case 'br': // Bottom-right
            newWidth = this.resizeStartWidth + dx;
            newHeight = this.resizeStartHeight + dy;
            break;
          case 't': // Top
            newY = this.resizeStartY + dy;
            newHeight = this.resizeStartHeight - dy;
            break;
          case 'r': // Right
            newWidth = this.resizeStartWidth + dx;
            break;
          case 'b': // Bottom
            newHeight = this.resizeStartHeight + dy;
            break;
          case 'l': // Left
            newX = this.resizeStartX + dx;
            newWidth = this.resizeStartWidth - dx;
            break;
        }

        // Boundary Constraints: the top-left cannot cross the origin floor (^FO
        // coordinates are non-negative, and a negative ^LT raises it — see
        // minOriginY); growth past the right/bottom label edge is allowed —
        // overflowing content is clipped, like a real printer.
        if (this.resizeHandle.includes('l') && newX < this.minOriginX(this.dragElement)) {
          newX = this.minOriginX(this.dragElement);
          newWidth = (this.resizeStartX + this.resizeStartWidth) - newX;
        }
        if (this.resizeHandle.includes('t') && newY < this.minOriginY(this.dragElement)) {
          newY = this.minOriginY(this.dragElement);
          newHeight = (this.resizeStartY + this.resizeStartHeight) - newY;
        }

        // Enforce minimum size
        const minSize = 10; // Minimum size for interaction
        const minThickness = 1; // True minimum thickness for lines
        const maxGraphicBoxSize = 32000;

        // For line thickness, allow going smaller than 10 (down to 1)
        const isLine = this.dragElement.type === 'LINE';
        const isBarcode = this.dragElement.type === 'BARCODE';
        const isHorizontal = isLine && this.dragElement.orientation === 'H';

        // Determine min limits for width/height based on type and orientation
        let minW = minSize;
        let minH = minSize;
        let maxW = Infinity;
        let maxH = Infinity;

        if (isLine) {
          maxW = maxGraphicBoxSize;
          maxH = maxGraphicBoxSize;
          if (isHorizontal) {
            minH = minThickness;
          } else {
            minW = minThickness;
          }
        } else if (isBarcode) {
          minW = 10;
          minH = 10;
        } else if (this.dragElement.type === 'BOX') {
          // ^GB width/height can never fall below the border thickness — floor
          // the drag there rather than silently rewriting thickness.
          minW = Math.max(minSize, this.dragElement.thickness);
          minH = minW;
          maxW = maxGraphicBoxSize;
          maxH = maxGraphicBoxSize;
        }

        if (newWidth < minW) {
          newWidth = minW;
          // Adjust position if resizing from left
          if (this.resizeHandle.includes('l') || this.resizeHandle === 'l') {
            newX = this.resizeStartX + this.resizeStartWidth - minW;
          }
        }
        if (newHeight < minH) {
          newHeight = minH;
          // Adjust position if resizing from top
          if (this.resizeHandle.includes('t') || this.resizeHandle === 't') {
            newY = this.resizeStartY + this.resizeStartHeight - minH;
          }
        }
        if (newWidth > maxW) {
          newWidth = maxW;
          if (this.resizeHandle.includes('l')) {
            newX = this.resizeStartX + this.resizeStartWidth - maxW;
          }
        }
        if (newHeight > maxH) {
          newHeight = maxH;
          if (this.resizeHandle.includes('t')) {
            newY = this.resizeStartY + this.resizeStartHeight - maxH;
          }
        }

        // GRAPHIC and CIRCLE: Shift only has an effect when aspect is currently
        // locked — it breaks the lock for this resize (CIRCLE → Ellipse). When
        // already unlocked, Shift is a no-op. A locked CIRCLE has a 1:1 start
        // ratio, so the shared projection math keeps it circular.
        const supportsAspectLock = this.dragElement.type === 'GRAPHIC' || this.dragElement.type === 'CIRCLE';
        const isAspectLocked = this.dragElement.aspectLocked ?? true;
        const wantAspect = isAspectLocked && !e.shiftKey;
        if (supportsAspectLock && e.shiftKey && isAspectLocked) {
          this._aspectLockBrokenByShift = true;
        }
        if (supportsAspectLock && wantAspect && this.resizeStartHeight > 0) {
          const aspect = this.resizeStartHeight / this.resizeStartWidth;
          const widthDelta = newWidth - this.resizeStartWidth;
          const heightDelta = newHeight - this.resizeStartHeight;
          const isCorner = this.resizeHandle.length === 2;
          if (isCorner) {
            const t = (widthDelta + aspect * heightDelta) / (1 + aspect * aspect);
            newWidth = Math.max(1, this.resizeStartWidth + t);
            newHeight = newWidth * aspect;
          } else {
            if (Math.abs(widthDelta) >= Math.abs(heightDelta)) {
              newHeight = Math.max(1, this.resizeStartWidth + widthDelta) * aspect;
            } else {
              newWidth = Math.max(1, this.resizeStartHeight + heightDelta) / aspect;
            }
          }
          // Re-apply position adjustments for top/left handles after recompute
          if (this.resizeHandle.includes('t')) {
            newY = this.resizeStartY + this.resizeStartHeight - newHeight;
          }
          if (this.resizeHandle.includes('l')) {
            newX = this.resizeStartX + this.resizeStartWidth - newWidth;
          }
        }

        // Update element
        this.dragElement.x = Math.round(newX);
        this.dragElement.y = Math.round(newY);

        if (this.dragElement.type === 'BOX' || this.dragElement.type === 'CIRCLE' || this.dragElement.type === 'DIAGONALLINE') {
          this.dragElement.width = Math.round(newWidth);
          this.dragElement.height = Math.round(newHeight);
        } else if (this.dragElement.type === 'GRAPHICSYMBOL') {
          // newWidth/newHeight are visible-ink dims (bounds-based capture).
          // For R/B orientations the glyph is drawn rotated 90°, so the visual
          // axes swap; then convert ink size back to ^GS command-box dims.
          const ratio = GRAPHIC_SYMBOL_INK_RATIOS[this.dragElement.symbol] || GRAPHIC_SYMBOL_INK_RATIOS.A;
          const symbolRotated90 = this.dragElement.orientation === 'R' || this.dragElement.orientation === 'B';
          const inkW = symbolRotated90 ? newHeight : newWidth;
          const inkH = symbolRotated90 ? newWidth : newHeight;
          this.dragElement.width = Math.max(1, Math.round(inkW / ratio.w));
          this.dragElement.height = Math.max(1, Math.round(inkH / ratio.h));
          // newX/newY are ink coords too (the resize basis is getBounds).
          // Shift back to the ^FO origin: for R/I/B the ink sits at an
          // offset that depends on the new quantized size, so anchoring an
          // ink edge means the stored origin moves to compensate.
          const inkOffset = this.dragElement.getBounds();
          this.dragElement.x = Math.max(this.minOriginX(this.dragElement), Math.round(newX - (inkOffset.x - this.dragElement.x)));
          this.dragElement.y = Math.max(this.minOriginY(this.dragElement), Math.round(newY - (inkOffset.y - this.dragElement.y)));
        } else if (this.dragElement.type === 'LINE') {
          if (this.dragElement.orientation === 'H') {
            this.dragElement.width = Math.round(newWidth);
            this.dragElement.thickness = Math.round(newHeight);
          } else {
            this.dragElement.width = Math.round(newHeight);
            this.dragElement.thickness = Math.round(newWidth);
          }
        } else if (this.dragElement.type === 'GRAPHIC' && this.dragElement.graphicPath) {
          // A recall graphic can only be scaled in whole magnification steps —
          // ^XG takes an integer 1-10 per axis — so the drag snaps to them, the
          // same way a barcode drag snaps to the ^BY module width. The steps are
          // the size of the whole stored bitmap, so for anything but a tiny
          // graphic most of the drag lands on the same magnification; the badge
          // below is what stops that reading as a dead handle.
          const { magX: curX, magY: curY } = effectiveMagnification(this.dragElement);
          const srcW = this.dragElement.srcWidthDots || Math.round(this.dragElement.widthDots / curX) || 0;
          const srcH = this.dragElement.srcHeightDots || Math.round(this.dragElement.heightDots / curY) || 0;
          if (srcW > 0 && srcH > 0) {
            const magX = clampNumber(Math.round(newWidth / srcW), 1, 10);
            const magY = this.dragElement.aspectLocked !== false
              ? magX
              : clampNumber(Math.round(newHeight / srcH), 1, 10);
            this.dragElement.magX = magX;
            this.dragElement.magY = magY;
            this.dragElement.widthDots = srcW * magX;
            this.dragElement.heightDots = srcH * magY;
            // Both axes quantize, so the origin computed above — which anchored
            // the opposite edge against the *unsnapped* drag size — no longer
            // lines up. Re-pin it, exactly as the barcode branch does after
            // snapping to whole ^BY multipliers; without this a top/left handle
            // slides the element instead of resizing it against a fixed corner.
            if (this.resizeHandle.includes('l')) {
              this.dragElement.x = Math.max(this.minOriginX(this.dragElement),
                Math.round(this.resizeStartX + this.resizeStartWidth - this.dragElement.widthDots));
            }
            if (this.resizeHandle.includes('t')) {
              this.dragElement.y = Math.max(this.minOriginY(this.dragElement),
                Math.round(this.resizeStartY + this.resizeStartHeight - this.dragElement.heightDots));
            }
            // syncRecallGraphics keys its rebuild on the magnification.
            this.dragElement._recallKey = null;
            this.renderer?.setResizeBadge?.(recallResizeBadge(this.dragElement, srcW, srcH, magX, magY));
          }
        } else if (this.dragElement.type === 'GRAPHIC') {
          // Live preview: bump widthDots/heightDots; the renderer scales the
          // existing ImageData to match. Re-rasterization happens once on
          // mouseup via the onElementDragEnd hook (look for _needsReencode).
          // For R/B orientations the bitmap is rendered rotated 90°, so the
          // visual width maps to heightDots and visual height maps to widthDots.
          const graphicRotated90 = this.dragElement.orientation === 'R' || this.dragElement.orientation === 'B';
          this.dragElement.widthDots = Math.max(8, Math.round(graphicRotated90 ? newHeight : newWidth));
          this.dragElement.heightDots = Math.max(8, Math.round(graphicRotated90 ? newWidth : newHeight));
          this.dragElement.bytesPerRow = Math.ceil(this.dragElement.widthDots / 8);
          this.dragElement._needsReencode = true;
        } else if (this.dragElement.type === 'BARCODE') {
          const dataLength = resolvePlaceholders(this.dragElement.content, this.labelSettings?.previewData).length;
          const geom = getBarcodeGeometry(this.dragElement, this.labelSettings?.previewData);
          const totalModules = geom.kind === 'linear' ? geom.modules : linearFallbackModules(dataLength);
          // R/B rotate the symbol 90°, so the screen axes swap: the horizontal
          // drag drives the bar height and the vertical drag drives the module
          // width (matching getBounds()).
          const rotated90 = this.dragElement.orientation === 'R' || this.dragElement.orientation === 'B';
          const moduleExtent = rotated90 ? newHeight : newWidth;
          const barExtent = rotated90 ? newWidth : newHeight;
          // 10 is the ZPL ^BY maximum module width; the label edge no longer
          // caps growth — overflow is clipped like everything else.
          const maxMultiplier = totalModules > 0 ? 10 : this.dragElement.width;
          const targetMultiplier = totalModules > 0 ? moduleExtent / totalModules : this.dragElement.width;
          const roundedMultiplier = Math.round(targetMultiplier);
          const clampedMultiplier = clampNumber(roundedMultiplier, 1, maxMultiplier);

          this.dragElement.width = clampedMultiplier;
          this.dragElement.height = Math.round(barExtent);

          // The module axis quantizes to whole multipliers, so anchor the
          // opposite edge when dragging from the leading handle on that axis.
          const actualModuleExtent = totalModules * this.dragElement.width;
          if (rotated90) {
            if (this.resizeHandle.includes('t')) {
              this.dragElement.y = Math.round(this.resizeStartY + this.resizeStartHeight - actualModuleExtent);
            }
          } else if (this.resizeHandle.includes('l')) {
            this.dragElement.x = Math.round(this.resizeStartX + this.resizeStartWidth - actualModuleExtent);
          }
        }

        this.syncSmartGuidesForResize(e);
        this.callbacks.onElementDragging(this.dragElement);
      }
      return;
    }

    if (this.dragElement) {
      // Calculate distance moved
      const dx = Math.abs(coords.x - this.mouseDownX);
      const dy = Math.abs(coords.y - this.mouseDownY);
      const distance = Math.sqrt(dx * dx + dy * dy);

      const isGroupDrag = this.dragGroup && this.dragGroup.length > 1;

      // Start dragging if moved more than 5 dots
      if (!this.isDragging && distance > 5) {
        this.isDragging = true;
        this.pendingCollapseElement = null; // an actual drag, not a collapse-click
        this.canvas.style.cursor = 'grabbing';
        if (!this.hasNotifiedDragStart) {
          if (isGroupDrag) {
            this.renderer.clearSmartGuides(); // smart guides are disabled for group drag
            if (this.callbacks.onGroupTransformStart) {
              this.callbacks.onGroupTransformStart(this.dragGroup.map(m => m.el));
            }
          } else if (this.callbacks.onElementTransformStart) {
            this.callbacks.onElementTransformStart(this.dragElement, 'drag');
          }
          this.hasNotifiedDragStart = true;
        }
      }

      if (this.isDragging && isGroupDrag) {
        this.handleGroupDrag(coords);
        return;
      }

      if (this.isDragging) {
        // Update element position
        let newX = coords.x - this.dragOffsetX;
        let newY = coords.y - this.dragOffsetY;

        // Smart guide detection and snapping (before boundary clamping)
        if (this.shouldUseSmartGuides(e)) {
          const guideResult = this.syncSmartGuidesForDrag(newX, newY, e);
          if (guideResult.snapX !== null) newX = guideResult.snapX;
          if (guideResult.snapY !== null) newY = guideResult.snapY;
        } else {
          this.renderer.clearSmartGuides();
        }

        // Constrain the origin (not the full bounds) to the label: content may
        // hang past the label edges and get clipped, like a real printer, but
        // ^FO coordinates cannot be negative and an on-label origin keeps the
        // element reachable. A negative ^LT raises that floor — see minOriginY.
        const labelH = this.labelSettings.height * this.labelSettings.dpmm;

        newX = Math.max(this.minOriginX(this.dragElement), Math.min(newX, this.maxOriginX(this.dragElement)));
        newY = Math.max(this.minOriginY(this.dragElement), Math.min(newY, labelH - 1));

        // Round to nearest dot
        this.dragElement.x = Math.round(newX);
        this.dragElement.y = Math.round(newY);

        // Trigger callbacks
        this.callbacks.onElementDragging(this.dragElement);
      }
    } else {
      // Update cursor based on hover
      const selectedElement = this.callbacks.getSelectedElement();
      const selCount = this.callbacks.getSelectedElements ? this.callbacks.getSelectedElements().length : (selectedElement ? 1 : 0);
      if (selCount === 1 && selectedElement && (selectedElement.type === 'FIELDBLOCK' || selectedElement.type === 'TEXTBLOCK' || selectedElement.type === 'BOX' || selectedElement.type === 'LINE' || selectedElement.type === 'BARCODE' || selectedElement.type === 'QRCODE' || selectedElement.type === 'CIRCLE' || selectedElement.type === 'DIAGONALLINE' || selectedElement.type === 'TEXT' || selectedElement.type === 'GRAPHIC' || selectedElement.type === 'GRAPHICSYMBOL')) {
        const handle = this.getHandleAtPosition(coords.x, coords.y, selectedElement);
        if (handle) {
          this.canvas.style.cursor = this.getCursorForHandle(handle);
          return;
        }
      }

      const element = this.getElementAtPosition(coords.x, coords.y);
      this.canvas.style.cursor = element ? 'grab' : 'default';
    }
  }

  handleMouseUp(e) {
    const coords = this.renderer.mouseToLabelCoords(e.clientX, e.clientY);
    const clickDuration = Date.now() - this.mouseDownTime;

    // Detect click (mousedown + mouseup within 200ms without significant drag)
    const dx = Math.abs(coords.x - this.mouseDownX);
    const dy = Math.abs(coords.y - this.mouseDownY);
    const distance = Math.sqrt(dx * dx + dy * dy);
    const isClick = clickDuration < 200 && distance < 5;

    // A marquee is finalized by its window-level mouseup handler, not here.
    if (this.isMarquee) return;

    // A plain click on one member of a multi-selection collapses to that element.
    if (isClick && this.pendingCollapseElement) {
      this.callbacks.onElementSelected(this.pendingCollapseElement);
    }

    if (this.isResizing) {
      this.isResizing = false;
      this.resizeHandle = null;
      this.renderer.clearSmartGuides();
      this.renderer.clearResizeBadge();
      if (this._aspectLockBrokenByShift && this.dragElement &&
          (this.dragElement.type === 'GRAPHIC' || this.dragElement.type === 'CIRCLE')) {
        this.dragElement.aspectLocked = false;
        this._aspectLockBrokenByShift = false;
      }
      this.callbacks.onElementDragEnd(this.dragElement); // Reuse drag end callback for resize end
    }

    if (this.isDragging) {
      // Finalize drag
      this.renderer.clearSmartGuides();
      if (this.dragGroup && this.dragGroup.length > 1) {
        if (this.callbacks.onElementsDragEnd) {
          this.callbacks.onElementsDragEnd(this.dragGroup.map(m => m.el));
        }
      } else {
        this.callbacks.onElementDragEnd(this.dragElement);
      }
      this.isDragging = false;
    }

    // Reset drag state
    this.endPointerTracking();
    this.dragElement = null;
    this.dragGroup = null;
    this.dragGroupOriginSpan = null;
    this.pendingCollapseElement = null;
    this.canvas.style.cursor = 'default';
    this.hasNotifiedDragStart = false;
  }

  handleMouseLeave() {
    // A marquee keeps tracking past the canvas edge (window-level listeners),
    // so leaving the canvas must NOT cancel it. Same for an element drag or
    // resize — those are tracked at window level until release.
    if (this.isMarquee || this._pointerTracking) return;

    this.dragElement = null;
    this.dragGroup = null;
    this.dragGroupOriginSpan = null;
    this.pendingCollapseElement = null;
    this.canvas.style.cursor = 'default';
    this.hasNotifiedDragStart = false;
  }

  /**
   * Normalize two points into a positive-size rect in label dots.
   */
  normalizeRect(a, b) {
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    return { x, y, width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) };
  }

  handleContextMenu(e) {
    e.preventDefault();

    // Don't show context menu during drag or resize
    if (this.isDragging || this.isResizing) return;

    // Hit test at right-click position
    const coords = this.renderer.mouseToLabelCoords(e.clientX, e.clientY);
    const element = this.getElementAtPosition(coords.x, coords.y);

    // Select the right-clicked element unless it's already part of the selection
    // (so right-clicking a member of a multi-selection keeps the whole group).
    if (element) {
      const selected = this.callbacks.getSelectedElements ? this.callbacks.getSelectedElements() : [];
      const inSelection = selected.some(el => String(el.id) === String(element.id));
      if (!inSelection) {
        this.callbacks.onElementSelected(element);
      }
    }

    if (!this.callbacks.onContextMenu) return;
    const open = () => this.callbacks.onContextMenu(e.clientX, e.clientY, coords, element);
    // Linux and macOS fire contextmenu on press. Opening then would let the
    // release light-dismiss the popover, so wait for the button to come up.
    if (e.pointerType === 'mouse' && e.buttons) window.addEventListener('pointerup', open, { once: true });
    else open();
  }

  handleKeyDown(e) {
    // ESC during a marquee cancels it, leaving the live selection as-is.
    if (e.key === 'Escape' && this.isMarquee) {
      e.preventDefault();
      this.endMarquee(false);
      return;
    }

    // ESC cancels an active drag/resize transform and restores pre-transform state.
    if (e.key === 'Escape' && (this.isDragging || this.isResizing) && this.dragElement) {
      e.preventDefault();
      this.cancelActiveInteraction();
      return;
    }

    if (e.key === 'Control' || e.key === 'Meta' || e.key === 'Alt') {
      this.refreshSmartGuidesForActiveTransform(e);
    }

    // Don't handle keys when focus is on input/textarea
    if (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA') return;

    // Check if canvas is visible (canvas mode)
    const canvasContainer = this.canvas.parentElement;
    if (canvasContainer && canvasContainer.classList.contains('hidden')) return;

    const isModifier = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();

    // Ctrl+Alt+N (⌥⌘N) starts a new blank label. Ctrl+N alone is reserved by
    // the browser (new window) and can't be captured, so we require Alt.
    if (isModifier && e.altKey && key === 'n') {
      e.preventDefault();
      if (this.callbacks.onNewTemplate) {
        this.callbacks.onNewTemplate();
      }
      return;
    }

    if (isModifier && key === 'z') {
      e.preventDefault();
      if (e.shiftKey) {
        if (this.callbacks.onRedo) {
          this.callbacks.onRedo();
        }
      } else if (this.callbacks.onUndo) {
        this.callbacks.onUndo();
      }
      return;
    }

    if (isModifier && key === 'y') {
      e.preventDefault();
      if (this.callbacks.onRedo) {
        this.callbacks.onRedo();
      }
      return;
    }

    if (isModifier && key === 'a') {
      e.preventDefault();
      if (this.callbacks.onSelectAll) this.callbacks.onSelectAll();
      return;
    }

    if (isModifier && key === 'c') {
      // Allow native copy when text is selected on the page
      const copySelection = window.getSelection();
      if (copySelection && copySelection.toString().length > 0) return;

      const selection = this.getActiveSelection();
      if (selection.length > 0 && this.callbacks.serializeElement) {
        this.clipboardData = selection.map(el => this.callbacks.serializeElement(el)).filter(Boolean);
      }
      e.preventDefault();
      return;
    }

    if (isModifier && key === 'v') {
      // Allow native paste when text is selected on the page
      const pasteSelection = window.getSelection();
      if (pasteSelection && pasteSelection.toString().length > 0) return;

      if (this.clipboardData && this.callbacks.pasteElement) {
        this.callbacks.pasteElement(this.clipboardData);
      }
      e.preventDefault();
      return;
    }

    if (isModifier && key === 'd') {
      e.preventDefault();
      const selection = this.getActiveSelection();
      if (selection.length > 0 && this.callbacks.serializeElement && this.callbacks.pasteElement) {
        const data = selection.map(el => this.callbacks.serializeElement(el)).filter(Boolean);
        if (data.length > 0) {
          this.callbacks.pasteElement(data);
        }
      }
      return;
    }


    // Handle Tab key for element navigation
    if (e.key === 'Tab') {
      e.preventDefault();

      if (this.elements.length === 0) return;

      const currentElement = this.callbacks.getSelectedElement();

      if (!currentElement) {
        // No element selected - select first element
        this.callbacks.onElementSelected(this.elements[0]);
        return;
      }

      // Find current element index
      const currentIndex = this.elements.findIndex(
        el => String(el.id) === String(currentElement.id)
      );

      if (currentIndex === -1) {
        // Current element not found - select first
        this.callbacks.onElementSelected(this.elements[0]);
        return;
      }

      // Calculate next/previous index with wrapping
      let nextIndex;
      if (e.shiftKey) {
        // Shift+Tab: previous element
        nextIndex = currentIndex === 0 ? this.elements.length - 1 : currentIndex - 1;
      } else {
        // Tab: next element
        nextIndex = currentIndex === this.elements.length - 1 ? 0 : currentIndex + 1;
      }

      this.callbacks.onElementSelected(this.elements[nextIndex]);
      return;
    }

    // Arrow-move and Delete operate on the whole selection (locked excluded).
    const selection = this.getActiveSelection();
    if (selection.length === 0) return;

    // Handle Delete separately (not affected by orientation).
    if (e.key === 'Delete') {
      const deletable = selection.filter(el => !el.locked);
      if (deletable.length === 0) return;
      if (deletable.length > 1 && this.callbacks.onElementsDeleted) {
        this.callbacks.onElementsDeleted(deletable);
      } else if (this.callbacks.onElementDeleted) {
        this.callbacks.onElementDeleted(deletable[0]);
      }
      return;
    }

    const movable = selection.filter(el => !el.locked && isSpatial(el));
    if (movable.length === 0) return;

    const moveAmount = e.shiftKey ? 10 : 1;

    // The arrow key names a *screen* direction, so map it into label space the
    // same way a pointer position is mapped: undo the view rotation first (it
    // wraps an already-flipped canvas), then undo the inverted/mirror flips.
    let dx = 0, dy = 0;
    switch (e.key) {
      case 'ArrowLeft': dx = -moveAmount; break;
      case 'ArrowRight': dx = moveAmount; break;
      case 'ArrowUp': dy = -moveAmount; break;
      case 'ArrowDown': dy = moveAmount; break;
      default: return;
    }

    ({ x: dx, y: dy } = unrotateViewVector(dx, dy, this.renderer.viewRotation || 0));

    // Reverse directions under inverted/mirror so visual movement matches.
    if (this.labelSettings.printOrientation === 'I') { dx = -dx; dy = -dy; }
    if (this.labelSettings.printMirror === 'Y') { dx = -dx; }

    // Clamp the delta so every element's origin stays on the label: content
    // may hang past the edges (clipped, like a real printer), but ^FO
    // coordinates cannot be negative and an on-label origin keeps the
    // element reachable. A negative ^LT raises that floor — see minOriginY.
    const labelH = this.labelSettings.height * this.labelSettings.dpmm;
    let minDeltaY = -Infinity, maxY = -Infinity;
    for (const el of movable) {
      minDeltaY = Math.max(minDeltaY, this.minOriginY(el) - el.y);
      maxY = Math.max(maxY, el.y);
    }
    const movingX = dx !== 0;
    if (movingX) {
      const minDelta = movable.reduce((min, el) => Math.max(min, this.minOriginX(el) - el.x - this.leftPinShift(el)), -Infinity);
      const maxDelta = movable.reduce((max, el) => Math.min(max, this.maxOriginX(el) - el.x - this.leftPinShift(el)), Infinity);
      dx = Math.max(minDelta, Math.min(dx, maxDelta));
    }
    if (dy < minDeltaY) dy = minDeltaY;
    if (maxY + dy > labelH - 1) dy = labelH - 1 - maxY;

    if (dx === 0 && dy === 0) {
      e.preventDefault();
      return;
    }

    this.startKeyboardMove(movable);
    movable.forEach(el => { el.x += dx + (movingX ? this.leftPinShift(el) : 0); el.y += dy; });
    e.preventDefault();
    if (movable.length > 1 && this.callbacks.onElementsMoved) {
      this.callbacks.onElementsMoved(movable);
    } else {
      this.callbacks.onElementMoved(movable[0]);
    }
  }

  /**
   * Current selection as an array (back-compat with the single-selection getter).
   */
  getActiveSelection() {
    if (this.callbacks.getSelectedElements) {
      return this.callbacks.getSelectedElements();
    }
    const single = this.callbacks.getSelectedElement && this.callbacks.getSelectedElement();
    return single ? [single] : [];
  }

  handleKeyUp(e) {
    if (e.key === 'Control' || e.key === 'Meta' || e.key === 'Alt') {
      this.refreshSmartGuidesForActiveTransform(e);
    }

    if (!this.keyboardMoveActive) return;
    if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      this.endKeyboardMove();
    }
  }

  startKeyboardMove(target) {
    const targets = Array.isArray(target) ? target : [target];
    if (!this.keyboardMoveActive) {
      this.keyboardMoveActive = true;
      this.keyboardMoveTargets = targets;
      if (targets.length > 1) {
        if (this.callbacks.onGroupMoveStart) this.callbacks.onGroupMoveStart(targets);
      } else if (this.callbacks.onKeyboardMoveStart) {
        this.callbacks.onKeyboardMoveStart(targets[0]);
      }
    }

    if (this.keyboardMoveTimer) {
      clearTimeout(this.keyboardMoveTimer);
    }
    this.keyboardMoveTimer = setTimeout(() => {
      this.endKeyboardMove();
    }, 250);
  }

  endKeyboardMove() {
    if (!this.keyboardMoveActive) return;
    if (this.keyboardMoveTimer) {
      clearTimeout(this.keyboardMoveTimer);
      this.keyboardMoveTimer = null;
    }
    const targets = this.keyboardMoveTargets || [];
    this.keyboardMoveActive = false;
    this.keyboardMoveTargets = null;
    if (targets.length > 1) {
      if (this.callbacks.onGroupMoveEnd) this.callbacks.onGroupMoveEnd(targets);
    } else if (targets.length === 1 && this.callbacks.onKeyboardMoveEnd) {
      this.callbacks.onKeyboardMoveEnd(targets[0]);
    }
  }

  /**
   * Get element at position (returns topmost element)
   */
  getElementAtPosition(x, y) {
    // Iterate in reverse order (top to bottom in z-order)
    for (let i = this.elements.length - 1; i >= 0; i--) {
      const element = this.elements[i];
      if (!isSpatial(element)) continue;
      const bounds = this.getSelectionBounds(element);
      const bx = bounds.x + this.leftPinShift(element);
      const by = bounds.y + this.topPinShift(element);

      if (
        x >= bx &&
        x <= bx + bounds.width &&
        y >= by &&
        y <= by + bounds.height
      ) {
        return element;
      }
    }

    return null;
  }

  /**
   * Get all elements at position (topmost first)
   */
  getElementsAtPosition(x, y) {
    const hits = [];
    for (let i = this.elements.length - 1; i >= 0; i--) {
      const element = this.elements[i];
      if (!isSpatial(element)) continue;
      const bounds = this.getSelectionBounds(element);
      const bx = bounds.x + this.leftPinShift(element);
      const by = bounds.y + this.topPinShift(element);
      if (
        x >= bx &&
        x <= bx + bounds.width &&
        y >= by &&
        y <= by + bounds.height
      ) {
        hits.push(element);
      }
    }
    return hits;
  }

  /**
   * Lowest stored y whose origin still lands on the label. A negative ^LT can pull a
   * field's effective origin above the top edge, where the printer pins it at 0 rather
   * than shifting it off — see CanvasRenderer.pinnedLabelTop.
   */
  minOriginY(element) {
    const { homeY = 0, labelTop = 0 } = this.labelSettings || {};
    return Math.max(0, -(homeY + labelTop)) - this.renderer.labelTopAnchorOffset(element, this.labelSettings);
  }

  minOriginX(element) {
    const { homeX = 0, labelShift = 0 } = this.labelSettings || {};
    if (!labelShift) return 0;
    return Math.max(0, labelShift - homeX) - this.renderer.labelShiftAnchorOffset(element, this.labelSettings);
  }

  maxOriginX(element) {
    const { width, dpmm, homeX = 0, labelShift = 0 } = this.labelSettings;
    const labelWidth = width * dpmm;
    if (!labelShift) return labelWidth - 1;
    return Math.max(this.minOriginX(element), labelWidth - 1 - homeX + labelShift
      - this.renderer.labelShiftAnchorOffset(element, this.labelSettings));
  }

  leftPinShift(element) {
    if (!this.labelSettings?.labelShift) return 0;
    return this.renderer.leftPinShift(element, this.labelSettings);
  }

  /** Dots the top pin pushed this element down by — 0 when it is not pinned. */
  topPinShift(element) {
    return this.renderer.pinnedLabelTop(element, this.labelSettings) - (this.labelSettings?.labelTop || 0);
  }

  /**
   * Get resize handle at position
   */
  getSelectionBounds(element) {
    if (element.type === 'TEXT' && this.labelSettings && this.renderer) {
      return this.renderer.measureTextBounds(element, this.labelSettings);
    }
    if (element.type === 'TEXTBLOCK') {
      const blockW = element.blockWidth || 200;
      const blockH = element.blockHeight || 50;
      if (element.orientation === 'R' || element.orientation === 'B') {
        return { x: element.x, y: element.y, width: blockH, height: blockW };
      }
      return { x: element.x, y: element.y, width: blockW, height: blockH };
    }
    if (element.type === 'FIELDBLOCK' && this.labelSettings) {
      const { width, height } = fieldBlockExtents(element, this.labelSettings);
      return { x: element.x, y: element.y, width, height };
    }
    return element.getBounds(this.labelSettings?.dpmm, this.labelSettings?.previewData);
  }

  getHandleAtPosition(x, y, element) {
    if (!element) return null;

    // We need the scale to calculate handle size in dots
    // The handle is drawn as 6px square in screen coordinates
    // So in dot coordinates it is 6 / scale
    const scale = this.renderer.scale || 1;
    const handleSizeDots = 20 / scale; // Use larger hit area (20px) for better usability
    const hsHalf = handleSizeDots / 2;

    // Use accurate measured bounds for TEXT so the handle hit area matches the drawn selection box
    const bounds = (element.type === 'TEXT' && this.labelSettings && this.renderer)
      ? this.renderer.measureTextBounds(element, this.labelSettings)
      : this.getSelectionBounds(element);
    const bx = bounds.x + this.leftPinShift(element);
    const by = bounds.y + this.topPinShift(element);
    const bw = bounds.width;
    const bh = bounds.height;

    // GRAPHIC supports resize handles when it is editable (has a source image
    // we can re-rasterize) or is a recall the store has resolved (the drag
    // changes its magnification). Parsed/opaque graphics show no handles.
    if (element.type === 'GRAPHIC'
      && !(element.isEditable && element.isEditable())
      && !(element.isResolvedRecall && element.isResolvedRecall())) {
      return null;
    }

    // For BOX, LINE, BARCODE, CIRCLE, DIAGONALLINE, GRAPHICSYMBOL, and editable GRAPHIC elements, check all 8 handles
    if (element.type === 'BOX' || element.type === 'LINE' || element.type === 'BARCODE' || element.type === 'CIRCLE' || element.type === 'DIAGONALLINE' || element.type === 'GRAPHIC' || element.type === 'GRAPHICSYMBOL') {
      // Corner handles (check these first as they have priority)
      // Top-left
      if (x >= bx - hsHalf && x <= bx + hsHalf && y >= by - hsHalf && y <= by + hsHalf) {
        return 'tl';
      }
      // Top-right
      if (x >= bx + bw - hsHalf && x <= bx + bw + hsHalf && y >= by - hsHalf && y <= by + hsHalf) {
        return 'tr';
      }
      // Bottom-left
      if (x >= bx - hsHalf && x <= bx + hsHalf && y >= by + bh - hsHalf && y <= by + bh + hsHalf) {
        return 'bl';
      }
      // Bottom-right
      if (x >= bx + bw - hsHalf && x <= bx + bw + hsHalf && y >= by + bh - hsHalf && y <= by + bh + hsHalf) {
        return 'br';
      }

      // Edge handles
      // Top
      if (x >= bx + bw / 2 - hsHalf && x <= bx + bw / 2 + hsHalf && y >= by - hsHalf && y <= by + hsHalf) {
        return 't';
      }
      // Right
      if (x >= bx + bw - hsHalf && x <= bx + bw + hsHalf && y >= by + bh / 2 - hsHalf && y <= by + bh / 2 + hsHalf) {
        return 'r';
      }
      // Bottom
      if (x >= bx + bw / 2 - hsHalf && x <= bx + bw / 2 + hsHalf && y >= by + bh - hsHalf && y <= by + bh + hsHalf) {
        return 'b';
      }
      // Left
      if (x >= bx - hsHalf && x <= bx + hsHalf && y >= by + bh / 2 - hsHalf && y <= by + bh / 2 + hsHalf) {
        return 'l';
      }
    } else if (element.type === 'FIELDBLOCK' || element.type === 'TEXTBLOCK' || element.type === 'QRCODE' || element.type === 'TEXT') {
      // For FIELDBLOCK, TEXTBLOCK, QRCODE, and TEXT, only check bottom-right handle
      if (x >= bx + bw - hsHalf && x <= bx + bw + hsHalf && y >= by + bh - hsHalf && y <= by + bh + hsHalf) {
        return 'br';
      }
    }

    return null;
  }

  /**
   * Get cursor style for a given resize handle
   */
  getCursorForHandle(handle) {
    const isMirrored = this.labelSettings.printMirror === 'Y';
    // Hit-testing is exact dot-space, so the user grabbed the handle they saw —
    // only the arrow glyph needs rotating. Step around the ring by two slots
    // per quarter-turn to reach the handle that sits in that screen position.
    const rot = this.renderer.viewRotation || 0;
    if (rot) {
      const i = HANDLE_RING.indexOf(handle);
      if (i !== -1) handle = HANDLE_RING[(i + (rot / 90) * 2) % HANDLE_RING.length];
    }
    const cursorMap = {
      'tl': isMirrored ? 'nesw-resize' : 'nwse-resize',
      'tr': isMirrored ? 'nwse-resize' : 'nesw-resize',
      'bl': isMirrored ? 'nwse-resize' : 'nesw-resize',
      'br': isMirrored ? 'nesw-resize' : 'nwse-resize',
      't': 'ns-resize',
      'r': 'ew-resize',
      'b': 'ns-resize',
      'l': 'ew-resize'
    };
    return cursorMap[handle] || 'default';
  }

  /**
   * Update elements reference (when elements array changes)
   */
  updateElements(elements) {
    this.elements = elements;
  }

  /**
   * Cleanup event listeners
   */
  destroy() {
    this.canvas.removeEventListener('mousedown', this._boundMouseDown);
    this.canvas.removeEventListener('dblclick', this._boundDoubleClick);
    this.canvas.removeEventListener('mousemove', this._boundCanvasMove);
    this.canvas.removeEventListener('mouseup', this._boundCanvasUp);
    this.canvas.removeEventListener('mouseleave', this._boundMouseLeave);
    this.canvas.removeEventListener('contextmenu', this._boundContextMenu);
    this.canvas.removeEventListener('touchstart', this._boundTouchStart);
    this.canvas.style.touchAction = '';
    for (const surface of this.marqueeSurfaces || []) {
      surface.removeEventListener('mousedown', this._boundSurfaceMouseDown);
    }
    document.removeEventListener('keydown', this._boundKeyDown);
    document.removeEventListener('keyup', this._boundKeyUp);
    window.removeEventListener('mousemove', this._boundMarqueeMove);
    window.removeEventListener('mouseup', this._boundMarqueeUp);
    window.removeEventListener('mousemove', this._boundPointerMove);
    window.removeEventListener('mouseup', this._boundPointerUp);
    this.endTouchTracking();
    if (this.keyboardMoveTimer) {
      clearTimeout(this.keyboardMoveTimer);
      this.keyboardMoveTimer = null;
    }
  }
}
