import { createRequire } from 'module';
import type BetterSqlite3 from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import path from 'path';
import fs from 'fs';

const require = createRequire(import.meta.url);

export const isServerlessRuntime = Boolean(
  process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME
);

let sqliteInstance: BetterSqlite3.Database | null = null;

export function getDb(): BetterSqlite3.Database {
  if (sqliteInstance) {
    return sqliteInstance;
  }

  if (isServerlessRuntime) {
    throw new Error(
      'SQLite lokal tidak didukung di lingkungan serverless Vercel. Gunakan database Supabase.'
    );
  }

  const dbDir = path.resolve(process.cwd(), 'data');
  if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
  }

  const Database = require('better-sqlite3') as typeof BetterSqlite3;
  const dbPath = path.join(dbDir, 'absensi.db');
  sqliteInstance = new Database(dbPath);

  // Enable foreign key constraints
  sqliteInstance.pragma('foreign_keys = ON');
  return sqliteInstance;
}

export const db: BetterSqlite3.Database = new Proxy({} as BetterSqlite3.Database, {
  get(_target, prop) {
    const instance = getDb() as unknown as Record<PropertyKey, unknown>;
    const value = instance[prop];
    return typeof value === 'function' ? value.bind(instance) : value;
  },
});

export function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'admin',
      assigned_class TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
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

  // Ensure assigned_class and is_active columns exist on pre-existing users table
  const userColumns = db.prepare('PRAGMA table_info(users)').all() as { name: string }[];
  if (!userColumns.some((col) => col.name === 'assigned_class')) {
    db.exec('ALTER TABLE users ADD COLUMN assigned_class TEXT');
  }
  if (!userColumns.some((col) => col.name === 'is_active')) {
    db.exec('ALTER TABLE users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1');
  }

  // Clear legacy face-capture snapshots previously stored as student profile photos
  db.exec("UPDATE students SET photo_url = NULL WHERE photo_url LIKE 'data:image/%'");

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
  insertSetting.run('school_name', '', 'Nama lembaga sekolah');
  insertSetting.run('academic_year', '2026/2027', 'Tahun ajaran');
  insertSetting.run('weekly_holidays', '[]', 'Daftar hari libur rutin mingguan (0=Minggu s/d 6=Sabtu)');
  insertSetting.run('holidays', '[]', 'Daftar tanggal libur nasional/khusus sekolah');
  insertSetting.run('block_attendance_on_holiday', 'true', 'Kunci pencatatan presensi saat hari libur');
}
