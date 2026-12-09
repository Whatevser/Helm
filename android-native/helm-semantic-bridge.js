(function () {
  if (window.__helmSemanticBridgeInstalled) return;
  window.__helmSemanticBridgeInstalled = true;

  // Enforce dark mode immediately for PatternFly, Bootstrap, and Cockpit plugins
  function enforceDarkTheme() {
    try {
      window.localStorage.setItem('shell:style', 'dark');
    } catch (_) {}
    var root = document.documentElement;
    if (root) {
      root.classList.add('pf-v5-theme-dark', 'pf-v6-theme-dark', 'helm-mobile-adapted');
      root.setAttribute('data-bs-theme', 'dark');
      root.setAttribute('data-theme', 'dark');
    }
  }
  enforceDarkTheme();

  var idCounter = 1;
  var nodeById = new Map();
  var idByNode = new WeakMap();
  var scheduledTimer = null;
  var lastSerialized = '';

  function getHelmId(el) {
    if (!el || el.nodeType !== 1) return null;
    var existing = idByNode.get(el);
    if (existing) {
      nodeById.set(existing, el);
      return existing;
    }
    var id = 'h' + idCounter++;
    idByNode.set(el, id);
    nodeById.set(id, el);
    try {
      el.setAttribute('data-helm-id', id);
    } catch (_) {}
    return id;
  }

  function cleanText(raw) {
    if (!raw) return '';
    return String(raw).replace(/\s+/g, ' ').trim();
  }

  function isVisible(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
    var style;
    try {
      style = window.getComputedStyle(el);
    } catch (_) {
      return false;
    }
    if (!style) return false;
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    if (el.tagName === 'DIALOG' && !el.hasAttribute('open')) return false;
    var rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0 && el.tagName !== 'OPTION') {
      return false;
    }
    return true;
  }

  function detectTone(text, cls) {
    var combined = ((text || '') + ' ' + (cls || '')).toLowerCase();
    if (/fail|error|danger|crit|down|stopped|offline|broken|unhealthy|expired/.test(combined)) {
      return 'error';
    }
    if (/warn|pending|update|attention|degraded|stale|outdated|paused/.test(combined)) {
      return 'warning';
    }
    if (/active|running|ok|healthy|success|connected|up to date|enabled|online|clean/.test(combined)) {
      return 'success';
    }
    return 'neutral';
  }

  function extractButton(el) {
    if (!isVisible(el)) return null;
    var label = cleanText(
      el.getAttribute('aria-label') ||
      el.innerText ||
      el.textContent ||
      el.getAttribute('title') ||
      el.value
    );
    if (!label) return null;
    var cls = String(el.className || '').toLowerCase();
    var variant = 'secondary';
    if (/primary|btn-primary|pf-m-primary/.test(cls)) variant = 'primary';
    else if (/danger|destructive|btn-danger|pf-m-danger|delete|remove|stop|kill/.test(cls + ' ' + label.toLowerCase())) {
      variant = 'danger';
    }
    var pressed =
      el.getAttribute('aria-pressed') === 'true' ||
      el.getAttribute('aria-selected') === 'true' ||
      el.getAttribute('aria-current') === 'page' ||
      /\b(active|selected|pf-m-current)\b/.test(cls);

    return {
      id: getHelmId(el),
      label: label.slice(0, 64),
      variant: variant,
      active: pressed,
      disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'),
    };
  }

  function findLabelForInput(el) {
    if (el.getAttribute('aria-label')) return cleanText(el.getAttribute('aria-label'));
    var labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      var ref = document.getElementById(labelledBy);
      if (ref) return cleanText(ref.innerText || ref.textContent);
    }
    if (el.id) {
      try {
        var explicit = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        if (explicit) return cleanText(explicit.innerText || explicit.textContent);
      } catch (_) {}
    }
    var parentLabel = el.closest('label');
    if (parentLabel) {
      var clone = parentLabel.cloneNode(true);
      var inputs = clone.querySelectorAll('input,select,textarea,button');
      for (var i = 0; i < inputs.length; i++) inputs[i].remove();
      var lbl = cleanText(clone.textContent);
      if (lbl) return lbl;
    }
    var group = el.closest('.form-group, .mb-3, .pf-v5-c-form__group, .pf-v6-c-form__group, .field');
    if (group) {
      var groupLabel = group.querySelector('label, .form-label, .pf-v5-c-form__label-text, .pf-v6-c-form__label-text');
      if (groupLabel) return cleanText(groupLabel.innerText || groupLabel.textContent);
    }
    return cleanText(el.getAttribute('placeholder') || el.name || '');
  }

  function extractField(el) {
    if (!isVisible(el)) return null;
    var tag = el.tagName.toLowerCase();
    var type = (el.getAttribute('type') || (tag === 'textarea' ? 'textarea' : tag === 'select' ? 'select' : 'text')).toLowerCase();
    if (type === 'hidden' || type === 'submit' || type === 'button' || type === 'reset' || type === 'file') {
      return null;
    }
    var label = findLabelForInput(el);
    var hint = '';
    var descId = el.getAttribute('aria-describedby');
    if (descId) {
      var descEl = document.getElementById(descId);
      if (descEl && isVisible(descEl)) hint = cleanText(descEl.innerText || descEl.textContent).slice(0, 180);
    }

    if (type === 'checkbox' || type === 'radio') {
      return {
        id: getHelmId(el),
        kind: 'toggle',
        label: label || 'Option',
        hint: hint || undefined,
        checked: Boolean(el.checked),
        disabled: Boolean(el.disabled),
      };
    }

    if (tag === 'select') {
      var options = [];
      for (var i = 0; i < el.options.length; i++) {
        options.push({
          value: el.options[i].value,
          label: cleanText(el.options[i].textContent),
        });
      }
      return {
        id: getHelmId(el),
        kind: 'select',
        label: label || 'Select',
        hint: hint || undefined,
        value: el.value,
        options: options,
        disabled: Boolean(el.disabled),
      };
    }

    return {
      id: getHelmId(el),
      kind: tag === 'textarea' ? 'textarea' : type === 'password' ? 'password' : type === 'number' ? 'number' : type === 'search' ? 'search' : 'text',
      label: label || undefined,
      placeholder: cleanText(el.getAttribute('placeholder') || '') || undefined,
      hint: hint || undefined,
      value: el.value || '',
      disabled: Boolean(el.disabled || el.readOnly),
    };
  }

  function extractTable(tableEl, claimed) {
    if (!isVisible(tableEl)) return null;
    claimed.add(tableEl);

    var headers = [];
    var headerCells = tableEl.querySelectorAll('thead th, thead td');
    for (var i = 0; i < headerCells.length; i++) {
      headers.push(cleanText(headerCells[i].innerText || headerCells[i].textContent));
    }

    var bodyRows = tableEl.querySelectorAll('tbody tr');
    if (bodyRows.length === 0) {
      var allRows = tableEl.querySelectorAll('tr');
      var filtered = [];
      for (var r = 0; r < allRows.length; r++) {
        if (!allRows[r].closest('thead')) filtered.push(allRows[r]);
      }
      bodyRows = filtered;
    }

    var rows = [];
    for (var j = 0; j < bodyRows.length; j++) {
      var tr = bodyRows[j];
      if (!isVisible(tr)) continue;
      var cells = tr.querySelectorAll(':scope > td, :scope > th');
      if (cells.length === 0) continue;

      var title = '';
      var subtitle = '';
      var status = '';
      var statusTone = 'neutral';
      var fields = [];
      var toggles = [];
      var actions = [];
      var rowClickId = null;

      // Detect clickable row or title link
      var rowClickEl = tr.querySelector('a[href], button.row-link, td:first-child button, th:first-child button');
      if (tr.getAttribute('role') === 'button' || tr.style.cursor === 'pointer') {
        rowClickId = getHelmId(tr);
      }

      for (var c = 0; c < cells.length; c++) {
        var td = cells[c];
        if (!isVisible(td)) continue;

        var colLabel = cleanText(td.getAttribute('data-label') || headers[c] || '');
        var cellButtons = td.querySelectorAll('button, a.btn, [role="button"]');
        var cellChecks = td.querySelectorAll('input[type="checkbox"]');

        if (cellChecks.length > 0) {
          for (var k = 0; k < cellChecks.length; k++) {
            var chk = cellChecks[k];
            if (!isVisible(chk)) continue;
            toggles.push({
              id: getHelmId(chk),
              label: colLabel || findLabelForInput(chk) || 'Enabled',
              checked: Boolean(chk.checked),
              disabled: Boolean(chk.disabled),
            });
          }
          continue;
        }

        if (cellButtons.length > 0 && (c === cells.length - 1 || /action|manage|control/i.test(colLabel) || cleanText(td.textContent) === cleanText(Array.prototype.map.call(cellButtons, function(b){return b.textContent;}).join(' ')))) {
          for (var b = 0; b < cellButtons.length; b++) {
            var btn = extractButton(cellButtons[b]);
            if (btn) actions.push(btn);
          }
          continue;
        }

        var cellText = cleanText(td.innerText || td.textContent);
        if (!cellText) continue;

        if (!title && c === 0) {
          // Split multi-line first cell into title + subtitle if separated by newline
          var rawLines = String(td.innerText || td.textContent || '')
            .split('\n')
            .map(cleanText)
            .filter(Boolean);
          title = rawLines[0] || cellText;
          if (rawLines.length > 1) subtitle = rawLines.slice(1).join(' · ');
          if (!rowClickId && rowClickEl && td.contains(rowClickEl) && !actions.some(function(a){return a.id === getHelmId(rowClickEl);})) {
            rowClickId = getHelmId(rowClickEl);
          }
          continue;
        }

        if (!status && (/state|status|health|result/i.test(colLabel) || td.querySelector('.badge, .status, .pf-v5-c-label, .pf-v6-c-label'))) {
          status = cellText.slice(0, 40);
          var badgeEl = td.querySelector('.badge, .status, .pf-v5-c-label, .pf-v6-c-label') || td;
          statusTone = detectTone(status, badgeEl.className);
          continue;
        }

        fields.push({
          label: colLabel || ('Col ' + (c + 1)),
          value: cellText.slice(0, 140),
        });
      }

      if (title || fields.length > 0 || actions.length > 0 || toggles.length > 0) {
        rows.push({
          id: getHelmId(tr),
          title: title || (fields[0] ? fields[0].value : 'Item ' + (rows.length + 1)),
          subtitle: subtitle || undefined,
          status: status || undefined,
          statusTone: statusTone,
          fields: fields,
          toggles: toggles,
          actions: actions,
          rowClickId: rowClickId || undefined,
        });
      }
    }

    var emptyText = '';
    var parent = tableEl.parentElement;
    if (rows.length === 0 && parent) {
      var emptyEl = parent.parentElement && parent.parentElement.querySelector('.empty, .pf-v5-c-empty-state, .pf-v6-c-empty-state, [data-empty]');
      if (emptyEl && isVisible(emptyEl)) {
        emptyText = cleanText(emptyEl.innerText || emptyEl.textContent).slice(0, 200);
      }
    }

    return {
      type: 'table',
      id: getHelmId(tableEl),
      rows: rows,
      emptyText: emptyText || undefined,
    };
  }

  function extractContainerContent(rootEl, claimed) {
    var sections = [];

    // 1. Tables
    var tables = rootEl.querySelectorAll('table');
    for (var i = 0; i < tables.length; i++) {
      if (claimed.has(tables[i])) continue;
      if (tables[i].closest('dialog, .modal, [role="dialog"], .pf-v5-c-modal-box, .pf-v6-c-modal-box') && rootEl === document.body) {
        continue;
      }
      var tbl = extractTable(tables[i], claimed);
      if (tbl && (tbl.rows.length > 0 || tbl.emptyText)) {
        sections.push(tbl);
      }
    }

    // 2. PatternFly / Bootstrap Data Lists & Cards (not containing tables)
    var cards = rootEl.querySelectorAll('.card, .pf-v5-c-card, .pf-v6-c-card, .pf-v5-c-data-list__item, .pf-v6-c-data-list__item');
    var metricItems = [];
    for (var c = 0; c < cards.length; c++) {
      var card = cards[c];
      if (!isVisible(card) || claimed.has(card)) continue;
      if (card.closest('dialog, .modal, [role="dialog"], .pf-v5-c-modal-box, .pf-v6-c-modal-box') && rootEl === document.body) continue;
      if (card.querySelector('table')) continue;
      var hasNestedCard = card.querySelector('.card, .pf-v5-c-card, .pf-v6-c-card');
      if (hasNestedCard) continue;

      var titleEl = card.querySelector('.card-title, .pf-v5-c-card__title, .pf-v6-c-card__title, h2, h3, h4, h5, strong');
      var cardTitle = titleEl ? cleanText(titleEl.innerText || titleEl.textContent) : '';
      var cardInputs = card.querySelectorAll('input, select, textarea');
      if (cardInputs.length > 0) continue; // handled as form

      var cardBtns = [];
      var rawBtns = card.querySelectorAll('button, a.btn');
      for (var b = 0; b < rawBtns.length; b++) {
        var btn = extractButton(rawBtns[b]);
        if (btn) cardBtns.push(btn);
      }

      var rawLines = String(card.innerText || '')
        .split('\n')
        .map(cleanText)
        .filter(Boolean);
      if (rawLines.length === 0) continue;

      // Compact KPI card heuristic (2-3 short lines, no buttons)
      if (rawLines.length <= 3 && cardBtns.length === 0 && rawLines.join(' ').length < 90) {
        claimed.add(card);
        metricItems.push({
          id: getHelmId(card),
          label: rawLines[0],
          value: rawLines[1] || '',
          detail: rawLines[2] || undefined,
          tone: detectTone(rawLines.join(' '), card.className),
        });
        continue;
      }

      claimed.add(card);
      var bodyLines = rawLines.filter(function (l) {
        return l !== cardTitle && !cardBtns.some(function (x) { return x.label === l; });
      });
      sections.push({
        type: 'card',
        id: getHelmId(card),
        title: cardTitle || rawLines[0],
        lines: bodyLines.slice(0, 8),
        actions: cardBtns.slice(0, 6),
      });
    }

    if (metricItems.length > 0) {
      sections.unshift({
        type: 'metrics',
        id: 'metrics-grid',
        items: metricItems.slice(0, 12),
      });
    }

    // 3. Forms & standalone control groups
    var forms = rootEl.querySelectorAll('form');
    for (var f = 0; f < forms.length; f++) {
      var form = forms[f];
      if (!isVisible(form) || claimed.has(form)) continue;
      if (form.closest('dialog, .modal, [role="dialog"], .pf-v5-c-modal-box, .pf-v6-c-modal-box') && rootEl === document.body) continue;
      if (form.closest('.toolbar, .filter-tools, .pf-v5-c-toolbar, .pf-v6-c-toolbar')) continue;

      var formFields = [];
      var inputs = form.querySelectorAll('input, select, textarea');
      for (var inp = 0; inp < inputs.length; inp++) {
        var fd = extractField(inputs[inp]);
        if (fd) {
          formFields.push(fd);
          claimed.add(inputs[inp]);
        }
      }
      var formBtns = [];
      var fButtons = form.querySelectorAll('button, input[type="submit"]');
      for (var fb = 0; fb < fButtons.length; fb++) {
        var bObj = extractButton(fButtons[fb]);
        if (bObj) {
          formBtns.push(bObj);
          claimed.add(fButtons[fb]);
        }
      }
      if (formFields.length > 0 || formBtns.length > 0) {
        claimed.add(form);
        var heading = form.querySelector('h2, h3, h4, legend');
        sections.push({
          type: 'form',
          id: getHelmId(form),
          title: heading ? cleanText(heading.innerText || heading.textContent) : undefined,
          fields: formFields,
          actions: formBtns,
        });
      }
    }

    // 4. Progress bars & Preformatted Logs / Output
    var logs = rootEl.querySelectorAll('pre, .log-output, .terminal-output');
    for (var l = 0; l < logs.length; l++) {
      var pre = logs[l];
      if (!isVisible(pre) || claimed.has(pre)) continue;
      if (pre.closest('dialog, .modal, [role="dialog"], .pf-v5-c-modal-box, .pf-v6-c-modal-box') && rootEl === document.body) continue;
      var txt = String(pre.innerText || pre.textContent || '').trim();
      if (!txt) continue;
      claimed.add(pre);
      sections.push({
        type: 'log',
        id: getHelmId(pre),
        text: txt.slice(-12000),
      });
    }

    var progressEls = rootEl.querySelectorAll('progress, [role="progressbar"]');
    for (var p = 0; p < progressEls.length; p++) {
      var pr = progressEls[p];
      if (!isVisible(pr) || claimed.has(pr)) continue;
      if (pr.closest('dialog, .modal, [role="dialog"], .pf-v5-c-modal-box, .pf-v6-c-modal-box') && rootEl === document.body) continue;
      var val = parseFloat(pr.getAttribute('aria-valuenow') || pr.value || '0');
      var max = parseFloat(pr.getAttribute('aria-valuemax') || pr.max || '100') || 100;
      if (!isNaN(val)) {
        claimed.add(pr);
        sections.push({
          type: 'progress',
          id: getHelmId(pr),
          value: Math.max(0, Math.min(100, Math.round((val / max) * 100))),
          label: cleanText(pr.getAttribute('aria-label') || pr.textContent || '') || undefined,
        });
      }
    }

    return sections;
  }

  function extractModal() {
    var candidates = document.querySelectorAll(
      'dialog[open], .modal.show, .pf-v5-c-modal-box, .pf-v6-c-modal-box, [role="dialog"], [role="alertdialog"]'
    );
    var activeModal = null;
    for (var i = candidates.length - 1; i >= 0; i--) {
      if (isVisible(candidates[i])) {
        activeModal = candidates[i];
        break;
      }
    }
    if (!activeModal) return null;

    var titleEl = activeModal.querySelector(
      '.modal-title, .pf-v5-c-modal-box__title-text, .pf-v6-c-modal-box__title-text, h1, h2, h3, header strong'
    );
    var closeEl = activeModal.querySelector(
      '.btn-close, [aria-label="Close"], [aria-label="close"], .pf-v5-c-modal-box__close button, .pf-v6-c-modal-box__close button'
    );

    var modalClaimed = new Set();
    var fields = [];
    var inputs = activeModal.querySelectorAll('input, select, textarea');
    for (var j = 0; j < inputs.length; j++) {
      var f = extractField(inputs[j]);
      if (f) {
        fields.push(f);
        modalClaimed.add(inputs[j]);
      }
    }

    var actions = [];
    var btns = activeModal.querySelectorAll('button, input[type="submit"]');
    for (var b = 0; b < btns.length; b++) {
      if (btns[b] === closeEl) continue;
      if (btns[b].closest('table')) continue;
      var btn = extractButton(btns[b]);
      if (btn) actions.push(btn);
    }

    var paragraphs = [];
    var pEls = activeModal.querySelectorAll('p, .alert, [role="alert"]');
    for (var p = 0; p < pEls.length; p++) {
      if (!isVisible(pEls[p])) continue;
      var t = cleanText(pEls[p].innerText || pEls[p].textContent);
      if (t) paragraphs.push(t.slice(0, 400));
    }

    var tables = [];
    var tblEls = activeModal.querySelectorAll('table');
    for (var ti = 0; ti < tblEls.length; ti++) {
      var tbl = extractTable(tblEls[ti], modalClaimed);
      if (tbl && tbl.rows.length > 0) tables.push(tbl);
    }

    var logs = [];
    var preEls = activeModal.querySelectorAll('pre');
    for (var li = 0; li < preEls.length; li++) {
      if (!isVisible(preEls[li])) continue;
      var lt = String(preEls[li].innerText || preEls[li].textContent || '').trim();
      if (lt) logs.push(lt.slice(-8000));
    }

    return {
      id: getHelmId(activeModal),
      title: titleEl ? cleanText(titleEl.innerText || titleEl.textContent) : 'Dialog',
      closeId: closeEl ? getHelmId(closeEl) : undefined,
      paragraphs: paragraphs.slice(0, 6),
      fields: fields,
      tables: tables,
      logs: logs,
      actions: actions.slice(0, 8),
    };
  }

  function extractOpenMenu() {
    var menus = document.querySelectorAll(
      '[role="menu"], .dropdown-menu.show, .pf-v5-c-menu, .pf-v6-c-menu'
    );
    for (var i = menus.length - 1; i >= 0; i--) {
      if (!isVisible(menus[i])) continue;
      if (menus[i].closest('nav')) continue;
      var rawItems = menus[i].querySelectorAll('[role="menuitem"], .dropdown-item, button, a');
      var items = [];
      for (var j = 0; j < rawItems.length; j++) {
        var btn = extractButton(rawItems[j]);
        if (btn) items.push(btn);
      }
      if (items.length > 0) {
        return {
          id: getHelmId(menus[i]),
          items: items.slice(0, 14),
        };
      }
    }
    return null;
  }

  function extractSnapshot() {
    var root = document.documentElement;
    var body = document.body;
    if (!body) {
      return { title: document.title || 'Plugin', loading: true, tabs: [], alerts: [], toolbar: { searches: [], filterGroups: [], actions: [] }, sections: [], modal: null, openMenu: null, hasComplexWidgets: false };
    }

    var isBootLoading =
      root.classList.contains('hangar-loading') ||
      cleanText(body.innerText || '').length === 0;

    var claimed = new Set();

    // Title & status badge
    var h1 = body.querySelector('h1');
    var title = cleanText((h1 && isVisible(h1) ? h1.innerText : '') || document.title || 'Plugin');
    var statusEl = body.querySelector('#connection, [role="status"], .connection-status');
    var statusText = statusEl && isVisible(statusEl) ? cleanText(statusEl.innerText || statusEl.textContent).slice(0, 48) : '';
    var statusTone = statusText ? detectTone(statusText, statusEl ? statusEl.className : '') : 'neutral';

    // Tabs / Navigation
    var tabs = [];
    var navContainers = body.querySelectorAll(
      'nav, [role="tablist"], .nav-pills, .nav-tabs, .pf-v5-c-tabs, .pf-v6-c-tabs'
    );
    for (var n = 0; n < navContainers.length; n++) {
      var nav = navContainers[n];
      if (!isVisible(nav)) continue;
      if (nav.closest('dialog, .modal, [role="dialog"]')) continue;
      var tabEls = nav.querySelectorAll('button, a, [role="tab"]');
      for (var t = 0; t < tabEls.length; t++) {
        var tb = extractButton(tabEls[t]);
        if (tb && !tabs.some(function (x) { return x.id === tb.id; })) {
          tabs.push({
            id: tb.id,
            label: tb.label,
            active: tb.active,
            disabled: tb.disabled,
          });
          claimed.add(tabEls[t]);
        }
      }
      if (tabs.length > 0) break; // primary tab strip
    }

    // Alerts
    var alerts = [];
    var alertEls = body.querySelectorAll('[role="alert"], .alert, .notice, .pf-v5-c-alert, .pf-v6-c-alert');
    for (var a = 0; a < alertEls.length; a++) {
      var al = alertEls[a];
      if (!isVisible(al) || al.closest('dialog, .modal, [role="dialog"]')) continue;
      var txt = cleanText(al.innerText || al.textContent);
      if (!txt) continue;
      var dismissBtn = al.querySelector('.btn-close, [aria-label*="Close"], [aria-label*="Dismiss"]');
      alerts.push({
        id: getHelmId(al),
        severity: detectTone(txt, al.className),
        text: txt.slice(0, 280),
        dismissId: dismissBtn ? getHelmId(dismissBtn) : undefined,
      });
      claimed.add(al);
    }

    // Toolbar: Search inputs, filter button groups, primary top actions
    var searches = [];
    var searchEls = body.querySelectorAll('input[type="search"], .toolbar input[type="text"], .pf-v5-c-toolbar input, .pf-v6-c-toolbar input');
    for (var s = 0; s < searchEls.length; s++) {
      var se = searchEls[s];
      if (!isVisible(se) || se.closest('dialog, .modal, [role="dialog"]')) continue;
      var sf = extractField(se);
      if (sf) {
        searches.push(sf);
        claimed.add(se);
      }
    }

    var filterGroups = [];
    var groupEls = body.querySelectorAll('[role="group"], .filters, .btn-group');
    for (var g = 0; g < groupEls.length; g++) {
      var grp = groupEls[g];
      if (!isVisible(grp) || grp.closest('dialog, .modal, [role="dialog"], table')) continue;
      var gBtns = [];
      var rawGB = grp.querySelectorAll('button');
      for (var gb = 0; gb < rawGB.length; gb++) {
        if (claimed.has(rawGB[gb])) continue;
        var bo = extractButton(rawGB[gb]);
        if (bo) {
          gBtns.push(bo);
          claimed.add(rawGB[gb]);
        }
      }
      if (gBtns.length >= 2) {
        filterGroups.push({
          id: getHelmId(grp),
          items: gBtns,
        });
      }
    }

    var toolbarActions = [];
    var toolAreas = body.querySelectorAll('.toolbar, .tools, .history-tools, .pf-v5-c-toolbar, .pf-v6-c-toolbar, header, .page-head, .hangar-header');
    for (var ta = 0; ta < toolAreas.length; ta++) {
      var area = toolAreas[ta];
      if (!isVisible(area) || area.closest('dialog, .modal, [role="dialog"]')) continue;
      var tBtns = area.querySelectorAll('button, a.btn');
      for (var tb2 = 0; tb2 < tBtns.length; tb2++) {
        if (claimed.has(tBtns[tb2])) continue;
        var b2 = extractButton(tBtns[tb2]);
        if (b2 && !toolbarActions.some(function (x) { return x.id === b2.id; })) {
          toolbarActions.push(b2);
          claimed.add(tBtns[tb2]);
        }
      }
    }

    var sections = extractContainerContent(body, claimed);

    // Fallback: collect remaining top-level standalone buttons if page has very few sections
    if (sections.length === 0 && toolbarActions.length === 0) {
      var allBtns = body.querySelectorAll('button');
      for (var ab = 0; ab < allBtns.length; ab++) {
        if (claimed.has(allBtns[ab]) || allBtns[ab].closest('dialog, .modal, [role="dialog"]')) continue;
        var b3 = extractButton(allBtns[ab]);
        if (b3) toolbarActions.push(b3);
      }
    }

    // Detect complex interactive widgets (canvas, xterm, VNC, large charts)
    var hasComplexWidgets = false;
    var complexEls = body.querySelectorAll('canvas, .xterm, iframe');
    for (var cx = 0; cx < complexEls.length; cx++) {
      if (isVisible(complexEls[cx])) {
        hasComplexWidgets = true;
        break;
      }
    }

    return {
      title: title,
      statusText: statusText || undefined,
      statusTone: statusTone,
      loading: isBootLoading,
      tabs: tabs.slice(0, 12),
      alerts: alerts.slice(0, 4),
      toolbar: {
        searches: searches.slice(0, 2),
        filterGroups: filterGroups.slice(0, 3),
        actions: toolbarActions.slice(0, 8),
      },
      sections: sections.slice(0, 24),
      modal: extractModal(),
      openMenu: extractOpenMenu(),
      hasComplexWidgets: hasComplexWidgets,
      url: window.location.pathname,
    };
  }

  function pushSnapshot(force) {
    try {
      var snap = extractSnapshot();
      var json = JSON.stringify(snap);
      if (!force && json === lastSerialized) return;
      lastSerialized = json;
      if (window.HelmPluginBridge && typeof window.HelmPluginBridge.postSnapshot === 'function') {
        window.HelmPluginBridge.postSnapshot(json);
      }
    } catch (_) {}
  }

  function scheduleSnapshot(delayMs) {
    if (scheduledTimer) window.clearTimeout(scheduledTimer);
    scheduledTimer = window.setTimeout(function () {
      scheduledTimer = null;
      pushSnapshot(false);
    }, delayMs || 90);
  }

  // Bidirectional command executor invoked by MainActivity from Helm UI
  window.__helmExec = function (cmdJson) {
    try {
      var cmd = typeof cmdJson === 'string' ? JSON.parse(cmdJson) : cmdJson;
      if (!cmd || !cmd.type) return;

      if (cmd.type === 'refreshSnapshot') {
        pushSnapshot(true);
        return;
      }

      var el = cmd.id ? (nodeById.get(cmd.id) || document.querySelector('[data-helm-id="' + cmd.id + '"]')) : null;
      if (!el) return;

      if (cmd.type === 'click') {
        try { el.focus(); } catch (_) {}
        el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
        el.click();
      } else if (cmd.type === 'setValue') {
        var val = cmd.value != null ? String(cmd.value) : '';
        var proto =
          el.tagName === 'TEXTAREA'
            ? HTMLTextAreaElement.prototype
            : el.tagName === 'SELECT'
            ? HTMLSelectElement.prototype
            : HTMLInputElement.prototype;
        var descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
        if (descriptor && descriptor.set) {
          descriptor.set.call(el, val);
        } else {
          el.value = val;
        }
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else if (cmd.type === 'setChecked') {
        var nextChecked = Boolean(cmd.checked);
        if (Boolean(el.checked) !== nextChecked) {
          el.click();
          if (Boolean(el.checked) !== nextChecked) {
            el.checked = nextChecked;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
          }
        }
      } else if (cmd.type === 'submit') {
        var form = el.tagName === 'FORM' ? el : el.closest('form');
        if (form) {
          if (typeof form.requestSubmit === 'function') form.requestSubmit();
          else form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        }
      }

      scheduleSnapshot(60);
      window.setTimeout(function () { pushSnapshot(false); }, 350);
    } catch (_) {}
  };

  function bootObserver() {
    enforceDarkTheme();
    var observer = new MutationObserver(function () {
      scheduleSnapshot(90);
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true,
      attributeFilter: ['class', 'hidden', 'open', 'disabled', 'aria-pressed', 'aria-selected', 'aria-current', 'aria-expanded', 'aria-valuenow', 'style'],
    });

    document.addEventListener('change', function () { scheduleSnapshot(50); }, true);
    document.addEventListener('click', function () { scheduleSnapshot(80); }, true);

    pushSnapshot(true);
    window.setTimeout(function () { pushSnapshot(true); }, 300);
    window.setTimeout(function () { pushSnapshot(true); }, 1000);
    window.setTimeout(function () { pushSnapshot(true); }, 2500);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootObserver, { once: true });
  } else {
    bootObserver();
  }
  window.addEventListener('load', function () {
    enforceDarkTheme();
    pushSnapshot(true);
  });
})();
