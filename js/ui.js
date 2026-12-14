(function (global) {
  'use strict';
  const QC = global.QC || (global.QC = {});

  const PHOTO_SECTIONS = [
    { key: 'sealing', label: 'Sealing', title: '📸 Sealing Condition Photos' },
    { key: 'weight', label: 'Weight', title: '⚖️ FG Net Weight Photos' },
    { key: 'stencil', label: 'Stencil', title: '🏷️ Stencilling Photos' },
    { key: 'paper', label: 'Paper', title: '📦 Paper Bag Code & Lot Photos' }
  ];

  let toastTimer = null;
  let toastUndoFn = null;

  function showToast(msg, undoFn) {
    const el = document.getElementById('toast');
    if (!el) return;
    clearTimeout(toastTimer);
    toastUndoFn = typeof undoFn === 'function' ? undoFn : null;
    if (toastUndoFn) {
      el.innerHTML = `<span>${QC.esc(msg)}</span><button type="button" class="toast-undo" data-action="toast-undo">Undo</button>`;
    } else {
      el.textContent = msg;
    }
    el.classList.add('show');
    toastTimer = setTimeout(() => {
      el.classList.remove('show');
      toastUndoFn = null;
    }, toastUndoFn ? 4800 : 2400);
  }

  function triggerToastUndo() {
    if (toastUndoFn) {
      const fn = toastUndoFn;
      toastUndoFn = null;
      clearTimeout(toastTimer);
      const el = document.getElementById('toast');
      if (el) el.classList.remove('show');
      fn();
    }
  }

  function updateEMLSizeBadge(state, settings) {
    const badge = document.getElementById('emlSizeBadge');
    if (!badge) return;
    const bytes = QC.estimateEMLBytes(state);
    badge.textContent = 'EML: ' + QC.formatBytes(bytes);
    const warnLimit = ((settings && settings.emlWarnMB) || 15) * 1048576;
    badge.classList.toggle('danger', bytes >= warnLimit);
    badge.classList.toggle('warn', bytes >= warnLimit * 0.8 && bytes < warnLimit);
    badge.title = `Estimated EML size (warning limit: ${(settings && settings.emlWarnMB) || 15} MB)`;
  }

  function updateTabWarnings(state) {
    [1, 2].forEach(n => {
      const el = document.getElementById('warn-line' + n);
      if (!el) return;
      if (!state.activeLines[n]) {
        el.style.display = 'none';
        return;
      }
      const trayCount = (state['line' + n] || []).reduce((acc, wo) => acc + (wo.tray ? wo.tray.length : 0), 0);
      if (trayCount > 0) {
        el.textContent = String(trayCount);
        el.style.display = 'inline-flex';
        el.title = `${trayCount} unassigned photo(s) in tray`;
      } else {
        el.style.display = 'none';
      }
    });
  }

  function updateLineTogglesUI(state) {
    [1, 2].forEach(n => {
      const on = !!(state.activeLines && state.activeLines[n]);
      const sw = document.getElementById('sw-line' + n);
      const dot = document.getElementById('dot-line' + n);
      const grp = document.getElementById('tabGrp-line' + n);
      const btn = document.getElementById('tabBtn-line' + n);
      const mdBox = document.getElementById('md-line' + n + '-box');
      const sealWrap = document.getElementById('seal-t' + n + '-wrap');
      const sifterWrap = document.getElementById('sifter-t' + n + '-wrap');

      if (sw) sw.setAttribute('aria-checked', String(on));
      if (dot) dot.classList.toggle('on', on);
      if (grp) grp.classList.toggle('disabled-tab', !on);
      if (btn) btn.setAttribute('aria-disabled', String(!on));
      if (mdBox) mdBox.style.display = on ? 'block' : 'none';
      if (sealWrap) sealWrap.style.display = on ? 'block' : 'none';
      if (sifterWrap) sifterWrap.style.display = on ? 'block' : 'none';
    });
    updateTabWarnings(state);
  }

  function updateInlineValidationUI(state) {
    // Sealing temp range alerts
    const tempAlert = document.getElementById('sealTempAlert');
    const outMessages = [];
    [1, 2].forEach(n => {
      const inp = document.getElementById('sealTemp' + n);
      if (!inp) return;
      const out = state.activeLines[n] && QC.isTempOutOfRange(state.sealing['t' + n], state.sealing.limit);
      inp.classList.toggle('input-warn', !!out);
      if (out) outMessages.push(`Line ${n} (${state.sealing['t' + n]}°C)`);
    });
    if (tempAlert) {
      if (outMessages.length) {
        tempAlert.style.display = 'flex';
        tempAlert.textContent = `⚠️ Out of limit (${state.sealing.limit}°C): ${outMessages.join(', ')}`;
      } else {
        tempAlert.style.display = 'none';
      }
    }

    // Metal Detector Fail remarks alert
    [1, 2].forEach(n => {
      const md = state.md['l' + n];
      const remInp = document.getElementById(`md${n}-rem`);
      if (!remInp || !md) return;
      const needRem = md.ok === 'x' && (!md.rem || md.rem.trim().toUpperCase() === 'NIL');
      remInp.classList.toggle('input-warn', needRem);
    });

    // Empty recipients reminder
    const recipHint = document.getElementById('recipEmptyAlert');
    if (recipHint) {
      recipHint.style.display = !(state.to || '').trim() ? 'flex' : 'none';
    }
  }

  function getActiveLineWOs(state, settings) {
    const out = [];
    const pref = (settings && settings.woPrefix) || 'PRD26-0';
    [1, 2].forEach(n => {
      if (!state.activeLines[n]) return;
      (state['line' + n] || []).forEach(wo => {
        const num = (wo.woNo || '').trim();
        if (num && num !== pref && !out.includes(num)) out.push(num);
      });
    });
    return out;
  }

  function renderOps(state, settings) {
    const esc = QC.esc;
    const activeWOs = getActiveLineWOs(state, settings);

    ['batching', 'weighing', 'labelling'].forEach(key => {
      const box = document.getElementById('list-' + key);
      if (!box) return;
      const arr = (state.ops && state.ops[key]) || [];
      const suggestions = activeWOs.filter(w => !arr.map(x => String(x || '').trim()).includes(w));

      let html = '';
      if (!arr.length) {
        html += `<div style="font-size:12px;color:var(--muted);margin-bottom:6px;">None added (will be omitted)</div>`;
      } else {
        html += arr.map((val, idx) => `
          <div class="dyn-row">
            <input type="text" id="op-${key}-${idx}" value="${esc(val)}" placeholder="${esc(settings.woPrefix)}XXX"
              aria-label="${esc(key)} work order ${idx + 1}"
              data-op-key="${key}" data-op-idx="${idx}">
            <button type="button" class="btn-x" aria-label="Remove ${esc(key)} work order ${idx + 1}"
              data-action="remove-op" data-op-key="${key}" data-op-idx="${idx}">×</button>
          </div>
        `).join('');
      }
      if (suggestions.length) {
        html += `<div class="chips" style="margin:4px 0 6px 0;">
          ${suggestions.map(w => `
            <button type="button" class="chip subtle" data-action="quick-add-op" data-op-key="${key}" data-wo-no="${esc(w)}">+ ${esc(w)}</button>
          `).join('')}
        </div>`;
      }
      box.innerHTML = html;
    });
  }

  function renderAllGeneral(state, settings) {
    document.getElementById('reportDate').value = state.date;
    document.getElementById('btnDay').classList.toggle('active', state.shift === 'DAY');
    document.getElementById('btnDay').setAttribute('aria-pressed', String(state.shift === 'DAY'));
    document.getElementById('btnNight').classList.toggle('active', state.shift === 'NIGHT');
    document.getElementById('btnNight').setAttribute('aria-pressed', String(state.shift === 'NIGHT'));
    document.getElementById('reportTo').value = state.to !== undefined ? state.to : settings.to;
    document.getElementById('reportCc').value = state.cc !== undefined ? state.cc : settings.cc;
    document.getElementById('highlightsInput').value = state.highlights;
    document.getElementById('sifterSummary').value = state.sifter.summary;
    document.getElementById('sifterTime1').value = state.sifter.t1;
    document.getElementById('sifterTime2').value = state.sifter.t2;

    ['l1', 'l2'].forEach((lk, i) => {
      const n = i + 1;
      document.getElementById(`md${n}-ok`).value = state.md[lk].ok;
      document.getElementById(`md${n}-rej`).value = state.md[lk].rej;
      document.getElementById(`md${n}-re5`).value = state.md[lk].re5;
      document.getElementById(`md${n}-rem`).value = state.md[lk].rem;
      document.getElementById(`md${n}-tot`).value = state.md[lk].tot;
    });
    document.getElementById('sealTemp1').value = state.sealing.t1;
    document.getElementById('sealTemp2').value = state.sealing.t2;
    document.getElementById('sealLimit').value = state.sealing.limit;
    renderOps(state, settings);
    updateLineTogglesUI(state);
    updateInlineValidationUI(state);
  }

  function buildBatchRowsHTML(lineNum, idx, wo) {
    const esc = QC.esc;
    return (wo.batches || []).map((b, bi) => `
      <div class="batch-row">
        <input type="text" id="bstart-${lineNum}-${idx}-${bi}" value="${esc(b.start)}" placeholder="Start (e.g. 1)"
          aria-label="Batch start ${bi + 1}"
          data-batch-field="start" data-line="${lineNum}" data-wo="${idx}" data-bi="${bi}">
        <span style="font-weight:800;color:var(--muted);" aria-hidden="true">–</span>
        <input type="text" id="bend-${lineNum}-${idx}-${bi}" value="${esc(b.end)}" placeholder="End (e.g. 10)"
          aria-label="Batch end ${bi + 1}"
          data-batch-field="end" data-line="${lineNum}" data-wo="${idx}" data-bi="${bi}">
        ${wo.batches.length > 1
          ? `<button type="button" class="btn-x" aria-label="Remove batch range" data-action="remove-batch" data-line="${lineNum}" data-wo="${idx}" data-bi="${bi}">×</button>`
          : `<div></div>`}
      </div>
    `).join('');
  }

  function buildPhotoSectionHTML(lineNum, idx, wo, secDef) {
    const esc = QC.esc;
    const sec = secDef.key;
    const arr = (wo.photos && wo.photos[sec]) || [];
    const moveOptions = [
      ...PHOTO_SECTIONS.filter(s => s.key !== sec).map(s => `<option value="${s.key}">→ ${esc(s.label)}</option>`),
      `<option value="tray">→ Tray</option>`
    ].join('');

    return `
      <div class="photo-sec">
        <div class="photo-sec-head">
          <span class="photo-sec-title">${secDef.title} (${arr.length})</span>
          <button type="button" class="btn-upload-sm" data-action="direct-upload" data-line="${lineNum}" data-wo="${idx}" data-sec="${sec}">+ Add</button>
        </div>
        ${arr.length ? `
          <div class="photo-stack">
            ${arr.map((p, pi) => {
              const kb = Math.max(1, Math.round(QC.dataUrlBase64Bytes(p.dataUrl) / 1024));
              return `
              <div class="photo-card">
                <div class="photo-card-top">
                  <button type="button" class="photo-thumb-btn" aria-label="View photo ${pi + 1} full screen"
                    data-action="open-lightbox" data-kind="section" data-line="${lineNum}" data-wo="${idx}" data-sec="${sec}" data-pi="${pi}">
                    <img src="${p.dataUrl}" alt="${esc(secDef.label)} photo ${pi + 1}">
                  </button>
                  <div class="photo-card-info">
                    <div class="photo-meta-row">
                      <span class="photo-num-badge">#${pi + 1}</span>
                      <span class="photo-size-tag">~${kb} KB${p.cropMeta ? ' • Cropped' : ''}</span>
                    </div>
                    <div class="photo-card-btns">
                      ${arr.length > 1 ? `
                        <button type="button" class="pbtn" ${pi === 0 ? 'disabled' : ''} data-action="move-photo" data-line="${lineNum}" data-wo="${idx}" data-sec="${sec}" data-pi="${pi}" data-dir="-1">↑</button>
                        <button type="button" class="pbtn" ${pi === arr.length - 1 ? 'disabled' : ''} data-action="move-photo" data-line="${lineNum}" data-wo="${idx}" data-sec="${sec}" data-pi="${pi}" data-dir="1">↓</button>
                      ` : ''}
                      <button type="button" class="pbtn" data-action="crop-photo" data-kind="section" data-line="${lineNum}" data-wo="${idx}" data-sec="${sec}" data-pi="${pi}">✂️ Crop</button>
                      <select class="pmove-select" aria-label="Move photo to another section"
                        data-action="reassign-photo" data-line="${lineNum}" data-wo="${idx}" data-sec="${sec}" data-pi="${pi}">
                        <option value="" selected>Move…</option>
                        ${moveOptions}
                      </select>
                      <button type="button" class="pbtn del" aria-label="Delete photo ${pi + 1}"
                        data-action="delete-photo" data-line="${lineNum}" data-wo="${idx}" data-sec="${sec}" data-pi="${pi}">🗑️</button>
                    </div>
                  </div>
                </div>
              </div>`;
            }).join('')}
          </div>
        ` : ''}
      </div>
    `;
  }

  function renderLine(state, settings, lineNum, selectedTray) {
    const esc = QC.esc;
    const list = state['line' + lineNum] || [];
    const container = document.getElementById('wo-list-line' + lineNum);
    if (!container) return;

    // Preserve horizontal scroll positions of tray strips before re-render
    const savedTrayScrolls = {};
    container.querySelectorAll('.tray-strip[data-wo]').forEach(el => {
      savedTrayScrolls[el.dataset.wo] = el.scrollLeft;
    });

    container.innerHTML = list.map((wo, idx) => {
      if (!wo.tray) wo.tray = [];
      const trayCount = wo.tray.length;
      const assignedCount = PHOTO_SECTIONS.reduce((acc, s) => acc + ((wo.photos && wo.photos[s.key]) ? wo.photos[s.key].length : 0), 0);
      const summaryParts = [
        (wo.woNo || '').trim() || 'No W/O',
        (wo.prodLeft || '').trim() || 'No product',
        `${assignedCount} photo${assignedCount === 1 ? '' : 's'}`
      ];
      if (trayCount > 0) summaryParts.push(`⚠️ ${trayCount} in tray`);

      return `
      <div class="wo-card ${wo.collapsed ? 'collapsed' : ''}" id="wo-card-${lineNum}-${idx}">
        <div class="wo-head">
          <button type="button" class="wo-head-toggle" aria-expanded="${!wo.collapsed}"
            data-action="toggle-wo-collapse" data-line="${lineNum}" data-wo="${idx}">
            <div class="wo-head-top">
              <span class="wo-badge">LINE ${lineNum} • W/O #${idx + 1}</span>
              <span style="font-size:12px; color:var(--muted); font-weight:700;">${wo.collapsed ? '▸ Expand' : '▾'}</span>
            </div>
            <div class="wo-summary-line" id="wo-sum-${lineNum}-${idx}">${esc(summaryParts.join(' • '))}</div>
          </button>
          <div class="wo-head-actions">
            ${list.length > 1 ? `
              <button type="button" class="wo-act-btn" title="Move W/O up" aria-label="Move W/O up" ${idx === 0 ? 'disabled' : ''}
                data-action="move-wo" data-line="${lineNum}" data-wo="${idx}" data-dir="-1">↑</button>
              <button type="button" class="wo-act-btn" title="Move W/O down" aria-label="Move W/O down" ${idx === list.length - 1 ? 'disabled' : ''}
                data-action="move-wo" data-line="${lineNum}" data-wo="${idx}" data-dir="1">↓</button>
            ` : ''}
            <button type="button" class="wo-act-btn" title="Duplicate W/O (without photos)" aria-label="Duplicate work order"
              data-action="dup-wo" data-line="${lineNum}" data-wo="${idx}">⧉</button>
            ${list.length > 1 ? `
              <button type="button" class="wo-act-btn del" title="Remove W/O" aria-label="Remove work order"
                data-action="remove-wo" data-line="${lineNum}" data-wo="${idx}">×</button>
            ` : ''}
          </div>
        </div>

        <div class="wo-body">
          <div class="row-2">
            <div>
              <label class="lbl" for="wono-${lineNum}-${idx}">Work Order No.</label>
              <input type="text" id="wono-${lineNum}-${idx}" value="${esc(wo.woNo)}" placeholder="${esc(settings.woPrefix)}XXX"
                data-wo-field="woNo" data-line="${lineNum}" data-wo="${idx}">
            </div>
            <div>
              <label class="lbl" for="code-${lineNum}-${idx}">Code (Optional)</label>
              <input type="text" id="code-${lineNum}-${idx}" value="${esc(wo.code)}" placeholder="e.g. CC030"
                data-wo-field="code" data-line="${lineNum}" data-wo="${idx}">
            </div>
          </div>
          <div class="chips" style="margin-top:6px;">
            ${settings.codes.map(c => `<button type="button" class="chip ${wo.code === c ? 'active' : ''}" data-action="set-code" data-line="${lineNum}" data-wo="${idx}" data-val="${esc(c)}">${esc(c)}</button>`).join('')}
            ${wo.code ? `<button type="button" class="chip" data-action="set-code" data-line="${lineNum}" data-wo="${idx}" data-val="">Clear</button>` : ''}
          </div>

          <label class="lbl" for="prodL-${lineNum}-${idx}">Product Name (Left — Sealing Description)</label>
          <div class="chips">
            ${settings.prodPrefixes.map(p => `<button type="button" class="chip" data-action="apply-prod-prefix" data-line="${lineNum}" data-wo="${idx}" data-val="${esc(p)}">${esc(p)}</button>`).join('')}
          </div>
          <input type="text" id="prodL-${lineNum}-${idx}" value="${esc(wo.prodLeft)}" placeholder="GOLDLEAF SMP"
            data-wo-field="prodLeft" data-line="${lineNum}" data-wo="${idx}">

          <label class="lbl" for="prodR-${lineNum}-${idx}">Product Name (Right — Sealing Remark, Bold)</label>
          <input type="text" id="prodR-${lineNum}-${idx}" value="${esc(wo.prodRight)}" placeholder="GOLDLEAF SMP"
            data-wo-field="prodRight" data-line="${lineNum}" data-wo="${idx}">
          <div class="helper-note">
            Remark: Sealing machine and seal condition during <strong id="remPrev-${lineNum}-${idx}">${esc(wo.prodRight || '...')}</strong> production is good.
          </div>

          <label class="lbl" for="lot-${lineNum}-${idx}">Lot Number</label>
          <div class="chips">
            ${settings.lotPrefixes.map(lp => `<button type="button" class="chip" data-action="apply-lot-prefix" data-line="${lineNum}" data-wo="${idx}" data-val="${esc(lp)}">${esc(lp)}</button>`).join('')}
          </div>
          <input type="text" id="lot-${lineNum}-${idx}" value="${esc(wo.lotNo)}" placeholder="REG11899"
            data-wo-field="lotNo" data-line="${lineNum}" data-wo="${idx}">

          <label class="lbl">FG Sample Batch Ranges (enter numbers only, e.g. 1 → B001)</label>
          <div id="batches-${lineNum}-${idx}">
            ${buildBatchRowsHTML(lineNum, idx, wo)}
          </div>
          <button type="button" class="btn-add-sm" data-action="add-batch" data-line="${lineNum}" data-wo="${idx}">+ Add Batch Range</button>
          <div class="batch-preview" id="bprev-${lineNum}-${idx}">FG Sample: ${esc(QC.formatFGSampleLine(wo) || 'Enter Lot & Batch numbers...')}</div>

          <div class="row-2">
            <div>
              <label class="lbl" for="fgrem-${lineNum}-${idx}">FG Sample Remark</label>
              <input type="text" id="fgrem-${lineNum}-${idx}" value="${esc(wo.fgRemark)}"
                data-wo-field="fgRemark" data-line="${lineNum}" data-wo="${idx}">
            </div>
            <div>
              <label class="lbl" for="wt-${lineNum}-${idx}">Net Weight</label>
              <input type="text" id="wt-${lineNum}-${idx}" value="${esc(wo.weight)}"
                data-wo-field="weight" data-line="${lineNum}" data-wo="${idx}">
            </div>
          </div>
          <div class="chips" style="margin-top:6px;">
            ${['25 kgs', '20 kgs', '15 kgs', '10 kgs'].map(w => `<button type="button" class="chip ${wo.weight === w ? 'active' : ''}" data-action="set-weight" data-line="${lineNum}" data-wo="${idx}" data-val="${w}">${w}</button>`).join('')}
          </div>

          <!-- ONE-SHOT UPLOAD + DRAG-AND-DROP TRAY -->
          <div class="oneshot-box">
            <button type="button" class="btn-oneshot" data-action="oneshot-upload" data-line="${lineNum}" data-wo="${idx}">
              📸 + Upload All Photos (One-Shot)
            </button>
            ${trayCount > 0 ? `
              <div class="tray-wrap">
                <div class="tray-head">
                  <span>⚠️ UNASSIGNED TRAY (${trayCount} left)</span>
                  <span style="font-weight:600; color:var(--muted);">Drag to box, or tap to select</span>
                </div>
                <div class="tray-strip" data-wo="${idx}">
                  ${wo.tray.map((p, ti) => {
                    const isSel = selectedTray && selectedTray.lineNum === lineNum && selectedTray.idx === idx && selectedTray.ti === ti;
                    return `
                      <div class="tray-thumb ${isSel ? 'selected' : ''}"
                        data-tray-thumb="1" data-line="${lineNum}" data-wo="${idx}" data-ti="${ti}">
                        <img src="${p.dataUrl}" alt="Unassigned photo ${ti + 1}">
                        <span class="drag-tag">${isSel ? 'Tap box / view' : '✥ Drag'}</span>
                        <button type="button" class="tray-crop" title="Crop photo" aria-label="Crop tray photo ${ti + 1}"
                          data-action="crop-photo" data-kind="tray" data-line="${lineNum}" data-wo="${idx}" data-ti="${ti}">✂</button>
                        <button type="button" class="tray-del" title="Remove photo" aria-label="Remove tray photo ${ti + 1}"
                          data-action="delete-tray" data-line="${lineNum}" data-wo="${idx}" data-ti="${ti}">×</button>
                      </div>`;
                  }).join('')}
                </div>
                <div class="drop-grid">
                  ${PHOTO_SECTIONS.map(s => `
                    <button type="button" class="drop-zone" data-action="assign-selected"
                      data-drop-line="${lineNum}" data-drop-wo="${idx}" data-drop-sec="${s.key}">
                      <div class="drop-zone-title">${s.title.split(' ')[0]} ${s.label} (${wo.photos[s.key].length})</div>
                      <div class="drop-zone-sub">Drop or tap</div>
                    </button>
                  `).join('')}
                </div>
              </div>
            ` : ''}
          </div>

          ${PHOTO_SECTIONS.map(secDef => buildPhotoSectionHTML(lineNum, idx, wo, secDef)).join('')}
        </div>
      </div>`;
    }).join('');

    // Restore horizontal tray scroll positions
    container.querySelectorAll('.tray-strip[data-wo]').forEach(el => {
      if (savedTrayScrolls[el.dataset.wo]) el.scrollLeft = savedTrayScrolls[el.dataset.wo];
    });

    updateTabWarnings(state);
  }

  function updateWOSummaryLine(state, lineNum, idx) {
    const wo = state['line' + lineNum] && state['line' + lineNum][idx];
    const el = document.getElementById(`wo-sum-${lineNum}-${idx}`);
    if (!wo || !el) return;
    const trayCount = (wo.tray || []).length;
    const assignedCount = PHOTO_SECTIONS.reduce((acc, s) => acc + ((wo.photos && wo.photos[s.key]) ? wo.photos[s.key].length : 0), 0);
    const parts = [
      (wo.woNo || '').trim() || 'No W/O',
      (wo.prodLeft || '').trim() || 'No product',
      `${assignedCount} photo${assignedCount === 1 ? '' : 's'}`
    ];
    if (trayCount > 0) parts.push(`⚠️ ${trayCount} in tray`);
    el.textContent = parts.join(' • ');
  }

  function renderHistoryList(history) {
    const esc = QC.esc;
    const box = document.getElementById('historyList');
    if (!box) return;
    if (!history.length) {
      box.innerHTML = `<div class="helper-note" style="text-align:center; padding:24px 8px; font-size:13px;">
        No saved shifts yet. Reports are automatically archived here whenever you download an .eml or reset a shift.
      </div>`;
      return;
    }
    box.innerHTML = `<div class="hist-list">${history.map(h => {
      const dt = new Date(h.savedAt);
      const savedTxt = isNaN(dt.getTime()) ? '' : dt.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      return `
        <div class="hist-item">
          <div class="hist-top">
            <span class="hist-title">${esc(QC.fmtDateDot(h.date))} • ${h.shift === 'DAY' ? '☀️ Day' : '🌙 Night'} Shift</span>
            <span class="photo-num-badge">${esc(h.label)}</span>
          </div>
          <div class="hist-meta">
            ${h.woCount} W/O(s) • ${h.photoCount} photo(s) • ~${QC.formatBytes(h.estBytes || 9500)}${savedTxt ? ` • Saved ${esc(savedTxt)}` : ''}
          </div>
          <div class="hist-actions">
            <button type="button" class="pbtn" data-action="hist-load" data-hid="${esc(h.id)}">📂 Load Full</button>
            <button type="button" class="pbtn" data-action="hist-carry" data-hid="${esc(h.id)}">⏭️ Carry Over W/Os</button>
            <button type="button" class="pbtn del" data-action="hist-del" data-hid="${esc(h.id)}">🗑️ Delete</button>
          </div>
        </div>`;
    }).join('')}</div>`;
  }

  function renderValidationList(issues) {
    const esc = QC.esc;
    const box = document.getElementById('validationList');
    if (!box) return;
    box.innerHTML = `<ul class="val-list">${issues.map((item, i) => `
      <li class="val-item ${item.severity === 'high' ? 'high' : ''}">
        <span>${item.severity === 'high' ? '🚨' : '⚠️'} ${esc(item.text)}</span>
        <button type="button" class="val-fix-btn" data-action="val-fix" data-vidx="${i}">Go fix</button>
      </li>
    `).join('')}</ul>`;
  }

  Object.assign(QC, {
    PHOTO_SECTIONS,
    showToast,
    triggerToastUndo,
    updateEMLSizeBadge,
    updateTabWarnings,
    updateLineTogglesUI,
    updateInlineValidationUI,
    renderOps,
    renderAllGeneral,
    buildBatchRowsHTML,
    renderLine,
    updateWOSummaryLine,
    renderHistoryList,
    renderValidationList
  });
})(typeof window !== 'undefined' ? window : globalThis);
