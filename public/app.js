const DAY_NAMES_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', "Jum'at", 'Sabtu'];
const MONTH_NAMES_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

const state = {
  dashboard: null,
  records: [],
  selectedInternId: null,
  selectedType: 'in', // 'in' | 'out'
  timeMode: 'auto', // 'auto' | 'manual'
  selectedFile: null,
  previewObjectUrl: null,
  calendarMonth: null, // YYYY-MM
};

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getTodayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getNowTimeStr() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function parseIsoDate(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '')) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0);
}

function inspectWeekday(dateStr) {
  const dt = parseIsoDate(dateStr);
  if (!dt) return null;
  const idx = dt.getDay();
  return {
    dayIndex: idx,
    dayName: DAY_NAMES_ID[idx],
    isWorkday: idx >= 1 && idx <= 5,
  };
}

function formatDateId(dateStr) {
  const dt = parseIsoDate(dateStr);
  if (!dt) return dateStr || '-';
  return `${dt.getDate()} ${MONTH_NAMES_ID[dt.getMonth()]} ${dt.getFullYear()}`;
}

function getInitials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'MH';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

function computeDurationLabel(inTime, outTime) {
  if (!inTime || !outTime) return '-';
  const [ih, im] = inTime.split(':').map(Number);
  const [oh, om] = outTime.split(':').map(Number);
  const diff = (oh * 60 + om) - (ih * 60 + im);
  if (diff <= 0) return '-';
  const hrs = Math.floor(diff / 60);
  const mins = diff % 60;
  return `${hrs}j ${mins}m`;
}

function showToast(message, type = 'success') {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

function showAlert(id, message, type = 'error') {
  const el = document.getElementById(id);
  if (!el) return;
  if (!message) {
    el.className = 'form-alert hidden';
    el.textContent = '';
    return;
  }
  el.className = `form-alert ${type}`;
  el.textContent = message;
}

async function apiFetch(url, options = {}) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Permintaan gagal (${res.status})`);
  }
  return data;
}

// Live clock
function updateLiveClock() {
  const now = new Date();
  const timeStr = now.toLocaleTimeString('id-ID', { hour12: false });
  const dayName = DAY_NAMES_ID[now.getDay()];
  const dateLabel = `${dayName}, ${now.getDate()} ${MONTH_NAMES_ID[now.getMonth()]} ${now.getFullYear()}`;
  const isWorkday = now.getDay() >= 1 && now.getDay() <= 5;

  document.getElementById('live-clock').textContent = timeStr;
  document.getElementById('live-date').textContent = dateLabel;

  const pill = document.getElementById('live-workday-pill');
  if (isWorkday) {
    pill.textContent = "Hari Kerja Aktif (Senin - Jum'at)";
    pill.classList.remove('weekend');
  } else {
    pill.textContent = 'Akhir Pekan (Libur Magang)';
    pill.classList.add('weekend');
  }

  if (state.timeMode === 'auto') {
    const timeInput = document.getElementById('input-time');
    if (timeInput) timeInput.value = getNowTimeStr();
  }
}

function setTimeMode(mode) {
  state.timeMode = mode === 'manual' ? 'manual' : 'auto';
  const input = document.getElementById('input-time');
  const presets = document.getElementById('time-presets');
  const hint = document.getElementById('time-mode-hint');
  const autoBtn = document.getElementById('btn-time-auto');
  const manualBtn = document.getElementById('btn-time-manual');

  autoBtn.classList.toggle('active', state.timeMode === 'auto');
  manualBtn.classList.toggle('active', state.timeMode === 'manual');

  if (state.timeMode === 'auto') {
    input.readOnly = true;
    input.value = getNowTimeStr();
    presets.classList.add('hidden');
    hint.textContent = 'Mengikuti jam live saat ini (24 jam). Klik "Edit Jam Sendiri" untuk mengubah manual.';
  } else {
    input.readOnly = false;
    presets.classList.remove('hidden');
    hint.textContent = 'Ketik jam manual format 24 jam (HH:MM atau HH:MM:SS, contoh 08:00:00) atau pilih cepat di atas.';
    input.focus();
  }
}

async function loadAllData() {
  const today = getTodayIso();
  const [dash, attRes] = await Promise.all([
    apiFetch(`/api/dashboard?today=${encodeURIComponent(today)}`),
    apiFetch('/api/attendance'),
  ]);
  state.dashboard = dash;
  state.records = attRes.records || [];

  if (!state.selectedInternId && dash.interns.length > 0) {
    state.selectedInternId = dash.interns[0].id;
  }
  if (!state.calendarMonth) {
    state.calendarMonth = today.slice(0, 7);
  }

  renderHeader();
  renderInternCards();
  renderFormInternSelector();
  syncFormStatusHint();
  renderTodayPanel();
  populateFilterInterns();
  renderHistory();
  renderCalendarAndRecap();
  renderSettings();
}

function renderHeader() {
  const { settings } = state.dashboard;
  document.getElementById('header-title').textContent = settings.internship_title;
  document.getElementById('header-company').textContent = settings.company_name;
  document.getElementById('header-workdays').textContent = settings.work_days_label;
  document.getElementById('header-hours').textContent = `${settings.work_start} - ${settings.work_end}`;

  document.getElementById('period-range').textContent =
    `${formatDateId(settings.start_date)} – ${formatDateId(settings.end_date)}`;

  const total = Math.max(1, settings.total_workdays || 0);
  const elapsed = Math.min(total, settings.elapsed_workdays || 0);
  const pct = Math.round((elapsed / total) * 100);
  document.getElementById('period-progress-text').textContent =
    `${elapsed} / ${settings.total_workdays} hari kerja Senin–Jum'at (${pct}%)`;
  document.getElementById('period-progress-fill').style.width = `${pct}%`;
}

