const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createZip, readZip } = require('./zip');

const TABLE_COLUMNS = {
  settings: [
    'id',
    'internship_title',
    'company_name',
    'start_date',
    'end_date',
    'work_start',
    'work_end',
    'late_tolerance_minutes',
    'work_days_label',
  ],
  interns: ['id', 'slot_number', 'name', 'nim', 'program', 'role', 'accent_color'],
  attendance: [
    'id',
    'intern_id',
    'date',
    'day_name',
    'check_in_time',
    'check_in_photo',
    'check_in_note',
    'check_in_location',
    'check_out_time',
    'check_out_photo',
    'check_out_note',
    'check_out_location',
    'status',
    'created_at',
    'updated_at',
  ],
  users: ['id', 'username', 'password_hash', 'password_salt', 'role', 'intern_id', 'created_at'],
};

const BACKUP_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,90}$/;
const SAFE_FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,150}$/;

function sqlQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function formatStamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

function uniqueBackupName(backupsDir, prefix) {
  const base = `${prefix}-${formatStamp()}`;
  let name = base;
  let counter = 2;
  while (fs.existsSync(path.join(backupsDir, name))) {
    name = `${base}-${counter}`;
    counter += 1;
  }
  return name;
}

function isValidBackupName(name) {
  return typeof name === 'string' && BACKUP_NAME_RE.test(name);
}

function getBackupDir(backupsDir, name) {
  if (!isValidBackupName(name)) return null;
  const resolved = path.resolve(backupsDir, name);
  if (!resolved.startsWith(path.resolve(backupsDir) + path.sep)) return null;
  return resolved;
}

function listFilesRecursive(dir, baseDir = dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      listFilesRecursive(full, baseDir, out);
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, full).split(path.sep).join('/');
      out.push({ fullPath: full, rel });
    }
  }
  return out;
}

function dirSizeBytes(dir) {
  return listFilesRecursive(dir).reduce((total, f) => {
    try {
      return total + fs.statSync(f.fullPath).size;
    } catch {
      return total;
    }
  }, 0);
}

function copyDirContents(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const file of listFilesRecursive(srcDir)) {
    const safeRel = file.rel
      .split('/')
      .map((part) => part.replace(/[^A-Za-z0-9._-]/g, '_'))
      .join(path.sep);
    const target = path.join(dstDir, safeRel);
    if (!path.resolve(target).startsWith(path.resolve(dstDir) + path.sep)) continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(file.fullPath, target);
  }
}

function countUploadedPhotos(uploadsDir) {
  return listFilesRecursive(uploadsDir).filter((f) => {
    const name = path.basename(f.rel);
    return !name.startsWith('.');
  }).length;
}

// Creates a consistent database snapshot plus a copy of all uploaded photos.
function createBackup({ db, uploadsDir, backupsDir, prefix = 'backup', note = '' }) {
  fs.mkdirSync(backupsDir, { recursive: true });
  const name = uniqueBackupName(backupsDir, prefix);
  const backupDir = path.join(backupsDir, name);
  fs.mkdirSync(backupDir, { recursive: true });

  const dbDest = path.join(backupDir, 'absensi.db');
  try {
    db.exec(`VACUUM INTO ${sqlQuote(dbDest)}`);
    copyDirContents(uploadsDir, path.join(backupDir, 'uploads'));

    const count = (table) => db.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get().cnt;
    const meta = {
      formatVersion: 1,
      app: 'AbsensiMagangRemote',
      name,
      createdAt: new Date().toISOString(),
      note,
      counts: {
        interns: count('interns'),
        attendance: count('attendance'),
        users: count('users'),
        photos: countUploadedPhotos(path.join(backupDir, 'uploads')),
      },
    };
    fs.writeFileSync(path.join(backupDir, 'meta.json'), JSON.stringify(meta, null, 2));
    return {
      ...meta,
      sizeBytes: dirSizeBytes(backupDir),
    };
  } catch (err) {
    fs.rmSync(backupDir, { recursive: true, force: true });
    throw err;
  }
}

