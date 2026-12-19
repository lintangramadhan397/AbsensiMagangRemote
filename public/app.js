const DAY_NAMES_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', "Jum'at", 'Sabtu'];
const MONTH_NAMES_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

const state = {
  user: null,
  dashboard: null,
  records: [],
  selectedInternId: null,
  selectedType: 'in', // 'in' | 'out'
  timeMode: 'auto', // 'auto' | 'manual'
  selectedFile: null,
  previewObjectUrl: null,
  calendarMonth: null, // YYYY-MM
  backups: [],
  personalSummary: null,
  monthlyRecapMonth: null, // YYYY-MM
  monthlyRecap: null,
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

function isAdmin() {
  return Boolean(state.user && state.user.role === 'admin');
}

function clearStudentSummary() {
  state.personalSummary = null;
  const card = document.getElementById('student-summary-card');
  if (card) card.classList.add('hidden');
  const stats = document.getElementById('student-summary-stats');
  if (stats) stats.innerHTML = '';
  const subtitle = document.getElementById('student-summary-subtitle');
  if (subtitle) subtitle.textContent = 'Data kehadiran milik Anda sendiri.';
}

function showLoginScreen() {
  clearStudentSummary();
  document.getElementById('app-shell').classList.add('hidden');
  document.getElementById('login-screen').classList.remove('hidden');
  document.body.classList.remove('role-student');
}

function showAppScreen() {
  document.getElementById('login-screen').classList.add('hidden');
  document.getElementById('app-shell').classList.remove('hidden');
  document.body.classList.toggle('role-student', !isAdmin());

  const roleLabel = isAdmin() ? 'Admin / Pembimbing' : 'Mahasiswa';
  const nameLabel = isAdmin()
    ? state.user.username
    : (state.user.intern_name || state.user.username);
  document.getElementById('sidebar-user-name').textContent = nameLabel;
  document.getElementById('sidebar-user-role').textContent = roleLabel;

  document.querySelectorAll('.tab-btn[data-tab="pengaturan"]').forEach((btn) => {
    btn.classList.toggle('hidden', !isAdmin());
  });
  if (!isAdmin() && document.querySelector('.tab-btn.active')?.dataset.tab === 'pengaturan') {
    document.querySelector('.tab-btn[data-tab="absen"]').click();
  }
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
  const toggleBtn = document.getElementById('btn-time-toggle');

  if (state.timeMode === 'auto') {
    input.readOnly = true;
    input.value = getNowTimeStr();
    presets.classList.add('hidden');
    hint.textContent = 'Otomatis mengikuti jam saat ini (24 jam).';
    toggleBtn.textContent = 'Manual';
  } else {
    input.readOnly = false;
    presets.classList.remove('hidden');
    hint.textContent = 'Ketik jam 24 jam (contoh 08:00:00) atau pilih preset.';
    toggleBtn.textContent = 'Otomatis';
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
  renderHeroPanel();
  renderTodayPanel();
  renderQuickSummary();
  renderLatestActivity();
  renderWeeklyTrend();
  populateFilterInterns();
  renderHistory();
  renderCalendarAndRecap();
  renderSettings();
  const monthlyMonthInput = document.getElementById('monthly-recap-month');
  if (monthlyMonthInput) monthlyMonthInput.value = currentMonthlyRecapMonth();
  try {
    await loadMonthlyRecap();
  } catch (err) {
    renderMonthlyRecapError(err.message);
  }
  if (isAdmin()) {
    clearStudentSummary();
  } else {
    try {
      const personal = await apiFetch('/api/my-summary');
      state.personalSummary = personal.summary;
      renderStudentSummary();
    } catch {
      clearStudentSummary();
    }
  }
  if (isAdmin()) {
    try {
      await loadBackups();
    } catch (err) {
      showAlert('backup-alert', err.message, 'error');
    }
  }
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

    return `
      <article class="intern-card">
        <div class="intern-identity">
          <div class="avatar" style="background:${escapeHtml(intern.accent_color)}">
            ${escapeHtml(getInitials(intern.name))}
          </div>
          <h3>${escapeHtml(intern.name)}</h3>
        </div>
        <div class="intern-card-right">
          ${statusBadge}
        </div>
      </article>
    `;
  }).join('');
}