function renderInternCards() {
  const grid = document.getElementById('intern-cards-grid');
  const { interns } = state.dashboard;

  grid.innerHTML = interns.map((intern) => {
    const today = intern.today;
    let statusBadge = '<span class="badge badge-neutral">Belum Absen Hari Ini</span>';
    if (today && today.check_in_time && today.check_out_time) {
      statusBadge = '<span class="badge badge-success">Lengkap (Masuk & Pulang)</span>';
    } else if (today && today.check_in_time) {
      statusBadge = '<span class="badge badge-warning">Sudah Masuk • Belum Pulang</span>';
    }

    const inText = today?.check_in_time ? `Masuk ${today.check_in_time.slice(0, 5)}` : 'Masuk -';
    const outText = today?.check_out_time ? `Pulang ${today.check_out_time.slice(0, 5)}` : 'Pulang -';

    return `
      <article class="intern-card">
        <div class="intern-card-top">
          <div class="intern-identity">
            <div class="avatar" style="background:${escapeHtml(intern.accent_color)}">
              ${escapeHtml(getInitials(intern.name))}
            </div>
            <div>
              <h3>Mahasiswa ${intern.slot_number}: ${escapeHtml(intern.name)}</h3>
              <div class="intern-meta">NIM ${escapeHtml(intern.nim)} • ${escapeHtml(intern.role)}</div>
            </div>
          </div>
          ${statusBadge}
        </div>

        <div class="intern-stats-row">
          <div class="mini-stat">
            <strong>${intern.stats.total_days}</strong>
            <span>Hari Hadir</span>
          </div>
          <div class="mini-stat">
            <strong>${intern.stats.on_time}</strong>
            <span>Tepat Waktu</span>
          </div>
          <div class="mini-stat">
            <strong>${intern.stats.late}</strong>
            <span>Terlambat</span>
          </div>
          <div class="mini-stat">
            <strong>${intern.stats.avg_hours} j</strong>
            <span>Rata-rata</span>
          </div>
        </div>

        <div class="intern-today-bar">
          <span>Hari ini: <strong>${escapeHtml(inText)}</strong> • <strong>${escapeHtml(outText)}</strong></span>
          <button type="button" class="btn-secondary btn-sm quick-select-intern" data-id="${intern.id}">
            Pilih Absen
          </button>
        </div>
      </article>
    `;
  }).join('');

  grid.querySelectorAll('.quick-select-intern').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedInternId = Number(btn.dataset.id);
      document.querySelector('[data-tab="absen"]').click();
      renderFormInternSelector();
      autoPickAttendanceType();
      syncFormStatusHint();
    });
  });
}

function renderFormInternSelector() {
  const container = document.getElementById('form-intern-selector');
  const { interns } = state.dashboard;

  container.innerHTML = interns.map((intern) => {
    const active = intern.id === state.selectedInternId ? 'active' : '';
    return `
      <button type="button" class="intern-option ${active}" data-id="${intern.id}">
        <div class="avatar" style="background:${escapeHtml(intern.accent_color)}; width:38px; height:38px; font-size:0.86rem;">
          ${escapeHtml(getInitials(intern.name))}
        </div>
        <div>
          <strong>${escapeHtml(intern.name)}</strong>
          <small>Mahasiswa ${intern.slot_number} • ${escapeHtml(intern.nim)}</small>
        </div>
      </button>
    `;
  }).join('');

  container.querySelectorAll('.intern-option').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedInternId = Number(btn.dataset.id);
      renderFormInternSelector();
      autoPickAttendanceType();
      syncFormStatusHint();
    });
  });
}

function findRecordFor(internId, dateStr) {
  return state.records.find((r) => r.intern_id === internId && r.date === dateStr) || null;
}

function setAttendanceType(type) {
  state.selectedType = type;
  document.getElementById('btn-type-in').classList.toggle('active', type === 'in');
  document.getElementById('btn-type-out').classList.toggle('active', type === 'out');

  const submitBtn = document.getElementById('btn-submit-absen');
  const labelNote = document.getElementById('label-note');
  if (type === 'in') {
    submitBtn.textContent = 'Kirim Absensi Masuk + Foto Time Mark';
    labelNote.textContent = 'Rencana / Catatan Awal Kerja (Opsional)';
  } else {
    submitBtn.textContent = 'Kirim Absensi Pulang + Foto Time Mark';
    labelNote.textContent = 'Logbook / Ringkasan Kegiatan Hari Ini';
  }
}

function autoPickAttendanceType() {
  const dateStr = document.getElementById('input-date').value;
  const existing = findRecordFor(state.selectedInternId, dateStr);
  if (existing && existing.check_in_time && !existing.check_out_time) {
    setAttendanceType('out');
  } else {
    setAttendanceType('in');
  }
}

