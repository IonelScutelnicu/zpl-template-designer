// Workspace Controller
// State of the panels floating over the canvas: which icon-rail tab is open,
// and whether the rail, Properties card, ZPL strip and warnings chip are
// collapsed. Layout itself is CSS, driven by classes on #view-editor.

// Too narrow to keep a rail panel open beside the label: it opens over the
// canvas instead, and closes again once used.
const COMPACT = window.matchMedia('(max-width: 1023px)');

export class WorkspaceController {
  constructor({ onLayoutChange }) {
    this.onLayoutChange = onLayoutChange;
    this.viewEditor = document.getElementById('view-editor');
    this.zplCollapseBtn = document.getElementById('zpl-collapse-btn');
    this.zplCollapseIcon = document.getElementById('zpl-collapse-icon');
    this.warningsPanel = document.getElementById('warnings-panel');
    this.railButtons = document.querySelectorAll('#fs-icon-rail .fs-icon-btn');
  }

  init() {
    this.zplCollapseBtn.addEventListener('click', () => this.toggleZplCollapsed());

    const propertiesChevron = document.querySelector('[data-fs-chevron="properties"]');
    propertiesChevron.addEventListener('click', () => {
      const collapsed = document.getElementById('properties-card').classList.toggle('fs-collapsed');
      propertiesChevron.querySelector('.material-icons-round').textContent = collapsed ? 'expand_more' : 'expand_less';
      this.onLayoutChange();
    });

    // Section-title chevron: collapses the content card the same way
    // clicking the active rail icon does — only the icon rail stays.
    document.querySelectorAll('[data-fs-section-collapse]').forEach(btn => {
      btn.addEventListener('click', () => this.collapseRail());
    });

    // Clicking the already-active icon collapses the content card so only
    // the rail stays visible; clicking any icon re-opens it.
    this.railButtons.forEach(btn => {
      btn.addEventListener('click', () => {
        if (btn.classList.contains('active')) this.collapseRail();
        else this.focusPanel(btn.dataset.fsTab);
      });
    });

    // Warnings chip: clicking anywhere on the header, button included,
    // toggles the list.
    this.warningsPanel.querySelector('.border-b').addEventListener('click', () => {
      this.warningsPanel.classList.toggle('fs-chip-expanded');
    });

    if (COMPACT.matches) this.collapseRail();
    COMPACT.addEventListener('change', () => {
      if (COMPACT.matches) this.collapseRail();
    });
    document.querySelector('#elements-card > div[data-fs-tab="add"]').addEventListener('click', (e) => {
      if (COMPACT.matches && e.target.closest('button')) this.collapseRail();
    });

    this.viewEditor.style.setProperty('--hdr', `${document.querySelector('header').offsetHeight}px`);
  }

  collapseRail() {
    this.viewEditor.classList.add('fs-rail-collapsed');
    this.railButtons.forEach(btn => btn.classList.remove('active'));
    this.onLayoutChange();
  }

  // Open a named panel as if its rail icon had been clicked. Also used by the
  // embed bridge, to let a host point the user at the settings it wants fixed.
  focusPanel(tab) {
    // A collapsed rail would swallow the panel we were asked to show.
    this.viewEditor.classList.remove('fs-rail-collapsed');
    this.viewEditor.setAttribute('data-fs-active-tab', tab);
    this.railButtons.forEach(btn => btn.classList.toggle('active', btn.dataset.fsTab === tab));
    this.onLayoutChange();
  }

  // Panel for a tour step. On compact screens only a panel the step points at
  // may stay open; any other would cover what the step is showing.
  showTourPanel(panel, isTarget) {
    if (COMPACT.matches && !isTarget) this.collapseRail();
    else if (panel) this.focusPanel(panel);
  }

  // Space the open panels take from each edge of the canvas area (a DOMRect).
  getCanvasInsets(area) {
    const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
    const insets = { left: Math.max(0, rect('#fs-icon-rail').right - area.left), right: 0, top: 0, bottom: 0 };

    if (!COMPACT.matches) {
      for (const card of [rect('#elements-card'), rect('#settings-card')]) {
        if (card.width) insets.left = Math.max(insets.left, card.right - area.left);
      }
    }

    const toolbar = rect('#preview-card > .border-b');
    if (toolbar.height) insets.top = Math.max(0, toolbar.bottom - area.top);

    // Only the ZPL header: the expanded output is a temporary overlay.
    const zpl = rect('#zpl-card');
    if (zpl.height) {
      insets.bottom = Math.max(0, area.bottom - zpl.bottom + rect('#zpl-card > div:first-child').height);
    }

    // A side panel beside the label, or on phones a sheet below it.
    const properties = rect('#properties-card');
    const collapsed = document.getElementById('properties-card').classList.contains('fs-collapsed');
    if (properties.width && properties.left <= area.left) {
      insets.bottom = Math.max(insets.bottom, area.bottom - properties.top);
    } else if (properties.width && !collapsed) {
      insets.right = Math.max(0, area.right - properties.left);
    }
    return insets;
  }

  toggleZplCollapsed() {
    const collapsed = this.viewEditor.classList.toggle('zpl-collapsed');
    this.zplCollapseIcon.textContent = collapsed ? 'expand_more' : 'expand_less';
    this.zplCollapseBtn.setAttribute('data-tooltip', collapsed ? 'Expand' : 'Collapse');
  }

  // Called by updateZPLOutput() to refresh the inline truncated preview
  updateInlineZpl(zpl) {
    document.getElementById('zpl-output-inline').textContent = (zpl || '').replace(/\s+/g, ' ').trim();
  }
}