function renderHeroPanel() {
  const today = getTodayIso();
  const info = inspectWeekday(today);
  document.getElementById('hero-date-line').textContent =
    `${info ? info.dayName : ''}, ${formatDateId(today)} • ${info && info.isWorkday ? 'Hari kerja aktif' : 'Hari libur'}`;

  const list = document.getElementById('hero-interns');
  list.innerHTML = state.dashboard.interns.map((intern) => {
    const rec = intern.today;
    let badge = '<span class="badge badge-neutral">Belum Hadir</span>';
    let btnLabel = 'Isi Absen Masuk';
    if (rec && rec.check_in_time && rec.check_out_time) {
      badge = '<span class="badge badge-success">Lengkap</span>';
      btnLabel = 'Buka Form';
    } else if (rec && rec.check_in_time) {
      badge = '<span class="badge badge-warning">Sudah Masuk</span>';
      btnLabel = 'Isi Absen Pulang';
    }
    const parts = [];
    if (rec && rec.check_in_time) parts.push(`Masuk ${rec.check_in_time.slice(0, 5)}`);
    if (rec && rec.check_out_time) parts.push(`Pulang ${rec.check_out_time.slice(0, 5)}`);
    const timeLine = parts.length > 0 ? parts.join(' • ') : 'Belum ada absensi hari ini';

    return `
      <article class="hero-intern">
        <div class="avatar" style="background:${escapeHtml(intern.accent_color)}">
          ${escapeHtml(getInitials(intern.name))}
        </div>
        <div class="hero-intern-info">
          <strong>${escapeHtml(intern.name)}</strong>
          <small>${escapeHtml(intern.nim)} • ${escapeHtml(timeLine)}</small>
        </div>
        <div class="hero-intern-action">
          ${badge}
          <button type="button" class="btn-primary btn-sm hero-open-form" data-id="${intern.id}">
            ${btnLabel}
          </button>
        </div>
      </article>
    `;
  }).join('');

  list.querySelectorAll('.hero-open-form').forEach((btn) => {
    btn.addEventListener('click', () => openAttendanceModal(Number(btn.dataset.id)));
  });
}

function renderLatestActivity() {
  const container = document.getElementById('latest-activity-list');
  const latest = [...state.records]
    .sort((a, b) =>
      String(b.date).localeCompare(String(a.date)) ||
      String(b.check_in_time || '').localeCompare(String(a.check_in_time || ''))
    )
    .slice(0, 5);

  if (latest.length === 0) {
    container.innerHTML = '<p class="muted">Belum ada aktivitas absensi.</p>';
    return;
  }

  container.innerHTML = latest.map((rec) => {
    const inTime = rec.check_in_time ? rec.check_in_time.slice(0, 5) : '-';
    const outTime = rec.check_out_time ? rec.check_out_time.slice(0, 5) : null;
    const badgeClass = rec.status === 'Terlambat' ? 'badge-warning' : 'badge-success';

    return `
      <div class="latest-item">
        <div class="latest-date">${escapeHtml(formatDateId(rec.date))}</div>
        <div class="latest-info">
          <strong>${escapeHtml(rec.intern_name)}</strong>
          <small>Masuk ${escapeHtml(inTime)}${outTime ? ` • Pulang ${escapeHtml(outTime)}` : ''}</small>
        </div>
        <span class="badge ${badgeClass}">${escapeHtml(rec.status || 'Hadir')}</span>
      </div>
    `;
  }).join('');
}