function syncFormStatusHint() {
  const dateStr = document.getElementById('input-date').value;
  const info = inspectWeekday(dateStr);
  const dateFeedback = document.getElementById('date-weekday-feedback');
  const submitBtn = document.getElementById('btn-submit-absen');

  if (!info) {
    dateFeedback.textContent = 'Pilih tanggal yang valid.';
    dateFeedback.className = 'field-hint err';
    submitBtn.disabled = true;
  } else if (!info.isWorkday) {
    dateFeedback.textContent = `Hari ${info.dayName} (Akhir Pekan) — Absensi hanya berlaku Senin – Jum'at.`;
    dateFeedback.className = 'field-hint err';
    submitBtn.disabled = true;
  } else {
    dateFeedback.textContent = `Hari kerja valid: ${info.dayName}, ${formatDateId(dateStr)}`;
    dateFeedback.className = 'field-hint ok';
    submitBtn.disabled = false;
  }

  const intern = state.dashboard.interns.find((i) => i.id === state.selectedInternId);
  const existing = findRecordFor(state.selectedInternId, dateStr);
  const hintBox = document.getElementById('form-day-status-hint');

  if (!intern) return;

  if (!existing) {
    if (state.selectedType === 'out') {
      hintBox.textContent = `${intern.name} belum Absen Masuk pada ${formatDateId(dateStr)}. Silakan lakukan Absen Masuk dahulu.`;
    } else {
      hintBox.textContent = `${intern.name} belum absen pada ${formatDateId(dateStr)}. Siap untuk Absen Masuk.`;
    }
  } else if (existing.check_in_time && !existing.check_out_time) {
    hintBox.textContent =
      `${intern.name} sudah Absen Masuk pukul ${existing.check_in_time}. ` +
      (state.selectedType === 'out'
        ? 'Silakan unggah foto Time Mark untuk Absen Pulang.'
        : 'Mengirim Absen Masuk lagi akan memperbarui data masuk.');
  } else {
    hintBox.textContent =
      `${intern.name} sudah lengkap Absen Masuk (${existing.check_in_time}) & Pulang (${existing.check_out_time}) pada tanggal ini.`;
  }
}

function renderTodayPanel() {
  const today = getTodayIso();
  const info = inspectWeekday(today);
  document.getElementById('today-panel-date').textContent =
    `${info ? info.dayName : ''}, ${formatDateId(today)}`;

  const list = document.getElementById('today-detail-list');
  list.innerHTML = state.dashboard.interns.map((intern) => {
    const rec = intern.today;
    const inSlot = rec?.check_in_photo
      ? `<img src="${escapeHtml(rec.check_in_photo)}" alt="Masuk ${escapeHtml(intern.name)}" class="zoomable-img" data-title="${escapeHtml(intern.name)} • Absen Masuk" data-sub="${escapeHtml(rec.date)} (${escapeHtml(rec.check_in_time)})" data-meta="${escapeHtml(rec.check_in_location || '')} — ${escapeHtml(rec.check_in_note || '')}" />`
      : `<div style="font-size:0.78rem; color:#94a3b8; padding:18px 4px;">Belum ada foto</div>`;

    const outSlot = rec?.check_out_photo
      ? `<img src="${escapeHtml(rec.check_out_photo)}" alt="Pulang ${escapeHtml(intern.name)}" class="zoomable-img" data-title="${escapeHtml(intern.name)} • Absen Pulang" data-sub="${escapeHtml(rec.date)} (${escapeHtml(rec.check_out_time)})" data-meta="${escapeHtml(rec.check_out_location || '')} — ${escapeHtml(rec.check_out_note || '')}" />`
      : `<div style="font-size:0.78rem; color:#94a3b8; padding:18px 4px;">Belum ada foto</div>`;

    return `
      <div class="today-item">
        <div class="today-item-head">
          <strong>${escapeHtml(intern.name)}</strong>
          <span class="badge ${rec ? (rec.status === 'Terlambat' ? 'badge-warning' : 'badge-success') : 'badge-neutral'}">
            ${rec ? escapeHtml(rec.status) : 'Belum Hadir'}
          </span>
        </div>
        <div class="today-thumbs">
          <div class="thumb-slot">
            <span>Masuk ${rec?.check_in_time ? `(${rec.check_in_time.slice(0, 5)})` : ''}</span>
            ${inSlot}
          </div>
          <div class="thumb-slot">
            <span>Pulang ${rec?.check_out_time ? `(${rec.check_out_time.slice(0, 5)})` : ''}</span>
            ${outSlot}
          </div>
        </div>
      </div>
    `;
  }).join('');
}

// Photo handling + optional Time Mark watermark
function handleSelectedFile(file) {
  if (!file) return;
  const allowed = ['image/jpeg', 'image/png', 'image/webp'];
  if (!allowed.includes(file.type)) {
    showAlert('form-alert', 'Format foto harus JPG, PNG, atau WebP.', 'error');
    return;
  }
  if (file.size > 8 * 1024 * 1024) {
    showAlert('form-alert', 'Ukuran foto maksimal 8 MB.', 'error');
    return;
  }
  showAlert('form-alert', '', '');
  state.selectedFile = file;

  if (state.previewObjectUrl) {
    URL.revokeObjectURL(state.previewObjectUrl);
  }
  state.previewObjectUrl = URL.createObjectURL(file);
  document.getElementById('preview-img').src = state.previewObjectUrl;
  document.getElementById('preview-filename').textContent =
    `${file.name} (${(file.size / 1024).toFixed(0)} KB)`;
  document.getElementById('dropzone-empty').classList.add('hidden');
  document.getElementById('dropzone-preview').classList.remove('hidden');
}

function clearSelectedFile() {
  state.selectedFile = null;
  document.getElementById('input-photo').value = '';
  if (state.previewObjectUrl) {
    URL.revokeObjectURL(state.previewObjectUrl);
    state.previewObjectUrl = null;
  }
  document.getElementById('dropzone-empty').classList.remove('hidden');
  document.getElementById('dropzone-preview').classList.add('hidden');
}

