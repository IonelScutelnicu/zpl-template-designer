// Fullscreen Controller
// Workspace layout state — toggles the .is-fullscreen class on #view-editor,
// repositioning the side panels and ZPL output into floating containers
// anchored to the canvas edges. See CONTEXT.md `Fullscreen` glossary.

export class FullscreenController {
  constructor() {
    this.viewEditor = document.getElementById('view-editor');
    this.toggleBtn = document.getElementById('fullscreen-toggle-btn');
    this.exitBtn = document.getElementById('fullscreen-exit-btn');
    this.zplCollapseBtn = document.getElementById('zpl-collapse-btn');
    this.zplCollapseIcon = document.getElementById('zpl-collapse-icon');
    this.warningsPanel = document.getElementById('warnings-panel');
    this.iconRail = document.getElementById('fs-icon-rail');
    this._on = false;
    this._zoomParent = null;
    this._zoomSibling = null;
    // Default fullscreen tab. Q5: `+` (Add Element).
    this._activeTab = 'add';
  }

  init() {
    if (this.toggleBtn) {
      this.toggleBtn.addEventListener('click', () => this.toggle());
    }
    if (this.exitBtn) {
      this.exitBtn.addEventListener('click', () => this.exit());
    }
    if (this.zplCollapseBtn) {
      this.zplCollapseBtn.addEventListener('click', () => this.toggleZplCollapsed());
    }
    // Chevron buttons on Elements + Properties + Settings cards
    document.querySelectorAll('[data-fs-chevron]').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.fsChevron;
        const card = document.getElementById(`${target}-card`);
        if (!card) return;
        card.classList.toggle('fs-collapsed');
        const icon = btn.querySelector('.material-icons-round');
        const collapsed = card.classList.contains('fs-collapsed');
        if (icon) icon.textContent = collapsed ? 'expand_more' : 'expand_less';
      });
    });
    // Section-title chevron: collapses the content card the same way
    // clicking the active rail icon does — only the icon rail stays.
    document.querySelectorAll('[data-fs-section-collapse]').forEach(btn => {
      btn.addEventListener('click', () => this.collapseRail());
    });
    // Fullscreen icon rail: each button switches the visible tab.
    // Clicking the already-active icon collapses the content card so only
    // the rail stays visible; clicking any icon re-opens it.
    if (this.iconRail) {
      this.iconRail.querySelectorAll('.fs-icon-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          const tab = btn.dataset.fsTab;
          if (!tab) return;
          const collapsed = this.viewEditor.classList.contains('fs-rail-collapsed');
          if (tab === this._activeTab && !collapsed) {
            this.collapseRail();
            return;
          }
          this.viewEditor.classList.remove('fs-rail-collapsed');
          this.setActiveTab(tab);
        });
      });
    }
    // Warnings chip: clicking the header toggles the list
    if (this.warningsPanel) {
      const header = this.warningsPanel.querySelector('.border-b');
      if (header) {
        header.addEventListener('click', (e) => {
          if (!this._on) return;
          // Don't toggle when clicking the dismiss button inside the header
          if (e.target.closest('#warnings-dismiss-btn')) return;
          this.warningsPanel.classList.toggle('fs-chip-expanded');
        });
      }
    }
    // Note: fullscreen state persists across editor ↔ templates view switches.
    // The `is-fullscreen` class stays on #view-editor while the user browses
    // templates; returning to the editor lands in the same layout they left.
    let on = false;
    try { on = localStorage.getItem('fullscreen') === '1'; } catch { }
    // ?fullscreen=1|0 wins over the stored preference for this load; hosts
    // pick the launch layout through it.
    const forced = new URLSearchParams(window.location.search).get('fullscreen');
    if (forced === '1') on = true;
    else if (forced === '0') on = false;
    if (on) this.enter();
    document.documentElement.classList.remove('fs-restore');
  }

  isOn() {
    return this._on;
  }

  toggle() {
    if (this._on) this.exit();
    else this.enter();
  }

  enter() {
    if (this._on) return;
    this._on = true;
    // Teleport zoom-controls to body so its z-index is in the root stacking
    // context, not inside #preview-card's (position:fixed) stacking context.
    const zoomControls = document.getElementById('zoom-controls');
    if (zoomControls) {
      this._zoomParent = zoomControls.parentElement;
      this._zoomSibling = zoomControls.nextSibling;
      zoomControls.classList.add('fs-zoom-detached');
      document.body.appendChild(zoomControls);
    }
    // Measure header height once per entry and expose as a CSS var
    const header = document.querySelector('header');
    if (header) {
      const h = Math.round(header.getBoundingClientRect().height);
      this.viewEditor.style.setProperty('--hdr', `${h}px`);
    }
    // Default: ZPL collapsed; Settings collapsed; Elements + Properties expanded
    this.viewEditor.classList.add('zpl-collapsed');
    const settingsCard = document.getElementById('settings-card');
    if (settingsCard) {
      settingsCard.classList.add('fs-collapsed');
      const settingsBtn = settingsCard.querySelector('[data-fs-chevron="settings"] .material-icons-round');
      if (settingsBtn) settingsBtn.textContent = 'expand_more';
    }
    const elementsCard = document.getElementById('elements-card');
    if (elementsCard) elementsCard.classList.remove('fs-collapsed');
    const propertiesCard = document.getElementById('properties-card');
    if (propertiesCard) propertiesCard.classList.remove('fs-collapsed');
    // Reset warnings chip to collapsed
    if (this.warningsPanel) this.warningsPanel.classList.remove('fs-chip-expanded');
    // Update ZPL chevron icon (default collapsed = expand_more to invite expansion)
    if (this.zplCollapseIcon) this.zplCollapseIcon.textContent = 'expand_more';
    if (this.zplCollapseBtn) this.zplCollapseBtn.setAttribute('data-tooltip', 'Expand');
    // Force-open every <details> in the settings card. The icon-rail tabs
    // control which one is visible (via CSS on the [data-fs-tab] attr);
    // the browser's native collapse on a closed <details> would hide the
    // content even when our CSS tries to show it, so we open them all here
    // and rely on CSS to pick the visible one.
    document.querySelectorAll('#settings-card details').forEach(d => {
      d.dataset.fsPrevOpen = d.open ? '1' : '0';
      d.open = true;
    });
    // Reset to the default tab (Q5: `+`) on every entry, panel expanded.
    this.viewEditor.classList.remove('fs-rail-collapsed');
    this.setActiveTab('add');
    try { localStorage.setItem('fullscreen', '1'); } catch { }
    // Apply the class — transitions kick in
    this.viewEditor.classList.add('is-fullscreen');
  }

  collapseRail() {
    this.viewEditor.classList.add('fs-rail-collapsed');
    if (this.iconRail) {
      this.iconRail.querySelectorAll('.fs-icon-btn').forEach(b => b.classList.remove('active'));
    }
  }

  // Open a named panel as if its rail icon had been clicked. In fullscreen
  // that is exactly the rail; outside it the same content is a <details> in
  // the settings card (add/layers live in the always-visible elements card),
  // so the panel is opened and scrolled to instead. Used by the embed bridge
  // to let a host point the user at the settings it wants them to fix.
  focusPanel(tab) {
    if (this._on) {
      // A collapsed rail would swallow the panel we were asked to show.
      this.viewEditor.classList.remove('fs-rail-collapsed');
      this.setActiveTab(tab);
      return;
    }
    // enter() force-opens every <details>; outside fullscreen they are a real
    // accordion, so the panel has to be opened before it can be seen.
    const panel = document.querySelector(`#settings-card details[data-fs-tab="${tab}"]`);
    if (panel) panel.open = true;
    const target = panel
      || document.querySelector(`#elements-card [data-fs-tab="${tab}"]`);
    if (target && tab !== 'graphics') target.scrollIntoView({ block: 'nearest' });
  }

  setActiveTab(tab) {
    this._activeTab = tab;
    this.viewEditor.setAttribute('data-fs-active-tab', tab);
    if (this.iconRail) {
      this.iconRail.querySelectorAll('.fs-icon-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.fsTab === tab);
      });
    }
  }

  exit() {
    if (!this._on) return;
    this._on = false;
    // Restore zoom-controls to its original position inside preview-container
    const zoomControls = document.getElementById('zoom-controls');
    if (zoomControls && this._zoomParent) {
      zoomControls.classList.remove('fs-zoom-detached');
      this._zoomParent.insertBefore(zoomControls, this._zoomSibling || null);
      this._zoomParent = null;
      this._zoomSibling = null;
    }
    try { localStorage.removeItem('fullscreen'); } catch { }
    this.viewEditor.classList.remove('is-fullscreen');
    this.viewEditor.classList.remove('zpl-collapsed');
    this.viewEditor.classList.remove('fs-rail-collapsed');
    this.viewEditor.removeAttribute('data-fs-active-tab');
    // Restore each <details>' prior open state from when we force-opened
    // them on enter(), so the normal-view accordion behaves as before.
    document.querySelectorAll('#settings-card details').forEach(d => {
      d.open = d.dataset.fsPrevOpen === '1';
      delete d.dataset.fsPrevOpen;
    });
    // Reset card collapse states so normal-view styles are clean
    document.querySelectorAll('#elements-card, #settings-card, #properties-card')
      .forEach(card => card.classList.remove('fs-collapsed'));
    if (this.warningsPanel) this.warningsPanel.classList.remove('fs-chip-expanded');
  }

  toggleZplCollapsed() {
    const collapsed = this.viewEditor.classList.toggle('zpl-collapsed');
    if (this.zplCollapseIcon) {
      this.zplCollapseIcon.textContent = collapsed ? 'expand_more' : 'expand_less';
    }
    if (this.zplCollapseBtn) {
      this.zplCollapseBtn.setAttribute('data-tooltip', collapsed ? 'Expand' : 'Collapse');
    }
  }

  // Called by updateZPLOutput() to refresh the inline truncated preview
  updateInlineZpl(zpl) {
    const inline = document.getElementById('zpl-output-inline');
    if (!inline) return;
    const oneLine = (zpl || '').replace(/\s+/g, ' ').trim();
    inline.textContent = oneLine;
  }
}
