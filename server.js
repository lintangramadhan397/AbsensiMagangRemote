const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { URL } = require('node:url');

const {
  createDatabase,
  updateSettings,
  updateIntern,
  recordAttendance,
  updateAttendanceTimes,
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
} = require('./db');
const {
  SESSION_COOKIE,
  SESSION_TTL_MS,
  verifyPassword,
  generateSessionToken,
  hashSessionToken,
  parseCookies,
  serializeSessionCookie,
} = require('./auth');
const {
  readBodyBuffer,
  parseMultipart,
  saveUploadedImage,
} = require('./multipart');
const { formatIsoDate, timeToMinutes } = require('./utils');
const { buildXlsxWorkbook, colIndexToLetter } = require('./xlsx');
const {
  createBackup,
  listBackups,
  restoreBackup,
  buildBackupZip,
  extractBackupZipToTemp,
  getBackupDir,
} = require('./backup');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

function sendJson(res, statusCode, data, extraHeaders = {}) {
  const payload = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(payload);
}

async function readJsonBody(req) {
  const buf = await readBodyBuffer(req, 1024 * 1024);
  if (buf.length === 0) return {};
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    throw new Error('Format JSON tidak valid.');
  }
}

function safeResolveUnder(baseDir, requestPath) {
  const cleanRel = decodeURIComponent(requestPath).replace(/^[/\\]+/, '');
  const resolved = path.resolve(baseDir, cleanRel);
  const resolvedBase = path.resolve(baseDir);
  if (!resolved.startsWith(resolvedBase + path.sep) && resolved !== resolvedBase) {
    return null;
  }
  return resolved;
}

function serveStaticFile(res, filePath) {
  if (!filePath || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    return false;
  }
  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': mime });
  fs.createReadStream(filePath).pipe(res);
  return true;
}

