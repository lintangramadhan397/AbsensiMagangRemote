const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { hashPassword } = require('./auth');
const {
  formatIsoDate,
  inspectWeekday,
  normalizeTime,
  timeToMinutes,
  countWorkdaysBetween,
  addMonthsIso,
  shiftWorkdays,
} = require('./utils');

function createDatabase(dbPath) {
  const resolvedPath = dbPath || path.join(__dirname, 'data', 'absensi.db');
  if (resolvedPath !== ':memory:') {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }

  const db = new DatabaseSync(resolvedPath);
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      internship_title TEXT NOT NULL,
      company_name TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      work_start TEXT NOT NULL,
      work_end TEXT NOT NULL,
      late_tolerance_minutes INTEGER NOT NULL DEFAULT 15,
      work_days_label TEXT NOT NULL DEFAULT 'Senin - Jum''at'
    );

    CREATE TABLE IF NOT EXISTS interns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slot_number INTEGER NOT NULL UNIQUE CHECK (slot_number IN (1, 2)),
      name TEXT NOT NULL,
      nim TEXT NOT NULL,
      program TEXT NOT NULL,
      role TEXT NOT NULL,
      accent_color TEXT NOT NULL DEFAULT '#4f46e5'
    );

    CREATE TABLE IF NOT EXISTS attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      intern_id INTEGER NOT NULL REFERENCES interns(id) ON DELETE CASCADE,
      date TEXT NOT NULL,
      day_name TEXT NOT NULL,
      check_in_time TEXT,
      check_in_photo TEXT,
      check_in_note TEXT DEFAULT '',
      check_in_location TEXT DEFAULT 'Remote (WFH)',
      check_out_time TEXT,
      check_out_photo TEXT,
      check_out_note TEXT DEFAULT '',
      check_out_location TEXT DEFAULT 'Remote (WFH)',
      status TEXT NOT NULL DEFAULT 'Hadir',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(intern_id, date)
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      password_salt TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'student')),
      intern_id INTEGER REFERENCES interns(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  seedDefaults(db);
  seedUsers(db);
  return db;
}