async function applyTimeMarkWatermark(file, meta) {
  const bitmap = await createImageBitmap(file);
  const maxWidth = 1280;
  const scale = bitmap.width > maxWidth ? maxWidth / bitmap.width : 1;
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0, w, h);

  const barH = Math.max(88, Math.round(h * 0.2));
  ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
  ctx.fillRect(0, h - barH, w, barH);

  ctx.fillStyle = meta.type === 'in' ? '#10b981' : '#f59e0b';
  ctx.fillRect(20, h - barH + 16, 6, barH - 32);

  const fontBig = Math.max(18, Math.round(barH * 0.28));
  const fontSmall = Math.max(12, Math.round(barH * 0.16));

  ctx.fillStyle = '#ffffff';
  ctx.font = `bold ${fontBig}px Consolas, monospace`;
  ctx.fillText(`${meta.time} WIB  •  ${meta.type === 'in' ? 'ABSEN MASUK' : 'ABSEN PULANG'}`, 38, h - barH + 16 + fontBig);

  ctx.fillStyle = '#e2e8f0';
  ctx.font = `600 ${fontSmall}px "Segoe UI", sans-serif`;
  ctx.fillText(`${meta.internName} (${meta.nim}) • ${meta.dayName}, ${meta.dateLabel}`, 38, h - barH + 26 + fontBig + fontSmall);

  ctx.fillStyle = '#94a3b8';
  ctx.font = `${Math.max(11, fontSmall - 1)}px "Segoe UI", sans-serif`;
  ctx.fillText(`TIME MARK REMOTE • ${meta.location}`, 38, h - barH + 34 + fontBig + fontSmall * 2);

  return new Promise((resolve) => {
    canvas.toBlob((blob) => {
      resolve(new File([blob], `timemark-${Date.now()}.jpg`, { type: 'image/jpeg' }));
    }, 'image/jpeg', 0.9);
  });
}

// History & Filters
function populateFilterInterns() {
  const select = document.getElementById('filter-intern');
  const current = select.value;
  select.innerHTML = '<option value="">Semua Mahasiswa (2 Orang)</option>' +
    state.dashboard.interns.map((i) =>
      `<option value="${i.id}">Mahasiswa ${i.slot_number}: ${escapeHtml(i.name)}</option>`
    ).join('');
  select.value = current;
}

function getFilteredRecords() {
  const internId = document.getElementById('filter-intern').value;
  const month = document.getElementById('filter-month').value;
  const status = document.getElementById('filter-status').value;

  return state.records.filter((r) => {
    if (internId && String(r.intern_id) !== internId) return false;
    if (month && !r.date.startsWith(month)) return false;
    if (status && status !== 'all' && r.status !== status) return false;
    return true;
  });
}

