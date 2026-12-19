const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PassThrough } = require('node:stream');

const { createAppHandler } = require('./server');
const { inspectWeekday, countWorkdaysBetween, formatIsoDate, shiftWorkdays, addMonthsIso } = require('./utils');

// Minimal valid 1x1 PNG buffer
const VALID_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);
// Minimal JPEG header bytes for signature test
const VALID_JPG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9,
]);

let defaultHeaders = {};

async function loginAs(handler, username, password) {
  defaultHeaders = {};
  const res = await dispatch(handler, 'POST', '/api/auth/login', { username, password });
  const setCookie = res.headers['Set-Cookie'] || res.headers['set-cookie'] || '';
  defaultHeaders = { cookie: setCookie.split(';')[0] };
  return res;
}

async function dispatch(handler, method, urlPath, body = null, headers = {}) {
  const req = new PassThrough();
  req.method = method;
  req.url = urlPath;
  req.headers = { host: '127.0.0.1', ...defaultHeaders, ...headers };

  let rawBody = null;
  if (body instanceof FormData) {
    const webReq = new Request('http://127.0.0.1' + urlPath, { method: 'POST', body });
    req.headers['content-type'] = webReq.headers.get('content-type');
    rawBody = Buffer.from(await webReq.arrayBuffer());
  } else if (typeof body === 'string' || Buffer.isBuffer(body)) {
    rawBody = Buffer.isBuffer(body) ? body : Buffer.from(body);
  } else if (body && typeof body === 'object') {
    req.headers['content-type'] = 'application/json';
    rawBody = Buffer.from(JSON.stringify(body));
  }

  const res = new PassThrough();
  res.statusCode = 200;
  res.headers = {};
  res.writeHead = (code, hdrs = {}) => {
    res.statusCode = code;
    res.headers = { ...res.headers, ...hdrs };
    return res;
  };

  const chunks = [];
  res.on('data', (c) => chunks.push(c));

  const done = new Promise((resolve) => {
    res.on('finish', () => {
      const buf = Buffer.concat(chunks);
      resolve({
        status: res.statusCode,
        headers: res.headers,
        buffer: buf,
        text: () => buf.toString('utf8'),
        json: () => JSON.parse(buf.toString('utf8')),
      });
    });
  });

  const handlerPromise = handler(req, res);
  if (rawBody) {
    req.end(rawBody);
  } else {
    req.end();
  }
  await handlerPromise;
  return done;
}

function makeTestEnv() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'absensi-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const uploadsDir = path.join(tmpDir, 'uploads');
  const backupsDir = path.join(tmpDir, 'backups');
  const handler = createAppHandler({ dbPath, uploadsDir, backupsDir });
  return { tmpDir, uploadsDir, backupsDir, handler };
}

test('Weekday helper validates Senin-Jumat vs Sabtu-Minggu', () => {
  assert.equal(inspectWeekday('2026-11-30').isWorkday, true); // Senin
  assert.equal(inspectWeekday('2026-11-30').dayName, 'Senin');
  assert.equal(inspectWeekday('2026-12-04').isWorkday, true); // Jum'at
  assert.equal(inspectWeekday('2026-11-28').isWorkday, false); // Sabtu
  assert.equal(inspectWeekday('2026-11-29').isWorkday, false); // Minggu
  assert.equal(countWorkdaysBetween('2026-11-30', '2026-12-06'), 5);
});

