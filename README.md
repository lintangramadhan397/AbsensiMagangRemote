# Aplikasi Web Absensi Magang Remote (RaamzTimark)

Aplikasi web untuk pencatatan absensi **Masuk** dan **Pulang** kegiatan magang remote (estimasi periode 3 bulan) bagi **2 mahasiswa D3 Teknologi Informasi (Semester 5)** dengan jadwal hari kerja **Senin – Jum'at** dan bukti foto **RaamzTimark**.

## Fitur Utama

- **Absensi 2 Mahasiswa**: Kartu ringkasan dan form absensi untuk dua mahasiswa magang (`Lintang Ramadhan S` dan `Farrell Rafizaka A`, profil dapat diubah di menu pengaturan).
- **Upload Foto RaamzTimark**: Mendukung unggah foto format `JPG`, `PNG`, dan `WebP` (maks. 8 MB) saat absen masuk maupun pulang, dilengkapi preview dan modal zoom.
- **Edit Jam Absen Sendiri**: Tersedia mode jam otomatis (mengikuti waktu saat ini) maupun edit jam manual 24 jam, serta tombol **Edit Jam** pada riwayat kehadiran.
- **Validasi Jadwal Senin – Jum'at**: Hari Sabtu dan Minggu otomatis ditandai libur dan diblokir dari pencatatan absensi.
- **Kalender & Progres Periode 3 Bulan**: Kalender bulanan, tabel rekapitulasi, dan progres hari kerja magang.
- **Ekspor Laporan**:
  - **Excel (`.xlsx`)**: Workbook 2 sheet (*Absensi Harian* dan *Ringkasan Mahasiswa*) lengkap dengan lokasi, catatan/logbook, durasi kerja, status foto, dan keterangan lengkap.
  - **CSV (`.csv`)**: Format spreadsheet universal dengan UTF-8 BOM.
  - **PDF / Cetak**: Pratinjau laporan siap simpan ke PDF sesuai tampilan absensi beserta thumbnail foto RaamzTimark.

## Teknologi

- **Backend**: Node.js (`>=22.5.0`) menggunakan modul bawaan (`node:http`, `node:sqlite`, `node:zlib`) tanpa dependensi eksternal.
- **Database**: SQLite (`data/absensi.db`) dibuat otomatis saat aplikasi dijalankan.
- **Frontend**: HTML, CSS, dan Vanilla JavaScript.

## Cara Menjalankan

1. Masuk ke direktori project:
   ```bash
   cd absensi-magang-timemark
   ```
2. Jalankan server:
   ```bash
   npm start
   ```
3. Buka browser dan akses:
   ```text
   http://127.0.0.1:3000
   ```

## Menjalankan Pengujian

```bash
npm test
```