function renderHistory() {
  const container = document.getElementById('history-container');
  const rows = getFilteredRecords();

  if (rows.length === 0) {
    container.innerHTML = `<p class="muted">Belum ada catatan absensi yang cocok dengan filter.</p>`;
    return;
  }

  container.innerHTML = rows.map((r) => {
    const duration = computeDurationLabel(r.check_in_time, r.check_out_time);
    const badgeClass = r.status === 'Terlambat' ? 'badge-warning' : 'badge-success';

    const inPhotoHtml = r.check_in_photo
      ? `<img src="${escapeHtml(r.check_in_photo)}" alt="Foto Masuk" class="zoomable-img" data-title="${escapeHtml(r.intern_name)} • Absen Masuk" data-sub="${escapeHtml(r.day_name)}, ${escapeHtml(formatDateId(r.date))} • ${escapeHtml(r.check_in_time)}" data-meta="${escapeHtml(r.check_in_location || '')} — ${escapeHtml(r.check_in_note || '')}" />`
      : `<div class="photo-panel-empty">Belum ada foto masuk</div>`;

    const outPhotoHtml = r.check_out_photo
      ? `<img src="${escapeHtml(r.check_out_photo)}" alt="Foto Pulang" class="zoomable-img" data-title="${escapeHtml(r.intern_name)} • Absen Pulang" data-sub="${escapeHtml(r.day_name)}, ${escapeHtml(formatDateId(r.date))} • ${escapeHtml(r.check_out_time)}" data-meta="${escapeHtml(r.check_out_location || '')} — ${escapeHtml(r.check_out_note || '')}" />`
      : `<div class="photo-panel-empty">Belum absen pulang</div>`;

    return `
      <article class="history-card">
        <div class="history-head">
          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
            <span class="avatar" style="background:${escapeHtml(r.intern_color)}; width:32px; height:32px; font-size:0.78rem;">
              ${escapeHtml(getInitials(r.intern_name))}
            </span>
            <div>
              <strong>${escapeHtml(r.intern_name)}</strong>
              <span class="muted"> • ${escapeHtml(r.day_name)}, ${escapeHtml(formatDateId(r.date))}</span>
            </div>
            <span class="badge ${badgeClass}">${escapeHtml(r.status)}</span>
            <span class="badge badge-neutral">Durasi: ${escapeHtml(duration)}</span>
          </div>
          <div class="history-actions">
            <button type="button" class="btn-link edit-record-btn" data-id="${r.id}">Edit Jam</button>
            <button type="button" class="btn-link danger delete-record-btn" data-id="${r.id}">Hapus</button>
          </div>
        </div>

        <div class="history-body">
          <div class="photo-panel">
            ${inPhotoHtml}
            <div class="photo-info">
              <strong>Absen Masuk: ${escapeHtml(r.check_in_time || '-')}</strong>
              <span class="muted">${escapeHtml(r.check_in_location || '-')}</span>
              <p>${escapeHtml(r.check_in_note || 'Tidak ada catatan.')}</p>
            </div>
          </div>

          <div class="photo-panel">
            ${outPhotoHtml}
            <div class="photo-info">
              <strong>Absen Pulang: ${escapeHtml(r.check_out_time || 'Belum Absen')}</strong>
              <span class="muted">${escapeHtml(r.check_out_location || '-')}</span>
              <p>${escapeHtml(r.check_out_note || 'Belum ada logbook pulang.')}</p>
            </div>
          </div>
        </div>
      </article>
    `;
  }).join('');

  container.querySelectorAll('.edit-record-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rec = state.records.find((r) => String(r.id) === btn.dataset.id);
      if (!rec) return;
      document.getElementById('edit-record-id').value = String(rec.id);
      document.getElementById('edit-modal-subtitle').textContent =
        `${rec.intern_name} • ${rec.day_name}, ${formatDateId(rec.date)}`;
      document.getElementById('edit-check-in-time').value = rec.check_in_time || '';
      document.getElementById('edit-check-out-time').value = rec.check_out_time || '';
      document.getElementById('edit-check-in-note').value = rec.check_in_note || '';
      document.getElementById('edit-check-out-note').value = rec.check_out_note || '';
      showAlert('edit-time-alert', '', '');
      document.getElementById('edit-time-modal').classList.remove('hidden');
    });
  });

  container.querySelectorAll('.delete-record-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Hapus data absensi beserta foto bukti pada tanggal ini?')) return;
      try {
        await apiFetch(`/api/attendance/${btn.dataset.id}`, { method: 'DELETE' });
        showToast('Data absensi berhasil dihapus.');
        await loadAllData();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

// Calendar & Recap Table
function renderCalendarAndRecap() {
  const [year, month] = state.calendarMonth.split('-').map(Number);
  document.getElementById('cal-month-label').textContent = `${MONTH_NAMES_ID[month - 1]} ${year}`;

  const grid = document.getElementById('calendar-grid');
  const headers = ['Senin', 'Selasa', 'Rabu', 'Kamis', "Jum'at", 'Sabtu', 'Minggu'];
  let html = headers.map((h, i) =>
    `<div class="cal-header-cell ${i >= 5 ? 'weekend' : ''}">${h}</div>`
  ).join('');

  const firstDay = new Date(year, month - 1, 1, 12, 0, 0);
  const daysInMonth = new Date(year, month, 0).getDate();
  // Convert JS getDay (0=Sun..6=Sat) into Mon-first offset (0=Mon..6=Sun)
  const startOffset = (firstDay.getDay() + 6) % 7;
  const todayStr = getTodayIso();

  for (let i = 0; i < startOffset; i += 1) {
    html += '<div class="cal-cell outside"></div>';
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const info = inspectWeekday(dateStr);
    const isWeekend = !info.isWorkday;
    const isToday = dateStr === todayStr;

    const dayRecords = state.records.filter((r) => r.date === dateStr);
    const chips = dayRecords.map((r) => {
      const done = r.check_in_time && r.check_out_time ? '✓' : '•';
      return `<div class="cal-chip" style="background:${escapeHtml(r.intern_color)}" title="${escapeHtml(r.intern_name)}: ${escapeHtml(r.check_in_time || '-')} - ${escapeHtml(r.check_out_time || '-')}">${done} ${escapeHtml(r.intern_name.split(' ')[0])}</div>`;
    }).join('');

    html += `
      <div class="cal-cell ${isWeekend ? 'weekend' : ''} ${isToday ? 'today' : ''}">
        <div class="cal-day-num">
          <span>${day}</span>
          ${isWeekend ? '<small>Libur</small>' : ''}
        </div>
        ${chips}
      </div>
    `;
  }

  grid.innerHTML = html;

  // Recap table for selected month
  const monthRecords = state.records.filter((r) => r.date.startsWith(state.calendarMonth));
  const tbody = document.getElementById('recap-table-body');
  if (monthRecords.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="muted">Belum ada data absensi pada bulan ${MONTH_NAMES_ID[month - 1]} ${year}.</td></tr>`;
    return;
  }

  tbody.innerHTML = monthRecords.map((r) => {
    const isComplete = Boolean(r.check_in_time && r.check_out_time);
    const compText = isComplete ? 'Lengkap' : 'Belum Pulang';
    const inNote = r.check_in_note ? `Masuk: ${r.check_in_note}` : '';
    const outNote = r.check_out_note ? `Pulang: ${r.check_out_note}` : '';
    const combinedNotes = [inNote, outNote].filter(Boolean).join(' • ') || '-';

    return `
      <tr>
        <td><strong>${escapeHtml(r.date)}</strong><br><small class="muted">${escapeHtml(r.day_name)}</small></td>
        <td><strong>${escapeHtml(r.intern_name)}</strong><br><small class="muted">${escapeHtml(r.intern_nim)} • ${escapeHtml(r.intern_role)}</small></td>
        <td><strong>${escapeHtml(r.check_in_time || '-')}</strong><br><small class="muted">${escapeHtml(r.check_in_location || '-')}</small></td>
        <td><strong>${escapeHtml(r.check_out_time || 'Belum Absen')}</strong><br><small class="muted">${escapeHtml(r.check_out_location || '-')}</small></td>
        <td>${escapeHtml(computeDurationLabel(r.check_in_time, r.check_out_time))}</td>
        <td>
          <span class="badge ${r.status === 'Terlambat' ? 'badge-warning' : 'badge-success'}">${escapeHtml(r.status)}</span>
          <br><small class="muted">${escapeHtml(compText)}</small>
        </td>
        <td>${escapeHtml(combinedNotes)}</td>
      </tr>
    `;
  }).join('');
}

function buildExportQuery(params) {
  const qs = new URLSearchParams();
  if (params.internId) qs.set('internId', params.internId);
  if (params.month) qs.set('month', params.month);
  if (params.status && params.status !== 'all') qs.set('status', params.status);
  qs.set('today', getTodayIso());
  return qs.toString();
}

function openPdfReportPreview(records, filterDesc) {
  const { settings, interns } = state.dashboard;
  const sheet = document.getElementById('pdf-report-sheet');

  const summaryHtml = interns.map((intern) => {
    const subRows = records.filter((r) => r.intern_id === intern.id);
    const onTime = subRows.filter((r) => r.status === 'Hadir').length;
    const late = subRows.filter((r) => r.status === 'Terlambat').length;
    const complete = subRows.filter((r) => r.check_in_time && r.check_out_time).length;
    return `
      <div class="pdf-summary-box">
        <strong>Mahasiswa ${intern.slot_number}: ${escapeHtml(intern.name)} (${escapeHtml(intern.nim)})</strong>
        <div>${escapeHtml(intern.program)} • ${escapeHtml(intern.role)}</div>
        <div>Total Data: <strong>${subRows.length}</strong> hari • Tepat Waktu: <strong>${onTime}</strong> • Terlambat: <strong>${late}</strong> • Lengkap: <strong>${complete}</strong></div>
      </div>
    `;
  }).join('');

  const rowsHtml = records.length === 0
    ? '<tr><td colspan="7" class="muted">Tidak ada data absensi untuk filter yang dipilih.</td></tr>'
    : records.map((r, idx) => {
        const isComplete = Boolean(r.check_in_time && r.check_out_time);
        const compLabel = isComplete ? 'Lengkap (Masuk & Pulang)' : 'Sudah Masuk • Belum Pulang';
        const inThumb = r.check_in_photo
          ? `<img class="pdf-thumb" src="${escapeHtml(r.check_in_photo)}" alt="Foto Masuk" />`
          : '';
        const outThumb = r.check_out_photo
          ? `<img class="pdf-thumb" src="${escapeHtml(r.check_out_photo)}" alt="Foto Pulang" />`
          : '';

        return `
          <tr>
            <td>${idx + 1}</td>
            <td><strong>${escapeHtml(r.date)}</strong><br>${escapeHtml(r.day_name)}</td>
            <td><strong>${escapeHtml(r.intern_name)}</strong><br><small>NIM ${escapeHtml(r.intern_nim)}</small><br><small>${escapeHtml(r.intern_role)}</small></td>
            <td>
              <strong>${escapeHtml(r.check_in_time || '-')}</strong><br>
              <small>${escapeHtml(r.check_in_location || '-')}</small><br>
              <small>Ket: ${escapeHtml(r.check_in_note || 'Tidak ada catatan.')}</small>
              ${inThumb}
            </td>
            <td>
              <strong>${escapeHtml(r.check_out_time || 'Belum Absen')}</strong><br>
              <small>${escapeHtml(r.check_out_location || '-')}</small><br>
              <small>Logbook: ${escapeHtml(r.check_out_note || 'Belum ada logbook pulang.')}</small>
              ${outThumb}
            </td>
            <td>${escapeHtml(computeDurationLabel(r.check_in_time, r.check_out_time))}</td>
            <td>
              <span class="badge ${r.status === 'Terlambat' ? 'badge-warning' : 'badge-success'}">${escapeHtml(r.status)}</span>
              <br><small>${escapeHtml(compLabel)}</small>
            </td>
          </tr>
        `;
      }).join('');

  sheet.innerHTML = `
    <div class="pdf-header">
      <div>
        <h2>LAPORAN ABSENSI MAGANG REMOTE (TIME MARK)</h2>
        <div class="pdf-meta-grid">
          <div><strong>Program:</strong> ${escapeHtml(settings.internship_title)}</div>
          <div><strong>Instansi Mitra:</strong> ${escapeHtml(settings.company_name)}</div>
          <div><strong>Periode Magang:</strong> ${escapeHtml(formatDateId(settings.start_date))} s.d. ${escapeHtml(formatDateId(settings.end_date))} (${escapeHtml(settings.work_days_label)}, ${escapeHtml(settings.work_start)}–${escapeHtml(settings.work_end)})</div>
          <div><strong>Cakupan Laporan:</strong> ${escapeHtml(filterDesc)}</div>
        </div>
      </div>
      <div class="pdf-meta-grid" style="text-align:right;">
        <div><strong>Tanggal Cetak</strong></div>
        <div>${escapeHtml(formatDateId(getTodayIso()))}</div>
      </div>
    </div>

    <div class="pdf-summary-grid">${summaryHtml}</div>

    <table class="pdf-table">
      <thead>
        <tr>
          <th style="width:28px;">No</th>
          <th style="width:86px;">Tanggal &amp; Hari</th>
          <th style="width:130px;">Mahasiswa</th>
          <th>Absen Masuk &amp; Foto Time Mark</th>
          <th>Absen Pulang &amp; Foto Time Mark</th>
          <th style="width:54px;">Durasi</th>
          <th style="width:95px;">Status &amp; Ket.</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>

    <div class="pdf-footer-sign">
      <span>Dicetak dari Sistem Absensi Magang Remote (Time Mark)</span>
      <span>Total Baris Laporan: ${records.length} catatan kehadiran</span>
    </div>
  `;

  document.getElementById('pdf-report-modal').classList.remove('hidden');
}

// Settings
function renderSettings() {
  const { interns, settings } = state.dashboard;
  const container = document.getElementById('intern-settings-forms');

  container.innerHTML = interns.map((intern) => `
    <form class="intern-setting-box intern-edit-form" data-id="${intern.id}">
      <h3>Mahasiswa Magang ${intern.slot_number}</h3>
      <div class="form-row">
        <div class="form-group">
          <label>Nama Lengkap</label>
          <input type="text" name="name" value="${escapeHtml(intern.name)}" required />
        </div>
        <div class="form-group">
          <label>NIM</label>
          <input type="text" name="nim" value="${escapeHtml(intern.nim)}" required />
        </div>
      </div>
      <div class="form-row" style="margin-top:10px;">
        <div class="form-group">
          <label>Program Studi / Semester</label>
          <input type="text" name="program" value="${escapeHtml(intern.program)}" required />
        </div>
        <div class="form-group">
          <label>Peran / Divisi Remote</label>
          <input type="text" name="role" value="${escapeHtml(intern.role)}" required />
        </div>
      </div>
      <div style="margin-top:12px;">
        <button type="submit" class="btn-secondary btn-sm">Simpan Profil Mahasiswa ${intern.slot_number}</button>
      </div>
    </form>
  `).join('');

  container.querySelectorAll('.intern-edit-form').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = form.dataset.id;
      const fd = new FormData(form);
      try {
        await apiFetch(`/api/interns/${id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: fd.get('name'),
            nim: fd.get('nim'),
            program: fd.get('program'),
            role: fd.get('role'),
          }),
        });
        showToast('Profil mahasiswa berhasil diperbarui.');
        await loadAllData();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  document.getElementById('set-title').value = settings.internship_title;
  document.getElementById('set-company').value = settings.company_name;
  document.getElementById('set-start').value = settings.start_date;
  document.getElementById('set-end').value = settings.end_date;
  document.getElementById('set-work-start').value = settings.work_start;
  document.getElementById('set-work-end').value = settings.work_end;
  document.getElementById('set-tolerance').value = settings.late_tolerance_minutes;
}