test('Full attendance flow: 2 interns, multipart photo upload, weekday rules, CSV export & cleanup', async () => {
  const { tmpDir, uploadsDir, handler } = makeTestEnv();

  try {
    const loginRes = await loginAs(handler, 'admin', 'admin123');
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.json().user.role, 'admin');

    // 1. Dashboard loads 2 interns & static HTML loads
    const htmlRes = await dispatch(handler, 'GET', '/');
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.text(), /Absensi Magang Remote/);

    const dashRes = await dispatch(handler, 'GET', '/api/dashboard?today=2026-11-30');
    assert.equal(dashRes.status, 200);
    const dash = dashRes.json();
    assert.equal(dash.interns.length, 2);
    assert.equal(dash.today_info.isWorkday, true);

    const intern1 = dash.interns[0];
    const intern2 = dash.interns[1];

    // 2. Weekend attendance must be rejected (Sabtu 2026-11-28)
    const fdWeekend = new FormData();
    fdWeekend.append('intern_id', String(intern1.id));
    fdWeekend.append('type', 'in');
    fdWeekend.append('date', '2026-11-28');
    fdWeekend.append('time', '08:00:00');
    fdWeekend.append('photo', new Blob([VALID_PNG], { type: 'image/png' }), 'weekend.png');
    const weekendRes = await dispatch(handler, 'POST', '/api/attendance', fdWeekend);
    assert.equal(weekendRes.status, 400);
    assert.match(weekendRes.json().error, /Senin - Jum'at/);

    // 3. Check-out before check-in must be rejected
    const fdOutEarly = new FormData();
    fdOutEarly.append('intern_id', String(intern1.id));
    fdOutEarly.append('type', 'out');
    fdOutEarly.append('date', '2026-11-30');
    fdOutEarly.append('time', '17:00:00');
    fdOutEarly.append('photo', new Blob([VALID_JPG], { type: 'image/jpeg' }), 'out.jpg');
    const outEarlyRes = await dispatch(handler, 'POST', '/api/attendance', fdOutEarly);
    assert.equal(outEarlyRes.status, 400);

    // 4. Non-image upload must be rejected
    const fdBadImg = new FormData();
    fdBadImg.append('intern_id', String(intern1.id));
    fdBadImg.append('type', 'in');
    fdBadImg.append('date', '2026-11-30');
    fdBadImg.append('time', '07:55:00');
    fdBadImg.append('photo', new Blob([Buffer.from('not-an-image')], { type: 'text/plain' }), 'bad.txt');
    const badImgRes = await dispatch(handler, 'POST', '/api/attendance', fdBadImg);
    assert.equal(badImgRes.status, 400);

    // 5. Valid Check-in for Intern 1 with PNG photo
    const fdIn1 = new FormData();
    fdIn1.append('intern_id', String(intern1.id));
    fdIn1.append('type', 'in');
    fdIn1.append('date', '2026-11-30');
    fdIn1.append('time', '07:55:00');
    fdIn1.append('location', 'Remote - Yogyakarta');
    fdIn1.append('note', 'Mulai kerja Senin pagi');
    fdIn1.append('photo', new Blob([VALID_PNG], { type: 'image/png' }), 'timemark-in.png');
    const in1Res = await dispatch(handler, 'POST', '/api/attendance', fdIn1);
    assert.equal(in1Res.status, 201);
    const { record: rec1 } = in1Res.json();
    assert.equal(rec1.status, 'Hadir');
    assert.ok(rec1.check_in_photo.startsWith('/uploads/'));

    // Verify uploaded file is actually served
    const imgFetch = await dispatch(handler, 'GET', rec1.check_in_photo);
    assert.equal(imgFetch.status, 200);
    assert.deepEqual(imgFetch.buffer, VALID_PNG);

    // 6. Valid Check-out for Intern 1 with JPG photo
    const fdOut1 = new FormData();
    fdOut1.append('intern_id', String(intern1.id));
    fdOut1.append('type', 'out');
    fdOut1.append('date', '2026-11-30');
    fdOut1.append('time', '17:05:00');
    fdOut1.append('location', 'Remote - Yogyakarta');
    fdOut1.append('note', 'Selesai implementasi fitur absen');
    fdOut1.append('photo', new Blob([VALID_JPG], { type: 'image/jpeg' }), 'timemark-out.jpg');
    const out1Res = await dispatch(handler, 'POST', '/api/attendance', fdOut1);
    assert.equal(out1Res.status, 201);
    const { record: rec1Updated } = out1Res.json();
    assert.equal(rec1Updated.check_out_time, '17:05:00');
    assert.ok(rec1Updated.check_out_photo.startsWith('/uploads/'));

    // 7. Intern 2 late check-in
    const fdIn2 = new FormData();
    fdIn2.append('intern_id', String(intern2.id));
    fdIn2.append('type', 'in');
    fdIn2.append('date', '2026-11-30');
    fdIn2.append('time', '08:30:00');
    fdIn2.append('photo', new Blob([VALID_PNG], { type: 'image/png' }), 'late.png');
    const in2Res = await dispatch(handler, 'POST', '/api/attendance', fdIn2);
    assert.equal(in2Res.status, 201);
    const { record: rec2 } = in2Res.json();
    assert.equal(rec2.status, 'Terlambat');

    // 7b. Edit Jam Masuk & Jam Pulang manually via PUT /api/attendance/:id
    const editBadRes = await dispatch(handler, 'PUT', `/api/attendance/${rec2.id}`, {
      check_in_time: '09:00',
      check_out_time: '08:30',
    });
    assert.equal(editBadRes.status, 400);

    const editOkRes = await dispatch(handler, 'PUT', `/api/attendance/${rec2.id}`, {
      check_in_time: '08:05',
      check_out_time: '17:10:00',
      check_in_note: 'Koreksi jam masuk',
    });
    assert.equal(editOkRes.status, 200);
    const editedRec2 = editOkRes.json().record;
    assert.equal(editedRec2.check_in_time, '08:05:00');
    assert.equal(editedRec2.check_out_time, '17:10:00');
    assert.equal(editedRec2.status, 'Hadir');

    // 8. Export CSV includes records & Keterangan Lengkap
    const csvRes = await dispatch(handler, 'GET', '/api/export/csv?month=2026-11');
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.text(), /2026-11-30/);
    assert.match(csvRes.text(), /Selesai implementasi fitur absen/);
    assert.match(csvRes.text(), /Keterangan Lengkap \(Sesuai Tampilan\)/);

    // 8b. Export Excel (.xlsx) returns valid ZIP OOXML workbook
    const xlsxRes = await dispatch(handler, 'GET', '/api/export/excel?month=2026-11');
    assert.equal(xlsxRes.status, 200);
    assert.equal(
      xlsxRes.headers['Content-Type'],
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    assert.equal(xlsxRes.buffer.subarray(0, 2).toString('ascii'), 'PK');
    assert.ok(xlsxRes.buffer.includes(Buffer.from('xl/worksheets/sheet1.xml')));
    assert.ok(xlsxRes.buffer.includes(Buffer.from('xl/worksheets/sheet2.xml')));

    // 9. Update intern profile
    const putIntern = await dispatch(handler, 'PUT', `/api/interns/${intern1.id}`, {
      name: 'Ahmad Fauzi',
      nim: '24050999',
    });
    assert.equal(putIntern.status, 200);
    assert.equal(putIntern.json().intern.name, 'Ahmad Fauzi');

    // 10. Delete record removes uploaded files
    const uploadedFilesBefore = fs.readdirSync(uploadsDir).length;
    assert.ok(uploadedFilesBefore >= 3);
    const delRes = await dispatch(handler, 'DELETE', `/api/attendance/${rec1Updated.id}`);
    assert.equal(delRes.status, 200);
    const uploadedFilesAfter = fs.readdirSync(uploadsDir).length;
    assert.equal(uploadedFilesAfter, uploadedFilesBefore - 2);
  } finally {
    handler.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Backup and restore: folder copy, zip download, safe restore & admin only', async () => {
  const { tmpDir, uploadsDir, backupsDir, handler } = makeTestEnv();

  try {
    await loginAs(handler, 'admin', 'admin123');
    const dashBefore = (await dispatch(handler, 'GET', '/api/dashboard?today=2026-11-30')).json();
    const originalTitle = dashBefore.settings.internship_title;
    const intern1 = dashBefore.interns[0];

    // Add an attendance with a real uploaded photo
    const fd = new FormData();
    fd.append('intern_id', String(intern1.id));
    fd.append('type', 'in');
    fd.append('date', '2026-12-01');
    fd.append('time', '07:50:00');
    fd.append('note', 'Data uji backup');
    fd.append('photo', new Blob([VALID_PNG], { type: 'image/png' }), 'backup.png');
    const attRes = await dispatch(handler, 'POST', '/api/attendance', fd);
    assert.equal(attRes.status, 201);
    const record = attRes.json().record;
    const photoFile = path.basename(record.check_in_photo);

    // Create backup in folder
    const createRes = await dispatch(handler, 'POST', '/api/backups');
    assert.equal(createRes.status, 201);
    const backup = createRes.json().backup;
    assert.match(backup.name, /^backup-/);
    assert.equal(backup.counts.photos, 1);
    assert.ok(fs.existsSync(path.join(backupsDir, backup.name, 'absensi.db')));
    assert.ok(fs.existsSync(path.join(backupsDir, backup.name, 'uploads', photoFile)));
    assert.ok(fs.existsSync(path.join(backupsDir, backup.name, 'meta.json')));

    const listRes = await dispatch(handler, 'GET', '/api/backups');
    assert.equal(listRes.status, 200);
    assert.ok(listRes.json().backups.some((b) => b.name === backup.name));

    // Download zip
    const zipRes = await dispatch(handler, 'GET', `/api/backups/${backup.name}/download`);
    assert.equal(zipRes.status, 200);
    assert.equal(zipRes.headers['Content-Type'], 'application/zip');
    assert.equal(zipRes.buffer.subarray(0, 2).toString('ascii'), 'PK');

    // Change current data: delete attendance (also deletes photo) and edit settings
    assert.equal((await dispatch(handler, 'DELETE', `/api/attendance/${record.id}`)).status, 200);
    assert.ok(!fs.existsSync(path.join(uploadsDir, photoFile)));
    const setRes = await dispatch(handler, 'PUT', '/api/settings', { internship_title: 'Judul Sementara' });
    assert.equal(setRes.status, 200);

    // Restore requires confirmation header
    const noConfirm = await dispatch(handler, 'POST', `/api/backups/${backup.name}/restore`);
    assert.equal(noConfirm.status, 400);

    // Restore from folder
    const restoreRes = await dispatch(
      handler,
      'POST',
      `/api/backups/${backup.name}/restore`,
      {},
      { 'x-confirm-restore': 'yes' }
    );
    assert.equal(restoreRes.status, 200);
    assert.match(restoreRes.json().safetyBackup.name, /^sebelum-pulihkan-/);
    assert.ok(fs.existsSync(path.join(backupsDir, restoreRes.json().safetyBackup.name, 'absensi.db')));

    const dashAfter = (await dispatch(handler, 'GET', '/api/dashboard?today=2026-11-30')).json();
    assert.equal(dashAfter.settings.internship_title, originalTitle);
    const recAfter = (await dispatch(handler, 'GET', '/api/attendance')).json().records;
    assert.ok(recAfter.some((r) => r.id === record.id));
    assert.ok(fs.existsSync(path.join(uploadsDir, photoFile)));
    const photoAfter = await dispatch(handler, 'GET', record.check_in_photo);
    assert.equal(photoAfter.status, 200);
    assert.deepEqual(photoAfter.buffer, VALID_PNG);

    // Change again, then restore from downloaded zip
    await dispatch(handler, 'DELETE', `/api/attendance/${record.id}`);
    await dispatch(handler, 'PUT', '/api/settings', { internship_title: 'Judul Lain' });
    const uploadRestore = await dispatch(handler, 'POST', '/api/backups/restore-upload', zipRes.buffer, {
      'Content-Type': 'application/zip',
      'x-confirm-restore': 'yes',
    });
    assert.equal(uploadRestore.status, 200);
    const dashZip = (await dispatch(handler, 'GET', '/api/dashboard?today=2026-11-30')).json();
    assert.equal(dashZip.settings.internship_title, originalTitle);
    const recZip = (await dispatch(handler, 'GET', '/api/attendance')).json().records;
    assert.ok(recZip.some((r) => r.id === record.id));
    assert.ok(fs.existsSync(path.join(uploadsDir, photoFile)));

    // Invalid zip is rejected and does not change data
    const badZip = await dispatch(handler, 'POST', '/api/backups/restore-upload', Buffer.from('bukan zip'), {
      'Content-Type': 'application/zip',
      'x-confirm-restore': 'yes',
    });
    assert.equal(badZip.status, 400);

    // Student cannot access backup endpoints
    await loginAs(handler, 'mahasiswa1', 'mahasiswa123');
    assert.equal((await dispatch(handler, 'GET', '/api/backups')).status, 403);
    assert.equal((await dispatch(handler, 'POST', '/api/backups')).status, 403);
    assert.equal((await dispatch(handler, 'GET', `/api/backups/${backup.name}/download`)).status, 403);
    assert.equal(
      (
        await dispatch(handler, 'POST', `/api/backups/${backup.name}/restore`, {}, { 'x-confirm-restore': 'yes' })
      ).status,
      403
    );
  } finally {
    handler.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Personal summary endpoint is limited to the logged-in student', async () => {
  const { tmpDir, uploadsDir, handler } = makeTestEnv();
  try {
    defaultHeaders = {};
    assert.equal((await dispatch(handler, 'GET', '/api/my-summary')).status, 401);

    await loginAs(handler, 'mahasiswa1', 'mahasiswa123');
    const res1 = await dispatch(handler, 'GET', '/api/my-summary?internId=2');
    assert.equal(res1.status, 200);
    const s1 = res1.json().summary;
    assert.equal(s1.intern.id, 1);
    assert.equal(s1.intern.name, 'Lintang Ramadhan S');
    assert.ok(!res1.text().includes('Farrell'));

    // Numbers match the student's own dashboard statistics
    const dash1 = (await dispatch(handler, 'GET', '/api/dashboard')).json();
    assert.equal(s1.stats.present_days, dash1.interns[0].stats.total_days);
    assert.equal(s1.stats.late_days, dash1.interns[0].stats.late);
    const todayIso = formatIsoDate(new Date());
    const elapsedEnd = todayIso < s1.period.end_date ? todayIso : s1.period.end_date;
    const expectedRemaining =
      todayIso < s1.period.start_date
        ? s1.period.total_workdays
        : Math.max(0, s1.period.total_workdays - countWorkdaysBetween(s1.period.start_date, elapsedEnd));
    assert.equal(s1.stats.remaining_days, expectedRemaining);
    assert.ok(s1.stats.total_minutes > 0);

    // Add a late attendance for student 1, then summary counts must change
    const lateDate = shiftWorkdays(todayIso, -3);
    const fd = new FormData();
    fd.append('intern_id', '1');
    fd.append('type', 'in');
    fd.append('date', lateDate);
    fd.append('time', '08:30:00');
    fd.append('photo', new Blob([VALID_PNG], { type: 'image/png' }), 'late.png');
    assert.equal((await dispatch(handler, 'POST', '/api/attendance', fd)).status, 201);
    const s1b = (await dispatch(handler, 'GET', '/api/my-summary')).json().summary;
    assert.equal(s1b.stats.present_days, s1.stats.present_days + 1);
    assert.equal(s1b.stats.late_days, s1.stats.late_days + 1);
    assert.equal(s1b.stats.total_minutes, s1.stats.total_minutes);

    // Client-supplied today and internId are ignored
    const ignored = (await dispatch(handler, 'GET', '/api/my-summary?today=1999-01-01&internId=2')).json().summary;
    assert.equal(ignored.intern.id, 1);
    assert.equal(ignored.stats.remaining_days, expectedRemaining);

    // Student 2 only sees student 2 data
    await loginAs(handler, 'mahasiswa2', 'mahasiswa123');
    const res2 = await dispatch(handler, 'GET', '/api/my-summary?internId=1');
    assert.equal(res2.status, 200);
    const s2 = res2.json().summary;
    assert.equal(s2.intern.id, 2);
    assert.equal(s2.intern.name, 'Farrell Rafizaka A');
    assert.ok(!res2.text().includes('Lintang'));
    assert.ok(s2.stats.late_days >= 1);

    // Admin is not a student account
    await loginAs(handler, 'admin', 'admin123');
    assert.equal((await dispatch(handler, 'GET', '/api/my-summary')).status, 403);
  } finally {
    handler.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Monthly recap shows attendance percentage per student and restricts student access', async () => {
  const { tmpDir, handler } = makeTestEnv();
  try {
    defaultHeaders = {};
    assert.equal((await dispatch(handler, 'GET', '/api/monthly-recap')).status, 401);

    const todayIso = formatIsoDate(new Date());
    const thisMonth = todayIso.slice(0, 7);
    // Use the current month when it already has a workday; otherwise use last month.
    const currentMonth =
      countWorkdaysBetween(`${thisMonth}-01`, todayIso) > 0
        ? thisMonth
        : addMonthsIso(`${thisMonth}-01`, -1).slice(0, 7);

    await loginAs(handler, 'admin', 'admin123');
    const adminRes = await dispatch(handler, 'GET', `/api/monthly-recap?month=${currentMonth}`);
    assert.equal(adminRes.status, 200);
    const adminRecap = adminRes.json().recap;
    assert.equal(adminRecap.interns.length, 2);
    assert.ok(adminRecap.workdays > 0);
    for (const intern of adminRecap.interns) {
      assert.ok(intern.stats.attendance_rate >= 0 && intern.stats.attendance_rate <= 100);
      assert.ok(intern.stats.late_days >= 0);
      assert.ok(intern.stats.total_hours >= 0);
    }

    // Invalid month is rejected
    assert.equal((await dispatch(handler, 'GET', '/api/monthly-recap?month=2026-13')).status, 400);

    // Admin can narrow the recap to one student and download CSV
    const one = (await dispatch(handler, 'GET', `/api/monthly-recap?month=${currentMonth}&internId=2`)).json().recap;
    assert.equal(one.interns.length, 1);
    assert.equal(one.interns[0].id, 2);
    const csvRes = await dispatch(handler, 'GET', `/api/monthly-recap/export?month=${currentMonth}`);
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.headers['Content-Disposition'], /rekap-bulanan-/);
    assert.ok(csvRes.text().includes('Persentase Kehadiran (%)'));
    assert.ok(csvRes.text().includes('Lintang Ramadhan S'));
    assert.ok(csvRes.text().includes('Farrell Rafizaka A'));

    // Admin internId must be a positive integer and must exist
    assert.equal((await dispatch(handler, 'GET', `/api/monthly-recap?month=${currentMonth}&internId=abc`)).status, 400);
    assert.equal((await dispatch(handler, 'GET', `/api/monthly-recap/export?month=${currentMonth}&internId=0`)).status, 400);
    assert.equal((await dispatch(handler, 'GET', `/api/monthly-recap?month=${currentMonth}&internId=999`)).status, 404);

    // Student sees only their own row, even with internId=2 or export
    await loginAs(handler, 'mahasiswa1', 'mahasiswa123');
    const studentRecap = (await dispatch(handler, 'GET', `/api/monthly-recap?month=${currentMonth}&internId=2`)).json().recap;
    assert.equal(studentRecap.interns.length, 1);
    assert.equal(studentRecap.interns[0].id, 1);
    const studentCsv = await dispatch(handler, 'GET', `/api/monthly-recap/export?month=${currentMonth}&internId=2`);
    assert.equal(studentCsv.status, 200);
    assert.ok(studentCsv.text().includes('Lintang Ramadhan S'));
    assert.ok(!studentCsv.text().includes('Farrell Rafizaka A'));

    // Formula-like intern data is prefixed so spreadsheets treat it as text
    await loginAs(handler, 'admin', 'admin123');
    const rename = await dispatch(handler, 'PUT', '/api/interns/1', { name: '=1+1', role: '@SUM(A1)' });
    assert.equal(rename.status, 200);
    const safeCsv = await dispatch(handler, 'GET', `/api/monthly-recap/export?month=${currentMonth}&internId=1`);
    assert.equal(safeCsv.status, 200);
    assert.match(safeCsv.headers['Cache-Control'], /no-store/);
    assert.ok(safeCsv.text().includes("'=1+1"));
    assert.ok(safeCsv.text().includes("'@SUM(A1)"));
    assert.ok(!safeCsv.text().includes(',=1+1,'));
    assert.ok(!safeCsv.text().includes(',@SUM(A1),'));
  } finally {
    handler.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
