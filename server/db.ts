import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import path from 'path';
import fs from 'fs';

const dbDir = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

const dbPath = path.join(dbDir, 'absensi.db');
export const db = new Database(dbPath);

// Enable foreign key constraints
db.pragma('foreign_keys = ON');

export function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'admin',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS students (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nis TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      gender TEXT NOT NULL CHECK(gender IN ('L', 'P')),
      class_name TEXT NOT NULL,
      photo_url TEXT,
      phone TEXT,
      address TEXT,
      password_hash TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS face_data (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL,
      descriptor TEXT NOT NULL,
      sample_index INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS attendances (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL,
      date TEXT NOT NULL,
      time TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('Hadir', 'Terlambat', 'Izin', 'Sakit')),
      method TEXT NOT NULL CHECK(method IN ('face', 'manual')) DEFAULT 'face',
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(student_id, date),
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      key_name TEXT NOT NULL UNIQUE,
      value TEXT NOT NULL,
      description TEXT
    );

    CREATE TABLE IF NOT EXISTS student_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL UNIQUE,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
    );
  `);

  // Ensure attendances CHECK constraint allows 'Sakit' on pre-existing databases
  const attendancesSchemaRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'attendances'")
    .get() as { sql?: string } | undefined;
  if (attendancesSchemaRow?.sql && !attendancesSchemaRow.sql.includes("'Sakit'")) {
    db.pragma('foreign_keys = OFF');
    const migrateAttendances = db.transaction(() => {
      db.exec(`
        CREATE TABLE attendances_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          student_id INTEGER NOT NULL,
          date TEXT NOT NULL,
          time TEXT NOT NULL,
          status TEXT NOT NULL CHECK(status IN ('Hadir', 'Terlambat', 'Izin', 'Sakit')),
          method TEXT NOT NULL CHECK(method IN ('face', 'manual')) DEFAULT 'face',
          notes TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(student_id, date),
          FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
        );
        INSERT INTO attendances_new (id, student_id, date, time, status, method, notes, created_at)
        SELECT id, student_id, date, time, status, method, notes, created_at FROM attendances;
        DROP TABLE attendances;
        ALTER TABLE attendances_new RENAME TO attendances;
      `);
    });
    migrateAttendances();
    db.pragma('foreign_keys = ON');
  }

  // Ensure password_hash column exists on pre-existing databases (legacy compatibility)
  const studentColumns = db.prepare('PRAGMA table_info(students)').all() as { name: string }[];
  const hasPasswordHash = studentColumns.some((col) => col.name === 'password_hash');
  if (!hasPasswordHash) {
    db.exec('ALTER TABLE students ADD COLUMN password_hash TEXT');
  }

  // Seed default admin user (username: admin, password: admin123)
  const existingAdmin = db.prepare('SELECT id FROM users WHERE username = ?').get('admin');
  if (!existingAdmin) {
    const salt = bcrypt.genSaltSync(10);
    const hash = bcrypt.hashSync('admin123', salt);
    db.prepare('INSERT INTO users (username, password_hash, name, role) VALUES (?, ?, ?, ?)').run(
      'admin',
      hash,
      'Administrator Sekolah',
      'admin'
    );
  }

  // Seed initial settings
  const insertSetting = db.prepare(`
    INSERT OR IGNORE INTO settings (key_name, value, description)
    VALUES (?, ?, ?)
  `);

  insertSetting.run('late_cutoff_time', '07:15', 'Batas jam masuk sekolah, setelah jam ini dianggap Terlambat');
  insertSetting.run('school_name', 'SMK Negeri 1 Prestasi', 'Nama lembaga sekolah');
  insertSetting.run('academic_year', '2026/2027', 'Tahun ajaran');
  insertSetting.run('weekly_holidays', '[]', 'Daftar hari libur rutin mingguan (0=Minggu s/d 6=Sabtu)');
  insertSetting.run('holidays', '[]', 'Daftar tanggal libur nasional/khusus sekolah');
  insertSetting.run('block_attendance_on_holiday', 'true', 'Kunci pencatatan presensi saat hari libur');
}