function readMeta(backupDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(backupDir, 'meta.json'), 'utf8'));
  } catch {
    return null;
  }
}

function listBackups(backupsDir) {
  if (!fs.existsSync(backupsDir)) return [];
  const items = [];
  for (const entry of fs.readdirSync(backupsDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !isValidBackupName(entry.name)) continue;
    const dir = path.join(backupsDir, entry.name);
    if (!fs.existsSync(path.join(dir, 'absensi.db'))) continue;
    const meta = readMeta(dir) || {};
    let createdAt = meta.createdAt;
    if (!createdAt) {
      try {
        createdAt = fs.statSync(path.join(dir, 'absensi.db')).mtime.toISOString();
      } catch {
        createdAt = new Date(0).toISOString();
      }
    }
    items.push({
      name: entry.name,
      createdAt,
      note: meta.note || '',
      counts: meta.counts || null,
      sizeBytes: dirSizeBytes(dir),
    });
  }
  items.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || b.name.localeCompare(a.name));
  return items;
}

function validateBackupDatabase(dbPath) {
  if (!fs.existsSync(dbPath) || !fs.lstatSync(dbPath).isFile()) {
    throw new Error('File database di dalam backup tidak ditemukan.');
  }
  let backupDb;
  try {
    backupDb = new DatabaseSync(dbPath, { readOnly: true });
  } catch {
    throw new Error('File database backup tidak dapat dibuka.');
  }
  try {
    const integrity = backupDb.prepare('PRAGMA integrity_check').all();
    if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok') {
      throw new Error('File database backup rusak (integrity check gagal).');
    }
    for (const [table, columns] of Object.entries(TABLE_COLUMNS)) {
      const info = backupDb.prepare(`PRAGMA table_info(${table})`).all();
      if (info.length === 0) {
        throw new Error(`Tabel "${table}" tidak ada di dalam backup.`);
      }
      const existing = new Set(info.map((c) => c.name));
      const missing = columns.filter((c) => !existing.has(c));
      if (missing.length > 0) {
        throw new Error(`Struktur tabel "${table}" di backup tidak cocok (${missing.join(', ')}).`);
      }
    }
    const fkErrors = backupDb.prepare('PRAGMA foreign_key_check').all();
    if (fkErrors.length > 0) {
      throw new Error('Data di backup tidak konsisten (relasi antar tabel rusak).');
    }
  } finally {
    try {
      backupDb.close();
    } catch {
      // ignore
    }
  }
}

function copyBackupPhotosToUploads(backupUploadsDir, uploadsDir) {
  fs.mkdirSync(uploadsDir, { recursive: true });
  if (!fs.existsSync(backupUploadsDir)) return 0;
  let copied = 0;
  for (const entry of fs.readdirSync(backupUploadsDir, { withFileTypes: true })) {
    if (!entry.isFile() || !SAFE_FILE_RE.test(entry.name)) continue;
    fs.copyFileSync(path.join(backupUploadsDir, entry.name), path.join(uploadsDir, entry.name));
    copied += 1;
  }
  return copied;
}