function escapeCsv(val) {
  let str = String(val ?? '');
  // Keep spreadsheet apps from treating text cells as formulas.
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatDurationParts(inTime, outTime) {
  if (!inTime || !outTime) return { label: '-', hours: '' };
  const diff = timeToMinutes(outTime) - timeToMinutes(inTime);
  if (diff <= 0) return { label: '-', hours: '' };
  const hrs = Math.floor(diff / 60);
  const mins = diff % 60;
  return {
    label: `${hrs}j ${mins}m`,
    hours: (diff / 60).toFixed(2),
  };
}

function formatExportRow(r, index) {
  const { label: durationLabel, hours: durationHours } = formatDurationParts(
    r.check_in_time,
    r.check_out_time
  );
  const isComplete = Boolean(r.check_in_time && r.check_out_time);
  const completeness = isComplete
    ? 'Lengkap (Masuk & Pulang)'
    : r.check_in_time
      ? 'Sudah Masuk • Belum Pulang'
      : 'Belum Absen';

  const inPhotoStatus = r.check_in_photo
    ? `Ada Foto (${path.basename(r.check_in_photo)})`
    : 'Belum Ada Foto';
  const outPhotoStatus = r.check_out_photo
    ? `Ada Foto (${path.basename(r.check_out_photo)})`
    : 'Belum Ada Foto';

  const inDesc = r.check_in_time
    ? `Masuk ${r.check_in_time} (${r.check_in_location || 'Remote'}) — ${r.check_in_note || 'Tidak ada catatan'}`
    : 'Belum absen masuk';
  const outDesc = r.check_out_time
    ? `Pulang ${r.check_out_time} (${r.check_out_location || 'Remote'}) — ${r.check_out_note || 'Belum ada logbook pulang'}`
    : 'Belum absen pulang';
  const combinedDesc = `${inDesc} | ${outDesc} | Durasi: ${durationLabel} | ${r.status} (${completeness})`;

  return {
    no: index + 1,
    date: r.date,
    day_name: r.day_name,
    intern_name: r.intern_name,
    intern_nim: r.intern_nim,
    intern_role: r.intern_role,
    check_in_time: r.check_in_time || '-',
    check_in_location: r.check_in_location || '-',
    check_in_note: r.check_in_note || 'Tidak ada catatan.',
    in_photo_status: inPhotoStatus,
    check_out_time: r.check_out_time || 'Belum Absen',
    check_out_location: r.check_out_location || '-',
    check_out_note: r.check_out_note || 'Belum ada logbook pulang.',
    out_photo_status: outPhotoStatus,
    duration_label: durationLabel,
    duration_hours: durationHours,
    status: r.status,
    completeness,
    combined_description: combinedDesc,
    is_complete: isComplete,
  };
}

function buildExportFilterLabel(summary, { internId, month, status }) {
  const internObj = internId
    ? summary.interns.find((i) => String(i.id) === String(internId))
    : null;
  const internLabel = internObj ? `${internObj.name} (${internObj.nim})` : 'Semua Mahasiswa (2 Orang)';
  const monthLabel = month || 'Semua Bulan';
  const statusLabel = status && status !== 'all' ? status : 'Semua Status';
  return `Filter: ${internLabel} • Periode Bulan: ${monthLabel} • Status: ${statusLabel}`;
}

function unlinkIfUploaded(photoUrl, uploadsDir) {
  if (!photoUrl || !photoUrl.startsWith('/uploads/')) return;
  const filename = photoUrl.slice('/uploads/'.length);
  const target = safeResolveUnder(uploadsDir, filename);
  if (target && fs.existsSync(target)) {
    try {
      fs.unlinkSync(target);
    } catch {
      // Ignore cleanup errors
    }
  }
}

function createAppHandler(options = {}) {
  const db = createDatabase(options.dbPath);
  const publicDir = options.publicDir || path.join(__dirname, 'public');
  const uploadsDir = options.uploadsDir || path.join(__dirname, 'uploads');
  const backupsDir = options.backupsDir || path.join(__dirname, 'backups');
  fs.mkdirSync(uploadsDir, { recursive: true });

  const handler = async (req, res) => {
    try {
      const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const pathname = reqUrl.pathname;
      const method = req.method.toUpperCase();

      const cookies = parseCookies(req.headers.cookie);
      const sessionToken = cookies[SESSION_COOKIE] || '';
      let user = sessionToken ? getSessionUser(db, hashSessionToken(sessionToken)) : null;

      // Authentication routes
      if (pathname === '/api/auth/login' && method === 'POST') {
        try {
          const body = await readJsonBody(req);
          const username = String(body.username || '').trim();
          const password = String(body.password || '');
          if (!username || !password) {
            return sendJson(res, 400, { error: 'Username dan password wajib diisi.' });
          }
          const found = findUserByUsername(db, username);
          if (!found || !verifyPassword(password, found.password_salt, found.password_hash)) {
            return sendJson(res, 401, { error: 'Username atau password salah.' });
          }
          const token = generateSessionToken();
          const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
          createSession(db, found.id, hashSessionToken(token), expiresAt);
          const safeUser = findUserById(db, found.id);
          return sendJson(
            res,
            200,
            { user: safeUser },
            { 'Set-Cookie': serializeSessionCookie(token, Math.floor(SESSION_TTL_MS / 1000)) }
          );
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (pathname === '/api/auth/logout' && method === 'POST') {
        if (sessionToken) deleteSession(db, hashSessionToken(sessionToken));
        return sendJson(
          res,
          200,
          { ok: true },
          { 'Set-Cookie': serializeSessionCookie('', 0) }
        );
      }

      if (pathname === '/api/auth/me' && method === 'GET') {
        if (!user) return sendJson(res, 401, { error: 'Silakan masuk terlebih dahulu.' });
        return sendJson(res, 200, { user });
      }

      if (pathname.startsWith('/api/') && !user) {
        return sendJson(res, 401, { error: 'Silakan masuk terlebih dahulu.' });
      }
      const isAdmin = Boolean(user && user.role === 'admin');

      // API Routes
      if (pathname === '/api/my-summary' && method === 'GET') {
        if (isAdmin || !user.intern_id) {
          return sendJson(res, 403, { error: 'Ringkasan pribadi hanya tersedia untuk akun mahasiswa.' });
        }
        // Intern id and date always come from the server session and server clock.
        const summary = getStudentPersonalSummary(db, user.intern_id, formatIsoDate(new Date()));
        if (!summary) {
          return sendJson(res, 404, { error: 'Data mahasiswa untuk akun ini tidak ditemukan.' });
        }
        return sendJson(res, 200, { summary });
      }

      const isMonthlyRecap = pathname === '/api/monthly-recap';
      const isMonthlyRecapExport = pathname === '/api/monthly-recap/export';
      if ((isMonthlyRecap || isMonthlyRecapExport) && method === 'GET') {
        const todayStr = formatIsoDate(new Date());
        const month = reqUrl.searchParams.get('month') || todayStr.slice(0, 7);
        let internId = null;
        if (!isAdmin) {
          if (!user.intern_id) {
            return sendJson(res, 403, { error: 'Rekap bulanan hanya tersedia untuk akun mahasiswa yang terhubung.' });
          }
          // Students always see their own data, regardless of any internId parameter.
          internId = user.intern_id;
        } else {
          const rawInternId = reqUrl.searchParams.get('internId');
          if (rawInternId !== null && rawInternId !== '') {
            if (!/^[1-9]\d*$/.test(rawInternId)) {
              return sendJson(res, 400, { error: 'ID mahasiswa tidak valid.' });
            }
            internId = Number(rawInternId);
          }
        }

        let recap;
        try {
          recap = getMonthlyRecap(db, { month, internId, todayStr });
        } catch (err) {
          if (err.statusCode === 400) {
            return sendJson(res, 400, { error: err.message });
          }
          return sendJson(res, 500, { error: 'Gagal memuat rekap bulanan.' });
        }
        if (internId && recap.interns.length === 0) {
          return sendJson(res, 404, { error: 'Data mahasiswa untuk rekap ini tidak ditemukan.' });
        }

        if (!isMonthlyRecapExport) {
          return sendJson(res, 200, { recap });
        }

        const header = [
          'No',
          'Bulan',
          'Nama Mahasiswa',
          'NIM',
          'Divisi / Peran',
          'Hari Kerja (Sampai Hari Ini)',
          'Hari Hadir',
          'Tepat Waktu',
          'Terlambat',
          'Persentase Kehadiran (%)',
          'Total Jam Kerja',
        ];
        const lines = [header.map(escapeCsv).join(',')];
        recap.interns.forEach((intern, idx) => {
          lines.push(
            [
              idx + 1,
              recap.month,
              intern.name,
              intern.nim,
              intern.role,
              recap.workdays,
              intern.stats.present_days,
              intern.stats.on_time,
              intern.stats.late_days,
              intern.stats.attendance_rate,
              intern.stats.total_hours,
            ]
              .map(escapeCsv)
              .join(',')
          );
        });
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="rekap-bulanan-${recap.month}.csv"`,
          'Cache-Control': 'no-store',
        });
        res.end('\uFEFF' + lines.join('\r\n'));
        return;
      }

      if (pathname === '/api/dashboard' && method === 'GET') {
        const todayStr = reqUrl.searchParams.get('today') || formatIsoDate(new Date());
        const summary = getDashboardSummary(db, todayStr);
        if (!isAdmin) {
          summary.interns = summary.interns.filter((i) => i.id === user.intern_id);
        }
        return sendJson(res, 200, summary);
      }

      if (pathname === '/api/attendance' && method === 'GET') {
        const internId = reqUrl.searchParams.get('internId');
        const month = reqUrl.searchParams.get('month');
        const status = reqUrl.searchParams.get('status');
        const effectiveInternId = isAdmin ? internId : (user.intern_id || -1);
        const rows = listAttendance(db, { internId: effectiveInternId, month, status });
        return sendJson(res, 200, { records: rows });
      }

      if (pathname === '/api/attendance' && method === 'POST') {
        const contentType = req.headers['content-type'] || '';
        if (!contentType.includes('multipart/form-data')) {
          return sendJson(res, 400, {
            error: 'Request harus menggunakan multipart/form-data agar dapat mengunggah foto RaamzTimark.',
          });
        }

        const bodyBuf = await readBodyBuffer(req);
        const { fields, files } = parseMultipart(bodyBuf, contentType);

        let internId = Number(fields.intern_id);
        if (!isAdmin) {
          if (!user.intern_id) {
            return sendJson(res, 403, { error: 'Akun mahasiswa belum terhubung ke data mahasiswa.' });
          }
          if (fields.intern_id && Number(fields.intern_id) !== user.intern_id) {
            return sendJson(res, 403, { error: 'Anda hanya dapat mengisi absensi milik sendiri.' });
          }
          internId = user.intern_id;
        }
        const type = (fields.type || '').trim();
        const date = (fields.date || formatIsoDate(new Date())).trim();
        const time = (fields.time || '').trim();
        const note = fields.note || '';
        const location = fields.location || 'Remote (WFH)';

        const existing = db
          .prepare('SELECT * FROM attendance WHERE intern_id = ? AND date = ?')
          .get(internId, date);

        const hasExistingPhoto =
          type === 'in'
            ? Boolean(existing && existing.check_in_photo)
            : Boolean(existing && existing.check_out_photo);

        if (!files.photo && !hasExistingPhoto) {
          return sendJson(res, 400, {
            error: `Foto bukti RaamzTimark untuk absen ${type === 'out' ? 'pulang' : 'masuk'} wajib diunggah.`,
          });
        }

        let photoUrl = null;
        try {
          if (files.photo) {
            photoUrl = saveUploadedImage(files.photo, uploadsDir, `tm-${type}-m${internId}`);
          }
          const record = recordAttendance(db, {
            internId,
            type,
            date,
            time,
            photoUrl,
            note,
            location,
          });
          return sendJson(res, 201, { record });
        } catch (err) {
          if (photoUrl) unlinkIfUploaded(photoUrl, uploadsDir);
          return sendJson(res, 400, { error: err.message });
        }
      }

      const attItemMatch = /^\/api\/attendance\/(\d+)$/.exec(pathname);
      if (attItemMatch && (method === 'PUT' || method === 'PATCH')) {
        if (!isAdmin) {
          return sendJson(res, 403, { error: 'Hanya admin/pembimbing yang dapat mengedit jam absensi.' });
        }
        try {
          const body = await readJsonBody(req);
          const updated = updateAttendanceTimes(db, Number(attItemMatch[1]), body);
          if (!updated) {
            return sendJson(res, 404, { error: 'Data absensi tidak ditemukan.' });
          }
          return sendJson(res, 200, { record: updated });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (attItemMatch && method === 'DELETE') {
        if (!isAdmin) {
          return sendJson(res, 403, { error: 'Hanya admin/pembimbing yang dapat menghapus data absensi.' });
        }
        const deleted = deleteAttendance(db, Number(attItemMatch[1]));
        if (!deleted) {
          return sendJson(res, 404, { error: 'Data absensi tidak ditemukan.' });
        }
        unlinkIfUploaded(deleted.check_in_photo, uploadsDir);
        unlinkIfUploaded(deleted.check_out_photo, uploadsDir);
        return sendJson(res, 200, { ok: true, id: deleted.id });
      }

      const internMatch = /^\/api\/interns\/(\d+)$/.exec(pathname);
      if (internMatch && method === 'PUT') {
        if (!isAdmin) {
          return sendJson(res, 403, { error: 'Hanya admin/pembimbing yang dapat mengubah profil mahasiswa.' });
        }
        try {
          const body = await readJsonBody(req);
          const updated = updateIntern(db, Number(internMatch[1]), body);
          if (!updated) {
            return sendJson(res, 404, { error: 'Mahasiswa tidak ditemukan.' });
          }
          return sendJson(res, 200, { intern: updated });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (pathname === '/api/settings' && method === 'PUT') {
        if (!isAdmin) {
          return sendJson(res, 403, { error: 'Hanya admin/pembimbing yang dapat mengubah pengaturan.' });
        }
        try {
          const body = await readJsonBody(req);
          const updated = updateSettings(db, body);
          return sendJson(res, 200, { settings: updated });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      // Backup & restore routes (admin only)
      if (pathname === '/api/backups' && method === 'GET') {
        if (!isAdmin) {
          return sendJson(res, 403, { error: 'Hanya admin/pembimbing yang dapat melihat daftar backup.' });
        }
        return sendJson(res, 200, { backups: listBackups(backupsDir) });
      }

      if (pathname === '/api/backups' && method === 'POST') {
        if (!isAdmin) {
          return sendJson(res, 403, { error: 'Hanya admin/pembimbing yang dapat membuat backup.' });
        }
        try {
          const backup = createBackup({ db, uploadsDir, backupsDir });
          return sendJson(res, 201, { backup });
        } catch (err) {
          return sendJson(res, 500, { error: err.message || 'Gagal membuat backup.' });
        }
      }

      const backupActionMatch = /^\/api\/backups\/([A-Za-z0-9][A-Za-z0-9._-]*)\/(download|restore)$/.exec(pathname);
      if (backupActionMatch && method === 'GET' && backupActionMatch[2] === 'download') {
        if (!isAdmin) {
          return sendJson(res, 403, { error: 'Hanya admin/pembimbing yang dapat mengunduh backup.' });
        }
        try {
          const zipBuffer = buildBackupZip(backupsDir, backupActionMatch[1]);
          res.writeHead(200, {
            'Content-Type': 'application/zip',
            'Content-Length': String(zipBuffer.length),
            'Content-Disposition': `attachment; filename="backup-absensi-${backupActionMatch[1]}.zip"`,
            'Cache-Control': 'no-store',
          });
          res.end(zipBuffer);
          return;
        } catch (err) {
          return sendJson(res, 404, { error: err.message || 'Backup tidak ditemukan.' });
        }
      }

      if (backupActionMatch && method === 'POST' && backupActionMatch[2] === 'restore') {
        if (!isAdmin) {
          return sendJson(res, 403, { error: 'Hanya admin/pembimbing yang dapat memulihkan backup.' });
        }
        if (String(req.headers['x-confirm-restore'] || '') !== 'yes') {
          return sendJson(res, 400, { error: 'Konfirmasi pemulihan diperlukan.' });
        }
        const backupDir = getBackupDir(backupsDir, backupActionMatch[1]);
        if (!backupDir || !fs.existsSync(path.join(backupDir, 'absensi.db'))) {
          return sendJson(res, 404, { error: 'Backup tidak ditemukan.' });
        }
        try {
          const result = restoreBackup({ db, backupDir, uploadsDir, backupsDir });
          return sendJson(res, 200, {
            ok: true,
            message: 'Data berhasil dipulihkan.',
            safetyBackup: result.safetyBackup,
          });
        } catch (err) {
          return sendJson(res, 400, { error: err.message || 'Gagal memulihkan backup.' });
        }
      }

      if (pathname === '/api/backups/restore-upload' && method === 'POST') {
        if (!isAdmin) {
          return sendJson(res, 403, { error: 'Hanya admin/pembimbing yang dapat memulihkan backup.' });
        }
        if (String(req.headers['x-confirm-restore'] || '') !== 'yes') {
          return sendJson(res, 400, { error: 'Konfirmasi pemulihan diperlukan.' });
        }
        let tempDir = null;
        try {
          const zipBuffer = await readBodyBuffer(req, 200 * 1024 * 1024);
          if (!zipBuffer || zipBuffer.length === 0) {
            return sendJson(res, 400, { error: 'File backup kosong.' });
          }
          tempDir = extractBackupZipToTemp(zipBuffer);
          const result = restoreBackup({ db, backupDir: tempDir, uploadsDir, backupsDir });
          return sendJson(res, 200, {
            ok: true,
            message: 'Data berhasil dipulihkan dari file backup.',
            safetyBackup: result.safetyBackup,
          });
        } catch (err) {
          return sendJson(res, 400, { error: err.message || 'Gagal memulihkan backup.' });
        } finally {
          if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
        }
      }

      if (pathname === '/api/export/csv' && method === 'GET') {
        const rawInternId = reqUrl.searchParams.get('internId');
        const internId = isAdmin ? rawInternId : (user.intern_id || -1);
        const month = reqUrl.searchParams.get('month');
        const status = reqUrl.searchParams.get('status');
        const rows = listAttendance(db, { internId, month, status });

        const header = [
          'No',
          'Tanggal',
          'Hari',
          'Nama Mahasiswa',
          'NIM',
          'Divisi/Peran',
          'Jam Masuk',
          'Lokasi Masuk',
          'Catatan Masuk',
          'Foto RaamzTimark Masuk',
          'Jam Pulang',
          'Lokasi Pulang',
          'Logbook / Catatan Pulang',
          'Foto RaamzTimark Pulang',
          'Durasi Kerja',
          'Durasi (Jam)',
          'Status Ketepatan',
          'Kelengkapan Absen',
          'Keterangan Lengkap (Sesuai Tampilan)',
        ];

        const lines = [header.map(escapeCsv).join(',')];
        rows.forEach((raw, idx) => {
          const r = formatExportRow(raw, idx);
          lines.push(
            [
              r.no,
              r.date,
              r.day_name,
              r.intern_name,
              r.intern_nim,
              r.intern_role,
              r.check_in_time,
              r.check_in_location,
              r.check_in_note,
              r.in_photo_status,
              r.check_out_time,
              r.check_out_location,
              r.check_out_note,
              r.out_photo_status,
              r.duration_label,
              r.duration_hours,
              r.status,
              r.completeness,
              r.combined_description,
            ]
              .map(escapeCsv)
              .join(',')
          );
        });

        const bom = '\uFEFF';
        const suffix = month ? `-${month}` : '';
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="rekap-absensi-magang${suffix}.csv"`,
        });
        res.end(bom + lines.join('\r\n'));
        return;
      }

      if ((pathname === '/api/export/excel' || pathname === '/api/export/xlsx') && method === 'GET') {
        const rawInternId = reqUrl.searchParams.get('internId');
        const internId = isAdmin ? rawInternId : (user.intern_id || -1);
        const month = reqUrl.searchParams.get('month');
        const status = reqUrl.searchParams.get('status');
        const todayStr = reqUrl.searchParams.get('today') || formatIsoDate(new Date());

        const summary = getDashboardSummary(db, todayStr);
        if (!isAdmin) {
          summary.interns = summary.interns.filter((i) => i.id === user.intern_id);
        }
        const rows = listAttendance(db, { internId, month, status });
        const filterLabel = buildExportFilterLabel(summary, { internId, month, status });

        const headers = [
          'No',
          'Tanggal',
          'Hari',
          'Nama Mahasiswa',
          'NIM',
          'Divisi / Peran',
          'Jam Masuk',
          'Lokasi Masuk',
          'Catatan Masuk',
          'Foto RaamzTimark Masuk',
          'Jam Pulang',
          'Lokasi Pulang',
          'Logbook / Catatan Pulang',
          'Foto RaamzTimark Pulang',
          'Durasi Kerja',
          'Status Ketepatan',
          'Kelengkapan Absen',
          'Keterangan Lengkap (Sesuai Tampilan)',
        ];
        const lastCol = colIndexToLetter(headers.length - 1);

        const sheet1Rows = [
          { height: 26, cells: [{ value: `LAPORAN ABSENSI MAGANG REMOTE — ${summary.settings.internship_title}`, style: 1 }] },
          { height: 20, cells: [{ value: `Instansi: ${summary.settings.company_name} • Jadwal: ${summary.settings.work_days_label} (${summary.settings.work_start} - ${summary.settings.work_end}) • Periode: ${summary.settings.start_date} s.d. ${summary.settings.end_date}`, style: 2 }] },
          { height: 20, cells: [{ value: `${filterLabel} • Dicetak pada: ${todayStr}`, style: 2 }] },
          { height: 10, cells: [{ value: '', style: 0 }] },
          { height: 28, cells: headers.map((h) => ({ value: h, style: 3 })) },
        ];

        rows.forEach((raw, idx) => {
          const r = formatExportRow(raw, idx);
          const statusStyle = r.status === 'Terlambat' ? 6 : 5;
          const compStyle = r.is_complete ? 5 : 6;
          sheet1Rows.push({
            height: 44,
            cells: [
              { value: r.no, style: 4 },
              { value: r.date, style: 4 },
              { value: r.day_name, style: 4 },
              { value: r.intern_name, style: 4 },
              { value: r.intern_nim, style: 4 },
              { value: r.intern_role, style: 4 },
              { value: r.check_in_time, style: 4 },
              { value: r.check_in_location, style: 4 },
              { value: r.check_in_note, style: 4 },
              { value: r.in_photo_status, style: 4 },
              { value: r.check_out_time, style: 4 },
              { value: r.check_out_location, style: 4 },
              { value: r.check_out_note, style: 4 },
              { value: r.out_photo_status, style: 4 },
              { value: r.duration_label, style: 4 },
              { value: r.status, style: statusStyle },
              { value: r.completeness, style: compStyle },
              { value: r.combined_description, style: 4 },
            ],
          });
        });

        const summaryHeaders = [
          'Slot',
          'Nama Mahasiswa',
          'NIM',
          'Program Studi',
          'Divisi / Peran',
          'Total Hari Hadir',
          'Tepat Waktu',
          'Terlambat',
          'Lengkap (Masuk & Pulang)',
          'Rata-rata Jam Kerja',
          'Tingkat Kehadiran (%)',
        ];
        const summaryLastCol = colIndexToLetter(summaryHeaders.length - 1);
        const sheet2Rows = [
          { height: 26, cells: [{ value: 'RINGKASAN KEHADIRAN 2 MAHASISWA MAGANG', style: 1 }] },
          { height: 20, cells: [{ value: `${summary.settings.internship_title} • Periode ${summary.settings.start_date} s.d. ${summary.settings.end_date} (${summary.settings.total_workdays} hari kerja Senin-Jum'at)`, style: 2 }] },
          { height: 10, cells: [{ value: '', style: 0 }] },
          { height: 26, cells: summaryHeaders.map((h) => ({ value: h, style: 3 })) },
          ...summary.interns.map((intern) => ({
            height: 24,
            cells: [
              { value: `Mahasiswa ${intern.slot_number}`, style: 4 },
              { value: intern.name, style: 4 },
              { value: intern.nim, style: 4 },
              { value: intern.program, style: 4 },
              { value: intern.role, style: 4 },
              { value: intern.stats.total_days, style: 4 },
              { value: intern.stats.on_time, style: 5 },
              { value: intern.stats.late, style: intern.stats.late > 0 ? 6 : 4 },
              { value: intern.stats.completed_pairs, style: 4 },
              { value: `${intern.stats.avg_hours} jam`, style: 4 },
              { value: `${intern.stats.attendance_rate}%`, style: 4 },
            ],
          })),
        ];

        const xlsxBuffer = buildXlsxWorkbook([
          {
            name: 'Absensi Harian',
            rows: sheet1Rows,
            colWidths: [5, 12, 10, 22, 12, 24, 11, 24, 30, 24, 12, 24, 30, 24, 12, 14, 24, 52],
            merges: [`A1:${lastCol}1`, `A2:${lastCol}2`, `A3:${lastCol}3`],
            autoFilterRef: `A5:${lastCol}${Math.max(5, sheet1Rows.length)}`,
          },
          {
            name: 'Ringkasan Mahasiswa',
            rows: sheet2Rows,
            colWidths: [14, 22, 13, 28, 24, 16, 14, 12, 24, 18, 20],
            merges: [`A1:${summaryLastCol}1`, `A2:${summaryLastCol}2`],
          },
        ]);

        const suffix = month ? `-${month}` : '';
        res.writeHead(200, {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="rekap-absensi-magang${suffix}.xlsx"`,
          'Content-Length': String(xlsxBuffer.length),
        });
        res.end(xlsxBuffer);
        return;
      }

      // Uploaded images
      if (pathname.startsWith('/uploads/') && method === 'GET') {
        if (!user) {
          res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Silakan masuk terlebih dahulu.');
          return;
        }
        if (!isAdmin) {
          const owned = user.intern_id
            ? db
                .prepare(
                  'SELECT 1 AS ok FROM attendance WHERE intern_id = ? AND (check_in_photo = ? OR check_out_photo = ?) LIMIT 1'
                )
                .get(user.intern_id, pathname, pathname)
            : null;
          if (!owned) {
            res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Anda tidak berhak melihat foto ini.');
            return;
          }
        }
        const filePath = safeResolveUnder(uploadsDir, pathname.slice('/uploads/'.length));
        if (serveStaticFile(res, filePath)) return;
        res.writeHead(404);
        res.end('Not found');
        return;
      }

      // Public static files
      if (method === 'GET') {
        const rel = pathname === '/' ? 'index.html' : pathname.slice(1);
        const filePath = safeResolveUnder(publicDir, rel);
        if (serveStaticFile(res, filePath)) return;
        // Fallback to index.html for unknown frontend routes without file extension
        if (!path.extname(pathname)) {
          const indexPath = path.join(publicDir, 'index.html');
          if (serveStaticFile(res, indexPath)) return;
        }
      }

      sendJson(res, 404, { error: 'Endpoint tidak ditemukan.' });
    } catch (err) {
      sendJson(res, 500, { error: err.message || 'Terjadi kesalahan server.' });
    }
  };

  handler.db = db;
  handler.close = () => {
    try {
      db.close();
    } catch {
      // Already closed
    }
  };
  return handler;
}

function createAppServer(options = {}) {
  const handler = createAppHandler(options);
  const server = http.createServer(handler);
  server.db = handler.db;
  server.on('close', () => handler.close());
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const server = createAppServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`Server Absensi Magang RaamzTimark berjalan di http://127.0.0.1:${port}`);
  });
}

module.exports = { createAppServer, createAppHandler };
