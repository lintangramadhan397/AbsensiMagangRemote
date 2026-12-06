const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PassThrough } = require('node:stream');

const { createAppHandler } = require('./server');
const { inspectWeekday, countWorkdaysBetween } = require('./utils');

// Minimal valid 1x1 PNG buffer
const VALID_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);
// Minimal JPEG header bytes for signature test
const VALID_JPG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9,
]);

async function dispatch(handler, method, urlPath, body = null, headers = {}) {
  const req = new PassThrough();
  req.method = method;
  req.url = urlPath;
  req.headers = { host: '127.0.0.1', ...headers };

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
  const handler = createAppHandler({ dbPath, uploadsDir });
  return { tmpDir, uploadsDir, handler };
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