function toIsoDate(dt) {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getWeekStartIso(dateStr) {
  const dt = parseIsoDate(dateStr);
  if (!dt) return null;
  const day = dt.getDay();
  dt.setDate(dt.getDate() + (day === 0 ? -6 : 1 - day));
  return toIsoDate(dt);
}

function formatWeekRange(startIso) {
  const start = parseIsoDate(startIso);
  const end = new Date(start);
  end.setDate(end.getDate() + 6);
  const shortMonth = (d) => MONTH_NAMES_ID[d.getMonth()].slice(0, 3);
  return `${start.getDate()} ${shortMonth(start)} – ${end.getDate()} ${shortMonth(end)} ${end.getFullYear()}`;
}

function renderWeeklyTrend() {
  const counts = new Map();
  state.records.forEach((rec) => {
    const week = getWeekStartIso(rec.date);
    if (!week) return;
    const entry = counts.get(week) || { total: 0, onTime: 0, late: 0 };
    entry.total += 1;
    if (rec.status === 'Terlambat') entry.late += 1;
    else entry.onTime += 1;
    counts.set(week, entry);
  });

  const weeksNewestFirst = [];
  const cursor = parseIsoDate(getWeekStartIso(getTodayIso()));
  for (let i = 0; i < 4; i += 1) {
    weeksNewestFirst.push(toIsoDate(cursor));
    cursor.setDate(cursor.getDate() - 7);
  }
  const chartWeeks = [...weeksNewestFirst].reverse();
  const values = chartWeeks.map((week) => counts.get(week) || { total: 0, onTime: 0, late: 0 });

  const series = [
    { key: 'total', label: 'Hari Hadir', color: '#4f46e5' },
    { key: 'onTime', label: 'Tepat Waktu', color: '#059669' },
    { key: 'late', label: 'Terlambat', color: '#d97706' },
  ];

  document.getElementById('weekly-legend').innerHTML = series.map((s) =>
    `<span><i class="legend-dot" style="background:${s.color}"></i>${s.label}</span>`
  ).join('');

  const W = 720, H = 240;
  const pad = { l: 36, r: 20, t: 28, b: 38 };
  const innerW = W - pad.l - pad.r;
  const innerH = H - pad.t - pad.b;
  const maxVal = Math.max(4, ...values.flatMap((v) => [v.total, v.onTime, v.late]));
  const x = (i) => pad.l + (innerW * i) / (chartWeeks.length - 1);
  const y = (v) => pad.t + innerH - (v / maxVal) * innerH;

  let svg = '';
  for (let t = 0; t <= maxVal; t += 1) {
    const yy = y(t);
    svg += `<line x1="${pad.l}" y1="${yy}" x2="${W - pad.r}" y2="${yy}" stroke="#e2e8f0" stroke-width="1" />`;
    svg += `<text x="${pad.l - 8}" y="${yy + 4}" text-anchor="end" font-size="11" fill="#64748b">${t}</text>`;
  }
  chartWeeks.forEach((week, i) => {
    const isFirst = i === 0;
    const isLast = i === chartWeeks.length - 1;
    const label = isLast ? 'Minggu ini' : formatWeekRange(week).replace(/ \d{4}$/, '');
    const anchor = isFirst ? 'start' : isLast ? 'end' : 'middle';
    svg += `<text x="${x(i)}" y="${H - 12}" text-anchor="${anchor}" font-size="11" fill="#64748b">${label}</text>`;
  });

  const placedLabels = new Set();
  series.forEach((s) => {
    const pts = values.map((v, i) => `${x(i)},${y(v[s.key])}`).join(' ');
    svg += `<polyline points="${pts}" fill="none" stroke="${s.color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />`;
    values.forEach((v, i) => {
      const cx = x(i);
      const cy = y(v[s.key]);
      svg += `<circle cx="${cx}" cy="${cy}" r="4.5" fill="${s.color}" stroke="#fff" stroke-width="1.5"><title>${s.label} • ${formatWeekRange(chartWeeks[i])}: ${v[s.key]}</title></circle>`;
      const key = `${cx},${cy}`;
      if (placedLabels.has(key)) return;
      placedLabels.add(key);
      svg += `<text x="${cx}" y="${cy - 10}" text-anchor="middle" font-size="11" font-weight="700" fill="${s.color}">${v[s.key]}</text>`;
    });
  });
  document.getElementById('weekly-chart').innerHTML = svg;

  const filter = document.getElementById('weekly-week-filter');
  const dayList = document.getElementById('weekly-day-list');
  let selectedWeek = 'all';

  function renderDayNotes() {
    const weekSet = new Set(weeksNewestFirst);
    const filtered = state.records.filter((rec) => {
      const week = getWeekStartIso(rec.date);
      if (!weekSet.has(week)) return false;
      return selectedWeek === 'all' || week === selectedWeek;
    });
    if (filtered.length === 0) {
      dayList.innerHTML = '<p class="muted">Belum ada catatan kegiatan pada minggu ini.</p>';
      return;
    }

    const byDate = new Map();
    filtered.forEach((rec) => {
      if (!byDate.has(rec.date)) byDate.set(rec.date, []);
      byDate.get(rec.date).push(rec);
    });
    const dates = [...byDate.keys()].sort((a, b) => b.localeCompare(a));

    dayList.innerHTML = dates.map((date) => {
      const entries = byDate.get(date).map((rec) => {
        const notes = [];
        if (rec.check_in_note) notes.push(rec.check_in_note);
        if (rec.check_out_note) notes.push(rec.check_out_note);
        const noteHtml = notes.length > 0
          ? notes.map((n) => `<p>${escapeHtml(n)}</p>`).join('')
          : '<p>Tidak ada catatan.</p>';
        return `
          <div class="day-entry">
            <strong>${escapeHtml(rec.intern_name)}</strong>
            ${noteHtml}
          </div>
        `;
      }).join('');
      return `
        <div class="day-group">
          <div class="day-head">
            <strong>${escapeHtml(formatDateId(date))}</strong>
            <span class="muted">${escapeHtml(byDate.get(date)[0].day_name || '')}</span>
          </div>
          ${entries}
        </div>
      `;
    }).join('');
  }

  const options = [{ value: 'all', label: 'Semua' }].concat(
    weeksNewestFirst.map((week) => ({
      value: week,
      label: week === weeksNewestFirst[0] ? 'Minggu ini' : formatWeekRange(week).replace(/ \d{4}$/, ''),
    }))
  );
  filter.innerHTML = options.map((opt) =>
    `<button type="button" class="week-chip ${opt.value === selectedWeek ? 'active' : ''}" data-week="${opt.value}">${opt.label}</button>`
  ).join('');
  filter.querySelectorAll('.week-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedWeek = btn.dataset.week;
      filter.querySelectorAll('.week-chip').forEach((b) => b.classList.toggle('active', b === btn));
      renderDayNotes();
    });
  });
  renderDayNotes();
}

