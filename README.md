# Presensi Pintar AI - Web Absensi Siswa Berbasis Face Recognition

Aplikasi web presensi siswa modern berbasis AI Face Recognition (pengenalan wajah) dengan deteksi keaslian wajah (*liveness detection*), antarmuka bertema *Hijau Gradient* (Emerald & Forest Green), manajemen data siswa dengan pendaftaran multi-sampel wajah, serta rekapitulasi kehadiran dengan fitur ekspor instan ke Excel (`.xlsx`) dan PDF (`.pdf`).

---

## Fitur Utama

1. **AI Face Recognition Real-Time**:
   - Memanfaatkan model *TinyFaceDetector* dan *FaceRecognitionNet* untuk komputasi vektor embedding 128 dimensi langsung di browser tanpa ketergantungan API cloud berbayar.
   - Deteksi keaslian wajah (*liveness detection*) sederhana melalui pemantauan rasio kedipan mata (*Eye Aspect Ratio - EAR*) dan mikromovement alami.
   - Pencocokan wajah otomatis berdasarkan *Euclidean distance* terhadap basis data vektor wajah siswa terdaftar.
   - Deteksi jam otomatis terhadap batas waktu toleransi untuk menentukan status **Hadir** atau **Terlambat**.
   - Pencegahan absensi ganda (satu siswa hanya dapat diabsen satu kali per hari).
   - Opsi cadangan **Input Absensi Manual** oleh admin jika terjadi kendala pada kamera/pencahayaan siswa.

2. **Panel Dashboard Real-Time**:
   - 5 Metrik utama: Total Siswa, Siswa Hadir Hari Ini, Siswa Belum Hadir, Siswa Terlambat, dan Persentase Kehadiran.
   - Grafik batang statistik kehadiran 7 hari terakhir (Hadir, Terlambat, Izin).
   - Jam digital & tanggal aktif (WIB) yang diperbarui per detik.
   - Tabel 5 absensi terbaru hari ini dengan foto profil dan status.

3. **Manajemen Data Siswa (CRUD + Multi-Sample Wajah)**:
   - Pengelolaan data siswa (NIS, Nama, Jenis Kelamin, Kelas, Foto, Telepon).
   - Pendaftaran wajah langsung melalui kamera perangkat dengan pengambilan **5 sampel pose** untuk menghasilkan rata-rata deskriptor yang tahan variasi sudut.
   - Pencarian real-time dan filter berdasarkan kelas.
   - Modal detail profil lengkap dengan riwayat presensi individual.

4. **Rekapitulasi Absensi & Ekspor Laporan**:
   - Tabel riwayat absensi lengkap dengan filter tanggal tunggal, rentang tanggal (*date range*), kelas, status kehadiran, dan pencarian nama.
   - Kartu ringkasan total (Total Hadir, Total Terlambat, Total Izin, Total Belum Hadir).
   - **Ekspor Excel (.xlsx)**: Laporan terformat rapi dengan kop sekolah dan ringkasan metrik menggunakan SheetJS.
   - **Ekspor PDF (.pdf)**: Dokumen cetak siap tanda tangan dengan tata letak resmi menggunakan jsPDF dan jsPDF-AutoTable.

5. **Notifikasi SweetAlert2**:
   - Seluruh pesan notifikasi, konfirmasi penghapusan data, peringatan absensi ganda, dan sukses presensi menggunakan dialog kustom bertema hijau emerald yang elegan.

---

## Akun Default Admin

- **Username**: `admin`
- **Password**: `admin123`
*(Akun admin tunggal, tidak ada registrasi publik)*

---

## Panduan Instalasi & Menjalankan

### 1. Prasyarat
- Node.js versi 18 atau yang lebih baru.
- Web browser modern dengan dukungan WebRTC (Chrome, Edge, Firefox, Safari).

### 2. Instalasi Dependensi
```bash
npm install
```

### 3. Konfigurasi Lingkungan (.env)
Salin berkas `.env.example` menjadi `.env`:
```bash
cp .env.example .env
```

### 4. Menjalankan Server Pengembangan
```bash
npm run dev
```
Aplikasi akan aktif dan dapat diakses melalui peramban di `http://localhost:3000`.

### 5. Membangun untuk Produksi
```bash
npm run build
npm run start
```

---

## Struktur Database Relasional

Skema relasional lengkap telah disediakan pada berkas `schema.sql` (kompatibel dengan MySQL 8.0+ / MariaDB) dan secara default dijalankan menggunakan SQLite tertanam di `server/db.ts`:

- `users`: Menyimpan akun admin dengan password terenkripsi bcrypt.
- `students`: Menyimpan data identitas siswa (NIS unik, nama, kelas, gender, foto).
- `face_data`: Menyimpan vektor embedding 128 dimensi (`FOREIGN KEY` ke `students.id` dengan `ON DELETE CASCADE`).
- `attendances`: Menyimpan riwayat presensi harian (`UNIQUE(student_id, date)` untuk mencegah absensi ganda).
- `settings`: Menyimpan konfigurasi batas jam masuk keterlambatan dan nama sekolah.