// Restores database contents inside one transaction. Current photos are never
// deleted; files from the backup overwrite files with the same name.
function restoreBackup({ db, backupDir, uploadsDir, backupsDir }) {
  const backupDbPath = path.join(backupDir, 'absensi.db');
  validateBackupDatabase(backupDbPath);

  // Safety net: save current data before changing anything.
  const safety = createBackup({
    db,
    uploadsDir,
    backupsDir,
    prefix: 'sebelum-pulihkan',
    note: `Cadangan otomatis sebelum memulihkan ${path.basename(backupDir)}`,
  });

  copyBackupPhotosToUploads(path.join(backupDir, 'uploads'), uploadsDir);

  const tables = ['settings', 'interns', 'users', 'attendance'];
  let attached = false;
  db.exec('PRAGMA foreign_keys = OFF;');
  try {
    db.exec(`ATTACH DATABASE ${sqlQuote(backupDbPath)} AS restore_src;`);
    attached = true;
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec('DELETE FROM attendance; DELETE FROM users; DELETE FROM interns; DELETE FROM settings;');
      for (const table of tables) {
        const cols = TABLE_COLUMNS[table].join(', ');
        db.exec(`INSERT INTO ${table} (${cols}) SELECT ${cols} FROM restore_src.${table};`);
      }
      // Keep active sessions only if their user still exists after restore.
      db.exec('DELETE FROM sessions WHERE user_id NOT IN (SELECT id FROM users);');
      const fkErrors = db.prepare('PRAGMA foreign_key_check').all();
      if (fkErrors.length > 0) {
        throw new Error('Data hasil pemulihan tidak konsisten.');
      }
      db.exec('COMMIT;');
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // ignore rollback failure
      }
      throw err;
    }
  } finally {
    if (attached) {
      try {
        db.exec('DETACH DATABASE restore_src;');
      } catch {
        // ignore
      }
    }
    db.exec('PRAGMA foreign_keys = ON;');
  }

  return { safetyBackup: safety };
}

function buildBackupZip(backupsDir, name) {
  const backupDir = getBackupDir(backupsDir, name);
  if (!backupDir || !fs.existsSync(path.join(backupDir, 'absensi.db'))) {
    throw new Error('Backup tidak ditemukan.');
  }
  const zipEntries = [];
  for (const file of listFilesRecursive(backupDir)) {
    zipEntries.push({
      name: file.rel,
      data: fs.readFileSync(file.fullPath),
    });
  }
  return createZip(zipEntries);
}

function extractBackupZipToTemp(zipBuffer) {
  const entries = readZip(zipBuffer);

  // Support archives whose files sit inside one top-level folder.
  const hasRootDb = entries.some((e) => e.name === 'absensi.db');
  let prefix = '';
  if (!hasRootDb && entries.length > 0) {
    const firstParts = entries[0].name.split('/');
    if (firstParts.length > 1) {
      const candidate = `${firstParts[0]}/`;
      if (entries.every((e) => e.name.startsWith(candidate))) prefix = candidate;
    }
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tm-restore-'));
  try {
    for (const entry of entries) {
      let rel = entry.name;
      if (prefix) rel = rel.slice(prefix.length);
      rel = rel.replace(/\\/g, '/');
      if (!rel || rel.startsWith('/') || rel.split('/').some((p) => p === '..' || p === '')) {
        throw new Error('Isi arsip ZIP berisi path yang tidak diizinkan.');
      }
      const isAllowed =
        rel === 'absensi.db' ||
        rel === 'meta.json' ||
        (rel.startsWith('uploads/') && rel.split('/').length === 2 && SAFE_FILE_RE.test(rel.slice('uploads/'.length)));
      if (!isAllowed) {
        throw new Error(`File "${entry.name}" tidak dikenali di dalam backup.`);
      }
      const target = path.join(tempDir, ...rel.split('/'));
      if (!path.resolve(target).startsWith(path.resolve(tempDir) + path.sep)) {
        throw new Error('Isi arsip ZIP berisi path yang tidak diizinkan.');
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, entry.data);
    }
    if (!fs.existsSync(path.join(tempDir, 'absensi.db'))) {
      throw new Error('Arsip ZIP tidak berisi file absensi.db.');
    }
    return tempDir;
  } catch (err) {
    fs.rmSync(tempDir, { recursive: true, force: true });
    throw err;
  }
}

module.exports = {
  createBackup,
  listBackups,
  restoreBackup,
  buildBackupZip,
  extractBackupZipToTemp,
  getBackupDir,
};