function openAttendanceModal(internId) {
  if (internId) state.selectedInternId = internId;
  renderFormInternSelector();
  autoPickAttendanceType();
  syncFormStatusHint();
  document.getElementById('form-modal').classList.remove('hidden');
  document.body.classList.add('modal-open');
  const box = document.querySelector('.form-modal-box');
  if (box) box.scrollTop = 0;
  const closeBtn = document.getElementById('btn-close-form-modal');
  if (closeBtn) closeBtn.focus();
}

function closeAttendanceModal() {
  document.getElementById('form-modal').classList.add('hidden');
  document.body.classList.remove('modal-open');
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
    submitBtn.textContent = 'Kirim Absensi Masuk';
    labelNote.textContent = 'Catatan Awal Kerja (Opsional)';
  } else {
    submitBtn.textContent = 'Kirim Absensi Pulang';
    labelNote.textContent = 'Logbook Kegiatan Hari Ini';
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
  const submitBtn = document.getElementById('btn-submit-absen');
  const hintBox = document.getElementById('form-day-status-hint');
  let datePart = '';
  let hintClass = 'status-hint';

  if (!info) {
    datePart = 'Pilih tanggal yang valid.';
    hintClass += ' err';
    submitBtn.disabled = true;
  } else if (!info.isWorkday) {
    datePart = `Hari ${info.dayName} (Akhir Pekan) — Absensi hanya berlaku Senin – Jum'at.`;
    hintClass += ' err';
    submitBtn.disabled = true;
  } else {
    datePart = `Hari kerja valid: ${info.dayName}, ${formatDateId(dateStr)}.`;
    hintClass += ' ok';
    submitBtn.disabled = false;
  }

  const intern = state.dashboard.interns.find((i) => i.id === state.selectedInternId);
  const existing = findRecordFor(state.selectedInternId, dateStr);
  let attendPart = '';

  if (intern) {
    if (!existing) {
      if (state.selectedType === 'out') {
        attendPart = `${intern.name} belum Absen Masuk pada ${formatDateId(dateStr)}. Silakan lakukan Absen Masuk dahulu.`;
      } else {
        attendPart = `${intern.name} belum absen pada ${formatDateId(dateStr)}. Siap untuk Absen Masuk.`;
      }
    } else if (existing.check_in_time && !existing.check_out_time) {
      attendPart =
        `${intern.name} sudah Absen Masuk pukul ${existing.check_in_time}. ` +
        (state.selectedType === 'out'
          ? 'Silakan unggah foto RaamzTimark untuk Absen Pulang.'
          : 'Mengirim Absen Masuk lagi akan memperbarui data masuk.');
    } else {
      attendPart =
        `${intern.name} sudah lengkap Absen Masuk (${existing.check_in_time}) & Pulang (${existing.check_out_time}) pada tanggal ini.`;
    }
  }

  hintBox.className = hintClass;
  hintBox.replaceChildren();
  const dateLine = document.createElement('span');
  dateLine.className = 'hint-date';
  dateLine.textContent = datePart;
  hintBox.appendChild(dateLine);
  if (attendPart) {
    const attendLine = document.createElement('span');
    attendLine.textContent = attendPart;
    hintBox.appendChild(attendLine);
  }
}