function seedDefaults(db) {
  const existingSettings = db.prepare('SELECT id FROM settings WHERE id = 1').get();
  const today = formatIsoDate(new Date());
  const defaultStart = shiftWorkdays(today, -5); // 1 week ago (weekday)
  const defaultEnd = addMonthsIso(defaultStart, 3);

  if (!existingSettings) {
    db.prepare(`
      INSERT INTO settings (
        id, internship_title, company_name, start_date, end_date,
        work_start, work_end, late_tolerance_minutes, work_days_label
      ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'Magang Remote D3 Teknologi Informasi (Semester 5)',
      'Mitra Teknologi Digital (Remote)',
      defaultStart,
      defaultEnd,
      '08:00',
      '17:00',
      15,
      "Senin - Jum'at"
    );
  }

  const internCount = db.prepare('SELECT COUNT(*) AS cnt FROM interns').get().cnt;
  if (internCount === 0) {
    const insertIntern = db.prepare(`
      INSERT INTO interns (slot_number, name, nim, program, role, accent_color)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    insertIntern.run(
      1,
      'Lintang Ramadhan S',
      '24050101',
      'D3 Teknologi Informasi - Sem. 5',
      'Web & Frontend Developer',
      '#4f46e5'
    );
    insertIntern.run(
      2,
      'Farrell Rafizaka A',
      '24050102',
      'D3 Teknologi Informasi - Sem. 5',
      'Backend & System Support',
      '#0d9488'
    );
  }

  const attCount = db.prepare('SELECT COUNT(*) AS cnt FROM attendance').get().cnt;
  if (attCount === 0) {
    const interns = db.prepare('SELECT id, slot_number FROM interns ORDER BY slot_number ASC').all();
    const d1 = shiftWorkdays(today, -2);
    const d2 = shiftWorkdays(today, -1);
    const info1 = inspectWeekday(d1);
    const info2 = inspectWeekday(d2);
    const nowIso = new Date().toISOString();

    const insertAtt = db.prepare(`
      INSERT INTO attendance (
        intern_id, date, day_name,
        check_in_time, check_in_photo, check_in_note, check_in_location,
        check_out_time, check_out_photo, check_out_note, check_out_location,
        status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    if (interns[0] && info1 && info2) {
      insertAtt.run(
        interns[0].id,
        d1,
        info1.dayName,
        '07:54:12',
        '/demo/timemark-in-1.svg',
        'Briefing pagi & setup repository project web.',
        'Remote - Sleman, Yogyakarta',
        '17:03:45',
        '/demo/timemark-out-1.svg',
        'Selesai slicing komponen dashboard & push ke Git.',
        'Remote - Sleman, Yogyakarta',
        'Hadir',
        nowIso,
        nowIso
      );
      insertAtt.run(
        interns[0].id,
        d2,
        info2.dayName,
        '08:05:19',
        '/demo/timemark-in-1.svg',
        'Review API endpoint & integrasi form.',
        'Remote - Sleman, Yogyakarta',
        '17:08:10',
        '/demo/timemark-out-1.svg',
        'Testing upload gambar dan dokumentasi harian.',
        'Remote - Sleman, Yogyakarta',
        'Hadir',
        nowIso,
        nowIso
      );
    }

    if (interns[1] && info1 && info2) {
      insertAtt.run(
        interns[1].id,
        d1,
        info1.dayName,
        '07:58:40',
        '/demo/timemark-in-2.svg',
        'Desain skema database SQLite & endpoint REST.',
        'Remote - Bantul, Yogyakarta',
        '17:01:22',
        '/demo/timemark-out-2.svg',
        'Migrasi tabel absensi & testing CRUD backend.',
        'Remote - Bantul, Yogyakarta',
        'Hadir',
        nowIso,
        nowIso
      );
      insertAtt.run(
        interns[1].id,
        d2,
        info2.dayName,
        '08:21:05',
        '/demo/timemark-in-2.svg',
        'Optimasi validasi jadwal Senin-Jum\'at.',
        'Remote - Bantul, Yogyakarta',
        '17:12:30',
        '/demo/timemark-out-2.svg',
        'Selesai unit test API absensi masuk & pulang.',
        'Remote - Bantul, Yogyakarta',
        'Terlambat',
        nowIso,
        nowIso
      );
    }
  }
}

function seedUsers(db) {
  const adminUsername = (process.env.ADMIN_USERNAME || 'admin').trim();
  const adminPassword = process.env.ADMIN_PASSWORD || 'admin123';
  const studentPassword = process.env.STUDENT_PASSWORD || 'mahasiswa123';
  const nowIso = new Date().toISOString();
  const insertUser = db.prepare(`
    INSERT INTO users (username, password_hash, password_salt, role, intern_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const existingAdmin = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
  if (!existingAdmin) {
    const { hash, salt } = hashPassword(adminPassword);
    insertUser.run(adminUsername, hash, salt, 'admin', null, nowIso);
  }

  const interns = db.prepare('SELECT id, slot_number FROM interns ORDER BY slot_number ASC').all();
  interns.forEach((intern) => {
    const username = `mahasiswa${intern.slot_number}`;
    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (existing) {
      if (!db.prepare('SELECT intern_id FROM users WHERE id = ?').get(existing.id).intern_id) {
        db.prepare('UPDATE users SET intern_id = ? WHERE id = ?').run(intern.id, existing.id);
      }
      return;
    }
    const { hash, salt } = hashPassword(studentPassword);
    insertUser.run(username, hash, salt, 'student', intern.id, nowIso);
  });
}

function findUserByUsername(db, username) {
  return db
    .prepare(`
      SELECT u.*, i.name AS intern_name, i.slot_number AS intern_slot
      FROM users u
      LEFT JOIN interns i ON i.id = u.intern_id
      WHERE u.username = ?
    `)
    .get(String(username || '').trim());
}

function findUserById(db, id) {
  return db
    .prepare(`
      SELECT u.id, u.username, u.role, u.intern_id, i.name AS intern_name, i.slot_number AS intern_slot
      FROM users u
      LEFT JOIN interns i ON i.id = u.intern_id
      WHERE u.id = ?
    `)
    .get(id);
}

function createSession(db, userId, tokenHash, expiresAt) {
  const nowIso = new Date().toISOString();
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowIso);
  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
  ).run(tokenHash, userId, expiresAt, nowIso);
}

function getSessionUser(db, tokenHash) {
  const nowIso = new Date().toISOString();
  return db
    .prepare(`
      SELECT u.id, u.username, u.role, u.intern_id, i.name AS intern_name, i.slot_number AS intern_slot
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      LEFT JOIN interns i ON i.id = u.intern_id
      WHERE s.token_hash = ? AND s.expires_at > ?
    `)
    .get(tokenHash, nowIso);
}

function deleteSession(db, tokenHash) {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

function getSettings(db) {
  const row = db.prepare('SELECT * FROM settings WHERE id = 1').get();
  const totalWorkdays = countWorkdaysBetween(row.start_date, row.end_date);
  const today = formatIsoDate(new Date());
  const elapsedEnd = today < row.end_date ? today : row.end_date;
  const elapsedWorkdays =
    today < row.start_date ? 0 : countWorkdaysBetween(row.start_date, elapsedEnd);
  return {
    ...row,
    total_workdays: totalWorkdays,
    elapsed_workdays: elapsedWorkdays,
  };
}

function updateSettings(db, payload) {
  const current = db.prepare('SELECT * FROM settings WHERE id = 1').get();
  const next = {
    internship_title: (payload.internship_title || current.internship_title).trim(),
    company_name: (payload.company_name || current.company_name).trim(),
    start_date: payload.start_date || current.start_date,
    end_date: payload.end_date || current.end_date,
    work_start: normalizeTime(payload.work_start || current.work_start)?.slice(0, 5) || current.work_start,
    work_end: normalizeTime(payload.work_end || current.work_end)?.slice(0, 5) || current.work_end,
    late_tolerance_minutes: Number.isFinite(Number(payload.late_tolerance_minutes))
      ? Math.max(0, Math.min(180, Number(payload.late_tolerance_minutes)))
      : current.late_tolerance_minutes,
  };

  if (next.end_date < next.start_date) {
    throw new Error('Tanggal selesai magang harus sama atau setelah tanggal mulai.');
  }

  db.prepare(`
    UPDATE settings
    SET internship_title = ?, company_name = ?, start_date = ?, end_date = ?,
        work_start = ?, work_end = ?, late_tolerance_minutes = ?
    WHERE id = 1
  `).run(
    next.internship_title,
    next.company_name,
    next.start_date,
    next.end_date,
    next.work_start,
    next.work_end,
    next.late_tolerance_minutes
  );

  return getSettings(db);
}

function getInterns(db) {
  return db.prepare('SELECT * FROM interns ORDER BY slot_number ASC').all();
}

function updateIntern(db, id, payload) {
  const intern = db.prepare('SELECT * FROM interns WHERE id = ?').get(id);
  if (!intern) return null;

  const name = (payload.name ?? intern.name).trim();
  const nim = (payload.nim ?? intern.nim).trim();
  const program = (payload.program ?? intern.program).trim();
  const role = (payload.role ?? intern.role).trim();
  const accentColor = (payload.accent_color ?? intern.accent_color).trim();

  if (!name) {
    throw new Error('Nama mahasiswa tidak boleh kosong.');
  }

  db.prepare(`
    UPDATE interns
    SET name = ?, nim = ?, program = ?, role = ?, accent_color = ?
    WHERE id = ?
  `).run(name, nim, program, role, accentColor, id);

  return db.prepare('SELECT * FROM interns WHERE id = ?').get(id);
}

function computeStatus(checkInTime, settings) {
  const inMinutes = timeToMinutes(checkInTime);
  const startMinutes = timeToMinutes(settings.work_start);
  if (inMinutes === null || startMinutes === null) return 'Hadir';
  const deadline = startMinutes + Number(settings.late_tolerance_minutes || 0);
  return inMinutes > deadline ? 'Terlambat' : 'Hadir';
}

function recordAttendance(db, {
  internId,
  type, // 'in' | 'out'
  date,
  time,
  photoUrl,
  note = '',
  location = 'Remote (WFH)',
}) {
  const intern = db.prepare('SELECT * FROM interns WHERE id = ?').get(internId);
  if (!intern) {
    throw new Error('Mahasiswa magang tidak ditemukan.');
  }

  const weekdayInfo = inspectWeekday(date);
  if (!weekdayInfo) {
    throw new Error('Format tanggal tidak valid (gunakan YYYY-MM-DD).');
  }
  if (!weekdayInfo.isWorkday) {
    throw new Error(
      `Tanggal ${date} adalah hari ${weekdayInfo.dayName}. Absensi hanya berlaku pada hari kerja Senin - Jum'at.`
    );
  }

  const normalizedTime = normalizeTime(time);
  if (!normalizedTime) {
    throw new Error('Format jam tidak valid (gunakan HH:MM atau HH:MM:SS).');
  }

  if (type !== 'in' && type !== 'out') {
    throw new Error('Tipe absensi harus "in" (Masuk) atau "out" (Pulang).');
  }

  const settings = getSettings(db);
  const nowIso = new Date().toISOString();
  const existing = db
    .prepare('SELECT * FROM attendance WHERE intern_id = ? AND date = ?')
    .get(internId, date);

  if (type === 'in') {
    const status = computeStatus(normalizedTime, settings);
    if (!existing) {
      const result = db.prepare(`
        INSERT INTO attendance (
          intern_id, date, day_name,
          check_in_time, check_in_photo, check_in_note, check_in_location,
          status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        internId,
        date,
        weekdayInfo.dayName,
        normalizedTime,
        photoUrl,
        note.trim(),
        location.trim() || 'Remote (WFH)',
        status,
        nowIso,
        nowIso
      );
      return getAttendanceById(db, result.lastInsertRowid);
    }

    db.prepare(`
      UPDATE attendance
      SET check_in_time = ?,
          check_in_photo = COALESCE(?, check_in_photo),
          check_in_note = ?,
          check_in_location = ?,
          status = ?,
          updated_at = ?
      WHERE id = ?
    `).run(
      normalizedTime,
      photoUrl || null,
      note.trim(),
      location.trim() || existing.check_in_location || 'Remote (WFH)',
      status,
      nowIso,
      existing.id
    );
    return getAttendanceById(db, existing.id);
  }

  // type === 'out'
  if (!existing || !existing.check_in_time) {
    throw new Error(
      `${intern.name} belum melakukan Absen Masuk pada ${weekdayInfo.dayName}, ${date}. Silakan Absen Masuk terlebih dahulu.`
    );
  }

  if (timeToMinutes(normalizedTime) < timeToMinutes(existing.check_in_time)) {
    throw new Error('Jam pulang tidak boleh lebih awal dari jam masuk.');
  }

  db.prepare(`
    UPDATE attendance
    SET check_out_time = ?,
        check_out_photo = COALESCE(?, check_out_photo),
        check_out_note = ?,
        check_out_location = ?,
        updated_at = ?
    WHERE id = ?
  `).run(
    normalizedTime,
    photoUrl || null,
    note.trim(),
    location.trim() || existing.check_out_location || 'Remote (WFH)',
    nowIso,
    existing.id
  );
  return getAttendanceById(db, existing.id);
}

function updateAttendanceTimes(db, id, payload = {}) {
  const existing = db.prepare('SELECT * FROM attendance WHERE id = ?').get(id);
  if (!existing) return null;

  let nextCheckIn = existing.check_in_time;
  if (payload.check_in_time !== undefined) {
    const normIn = normalizeTime(String(payload.check_in_time));
    if (!normIn) {
      throw new Error('Format jam masuk tidak valid (gunakan HH:MM atau HH:MM:SS).');
    }
    nextCheckIn = normIn;
  }

  let nextCheckOut = existing.check_out_time;
  if (payload.check_out_time !== undefined) {
    const rawOut = String(payload.check_out_time ?? '').trim();
    if (rawOut === '') {
      nextCheckOut = null;
    } else {
      const normOut = normalizeTime(rawOut);
      if (!normOut) {
        throw new Error('Format jam pulang tidak valid (gunakan HH:MM atau HH:MM:SS).');
      }
      nextCheckOut = normOut;
    }
  }

  if (nextCheckIn && nextCheckOut && timeToMinutes(nextCheckOut) < timeToMinutes(nextCheckIn)) {
    throw new Error('Jam pulang tidak boleh lebih awal dari jam masuk.');
  }

  const settings = getSettings(db);
  const nextStatus = nextCheckIn ? computeStatus(nextCheckIn, settings) : existing.status;
  const nextInNote = payload.check_in_note !== undefined ? String(payload.check_in_note).trim() : existing.check_in_note;
  const nextOutNote = payload.check_out_note !== undefined ? String(payload.check_out_note).trim() : existing.check_out_note;

  db.prepare(`
    UPDATE attendance
    SET check_in_time = ?,
        check_out_time = ?,
        check_in_note = ?,
        check_out_note = ?,
        status = ?,
        updated_at = ?
    WHERE id = ?
  `).run(
    nextCheckIn,
    nextCheckOut,
    nextInNote,
    nextOutNote,
    nextStatus,
    new Date().toISOString(),
    id
  );

  return getAttendanceById(db, id);
}

function getAttendanceById(db, id) {
  return db.prepare(`
    SELECT a.*, i.name AS intern_name, i.nim AS intern_nim,
           i.slot_number AS intern_slot, i.role AS intern_role,
           i.accent_color AS intern_color
    FROM attendance a
    JOIN interns i ON i.id = a.intern_id
    WHERE a.id = ?
  `).get(id);
}

function listAttendance(db, { internId, month, status } = {}) {
  const conditions = [];
  const params = [];

  if (internId && Number(internId) > 0) {
    conditions.push('a.intern_id = ?');
    params.push(Number(internId));
  }
  if (month && /^\d{4}-\d{2}$/.test(month)) {
    conditions.push("substr(a.date, 1, 7) = ?");
    params.push(month);
  }
  if (status && status !== 'all') {
    conditions.push('a.status = ?');
    params.push(status);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return db.prepare(`
    SELECT a.*, i.name AS intern_name, i.nim AS intern_nim,
           i.slot_number AS intern_slot, i.role AS intern_role,
           i.accent_color AS intern_color
    FROM attendance a
    JOIN interns i ON i.id = a.intern_id
    ${whereClause}
    ORDER BY a.date DESC, i.slot_number ASC
  `).all(...params);
}

function deleteAttendance(db, id) {
  const existing = db.prepare('SELECT * FROM attendance WHERE id = ?').get(id);
  if (!existing) return null;
  db.prepare('DELETE FROM attendance WHERE id = ?').run(id);
  return existing;
}

function sumWorkedMinutes(records) {
  let totalMinutes = 0;
  for (const r of records) {
    if (r.check_in_time && r.check_out_time) {
      const diff = timeToMinutes(r.check_out_time) - timeToMinutes(r.check_in_time);
      if (diff > 0) totalMinutes += diff;
    }
  }
  return totalMinutes;
}

function getDashboardSummary(db, todayStr) {
  const settings = getSettings(db);
  const interns = getInterns(db);
  const allRecords = listAttendance(db);

  const internSummaries = interns.map((intern) => {
    const records = allRecords.filter((r) => r.intern_id === intern.id);
    const todayRecord = records.find((r) => r.date === todayStr) || null;
    const onTimeCount = records.filter((r) => r.status === 'Hadir').length;
    const lateCount = records.filter((r) => r.status === 'Terlambat').length;
    const completedCount = records.filter((r) => r.check_in_time && r.check_out_time).length;

    let totalMinutes = 0;
    let durationDays = 0;
    for (const r of records) {
      if (r.check_in_time && r.check_out_time) {
        const diff = timeToMinutes(r.check_out_time) - timeToMinutes(r.check_in_time);
        if (diff > 0) {
          totalMinutes += diff;
          durationDays += 1;
        }
      }
    }

    return {
      ...intern,
      today: todayRecord,
      stats: {
        total_days: records.length,
        on_time: onTimeCount,
        late: lateCount,
        completed_pairs: completedCount,
        avg_hours: durationDays > 0 ? Number((totalMinutes / 60 / durationDays).toFixed(1)) : 0,
        attendance_rate:
          settings.elapsed_workdays > 0
            ? Math.min(100, Math.round((records.length / settings.elapsed_workdays) * 100))
            : 0,
      },
    };
  });

  return {
    today: todayStr,
    today_info: inspectWeekday(todayStr),
    settings,
    interns: internSummaries,
  };
}

// Personal summary for one intern only. Always called with the intern id from the session.
function getStudentPersonalSummary(db, internId, todayStr) {
  const intern = db
    .prepare('SELECT id, slot_number, name, nim, program, role FROM interns WHERE id = ?')
    .get(internId);
  if (!intern) return null;

  const settings = db
    .prepare('SELECT start_date, end_date FROM settings WHERE id = 1')
    .get();
  const records = db
    .prepare('SELECT status, check_in_time, check_out_time FROM attendance WHERE intern_id = ?')
    .all(internId);

  const totalMinutes = sumWorkedMinutes(records);

  const totalWorkdays = countWorkdaysBetween(settings.start_date, settings.end_date);
  let elapsedWorkdays = 0;
  if (todayStr >= settings.start_date) {
    const elapsedEnd = todayStr < settings.end_date ? todayStr : settings.end_date;
    elapsedWorkdays = countWorkdaysBetween(settings.start_date, elapsedEnd);
  }
  const remainingDays = Math.max(0, totalWorkdays - elapsedWorkdays);

  return {
    intern,
    period: {
      start_date: settings.start_date,
      end_date: settings.end_date,
      total_workdays: totalWorkdays,
    },
    stats: {
      present_days: records.length,
      late_days: records.filter((r) => r.status === 'Terlambat').length,
      total_minutes: totalMinutes,
      total_hours: Number((totalMinutes / 60).toFixed(1)),
      remaining_days: remainingDays,
    },
  };
}

// Monthly recap with attendance percentage. Student requests pass their own internId from the session.
function getMonthlyRecap(db, { month, internId = null, todayStr }) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  const year = match ? Number(match[1]) : 0;
  const monthNumber = match ? Number(match[2]) : 0;
  if (!match || year < 1000 || monthNumber < 1 || monthNumber > 12) {
    const err = new Error('Format bulan tidak valid (gunakan YYYY-MM).');
    err.statusCode = 400;
    throw err;
  }
  const monthStart = `${month}-01`;
  const lastDay = new Date(year, monthNumber, 0).getDate();
  const monthEnd = `${month}-${String(lastDay).padStart(2, '0')}`;

  const settings = db.prepare('SELECT start_date, end_date FROM settings WHERE id = 1').get();
  const interns = getInterns(db).filter((i) => !internId || i.id === Number(internId));

  const periodStart = monthStart > settings.start_date ? monthStart : settings.start_date;
  const periodEnd = monthEnd < settings.end_date ? monthEnd : settings.end_date;
  const effectiveEnd = periodEnd < todayStr ? periodEnd : todayStr;
  const workdays = periodStart <= effectiveEnd ? countWorkdaysBetween(periodStart, effectiveEnd) : 0;

  const recordsStmt = db.prepare(
    'SELECT status, check_in_time, check_out_time FROM attendance WHERE intern_id = ? AND date >= ? AND date <= ?'
  );

  const recapInterns = interns.map((intern) => {
    const records = recordsStmt.all(intern.id, periodStart, effectiveEnd);
    const totalMinutes = sumWorkedMinutes(records);
    const presentDays = records.length;
    return {
      ...intern,
      stats: {
        present_days: presentDays,
        on_time: records.filter((r) => r.status === 'Hadir').length,
        late_days: records.filter((r) => r.status === 'Terlambat').length,
        total_minutes: totalMinutes,
        total_hours: Number((totalMinutes / 60).toFixed(1)),
        attendance_rate:
          workdays > 0 ? Math.min(100, Math.round((presentDays / workdays) * 100)) : 0,
      },
    };
  });

  return {
    month,
    today: todayStr,
    workdays,
    interns: recapInterns,
  };
}

module.exports = {
  createDatabase,
  getSettings,
  updateSettings,
  getInterns,
  updateIntern,
  recordAttendance,
  updateAttendanceTimes,
  getAttendanceById,
  listAttendance,
  deleteAttendance,
  getDashboardSummary,
  getStudentPersonalSummary,
  getMonthlyRecap,
  findUserByUsername,
  findUserById,
  createSession,
  getSessionUser,
  deleteSession,
};