// Event Bindings
function initEvents() {
  // Tabs
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      document.querySelectorAll('.tab-btn').forEach((b) => {
        b.classList.toggle('active', b === btn);
        b.setAttribute('aria-selected', String(b === btn));
      });
      document.querySelectorAll('.tab-panel').forEach((panel) => {
        panel.classList.toggle('active', panel.id === `tab-${target}`);
      });
    });
  });

  // Type toggle
  document.getElementById('btn-type-in').addEventListener('click', () => {
    setAttendanceType('in');
    syncFormStatusHint();
  });
  document.getElementById('btn-type-out').addEventListener('click', () => {
    setAttendanceType('out');
    syncFormStatusHint();
  });

  // Date & Time
  document.getElementById('input-date').value = getTodayIso();
  setTimeMode('auto');

  document.getElementById('btn-time-auto').addEventListener('click', () => setTimeMode('auto'));
  document.getElementById('btn-time-manual').addEventListener('click', () => setTimeMode('manual'));

  document.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      setTimeMode('manual');
      document.getElementById('input-time').value = btn.dataset.preset;
    });
  });

  document.getElementById('input-date').addEventListener('change', () => {
    autoPickAttendanceType();
    syncFormStatusHint();
  });

  document.getElementById('btn-now-time').addEventListener('click', () => {
    document.getElementById('input-time').value = getNowTimeStr();
  });

  // Dropzone
  const dropzone = document.getElementById('photo-dropzone');
  const fileInput = document.getElementById('input-photo');

  dropzone.addEventListener('click', (e) => {
    if (e.target.id === 'btn-clear-photo') return;
    fileInput.click();
  });
  fileInput.addEventListener('change', (e) => {
    if (e.target.files[0]) handleSelectedFile(e.target.files[0]);
  });

  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    if (e.dataTransfer.files[0]) handleSelectedFile(e.dataTransfer.files[0]);
  });

  document.getElementById('btn-clear-photo').addEventListener('click', (e) => {
    e.stopPropagation();
    clearSelectedFile();
  });

  // Submit attendance
  document.getElementById('attendance-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    showAlert('form-alert', '', '');

    const dateVal = document.getElementById('input-date').value;
    const timeVal = document.getElementById('input-time').value;
    const locationVal = document.getElementById('input-location').value;
    const noteVal = document.getElementById('input-note').value;
    const existing = findRecordFor(state.selectedInternId, dateVal);
    const hasExistingPhoto =
      state.selectedType === 'in'
        ? Boolean(existing?.check_in_photo)
        : Boolean(existing?.check_out_photo);

    if (!state.selectedFile && !hasExistingPhoto) {
      showAlert('form-alert', 'Silakan unggah foto bukti dari aplikasi Time Mark terlebih dahulu.', 'error');
      return;
    }

    const submitBtn = document.getElementById('btn-submit-absen');
    submitBtn.disabled = true;
    const originalText = submitBtn.textContent;
    submitBtn.textContent = 'Mengunggah & Menyimpan...';

    try {
      let uploadFile = state.selectedFile;
      if (uploadFile && document.getElementById('chk-watermark').checked) {
        const intern = state.dashboard.interns.find((i) => i.id === state.selectedInternId);
        const info = inspectWeekday(dateVal);
        uploadFile = await applyTimeMarkWatermark(uploadFile, {
          type: state.selectedType,
          time: timeVal,
          internName: intern?.name || 'Mahasiswa',
          nim: intern?.nim || '',
          dayName: info?.dayName || '',
          dateLabel: formatDateId(dateVal),
          location: locationVal || 'Remote (WFH)',
        });
      }

      const fd = new FormData();
      fd.append('intern_id', String(state.selectedInternId));
      fd.append('type', state.selectedType);
      fd.append('date', dateVal);
      fd.append('time', timeVal);
      fd.append('location', locationVal);
      fd.append('note', noteVal);
      if (uploadFile) {
        fd.append('photo', uploadFile);
      }

      await apiFetch('/api/attendance', { method: 'POST', body: fd });
      showToast(
        state.selectedType === 'in'
          ? 'Absen Masuk & foto Time Mark tersimpan!'
          : 'Absen Pulang & foto Time Mark tersimpan!'
      );
      clearSelectedFile();
      document.getElementById('input-note').value = '';
      await loadAllData();
      autoPickAttendanceType();
      syncFormStatusHint();
    } catch (err) {
      showAlert('form-alert', err.message, 'error');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = originalText;
      syncFormStatusHint();
    }
  });

  // Filters
  ['filter-intern', 'filter-month', 'filter-status'].forEach((id) => {
    document.getElementById(id).addEventListener('change', renderHistory);
  });
  document.getElementById('btn-reset-filters').addEventListener('click', () => {
    document.getElementById('filter-intern').value = '';
    document.getElementById('filter-month').value = '';
    document.getElementById('filter-status').value = 'all';
    renderHistory();
  });

  document.getElementById('btn-history-export-csv').addEventListener('click', () => {
    const qs = buildExportQuery({
      internId: document.getElementById('filter-intern').value,
      month: document.getElementById('filter-month').value,
      status: document.getElementById('filter-status').value,
    });
    window.location.href = `/api/export/csv?${qs}`;
  });
  document.getElementById('btn-history-export-excel').addEventListener('click', () => {
    const qs = buildExportQuery({
      internId: document.getElementById('filter-intern').value,
      month: document.getElementById('filter-month').value,
      status: document.getElementById('filter-status').value,
    });
    window.location.href = `/api/export/excel?${qs}`;
  });
  document.getElementById('btn-history-export-pdf').addEventListener('click', () => {
    const internId = document.getElementById('filter-intern').value;
    const month = document.getElementById('filter-month').value;
    const status = document.getElementById('filter-status').value;
    const internObj = state.dashboard.interns.find((i) => String(i.id) === internId);
    const desc = [
      internObj ? internObj.name : 'Semua Mahasiswa',
      month || 'Semua Bulan',
      status !== 'all' ? `Status ${status}` : 'Semua Status',
    ].join(' • ');
    openPdfReportPreview(getFilteredRecords(), desc);
  });

  // Calendar controls
  const shiftCalMonth = (delta) => {
    const [y, m] = state.calendarMonth.split('-').map(Number);
    const dt = new Date(y, m - 1 + delta, 1, 12, 0, 0);
    state.calendarMonth = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    renderCalendarAndRecap();
  };
  document.getElementById('btn-cal-prev').addEventListener('click', () => shiftCalMonth(-1));
  document.getElementById('btn-cal-next').addEventListener('click', () => shiftCalMonth(1));

  document.getElementById('btn-export-csv').addEventListener('click', () => {
    const qs = buildExportQuery({ month: state.calendarMonth || '' });
    window.location.href = `/api/export/csv?${qs}`;
  });
  document.getElementById('btn-export-excel').addEventListener('click', () => {
    const qs = buildExportQuery({ month: state.calendarMonth || '' });
    window.location.href = `/api/export/excel?${qs}`;
  });
  document.getElementById('btn-print-report').addEventListener('click', () => {
    const monthRecords = state.records.filter((r) => r.date.startsWith(state.calendarMonth));
    const [year, month] = state.calendarMonth.split('-').map(Number);
    openPdfReportPreview(monthRecords, `Bulan ${MONTH_NAMES_ID[month - 1]} ${year}`);
  });

  // Settings form
  document.getElementById('settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    showAlert('settings-alert', '', '');
    try {
      await apiFetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          internship_title: document.getElementById('set-title').value,
          company_name: document.getElementById('set-company').value,
          start_date: document.getElementById('set-start').value,
          end_date: document.getElementById('set-end').value,
          work_start: document.getElementById('set-work-start').value,
          work_end: document.getElementById('set-work-end').value,
          late_tolerance_minutes: Number(document.getElementById('set-tolerance').value),
        }),
      });
      showToast('Pengaturan magang berhasil disimpan.');
      await loadAllData();
    } catch (err) {
      showAlert('settings-alert', err.message, 'error');
    }
  });

  // Lightbox Modal
  const modal = document.getElementById('photo-modal');
  document.addEventListener('click', (e) => {
    const img = e.target.closest('.zoomable-img');
    if (!img) return;
    document.getElementById('modal-img').src = img.src;
    document.getElementById('modal-title').textContent = img.dataset.title || 'Bukti Time Mark';
    document.getElementById('modal-subtitle').textContent = img.dataset.sub || '';
    document.getElementById('modal-meta').textContent = img.dataset.meta || '';
    modal.classList.remove('hidden');
  });

  document.getElementById('modal-close').addEventListener('click', () => {
    modal.classList.add('hidden');
  });
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.classList.add('hidden');
  });

  // Edit Time Modal
  const editModal = document.getElementById('edit-time-modal');
  const closeEditModal = () => editModal.classList.add('hidden');
  document.getElementById('edit-modal-close').addEventListener('click', closeEditModal);
  document.getElementById('btn-cancel-edit-time').addEventListener('click', closeEditModal);
  editModal.addEventListener('click', (e) => {
    if (e.target === editModal) closeEditModal();
  });

  document.getElementById('edit-time-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    showAlert('edit-time-alert', '', '');
    const id = document.getElementById('edit-record-id').value;
    try {
      await apiFetch(`/api/attendance/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          check_in_time: document.getElementById('edit-check-in-time').value,
          check_out_time: document.getElementById('edit-check-out-time').value,
          check_in_note: document.getElementById('edit-check-in-note').value,
          check_out_note: document.getElementById('edit-check-out-note').value,
        }),
      });
      closeEditModal();
      showToast('Jam absensi berhasil diperbarui.');
      await loadAllData();
      syncFormStatusHint();
    } catch (err) {
      showAlert('edit-time-alert', err.message, 'error');
    }
  });

  // PDF Report Modal
  const pdfModal = document.getElementById('pdf-report-modal');
  const closePdfModal = () => {
    pdfModal.classList.add('hidden');
    document.body.classList.remove('printing-pdf');
  };
  document.getElementById('btn-pdf-close').addEventListener('click', closePdfModal);
  pdfModal.addEventListener('click', (e) => {
    if (e.target === pdfModal) closePdfModal();
  });
  document.getElementById('btn-pdf-print-now').addEventListener('click', () => {
    document.body.classList.add('printing-pdf');
    window.print();
  });
  window.addEventListener('afterprint', () => {
    document.body.classList.remove('printing-pdf');
  });
}

(async function bootstrap() {
  updateLiveClock();
  setInterval(updateLiveClock, 1000);
  initEvents();
  try {
    await loadAllData();
    autoPickAttendanceType();
    syncFormStatusHint();
  } catch (err) {
    showToast(`Gagal memuat data: ${err.message}`, 'error');
  }
})();