function formatDurationText(totalMinutes) {
  const mins = Math.max(0, Number(totalMinutes) || 0);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m} m`;
  if (m === 0) return `${h} j`;
  return `${h} j ${m} m`;
}

function renderStudentSummary() {
  const card = document.getElementById('student-summary-card');
  const summary = state.personalSummary;
  if (!summary) {
    card.classList.add('hidden');
    return;
  }
  const { intern, stats, period } = summary;
  document.getElementById('student-summary-subtitle').textContent =
    `${intern.name} (${intern.nim}) • Periode ${formatDateId(period.start_date)} – ${formatDateId(period.end_date)}`;
  document.getElementById('student-summary-stats').innerHTML = `
    <div class="personal-stat">
      <strong>${stats.present_days}</strong>
      <span>Hari Hadir</span>
    </div>
    <div class="personal-stat">
      <strong>${stats.late_days}</strong>
      <span>Terlambat</span>
    </div>
    <div class="personal-stat">
      <strong>${formatDurationText(stats.total_minutes)}</strong>
      <span>Total Jam Kerja</span>
    </div>
    <div class="personal-stat">
      <strong>${stats.remaining_days}</strong>
      <span>Sisa Hari Magang</span>
    </div>
  `;
  card.classList.remove('hidden');
}

function renderQuickSummary() {
  const container = document.getElementById('quick-summary');
  const { interns } = state.dashboard;

  container.innerHTML = interns.map((intern) => `
    <div class="quick-intern">
      <div class="quick-intern-name">${escapeHtml(intern.name)}</div>
      <div class="quick-stats">
        <div class="quick-stat">
          <strong>${intern.stats.total_days}</strong>
          <span>Hari Hadir</span>
        </div>
        <div class="quick-stat">
          <strong>${intern.stats.on_time}</strong>
          <span>Tepat Waktu</span>
        </div>
        <div class="quick-stat">
          <strong>${intern.stats.late}</strong>
          <span>Terlambat</span>
        </div>
        <div class="quick-stat">
          <strong>${intern.stats.avg_hours} j</strong>
          <span>Rata-rata Jam</span>
        </div>
      </div>
    </div>
  `).join('');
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

// Photo handling + optional RaamzTimark watermark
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
  ctx.fillText(`RAAMZTIMARK REMOTE • ${meta.location}`, 38, h - barH + 34 + fontBig + fontSmall * 2);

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
  const total = state.dashboard.interns.length;
  select.innerHTML = `<option value="">Semua Mahasiswa (${total} Orang)</option>` +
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

  const rowsHtml = rows.map((r) => {
    const duration = computeDurationLabel(r.check_in_time, r.check_out_time);
    const badgeClass = r.status === 'Terlambat' ? 'badge-warning' : 'badge-success';

    const inPhotoHtml = r.check_in_photo
      ? `<img src="${escapeHtml(r.check_in_photo)}" alt="Foto Masuk" class="zoomable-img" data-title="${escapeHtml(r.intern_name)} • Absen Masuk" data-sub="${escapeHtml(r.day_name)}, ${escapeHtml(formatDateId(r.date))} • ${escapeHtml(r.check_in_time)}" data-meta="${escapeHtml(r.check_in_location || '')} — ${escapeHtml(r.check_in_note || '')}" />`
      : `<div class="thumb-empty">-</div>`;

    const outPhotoHtml = r.check_out_photo
      ? `<img src="${escapeHtml(r.check_out_photo)}" alt="Foto Pulang" class="zoomable-img" data-title="${escapeHtml(r.intern_name)} • Absen Pulang" data-sub="${escapeHtml(r.day_name)}, ${escapeHtml(formatDateId(r.date))} • ${escapeHtml(r.check_out_time)}" data-meta="${escapeHtml(r.check_out_location || '')} — ${escapeHtml(r.check_out_note || '')}" />`
      : `<div class="thumb-empty">-</div>`;

    return `
      <tr>
        <td>
          <strong>${escapeHtml(formatDateId(r.date))}</strong>
          <small>${escapeHtml(r.day_name)}</small>
        </td>
        <td>
          <strong>${escapeHtml(r.intern_name)}</strong>
          <small>${escapeHtml(r.intern_nim || '')}</small>
        </td>
        <td>
          <strong>${escapeHtml(r.check_in_time || '-')}</strong>
          <small>${escapeHtml(r.check_in_location || '-')}</small>
          ${r.check_in_note ? `<small class="history-note">${escapeHtml(r.check_in_note)}</small>` : ''}
        </td>
        <td>
          <strong>${escapeHtml(r.check_out_time || 'Belum Absen')}</strong>
          <small>${escapeHtml(r.check_out_location || '-')}</small>
          ${r.check_out_note ? `<small class="history-note">${escapeHtml(r.check_out_note)}</small>` : ''}
        </td>
        <td>${escapeHtml(duration)}</td>
        <td><span class="badge ${badgeClass}">${escapeHtml(r.status)}</span></td>
        <td>
          <div class="history-thumbs">
            <div class="history-thumb">${inPhotoHtml}<small>Masuk</small></div>
            <div class="history-thumb">${outPhotoHtml}<small>Pulang</small></div>
          </div>
        </td>
        ${isAdmin() ? `
        <td>
          <div class="history-actions">
            <button type="button" class="btn-link edit-record-btn" data-id="${r.id}">Edit Jam</button>
            <button type="button" class="btn-link danger delete-record-btn" data-id="${r.id}">Hapus</button>
          </div>
        </td>` : ''}
      </tr>
    `;
  }).join('');

  container.innerHTML = `
    <div class="table-wrap">
      <table class="history-table">
        <thead>
          <tr>
            <th>Tanggal</th>
            <th>Mahasiswa</th>
            <th>Masuk</th>
            <th>Pulang</th>
            <th>Durasi</th>
            <th>Status</th>
            <th>Foto</th>
            ${isAdmin() ? '<th>Aksi</th>' : ''}
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
  `;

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

function currentMonthlyRecapMonth() {
  if (!state.monthlyRecapMonth) {
    state.monthlyRecapMonth = getTodayIso().slice(0, 7);
  }
  return state.monthlyRecapMonth;
}

function renderMonthlyRecapError(message) {
  state.monthlyRecap = null;
  const container = document.getElementById('monthly-recap-body');
  if (container) {
    container.innerHTML = `<p class="muted">${escapeHtml(message || 'Gagal memuat rekap bulanan.')}</p>`;
  }
  const subtitle = document.getElementById('monthly-recap-subtitle');
  if (subtitle) {
    subtitle.textContent = 'Persentase dihitung dari hari kerja pada bulan terpilih sampai tanggal hari ini.';
  }
}

async function loadMonthlyRecap() {
  const month = currentMonthlyRecapMonth();
  const data = await apiFetch(`/api/monthly-recap?month=${encodeURIComponent(month)}`);
  state.monthlyRecap = data.recap;
  renderMonthlyRecap();
}

function renderMonthlyRecap() {
  const container = document.getElementById('monthly-recap-body');
  const recap = state.monthlyRecap;
  if (!container || !recap) return;
  const [year, monthNumber] = recap.month.split('-').map(Number);
  const subtitle = document.getElementById('monthly-recap-subtitle');
  if (subtitle) {
    subtitle.textContent = `${MONTH_NAMES_ID[monthNumber - 1]} ${year} • ${recap.workdays} hari kerja dihitung sampai ${formatDateId(recap.today)}.`;
  }

  if (!recap.interns.length) {
    container.innerHTML = `<p class="muted">Belum ada data mahasiswa untuk rekap bulan ini.</p>`;
    return;
  }

  const rows = recap.interns.map((intern) => {
    const s = intern.stats;
    const rate = s.attendance_rate;
    const rateClass = rate === 0 ? 'zero' : rate < 75 ? 'low' : '';
    const workdaysNote = recap.workdays > 0 ? '' : '<br><small class="muted">Belum ada hari kerja</small>';
    return `
      <tr>
        <td><strong>${escapeHtml(intern.name)}</strong><br><small class="muted">${escapeHtml(intern.nim)} • ${escapeHtml(intern.role)}</small></td>
        <td>${recap.workdays}${workdaysNote}</td>
        <td>${s.present_days}</td>
        <td>${s.on_time}</td>
        <td>${s.late_days}</td>
        <td>
          <div class="monthly-rate">
            <strong>${rate}%</strong>
            <div class="monthly-rate-bar"><div class="monthly-rate-fill ${rateClass}" style="width:${rate}%"></div></div>
          </div>
        </td>
        <td>${escapeHtml(formatDurationText(s.total_minutes))}</td>
      </tr>
    `;
  }).join('');

  container.innerHTML = `
    <table class="monthly-recap-table">
      <thead>
        <tr>
          <th>Mahasiswa</th>
          <th>Hari Kerja</th>
          <th>Hadir</th>
          <th>Tepat Waktu</th>
          <th>Terlambat</th>
          <th>Persentase Kehadiran</th>
          <th>Total Jam Kerja</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;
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
        <h2>LAPORAN ABSENSI MAGANG REMOTE (RAAMZTIMARK)</h2>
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
          <th>Absen Masuk &amp; Foto RaamzTimark</th>
          <th>Absen Pulang &amp; Foto RaamzTimark</th>
          <th style="width:54px;">Durasi</th>
          <th style="width:95px;">Status &amp; Ket.</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>

    <div class="pdf-footer-sign">
      <span>Dicetak dari Sistem Absensi Magang Remote (RaamzTimark)</span>
      <span>Total Baris Laporan: ${records.length} catatan kehadiran</span>
    </div>
  `;

  document.getElementById('pdf-report-modal').classList.remove('hidden');
}

// Settings
function renderSettings() {
  const container = document.getElementById('intern-settings-forms');
  if (!isAdmin()) {
    container.innerHTML = '';
    document.getElementById('backup-list-body').innerHTML = '';
    showAlert('backup-alert', '', '');
    state.backups = [];
    return;
  }
  const { interns, settings } = state.dashboard;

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

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function formatBackupTime(iso) {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '-';
  return dt.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

async function loadBackups() {
  showAlert('backup-alert', '', '');
  const data = await apiFetch('/api/backups');
  state.backups = data.backups || [];
  renderBackups();
}

function renderBackups() {
  const tbody = document.getElementById('backup-list-body');
  if (!state.backups.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="muted">Belum ada backup. Klik "Buat Backup Sekarang".</td></tr>';
    return;
  }
  tbody.innerHTML = state.backups.map((b) => {
    const c = b.counts;
    const isi = c
      ? `${c.interns ?? 0} mahasiswa • ${c.attendance ?? 0} absensi • ${c.photos ?? 0} foto`
      : '-';
    const noteLabel = b.note ? `<br><small class="muted">${escapeHtml(b.note)}</small>` : '';
    return `
      <tr>
        <td><strong>${escapeHtml(b.name)}</strong>${noteLabel}</td>
        <td>${escapeHtml(formatBackupTime(b.createdAt))}</td>
        <td>${escapeHtml(isi)}</td>
        <td>${escapeHtml(formatBytes(b.sizeBytes))}</td>
        <td>
          <div class="backup-actions">
            <button type="button" class="btn-secondary btn-sm" data-backup-action="download" data-backup-name="${escapeHtml(b.name)}">Unduh</button>
            <button type="button" class="btn-teal btn-sm" data-backup-action="restore" data-backup-name="${escapeHtml(b.name)}">Pulihkan</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

