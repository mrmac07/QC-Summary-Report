(function (global) {
  'use strict';
  const QC = global.QC || (global.QC = {});

  let settings = QC.loadSettings();
  QC.applyTheme(settings.theme);

  let state = QC.createDefaultState(settings);
  let currentTab = 'general';
  let saveTimer = null;
  let selectedTray = null; // { lineNum, idx, ti }
  let pendingValidationAction = null; // 'download' | 'share'
  let lastValidationIssues = [];
  let settingsThemeBackup = null;
  let lightboxTarget = null;

  const tabScrollPos = { general: 0, line1: 0, line2: 0 };
  const activeModalStack = [];
  let savedModalScrollY = 0;

  // ================= PERSISTENCE =================
  function saveState() {
    QC.updateEMLSizeBadge(state, settings);
    QC.updateTabWarnings(state);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      QC.idbSet('reportState', state);
    }, 200);
  }

  // ================= MODAL & BACK-BUTTON STACK =================
  const MODAL_IDS = {
    settings: 'settingsModal',
    preview: 'previewModal',
    crop: 'cropModal',
    validation: 'validationModal',
    history: 'historyModal',
    lightbox: 'lightboxModal'
  };

  function pushModalState(modalName) {
    if (activeModalStack.length === 0) savedModalScrollY = window.scrollY || 0;
    activeModalStack.push(modalName);
    document.body.classList.add('modal-open');
    try { history.pushState({ qcModal: modalName, tab: currentTab }, ''); } catch {}
  }

  function closeModalImmediate(modalName) {
    const id = MODAL_IDS[modalName];
    if (id) {
      const el = document.getElementById(id);
      if (el) el.classList.remove('open');
    }
    // Revert unsaved theme preview if closing Settings without saving
    if (modalName === 'settings' && settingsThemeBackup !== null) {
      QC.applyTheme(settingsThemeBackup);
      settingsThemeBackup = null;
    }
    const idx = activeModalStack.lastIndexOf(modalName);
    if (idx !== -1) activeModalStack.splice(idx, 1);
    if (activeModalStack.length === 0) {
      document.body.classList.remove('modal-open');
      requestAnimationFrame(() => window.scrollTo(0, savedModalScrollY));
    }
  }

  function requestCloseModal(modalName) {
    if (activeModalStack.length > 0 && activeModalStack[activeModalStack.length - 1] === modalName) {
      history.back();
    } else {
      closeModalImmediate(modalName);
    }
  }

  function openModal(modalName) {
    const id = MODAL_IDS[modalName];
    const el = id && document.getElementById(id);
    if (!el) return;
    if (!el.classList.contains('open')) {
      el.classList.add('open');
      pushModalState(modalName);
    }
  }

  // ================= TABS & SHIFT CONTROLS =================
  function switchTab(tab, pushHist) {
    if (pushHist === undefined) pushHist = true;
    if (tab === 'line1' && !state.activeLines[1]) return;
    if (tab === 'line2' && !state.activeLines[2]) return;
    if (tab === currentTab) return;
    tabScrollPos[currentTab] = window.scrollY || 0;
    currentTab = tab;
    ['general', 'line1', 'line2'].forEach(t => {
      const grp = document.getElementById('tabGrp-' + t);
      const btn = document.getElementById('tabBtn-' + t);
      const pane = document.getElementById('pane-' + t);
      if (grp) grp.classList.toggle('active', t === tab);
      if (btn) btn.setAttribute('aria-selected', String(t === tab));
      if (pane) pane.classList.toggle('active', t === tab);
    });
    if (tab === 'general') QC.renderOps(state, settings);
    if (pushHist) {
      try { history.pushState({ tab }, ''); } catch {}
    }
    requestAnimationFrame(() => window.scrollTo(0, tabScrollPos[tab] || 0));
  }

  function setShift(sh) {
    state.shift = sh;
    document.getElementById('btnDay').classList.toggle('active', sh === 'DAY');
    document.getElementById('btnDay').setAttribute('aria-pressed', String(sh === 'DAY'));
    document.getElementById('btnNight').classList.toggle('active', sh === 'NIGHT');
    document.getElementById('btnNight').setAttribute('aria-pressed', String(sh === 'NIGHT'));
    const swap = t => sh === 'DAY' ? t.replace(/PM/gi, 'AM') : t.replace(/AM/gi, 'PM');
    state.sifter.t1 = swap(state.sifter.t1);
    state.sifter.t2 = swap(state.sifter.t2);
    document.getElementById('sifterTime1').value = state.sifter.t1;
    document.getElementById('sifterTime2').value = state.sifter.t2;
    saveState();
  }

  function toggleLine(lineNum) {
    const next = !state.activeLines[lineNum];
    if (!next && !state.activeLines[lineNum === 1 ? 2 : 1]) {
      QC.showToast('At least one line must remain active');
      return;
    }
    state.activeLines[lineNum] = next;
    if (!state.sifter.summaryEdited) {
      state.sifter.summary = QC.defaultSifterSummary(state.activeLines);
      document.getElementById('sifterSummary').value = state.sifter.summary;
    }
    if (!next && currentTab === 'line' + lineNum) switchTab('general', true);
    QC.updateLineTogglesUI(state);
    QC.updateInlineValidationUI(state);
    QC.renderOps(state, settings);
    saveState();
  }

  function toggleRecipCard(forceOpen) {
    const body = document.getElementById('recipBody');
    const head = document.getElementById('recipHead');
    const arrow = document.getElementById('recipArrow');
    const open = typeof forceOpen === 'boolean' ? forceOpen : body.style.display === 'none';
    body.style.display = open ? 'block' : 'none';
    head.classList.toggle('open', open);
    head.setAttribute('aria-expanded', String(open));
    arrow.textContent = open ? '▾ Hide' : '▸ Edit for this shift';
  }

  // ================= PHOTO UPLOADS & ACTIONS =================
  async function processUploadedFiles(files, onAddPhoto) {
    const preset = QC.IMAGE_PRESETS[settings.imagePreset] || QC.IMAGE_PRESETS.standard;
    let okCount = 0;
    let failCount = 0;
    for (let i = 0; i < files.length; i++) {
      QC.showToast(`Processing photo ${i + 1} of ${files.length}...`);
      try {
        const raw = await QC.readFileAsDataURL(files[i]);
        const hd = await QC.compressImage(raw, 1920, 0.88);
        const out = settings.imagePreset === 'hd'
          ? hd
          : await QC.compressImage(hd, preset.maxDim, preset.quality);
        onAddPhoto({ dataUrl: out, origUrl: hd, cropMeta: null });
        okCount++;
      } catch (err) {
        console.warn('Image load failed', err);
        failCount++;
      }
    }
    if (failCount > 0) {
      QC.showToast(`Loaded ${okCount} photo(s); ${failCount} unsupported file(s) skipped`);
    } else if (okCount > 0) {
      QC.showToast(`Added ${okCount} photo${okCount === 1 ? '' : 's'}`);
    }
  }

  function pickImages(callback) {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'image/*';
    inp.multiple = true;
    inp.onchange = async () => {
      const files = Array.from(inp.files || []);
      if (!files.length) return;
      await callback(files);
    };
    inp.click();
  }

  function triggerOneShotUpload(lineNum, idx) {
    pickImages(async files => {
      const wo = state['line' + lineNum][idx];
      if (!wo.tray) wo.tray = [];
      await processUploadedFiles(files, photo => wo.tray.push(photo));
      if (wo.tray.length > 0) selectedTray = { lineNum, idx, ti: 0 };
      QC.renderLine(state, settings, lineNum, selectedTray);
      saveState();
    });
  }

  function triggerDirectUpload(lineNum, idx, sec) {
    pickImages(async files => {
      const target = state['line' + lineNum][idx].photos[sec];
      await processUploadedFiles(files, photo => target.push(photo));
      QC.renderLine(state, settings, lineNum, selectedTray);
      saveState();
    });
  }

  function assignTrayTo(lineNum, idx, ti, sec) {
    const wo = state['line' + lineNum][idx];
    if (!wo || !wo.tray || !wo.tray[ti]) return;
    const [item] = wo.tray.splice(ti, 1);
    wo.photos[sec].push(item);
    selectedTray = wo.tray.length > 0 ? { lineNum, idx, ti: 0 } : null;
    QC.renderLine(state, settings, lineNum, selectedTray);
    saveState();
  }

  function assignSelectedTo(lineNum, idx, sec) {
    const wo = state['line' + lineNum][idx];
    if (!wo || !wo.tray || !wo.tray.length) return;
    let ti = 0;
    if (selectedTray && selectedTray.lineNum === lineNum && selectedTray.idx === idx && selectedTray.ti < wo.tray.length) {
      ti = selectedTray.ti;
    }
    assignTrayTo(lineNum, idx, ti, sec);
  }

  function deleteTrayPhoto(lineNum, idx, ti) {
    const wo = state['line' + lineNum][idx];
    if (!wo || !wo.tray[ti]) return;
    const [removed] = wo.tray.splice(ti, 1);
    selectedTray = wo.tray.length ? { lineNum, idx, ti: Math.min(ti, wo.tray.length - 1) } : null;
    QC.renderLine(state, settings, lineNum, selectedTray);
    saveState();
    QC.showToast('Tray photo removed', () => {
      wo.tray.splice(ti, 0, removed);
      QC.renderLine(state, settings, lineNum, selectedTray);
      saveState();
    });
  }

  function deletePhoto(lineNum, idx, sec, pi) {
    const arr = state['line' + lineNum][idx].photos[sec];
    if (!arr || !arr[pi]) return;
    const [removed] = arr.splice(pi, 1);
    QC.renderLine(state, settings, lineNum, selectedTray);
    saveState();
    QC.showToast('Photo deleted', () => {
      arr.splice(pi, 0, removed);
      QC.renderLine(state, settings, lineNum, selectedTray);
      saveState();
    });
  }

  function movePhoto(lineNum, idx, sec, pi, dir) {
    const arr = state['line' + lineNum][idx].photos[sec];
    const target = pi + dir;
    if (!arr || target < 0 || target >= arr.length) return;
    const tmp = arr[pi];
    arr[pi] = arr[target];
    arr[target] = tmp;
    QC.renderLine(state, settings, lineNum, selectedTray);
    saveState();
  }

  function reassignPhoto(lineNum, idx, fromSec, pi, toTarget) {
    if (!toTarget) return;
    const wo = state['line' + lineNum][idx];
    const fromArr = wo && wo.photos[fromSec];
    if (!fromArr || !fromArr[pi]) return;
    const [item] = fromArr.splice(pi, 1);
    if (toTarget === 'tray') {
      wo.tray.push(item);
      selectedTray = { lineNum, idx, ti: wo.tray.length - 1 };
    } else if (wo.photos[toTarget]) {
      wo.photos[toTarget].push(item);
    }
    QC.renderLine(state, settings, lineNum, selectedTray);
    saveState();
    QC.showToast(toTarget === 'tray' ? 'Moved back to Tray' : `Moved to ${toTarget}`);
  }

  // ================= LIGHTBOX =================
  function openLightbox(target) {
    const wo = state['line' + target.lineNum][target.idx];
    const item = target.kind === 'tray' ? wo.tray[target.ti] : wo.photos[target.sec][target.pi];
    if (!item) return;
    lightboxTarget = target;
    document.getElementById('lightboxImg').src = item.dataUrl;
    const kb = Math.max(1, Math.round(QC.dataUrlBase64Bytes(item.dataUrl) / 1024));
    const title = target.kind === 'tray'
      ? `Unassigned Tray #${target.ti + 1} (~${kb} KB)`
      : `${target.sec.toUpperCase()} #${target.pi + 1} (~${kb} KB)`;
    document.getElementById('lightboxTitle').textContent = title;
    openModal('lightbox');
  }

  function openCropForTarget(target, replaceFromModal) {
    const wo = state['line' + target.lineNum][target.idx];
    const item = target.kind === 'tray' ? wo.tray[target.ti] : wo.photos[target.sec][target.pi];
    if (!item) return;
    const modalPusher = replaceFromModal
      ? (newName) => {
          const oldId = MODAL_IDS[replaceFromModal];
          if (oldId) {
            const el = document.getElementById(oldId);
            if (el) el.classList.remove('open');
          }
          const idx = activeModalStack.lastIndexOf(replaceFromModal);
          if (idx !== -1) activeModalStack[idx] = newName;
          else activeModalStack.push(newName);
          try { history.replaceState({ qcModal: newName, tab: currentTab }, ''); } catch {}
        }
      : pushModalState;
    QC.openCropEditor({ ...target, item }, modalPusher, (doneTarget) => {
      QC.renderLine(state, settings, doneTarget.lineNum, selectedTray);
      requestCloseModal('crop');
      saveState();
      QC.showToast('Crop applied');
    });
  }

  // ================= POINTER DRAG-AND-DROP FOR TRAY =================
  function startTrayDrag(e, lineNum, idx, ti) {
    if (e.target.closest('.tray-del') || e.target.closest('.tray-crop')) return;
    const startX = e.clientX, startY = e.clientY;
    let dragging = false;
    let dragGhost = null;
    const item = state['line' + lineNum][idx].tray[ti];
    if (!item) return;

    const onMove = (ev) => {
      const dx = ev.clientX - startX, dy = ev.clientY - startY;
      if (!dragging && Math.hypot(dx, dy) > 8) {
        dragging = true;
        dragGhost = document.createElement('div');
        dragGhost.className = 'drag-ghost';
        dragGhost.innerHTML = `<img src="${item.dataUrl}" alt="">`;
        document.body.appendChild(dragGhost);
      }
      if (dragging && dragGhost) {
        ev.preventDefault();
        dragGhost.style.left = ev.clientX + 'px';
        dragGhost.style.top = ev.clientY + 'px';
        document.querySelectorAll('.drop-zone').forEach(z => z.classList.remove('drag-over'));
        const el = document.elementFromPoint(ev.clientX, ev.clientY);
        const dz = el ? el.closest('.drop-zone') : null;
        if (dz && +dz.dataset.dropLine === lineNum && +dz.dataset.dropWo === idx) {
          dz.classList.add('drag-over');
        }
      }
    };

    const onUp = (ev) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      document.querySelectorAll('.drop-zone').forEach(z => z.classList.remove('drag-over'));
      if (dragging && dragGhost) {
        dragGhost.remove();
        const el = document.elementFromPoint(ev.clientX, ev.clientY);
        const dz = el ? el.closest('.drop-zone') : null;
        if (dz && +dz.dataset.dropLine === lineNum && +dz.dataset.dropWo === idx) {
          assignTrayTo(lineNum, idx, ti, dz.dataset.dropSec);
        }
      } else {
        const alreadySel = selectedTray && selectedTray.lineNum === lineNum && selectedTray.idx === idx && selectedTray.ti === ti;
        if (alreadySel) {
          openLightbox({ kind: 'tray', lineNum, idx, ti });
        } else {
          selectedTray = { lineNum, idx, ti };
          QC.renderLine(state, settings, lineNum, selectedTray);
        }
      }
    };

    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }

  // ================= SETTINGS MODAL =================
  function populateSettingsForm() {
    document.getElementById('set-to').value = settings.to;
    document.getElementById('set-cc').value = settings.cc;
    document.getElementById('set-woPrefix').value = settings.woPrefix;
    document.getElementById('set-t1').value = settings.temp1;
    document.getElementById('set-t2').value = settings.temp2;
    document.getElementById('set-tlim').value = settings.tempLimit;
    document.getElementById('set-codes').value = settings.codes.join(', ');
    document.getElementById('set-prodPrefixes').value = settings.prodPrefixes.join(', ');
    document.getElementById('set-lotPrefixes').value = settings.lotPrefixes.join(', ');
    document.getElementById('set-imgPreset').value = settings.imagePreset || 'standard';
    document.getElementById('set-emlWarn').value = settings.emlWarnMB || 15;
    document.getElementById('set-applyCurrent').checked = false;
    document.querySelectorAll('.theme-btn').forEach(b => b.classList.toggle('active', b.dataset.themePick === settings.theme));
  }

  function openSettings() {
    settingsThemeBackup = settings.theme;
    pendingThemeChoice = null;
    populateSettingsForm();
    openModal('settings');
  }

  let pendingThemeChoice = null;
  function previewThemeInSettings(t) {
    pendingThemeChoice = t;
    QC.applyTheme(t);
    document.querySelectorAll('.theme-btn').forEach(b => b.classList.toggle('active', b.dataset.themePick === t));
  }

  async function reoptimizeAllPhotos(presetKey) {
    const preset = QC.IMAGE_PRESETS[presetKey] || QC.IMAGE_PRESETS.standard;
    const allItems = [];
    [1, 2].forEach(n => {
      (state['line' + n] || []).forEach(wo => {
        (wo.tray || []).forEach(p => allItems.push(p));
        QC.PHOTO_SECTIONS.forEach(s => (wo.photos[s.key] || []).forEach(p => allItems.push(p)));
      });
    });
    if (!allItems.length) return;
    for (let i = 0; i < allItems.length; i++) {
      QC.showToast(`Re-optimizing photo ${i + 1}/${allItems.length}...`);
      const p = allItems[i];
      const src = p.origUrl || p.dataUrl;
      try {
        p.dataUrl = p.cropMeta
          ? await QC.renderPhotoWithCrop(src, p.cropMeta, preset.maxDim, preset.quality)
          : await QC.compressImage(src, preset.maxDim, preset.quality);
      } catch {}
    }
  }

  async function saveSettingsModal() {
    const split = id => document.getElementById(id).value.split(',').map(s => s.trim()).filter(Boolean);
    const prevPreset = settings.imagePreset;
    const newPreset = document.getElementById('set-imgPreset').value;
    const applyCurrent = document.getElementById('set-applyCurrent').checked;

    settings = QC.sanitizeSettings({
      theme: pendingThemeChoice || settings.theme,
      to: document.getElementById('set-to').value.trim(),
      cc: document.getElementById('set-cc').value.trim(),
      woPrefix: document.getElementById('set-woPrefix').value.trim() || 'PRD26-0',
      temp1: document.getElementById('set-t1').value.trim() || '275',
      temp2: document.getElementById('set-t2').value.trim() || '240',
      tempLimit: document.getElementById('set-tlim').value.trim() || '230 - 275',
      codes: split('set-codes'),
      prodPrefixes: split('set-prodPrefixes'),
      lotPrefixes: split('set-lotPrefixes'),
      imagePreset: newPreset,
      emlWarnMB: Number(document.getElementById('set-emlWarn').value) || 15
    });

    pendingThemeChoice = null;
    settingsThemeBackup = null;
    QC.applyTheme(settings.theme);
    QC.saveSettingsToStorage(settings);

    if (applyCurrent) {
      state.to = settings.to;
      state.cc = settings.cc;
      state.sealing.t1 = settings.temp1;
      state.sealing.t2 = settings.temp2;
      state.sealing.limit = settings.tempLimit;
    } else if (!state.to && settings.to) {
      // Helpful: populate empty current-shift recipients if user just configured defaults
      state.to = settings.to;
      state.cc = settings.cc;
    }

    if (prevPreset !== newPreset) {
      await reoptimizeAllPhotos(newPreset);
    }

    QC.renderAllGeneral(state, settings);
    QC.renderLine(state, settings, 1, selectedTray);
    QC.renderLine(state, settings, 2, selectedTray);
    saveState();
    requestCloseModal('settings');
    QC.showToast('Settings saved permanently');
  }

  function exportSettingsJSON() {
    const blob = new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'qc-summary-settings.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    QC.showToast('Exported settings JSON');
  }

  function importSettingsJSON() {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'application/json,.json';
    inp.onchange = async () => {
      const f = inp.files && inp.files[0];
      if (!f) return;
      try {
        const text = await f.text();
        const parsed = JSON.parse(text);
        settings = QC.sanitizeSettings(parsed);
        QC.saveSettingsToStorage(settings);
        QC.applyTheme(settings.theme);
        settingsThemeBackup = settings.theme;
        populateSettingsForm();
        QC.showToast('Imported settings — click Save to apply');
      } catch {
        QC.showToast('Invalid settings JSON file');
      }
    };
    inp.click();
  }

  function resetSettingsDefaults() {
    if (!confirm('Restore default settings?')) return;
    settings = QC.sanitizeSettings(QC.DEFAULT_SETTINGS);
    QC.saveSettingsToStorage(settings);
    QC.applyTheme(settings.theme);
    settingsThemeBackup = settings.theme;
    pendingThemeChoice = null;
    populateSettingsForm();
    QC.showToast('Defaults restored');
  }

  // ================= HISTORY MODAL =================
  async function openHistoryModal() {
    const history = await QC.loadHistory();
    QC.renderHistoryList(history);
    openModal('history');
  }

  async function saveManualSnapshot() {
    const history = await QC.saveSnapshotToHistory(state, 'Manual save');
    QC.renderHistoryList(history);
    QC.showToast('Saved current shift to History');
  }

  async function loadHistoryEntry(id, carryOver) {
    const history = await QC.loadHistory();
    const entry = history.find(h => h.id === id);
    if (!entry || !entry.state) return;
    const prev = QC.normalizeLoadedState(entry.state, settings);
    state = carryOver ? QC.carryOverState(prev, settings) : prev;
    selectedTray = null;
    QC.renderAllGeneral(state, settings);
    QC.renderLine(state, settings, 1, selectedTray);
    QC.renderLine(state, settings, 2, selectedTray);
    saveState();
    requestCloseModal('history');
    QC.showToast(carryOver ? 'Carried over W/Os to new shift' : 'Loaded archived shift');
  }

  // ================= PREVIEW MODAL (FIT-WIDTH + PINCH-ZOOM) =================
  let previewScale = 1;
  let fitScale = 1;

  function applyPreviewScale(s) {
    previewScale = Math.max(0.25, Math.min(2.5, s));
    const wrap = document.getElementById('previewScaleWrap');
    const sizer = document.getElementById('previewSizer');
    wrap.style.transform = `scale(${previewScale})`;
    const h = wrap.offsetHeight || 1200;
    sizer.style.width = Math.ceil(980 * previewScale) + 'px';
    sizer.style.height = Math.ceil(h * previewScale) + 'px';
    document.getElementById('zoomPctBtn').textContent =
      Math.abs(previewScale - fitScale) < 0.02 ? 'Fit' : Math.round(previewScale * 100) + '%';
  }

  function fitPreviewWidth() {
    const sc = document.getElementById('previewScroll');
    const availW = Math.max(280, sc.clientWidth - 20);
    fitScale = Math.min(1, availW / 980);
    applyPreviewScale(fitScale);
    sc.scrollTo(0, 0);
  }

  function openPreview() {
    const { subject, toStr, ccStr, bodyInner } = QC.buildReport(state, settings, false);
    let hdr = `<div><strong>Subject:</strong> ${QC.esc(subject)}</div>`;
    if (toStr) hdr += `<div><strong>To:</strong> ${QC.esc(toStr)}</div>`;
    if (ccStr) hdr += `<div><strong>Cc:</strong> ${QC.esc(ccStr)}</div>`;
    document.getElementById('previewSubject').innerHTML = hdr;
    document.getElementById('previewBody').innerHTML = bodyInner;
    openModal('preview');
    requestAnimationFrame(() => {
      fitPreviewWidth();
      setTimeout(() => applyPreviewScale(previewScale), 120);
    });
  }

  function initPreviewZoomGestures() {
    const sc = document.getElementById('previewScroll');
    if (!sc) return;
    let startDist = 0, startScale = 1, lastTap = 0;
    const dist = (t1, t2) => Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

    sc.addEventListener('touchstart', e => {
      if (e.touches.length === 2) {
        startDist = dist(e.touches[0], e.touches[1]);
        startScale = previewScale;
      } else if (e.touches.length === 1) {
        const now = Date.now();
        if (now - lastTap < 280) {
          e.preventDefault();
          if (Math.abs(previewScale - fitScale) < 0.05) applyPreviewScale(1);
          else fitPreviewWidth();
        }
        lastTap = now;
      }
    }, { passive: false });

    sc.addEventListener('touchmove', e => {
      if (e.touches.length === 2 && startDist > 0) {
        e.preventDefault();
        const curDist = dist(e.touches[0], e.touches[1]);
        applyPreviewScale(startScale * (curDist / startDist));
      }
    }, { passive: false });

    sc.addEventListener('touchend', e => { if (e.touches.length < 2) startDist = 0; });
    window.addEventListener('resize', () => {
      if (document.getElementById('previewModal').classList.contains('open')) fitPreviewWidth();
    });
  }

  // ================= VALIDATION, DOWNLOAD & SHARE =================
  async function executeDownloadEML() {
    const { eml, fileName } = QC.buildEMLString(state, settings);
    const blob = new Blob([eml], { type: 'message/rfc822' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    await QC.saveSnapshotToHistory(state, 'Downloaded');
    QC.showToast('Downloaded ' + fileName);
  }

  async function executeShareEML() {
    const { eml, fileName, subject } = QC.buildEMLString(state, settings);
    const file = new File([eml], fileName, { type: 'message/rfc822' });
    try {
      await navigator.share({ title: subject, files: [file] });
      await QC.saveSnapshotToHistory(state, 'Shared');
      QC.showToast('Shared ' + fileName);
    } catch (err) {
      if (err && err.name !== 'AbortError') {
        QC.showToast('Share unavailable — downloading instead');
        await executeDownloadEML();
      }
    }
  }

  function requestExport(mode) {
    const issues = QC.validateReport(state, settings);
    if (issues.length > 0) {
      lastValidationIssues = issues;
      pendingValidationAction = mode;
      QC.renderValidationList(issues);
      const proceedBtn = document.getElementById('valProceedBtn');
      if (proceedBtn) proceedBtn.textContent = mode === 'share' ? 'Share Anyway' : 'Download Anyway';
      openModal('validation');
      return;
    }
    if (mode === 'share') executeShareEML();
    else executeDownloadEML();
  }

  function jumpToValidationIssue(idx) {
    const issue = lastValidationIssues[idx];
    if (!issue) return;
    requestCloseModal('validation');
    setTimeout(() => {
      if (issue.openSettings) {
        openSettings();
        return;
      }
      if (issue.tab) switchTab(issue.tab, true);
      if (issue.openRecip) toggleRecipCard(true);
      if (typeof issue.woIdx === 'number' && (issue.tab === 'line1' || issue.tab === 'line2')) {
        const lineNum = issue.tab === 'line1' ? 1 : 2;
        const wo = state['line' + lineNum][issue.woIdx];
        if (wo && wo.collapsed) {
          wo.collapsed = false;
          QC.renderLine(state, settings, lineNum, selectedTray);
        }
        const card = document.getElementById(`wo-card-${lineNum}-${issue.woIdx}`);
        if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      if (issue.focusId) {
        const el = document.getElementById(issue.focusId);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          el.focus();
        }
      }
    }, 60);
  }

  async function confirmReset() {
    if (!confirm('Reset all report fields and photos? (A backup will be saved in History, and Settings will be kept)')) return;
    const counts = QC.countAllPhotos(state);
    if (counts.assigned > 0 || counts.tray > 0 || (state.highlights && state.highlights !== 'Nil')) {
      await QC.saveSnapshotToHistory(state, 'Pre-reset backup');
    }
    state = QC.createDefaultState(settings);
    selectedTray = null;
    tabScrollPos.general = 0; tabScrollPos.line1 = 0; tabScrollPos.line2 = 0;
    QC.renderAllGeneral(state, settings);
    QC.renderLine(state, settings, 1, selectedTray);
    QC.renderLine(state, settings, 2, selectedTray);
    switchTab('general', false);
    window.scrollTo(0, 0);
    saveState();
    QC.showToast('Report reset (backup saved in History)');
  }

  // ================= GLOBAL EVENT DELEGATION =================
  function bindEvents() {
    // Dynamic topbar height for sticky tabs
    const topbar = document.getElementById('topbar');
    if (topbar && typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => {
        document.documentElement.style.setProperty('--topbar-h', topbar.offsetHeight + 'px');
      });
      ro.observe(topbar);
    }

    // Back-button navigation
    window.addEventListener('popstate', (e) => {
      if (activeModalStack.length > 0) {
        closeModalImmediate(activeModalStack[activeModalStack.length - 1]);
        return;
      }
      const st = e.state;
      if (st && st.tab && ['general', 'line1', 'line2'].includes(st.tab)) {
        if ((st.tab === 'line1' && !state.activeLines[1]) || (st.tab === 'line2' && !state.activeLines[2])) {
          switchTab('general', false);
        } else {
          switchTab(st.tab, false);
        }
      } else if (currentTab !== 'general') {
        switchTab('general', false);
      }
    });

    // Escape key closes topmost modal
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && activeModalStack.length > 0) {
        requestCloseModal(activeModalStack[activeModalStack.length - 1]);
      }
    });

    // Backdrop clicks on sheet modals
    ['settingsModal', 'validationModal', 'historyModal'].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('click', (e) => {
        if (e.target === el) {
          const name = id.replace('Modal', '');
          requestCloseModal(name);
        }
      });
    });

    // Delegated pointerdown for tray drag
    document.addEventListener('pointerdown', (e) => {
      const thumb = e.target.closest('[data-tray-thumb="1"]');
      if (!thumb) return;
      startTrayDrag(e, +thumb.dataset.line, +thumb.dataset.wo, +thumb.dataset.ti);
    });

    // Delegated click handler
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const act = btn.dataset.action;

      switch (act) {
        case 'toast-undo': QC.triggerToastUndo(); break;
        case 'open-settings': openSettings(); break;
        case 'open-history': openHistoryModal(); break;
        case 'reset-report': confirmReset(); break;
        case 'set-shift': setShift(btn.dataset.shift); break;
        case 'switch-tab': switchTab(btn.dataset.tab); break;
        case 'toggle-line': toggleLine(+btn.dataset.line); break;
        case 'toggle-recip': toggleRecipCard(); break;
        case 'sifter-now': {
          const n = btn.dataset.line;
          const now = QC.nowTime12h();
          state.sifter['t' + n] = now;
          document.getElementById('sifterTime' + n).value = now;
          saveState();
          break;
        }
        case 'add-op': {
          const key = btn.dataset.opKey;
          state.ops[key].push(settings.woPrefix);
          QC.renderOps(state, settings);
          saveState();
          const newIdx = state.ops[key].length - 1;
          const inp = document.getElementById(`op-${key}-${newIdx}`);
          if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
          break;
        }
        case 'quick-add-op': {
          const key = btn.dataset.opKey;
          const woNo = btn.dataset.woNo;
          const arr = state.ops[key];
          // Replace bare prefix if it's the only entry
          if (arr.length === 1 && arr[0].trim() === settings.woPrefix) arr[0] = woNo;
          else arr.push(woNo);
          QC.renderOps(state, settings);
          saveState();
          break;
        }
        case 'remove-op': {
          const key = btn.dataset.opKey;
          state.ops[key].splice(+btn.dataset.opIdx, 1);
          QC.renderOps(state, settings);
          saveState();
          break;
        }
        case 'add-wo': {
          const lineNum = +btn.dataset.line;
          state['line' + lineNum].push(QC.createEmptyWO(settings));
          QC.renderLine(state, settings, lineNum, selectedTray);
          saveState();
          break;
        }
        case 'toggle-wo-collapse': {
          const lineNum = +btn.dataset.line, idx = +btn.dataset.wo;
          const wo = state['line' + lineNum][idx];
          if (!wo) break;
          wo.collapsed = !wo.collapsed;
          QC.renderLine(state, settings, lineNum, selectedTray);
          saveState();
          break;
        }
        case 'move-wo': {
          const lineNum = +btn.dataset.line, idx = +btn.dataset.wo, dir = +btn.dataset.dir;
          const arr = state['line' + lineNum];
          const target = idx + dir;
          if (target < 0 || target >= arr.length) break;
          const tmp = arr[idx]; arr[idx] = arr[target]; arr[target] = tmp;
          QC.renderLine(state, settings, lineNum, selectedTray);
          saveState();
          break;
        }
        case 'dup-wo': {
          const lineNum = +btn.dataset.line, idx = +btn.dataset.wo;
          const src = state['line' + lineNum][idx];
          if (!src) break;
          const dup = {
            ...QC.createEmptyWO(settings),
            woNo: src.woNo,
            code: src.code,
            prodLeft: src.prodLeft,
            prodRight: src.prodRight,
            rightEdited: src.rightEdited,
            lotNo: src.lotNo,
            weight: src.weight,
            fgRemark: src.fgRemark,
            batches: [{ start: '', end: '' }]
          };
          state['line' + lineNum].splice(idx + 1, 0, dup);
          QC.renderLine(state, settings, lineNum, selectedTray);
          saveState();
          QC.showToast('Work Order duplicated (without photos)');
          break;
        }
        case 'remove-wo': {
          const lineNum = +btn.dataset.line, idx = +btn.dataset.wo;
          const arr = state['line' + lineNum];
          if (arr.length <= 1) break;
          const [removed] = arr.splice(idx, 1);
          QC.renderLine(state, settings, lineNum, selectedTray);
          saveState();
          QC.showToast(`Removed Line ${lineNum} W/O`, () => {
            arr.splice(idx, 0, removed);
            QC.renderLine(state, settings, lineNum, selectedTray);
            saveState();
          });
          break;
        }
        case 'set-code': {
          const lineNum = +btn.dataset.line, idx = +btn.dataset.wo;
          state['line' + lineNum][idx].code = btn.dataset.val;
          QC.renderLine(state, settings, lineNum, selectedTray);
          saveState();
          break;
        }
        case 'apply-prod-prefix': {
          const lineNum = +btn.dataset.line, idx = +btn.dataset.wo, pref = btn.dataset.val;
          const wo = state['line' + lineNum][idx];
          const re = new RegExp('^(' + settings.prodPrefixes.map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')\\s*', 'i');
          const rest = (wo.prodLeft || '').replace(re, '');
          wo.prodLeft = pref + ' ' + rest;
          if (!wo.rightEdited) wo.prodRight = wo.prodLeft;
          QC.renderLine(state, settings, lineNum, selectedTray);
          saveState();
          break;
        }
        case 'apply-lot-prefix': {
          const lineNum = +btn.dataset.line, idx = +btn.dataset.wo, lp = btn.dataset.val;
          const wo = state['line' + lineNum][idx];
          const digits = (wo.lotNo || '').replace(/^[A-Z]+/i, '');
          wo.lotNo = lp + digits;
          QC.renderLine(state, settings, lineNum, selectedTray);
          saveState();
          break;
        }
        case 'set-weight': {
          const lineNum = +btn.dataset.line, idx = +btn.dataset.wo;
          state['line' + lineNum][idx].weight = btn.dataset.val;
          QC.renderLine(state, settings, lineNum, selectedTray);
          saveState();
          break;
        }
        case 'add-batch': {
          const lineNum = +btn.dataset.line, idx = +btn.dataset.wo;
          const wo = state['line' + lineNum][idx];
          wo.batches.forEach(b => { b.start = QC.formatBatchNum(b.start); b.end = QC.formatBatchNum(b.end); });
          wo.batches.push({ start: '', end: '' });
          const wrap = document.getElementById(`batches-${lineNum}-${idx}`);
          if (wrap) {
            wrap.innerHTML = QC.buildBatchRowsHTML(lineNum, idx, wo);
            const newStart = document.getElementById(`bstart-${lineNum}-${idx}-${wo.batches.length - 1}`);
            if (newStart) newStart.focus();
          }
          const prev = document.getElementById(`bprev-${lineNum}-${idx}`);
          if (prev) prev.textContent = 'FG Sample: ' + (QC.formatFGSampleLine(wo) || 'Enter Lot & Batch numbers...');
          saveState();
          break;
        }
        case 'remove-batch': {
          const lineNum = +btn.dataset.line, idx = +btn.dataset.wo, bi = +btn.dataset.bi;
          const wo = state['line' + lineNum][idx];
          wo.batches.splice(bi, 1);
          const wrap = document.getElementById(`batches-${lineNum}-${idx}`);
          if (wrap) wrap.innerHTML = QC.buildBatchRowsHTML(lineNum, idx, wo);
          const prev = document.getElementById(`bprev-${lineNum}-${idx}`);
          if (prev) prev.textContent = 'FG Sample: ' + (QC.formatFGSampleLine(wo) || 'Enter Lot & Batch numbers...');
          saveState();
          break;
        }
        case 'oneshot-upload': triggerOneShotUpload(+btn.dataset.line, +btn.dataset.wo); break;
        case 'direct-upload': triggerDirectUpload(+btn.dataset.line, +btn.dataset.wo, btn.dataset.sec); break;
        case 'assign-selected': assignSelectedTo(+btn.dataset.dropLine, +btn.dataset.dropWo, btn.dataset.dropSec); break;
        case 'delete-tray': deleteTrayPhoto(+btn.dataset.line, +btn.dataset.wo, +btn.dataset.ti); break;
        case 'move-photo': movePhoto(+btn.dataset.line, +btn.dataset.wo, btn.dataset.sec, +btn.dataset.pi, +btn.dataset.dir); break;
        case 'delete-photo': deletePhoto(+btn.dataset.line, +btn.dataset.wo, btn.dataset.sec, +btn.dataset.pi); break;
        case 'crop-photo': {
          const kind = btn.dataset.kind;
          openCropForTarget(kind === 'tray'
            ? { kind: 'tray', lineNum: +btn.dataset.line, idx: +btn.dataset.wo, ti: +btn.dataset.ti }
            : { kind: 'section', lineNum: +btn.dataset.line, idx: +btn.dataset.wo, sec: btn.dataset.sec, pi: +btn.dataset.pi });
          break;
        }
        case 'open-lightbox': {
          openLightbox({ kind: 'section', lineNum: +btn.dataset.line, idx: +btn.dataset.wo, sec: btn.dataset.sec, pi: +btn.dataset.pi });
          break;
        }
        case 'lightbox-crop': {
          const t = lightboxTarget;
          if (!t) break;
          openCropForTarget(t, 'lightbox');
          break;
        }
        case 'lightbox-delete': {
          const t = lightboxTarget;
          if (!t) break;
          requestCloseModal('lightbox');
          if (t.kind === 'tray') deleteTrayPhoto(t.lineNum, t.idx, t.ti);
          else deletePhoto(t.lineNum, t.idx, t.sec, t.pi);
          break;
        }
        case 'open-preview': openPreview(); break;
        case 'download-eml': requestExport('download'); break;
        case 'share-eml': requestExport('share'); break;
        case 'print-report': {
          if (!QC.printReport(state, settings)) QC.showToast('Pop-up blocked — allow pop-ups to print PDF');
          break;
        }
        case 'zoom-out': applyPreviewScale(previewScale - 0.15); break;
        case 'zoom-fit': fitPreviewWidth(); break;
        case 'zoom-in': applyPreviewScale(previewScale + 0.15); break;
        case 'crop-rot': QC.rotateCrop90(+btn.dataset.deg); break;
        case 'crop-reset': QC.resetCropEditor(); break;
        case 'crop-apply': QC.applyCropEditor(settings); break;
        case 'pick-theme': previewThemeInSettings(btn.dataset.themePick); break;
        case 'save-settings': saveSettingsModal(); break;
        case 'reset-settings': resetSettingsDefaults(); break;
        case 'export-settings': exportSettingsJSON(); break;
        case 'import-settings': importSettingsJSON(); break;
        case 'close-modal': requestCloseModal(btn.dataset.modal); break;
        case 'val-fix': jumpToValidationIssue(+btn.dataset.vidx); break;
        case 'val-proceed': {
          const mode = pendingValidationAction || 'download';
          requestCloseModal('validation');
          if (mode === 'share') executeShareEML();
          else executeDownloadEML();
          break;
        }
        case 'hist-save': saveManualSnapshot(); break;
        case 'hist-load': loadHistoryEntry(btn.dataset.hid, false); break;
        case 'hist-carry': loadHistoryEntry(btn.dataset.hid, true); break;
        case 'hist-del': {
          QC.deleteHistoryEntry(btn.dataset.hid).then(QC.renderHistoryList);
          break;
        }
        case 'reload-sw': window.location.reload(); break;
      }
    });

    // Delegated input handlers
    document.addEventListener('input', (e) => {
      const t = e.target;
      if (t.id === 'reportTo') { state.to = t.value; QC.updateInlineValidationUI(state); saveState(); return; }
      if (t.id === 'reportCc') { state.cc = t.value; saveState(); return; }
      if (t.id === 'highlightsInput') { state.highlights = t.value; saveState(); return; }
      if (t.id === 'sifterSummary') { state.sifter.summary = t.value; state.sifter.summaryEdited = true; saveState(); return; }
      if (t.id === 'sifterTime1') { state.sifter.t1 = t.value; saveState(); return; }
      if (t.id === 'sifterTime2') { state.sifter.t2 = t.value; saveState(); return; }
      if (t.id === 'sealTemp1') { state.sealing.t1 = t.value; QC.updateInlineValidationUI(state); saveState(); return; }
      if (t.id === 'sealTemp2') { state.sealing.t2 = t.value; QC.updateInlineValidationUI(state); saveState(); return; }
      if (t.id === 'sealLimit') { state.sealing.limit = t.value; QC.updateInlineValidationUI(state); saveState(); return; }
      if (t.id === 'cropAngle') { QC.onCropAngleChange(t.value); return; }

      if (t.dataset.mdLine) {
        state.md['l' + t.dataset.mdLine][t.dataset.mdField] = t.value;
        QC.updateInlineValidationUI(state);
        saveState();
        return;
      }
      if (t.dataset.opKey) {
        state.ops[t.dataset.opKey][+t.dataset.opIdx] = t.value;
        saveState();
        return;
      }
      if (t.dataset.woField) {
        const lineNum = +t.dataset.line, idx = +t.dataset.wo, field = t.dataset.woField;
        const wo = state['line' + lineNum][idx];
        wo[field] = t.value;
        if (field === 'prodLeft' && !wo.rightEdited) {
          wo.prodRight = t.value;
          const rEl = document.getElementById(`prodR-${lineNum}-${idx}`);
          if (rEl) rEl.value = t.value;
          const pEl = document.getElementById(`remPrev-${lineNum}-${idx}`);
          if (pEl) pEl.textContent = t.value || '...';
        } else if (field === 'prodRight') {
          wo.rightEdited = true;
          const pEl = document.getElementById(`remPrev-${lineNum}-${idx}`);
          if (pEl) pEl.textContent = t.value || '...';
        } else if (field === 'lotNo' || field === 'fgRemark') {
          const bp = document.getElementById(`bprev-${lineNum}-${idx}`);
          if (bp) bp.textContent = 'FG Sample: ' + (QC.formatFGSampleLine(wo) || 'Enter Lot & Batch numbers...');
        }
        QC.updateWOSummaryLine(state, lineNum, idx);
        saveState();
        return;
      }
      if (t.dataset.batchField) {
        const lineNum = +t.dataset.line, idx = +t.dataset.wo, bi = +t.dataset.bi;
        const wo = state['line' + lineNum][idx];
        wo.batches[bi][t.dataset.batchField] = t.value;
        const bp = document.getElementById(`bprev-${lineNum}-${idx}`);
        if (bp) bp.textContent = 'FG Sample: ' + (QC.formatFGSampleLine(wo) || 'Enter Lot & Batch numbers...');
        saveState();
      }
    });

    // Delegated change handler
    document.addEventListener('change', (e) => {
      const t = e.target;
      if (t.id === 'reportDate') { state.date = t.value; saveState(); return; }
      if (t.dataset.mdLine && t.dataset.mdField === 'ok') {
        state.md['l' + t.dataset.mdLine].ok = t.value;
        QC.updateInlineValidationUI(state);
        saveState();
        return;
      }
      if (t.dataset.action === 'reassign-photo') {
        reassignPhoto(+t.dataset.line, +t.dataset.wo, t.dataset.sec, +t.dataset.pi, t.value);
      }
    });

    // Delegated blur handler for batch auto-formatting
    document.addEventListener('blur', (e) => {
      const t = e.target;
      if (!t.dataset || !t.dataset.batchField) return;
      const lineNum = +t.dataset.line, idx = +t.dataset.wo, bi = +t.dataset.bi;
      const wo = state['line' + lineNum][idx];
      const formatted = QC.formatBatchNum(t.value);
      t.value = formatted;
      wo.batches[bi][t.dataset.batchField] = formatted;
      const bp = document.getElementById(`bprev-${lineNum}-${idx}`);
      if (bp) bp.textContent = 'FG Sample: ' + (QC.formatFGSampleLine(wo) || 'Enter Lot & Batch numbers...');
      saveState();
    }, true);
  }

  // ================= SERVICE WORKER REGISTRATION =================
  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('./sw.js').then(reg => {
      reg.addEventListener('updatefound', () => {
        const newSW = reg.installing;
        if (!newSW) return;
        newSW.addEventListener('statechange', () => {
          if (newSW.state === 'installed' && navigator.serviceWorker.controller) {
            const banner = document.getElementById('updateBanner');
            if (banner) banner.classList.add('show');
          }
        });
      });
    }).catch(() => {});
  }

  // ================= BOOT =================
  async function init() {
    registerServiceWorker();
    try { history.replaceState({ tab: 'general' }, ''); } catch {}

    // Enable Share button if supported by browser/OS
    if (QC.canWebShareEML()) {
      const shareBtn = document.getElementById('shareBtn');
      const bottomBar = document.getElementById('bottomBar');
      if (shareBtn) shareBtn.style.display = 'inline-flex';
      if (bottomBar) bottomBar.classList.add('has-share');
    }

    const saved = await QC.idbGet('reportState');
    if (saved && saved.date) {
      state = QC.normalizeLoadedState(saved, settings);
    }

    QC.renderAllGeneral(state, settings);
    QC.renderLine(state, settings, 1, selectedTray);
    QC.renderLine(state, settings, 2, selectedTray);
    QC.updateEMLSizeBadge(state, settings);
    QC.initCropDrag();
    initPreviewZoomGestures();
    bindEvents();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(typeof window !== 'undefined' ? window : globalThis);