async function refreshAfterRestore() {
  state.selectedInternId = null;
  state.calendarMonth = null;
  state.monthlyRecapMonth = null;
  state.monthlyRecap = null;
  const filterIntern = document.getElementById('filter-intern');
  if (filterIntern) filterIntern.value = '';
  try {
    await loadAllData();
  } catch {
    showLoginScreen();
  }
}

// Event Bindings
function initEvents() {
  // Login & logout
  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    showAlert('login-alert', '', '');
    const btn = document.getElementById('btn-login');
    btn.disabled = true;
    try {
      const data = await apiFetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: document.getElementById('login-username').value,
          password: document.getElementById('login-password').value,
        }),
      });
      state.user = data.user;
      state.calendarMonth = null;
      state.monthlyRecapMonth = null;
      state.monthlyRecap = null;
      document.getElementById('login-password').value = '';
      showAppScreen();
      await loadAllData();
      autoPickAttendanceType();
      syncFormStatusHint();
      showToast(`Selamat datang, ${state.user.intern_name || state.user.username}.`);
    } catch (err) {
      showAlert('login-alert', err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('btn-logout').addEventListener('click', async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore logout errors; show login anyway
    }
    state.user = null;
    state.dashboard = null;
    state.records = [];
    state.selectedInternId = null;
    state.calendarMonth = null;
    state.monthlyRecapMonth = null;
    state.monthlyRecap = null;
    closeSidebar();
    showLoginScreen();
  });

  // Side bar (mobile)
  const sidebar = document.getElementById('sidebar');
  const sidebarBackdrop = document.getElementById('sidebar-backdrop');
  const sidebarToggle = document.getElementById('btn-sidebar-toggle');
  function openSidebar() {
    sidebar.classList.add('open');
    sidebarBackdrop.classList.remove('hidden');
    sidebarToggle.setAttribute('aria-expanded', 'true');
  }
  function closeSidebar() {
    sidebar.classList.remove('open');
    sidebarBackdrop.classList.add('hidden');
    sidebarToggle.setAttribute('aria-expanded', 'false');
  }
  sidebarToggle.addEventListener('click', openSidebar);
  document.getElementById('btn-sidebar-close').addEventListener('click', closeSidebar);
  sidebarBackdrop.addEventListener('click', closeSidebar);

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
      closeSidebar();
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

  // Latest activity link
  document.getElementById('btn-latest-all').addEventListener('click', () => {
    document.querySelector('.tab-btn[data-tab="riwayat"]').click();
  });

  // Attendance modal
  document.getElementById('btn-close-form-modal').addEventListener('click', closeAttendanceModal);
  document.getElementById('form-modal-backdrop').addEventListener('click', closeAttendanceModal);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!document.getElementById('form-modal').classList.contains('hidden')) {
      closeAttendanceModal();
    }
    closeSidebar();
  });

  // Date & Time
  document.getElementById('input-date').value = getTodayIso();
  setTimeMode('auto');

  document.getElementById('btn-time-toggle').addEventListener('click', () => {
    setTimeMode(state.timeMode === 'auto' ? 'manual' : 'auto');
  });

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
      showAlert('form-alert', 'Silakan unggah foto bukti dari aplikasi RaamzTimark terlebih dahulu.', 'error');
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
          ? 'Absen Masuk & foto RaamzTimark tersimpan!'
          : 'Absen Pulang & foto RaamzTimark tersimpan!'
      );
      clearSelectedFile();
      document.getElementById('input-note').value = '';
      await loadAllData();
      autoPickAttendanceType();
      syncFormStatusHint();
      closeAttendanceModal();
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

  // Monthly recap controls
  document.getElementById('monthly-recap-month').addEventListener('change', async (e) => {
    if (!e.target.value) return;
    state.monthlyRecapMonth = e.target.value;
    try {
      await loadMonthlyRecap();
    } catch (err) {
      renderMonthlyRecapError(err.message);
    }
  });
  document.getElementById('btn-monthly-recap-export').addEventListener('click', () => {
    const month = currentMonthlyRecapMonth();
    window.location.href = `/api/monthly-recap/export?month=${encodeURIComponent(month)}`;
  });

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

  // Backup & restore events
  const btnBackupCreate = document.getElementById('btn-backup-create');
  const btnBackupUpload = document.getElementById('btn-backup-upload');
  const inputRestoreZip = document.getElementById('input-restore-zip');

  btnBackupCreate.addEventListener('click', async () => {
    showAlert('backup-alert', '', '');
    btnBackupCreate.disabled = true;
    const originalText = btnBackupCreate.textContent;
    btnBackupCreate.textContent = 'Membuat backup...';
    try {
      const data = await apiFetch('/api/backups', { method: 'POST' });
      showToast(`Backup "${data.backup.name}" berhasil dibuat.`);
      await loadBackups();
    } catch (err) {
      showAlert('backup-alert', err.message, 'error');
    } finally {
      btnBackupCreate.disabled = false;
      btnBackupCreate.textContent = originalText;
    }
  });

  document.getElementById('backup-list-body').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-backup-action]');
    if (!btn) return;
    const name = btn.dataset.backupName;
    if (btn.dataset.backupAction === 'download') {
      window.location.href = `/api/backups/${encodeURIComponent(name)}/download`;
      return;
    }
    if (btn.dataset.backupAction === 'restore') {
      const ok = confirm(
        `Pulihkan data dari backup "${name}"?\n\nData saat ini akan dicadangkan otomatis lebih dulu, lalu data dari backup ini dipakai.`
      );
      if (!ok) return;
      showAlert('backup-alert', '', '');
      btn.disabled = true;
      try {
        const data = await apiFetch(`/api/backups/${encodeURIComponent(name)}/restore`, {
          method: 'POST',
          headers: { 'X-Confirm-Restore': 'yes' },
        });
        showToast(`Data berhasil dipulihkan. Cadangan otomatis: ${data.safetyBackup?.name || '-'}.`);
        await refreshAfterRestore();
      } catch (err) {
        showAlert('backup-alert', err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    }
  });

  btnBackupUpload.addEventListener('click', () => {
    inputRestoreZip.value = '';
    inputRestoreZip.click();
  });

  inputRestoreZip.addEventListener('change', async () => {
    const file = inputRestoreZip.files[0];
    if (!file) return;
    const ok = confirm(
      `Pulihkan data dari file "${file.name}"?\n\nData saat ini akan dicadangkan otomatis lebih dulu, lalu data dari file backup ini dipakai.`
    );
    if (!ok) return;
    showAlert('backup-alert', '', '');
    btnBackupUpload.disabled = true;
    const originalText = btnBackupUpload.textContent;
    btnBackupUpload.textContent = 'Memulihkan...';
    try {
      const res = await fetch('/api/backups/restore-upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip', 'X-Confirm-Restore': 'yes' },
        body: file,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Pemulihan gagal (${res.status})`);
      showToast(`Data berhasil dipulihkan dari file. Cadangan otomatis: ${data.safetyBackup?.name || '-'}.`);
      await refreshAfterRestore();
    } catch (err) {
      showAlert('backup-alert', err.message, 'error');
    } finally {
      btnBackupUpload.disabled = false;
      btnBackupUpload.textContent = originalText;
    }
  });

  // Lightbox Modal
  const modal = document.getElementById('photo-modal');
  document.addEventListener('click', (e) => {
    const img = e.target.closest('.zoomable-img');
    if (!img) return;
    document.getElementById('modal-img').src = img.src;
    document.getElementById('modal-title').textContent = img.dataset.title || 'Bukti RaamzTimark';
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
    const me = await apiFetch('/api/auth/me');
    state.user = me.user;
    showAppScreen();
    await loadAllData();
    autoPickAttendanceType();
    syncFormStatusHint();
  } catch {
    showLoginScreen();
  }
})();
