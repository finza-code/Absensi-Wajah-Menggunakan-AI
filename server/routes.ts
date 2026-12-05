import express, { Request, Response, Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { db } from './db.js';
import { getWIBDateString, getWIBTimeString, getWIBDayInfo } from './timezone.js';

export const apiRouter = Router();

const STUDENT_TOKEN_SECRET = process.env.STUDENT_TOKEN_SECRET || 'presensi-pintar-student-portal-secret-2026';
const DEFAULT_STUDENT_PASSWORD = 'man9kepuhdoko';

function createStudentToken(studentId: number, nis: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      student_id: studentId,
      nis,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000, // 7 days
    })
  ).toString('base64url');
  const signature = crypto
    .createHmac('sha256', STUDENT_TOKEN_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${signature}`;
}

function verifyStudentToken(authHeader?: string): { student_id: number; nis: string } | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [payload, signature] = parts;
  const expectedSig = crypto
    .createHmac('sha256', STUDENT_TOKEN_SECRET)
    .update(payload)
    .digest('base64url');

  const sigBuf = Buffer.from(signature);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      student_id: number;
      nis: string;
      exp: number;
    };
    if (!decoded.student_id || !decoded.nis || Date.now() > decoded.exp) {
      return null;
    }
    return { student_id: decoded.student_id, nis: decoded.nis };
  } catch {
    return null;
  }
}

// Middleware: Parse JSON
apiRouter.use(express.json({ limit: '10mb' }));

// ==========================================
// 1. AUTHENTICATION (ADMIN ONLY)
// ==========================================
apiRouter.post('/auth/login', (req: Request, res: Response): void => {
  const { username, password } = req.body;
  if (!username || !password) {
    res.status(400).json({ success: false, message: 'Username dan password wajib diisi.' });
    return;
  }

  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username) as {
    id: number;
    username: string;
    password_hash: string;
    name: string;
    role: string;
  } | undefined;

  if (!user) {
    res.status(401).json({ success: false, message: 'Username atau password salah.' });
    return;
  }

  const isMatch = bcrypt.compareSync(password, user.password_hash);
  if (!isMatch) {
    res.status(401).json({ success: false, message: 'Username atau password salah.' });
    return;
  }

  // Set session cookie or return user token
  res.json({
    success: true,
    message: 'Login berhasil! Selamat datang Admin.',
    user: {
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role
    }
  });
});

apiRouter.post('/auth/logout', (_req: Request, res: Response) => {
  res.json({ success: true, message: 'Logout berhasil.' });
});

apiRouter.get('/auth/me', (_req: Request, res: Response) => {
  const user = db.prepare('SELECT id, username, name, role FROM users LIMIT 1').get() as {
    id: number;
    username: string;
    name: string;
    role: string;
  };
  res.json({ success: true, user });
});

// ==========================================
// 2. SETTINGS
// ==========================================
apiRouter.get('/settings', (_req: Request, res: Response) => {
  const rows = db.prepare('SELECT key_name, value FROM settings').all() as { key_name: string; value: string }[];
  const settings: Record<string, string> = {
    late_cutoff_time: '07:15',
    school_name: 'SMK Negeri 1 Prestasi',
    academic_year: '2026/2027'
  };
  for (const row of rows) {
    settings[row.key_name] = row.value;
  }
  res.json({ success: true, settings });
});

apiRouter.put('/settings', (req: Request, res: Response): void => {
  const { late_cutoff_time, school_name, academic_year } = req.body;
  const updateStmt = db.prepare(`
    INSERT INTO settings (key_name, value) VALUES (?, ?)
    ON CONFLICT(key_name) DO UPDATE SET value = excluded.value
  `);

  if (late_cutoff_time) updateStmt.run('late_cutoff_time', late_cutoff_time);
  if (school_name) updateStmt.run('school_name', school_name);
  if (academic_year) updateStmt.run('academic_year', academic_year);

  res.json({ success: true, message: 'Pengaturan berhasil diperbarui.' });
});

// ==========================================
// 3. DATA SISWA (STUDENTS CRUD & DESCRIPTORS)
// ==========================================
apiRouter.get('/students', (req: Request, res: Response) => {
  const { q, class_name } = req.query;
  let sql = `
    SELECT 
      s.id, s.nis, s.name, s.gender, s.class_name, s.photo_url, s.phone, s.address, s.created_at,
      COUNT(f.id) as face_samples_count,
      sa.id as account_id,
      sa.username as account_username,
      sa.is_active as account_is_active
    FROM students s
    LEFT JOIN face_data f ON s.id = f.student_id
    LEFT JOIN student_accounts sa ON s.id = sa.student_id
  `;

  const conditions: string[] = [];
  const params: unknown[] = [];

  if (q) {
    conditions.push('(s.name LIKE ? OR s.nis LIKE ? OR sa.username LIKE ?)');
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }

  if (class_name && class_name !== 'Semua Kelas') {
    conditions.push('s.class_name = ?');
    params.push(class_name);
  }

  if (conditions.length > 0) {
    sql += ' WHERE ' + conditions.join(' AND ');
  }

  sql += ' GROUP BY s.id ORDER BY s.name ASC';

  const students = db.prepare(sql).all(...params);
  const classRows = db
    .prepare("SELECT DISTINCT class_name FROM students WHERE class_name != '' ORDER BY class_name ASC")
    .all() as { class_name: string }[];

  res.json({
    success: true,
    students,
    classes: classRows.map((c) => c.class_name),
  });
});

// Returns student list with their face descriptors for browser face recognition matcher
apiRouter.get('/students/descriptors', (_req: Request, res: Response) => {
  const students = db.prepare(`
    SELECT s.id, s.nis, s.name, s.gender, s.class_name, s.photo_url
    FROM students s
  `).all() as { id: number; nis: string; name: string; gender: string; class_name: string; photo_url: string }[];

  const descriptorsData: Array<{
    student_id: number;
    student_name: string;
    nis: string;
    class_name: string;
    photo_url?: string;
    descriptors: number[][];
  }> = [];

  const getDescriptorsStmt = db.prepare('SELECT descriptor FROM face_data WHERE student_id = ?');

  for (const student of students) {
    const rows = getDescriptorsStmt.all(student.id) as { descriptor: string }[];
    if (rows.length > 0) {
      const parsedDescriptors: number[][] = [];
      for (const row of rows) {
        try {
          parsedDescriptors.push(JSON.parse(row.descriptor));
        } catch (e) {
          console.error('Failed to parse descriptor for student', student.id, e);
        }
      }
      if (parsedDescriptors.length > 0) {
        descriptorsData.push({
          student_id: student.id,
          student_name: student.name,
          nis: student.nis,
          class_name: student.class_name,
          photo_url: student.photo_url,
          descriptors: parsedDescriptors
        });
      }
    }
  }

  res.json({ success: true, data: descriptorsData });
});

apiRouter.get('/students/:id', (req: Request, res: Response): void => {
  const student = db.prepare(`
    SELECT 
      s.id, s.nis, s.name, s.gender, s.class_name, s.photo_url, s.phone, s.address, s.created_at,
      COUNT(f.id) as face_samples_count,
      sa.id as account_id,
      sa.username as account_username,
      sa.is_active as account_is_active
    FROM students s
    LEFT JOIN face_data f ON s.id = f.student_id
    LEFT JOIN student_accounts sa ON s.id = sa.student_id
    WHERE s.id = ?
    GROUP BY s.id
  `).get(req.params.id);

  if (!student) {
    res.status(404).json({ success: false, message: 'Data siswa tidak ditemukan.' });
    return;
  }

  // Also get recent attendances
  const recentAttendances = db.prepare(`
    SELECT date, time, status, method, notes 
    FROM attendances 
    WHERE student_id = ? 
    ORDER BY date DESC LIMIT 10
  `).all(req.params.id);

  res.json({ success: true, student, recentAttendances });
});

apiRouter.post('/students', (req: Request, res: Response): void => {
  const {
    nis,
    name,
    gender,
    class_name,
    photo_url,
    phone,
    address,
    descriptors,
    create_account,
    account_username,
    account_password,
    account_is_active = true,
  } = req.body;

  if (!nis || !name || !gender || !class_name) {
    res.status(400).json({ success: false, message: 'NIS, Nama, Jenis Kelamin, dan Kelas wajib diisi.' });
    return;
  }

  const cleanNis = String(nis).trim();

  // Check unique NIS
  const existing = db.prepare('SELECT id FROM students WHERE nis = ?').get(cleanNis);
  if (existing) {
    res.status(400).json({ success: false, message: `Siswa dengan NIS ${cleanNis} sudah terdaftar.` });
    return;
  }

  const shouldCreateAccount = Boolean(create_account);
  const cleanAccountUser = String(account_username || cleanNis).trim();
  const rawAccountPass = typeof account_password === 'string' ? account_password.trim() : '';
  const cleanAccountPass = rawAccountPass || DEFAULT_STUDENT_PASSWORD;

  if (shouldCreateAccount) {
    if (!cleanAccountUser) {
      res.status(400).json({
        success: false,
        message: 'Username login wajib diisi jika membuat akun sekaligus.',
      });
      return;
    }
    if (cleanAccountPass.length < 4) {
      res.status(400).json({
        success: false,
        message: 'Password akun siswa minimal 4 karakter.',
      });
      return;
    }
    const duplicateUser = db
      .prepare('SELECT id FROM student_accounts WHERE LOWER(username) = LOWER(?)')
      .get(cleanAccountUser);
    if (duplicateUser) {
      res.status(400).json({
        success: false,
        message: `Username "${cleanAccountUser}" sudah digunakan oleh akun siswa lain.`,
      });
      return;
    }
  }

  const saveStudentTx = db.transaction(() => {
    const insertStudent = db.prepare(`
      INSERT INTO students (nis, name, gender, class_name, photo_url, phone, address)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    const result = insertStudent.run(
      cleanNis,
      String(name).trim(),
      gender,
      String(class_name).trim(),
      photo_url || null,
      phone || null,
      address || null
    );

    const newStudentId = result.lastInsertRowid as number;

    if (Array.isArray(descriptors) && descriptors.length > 0) {
      const insertFace = db.prepare(`
        INSERT INTO face_data (student_id, descriptor, sample_index)
        VALUES (?, ?, ?)
      `);
      descriptors.forEach((desc: number[], idx: number) => {
        insertFace.run(newStudentId, JSON.stringify(desc), idx + 1);
      });
    }

    if (shouldCreateAccount) {
      const passwordHash = bcrypt.hashSync(cleanAccountPass, 10);
      db.prepare(
        `INSERT INTO student_accounts (student_id, username, password_hash, is_active)
         VALUES (?, ?, ?, ?)`
      ).run(newStudentId, cleanAccountUser, passwordHash, account_is_active ? 1 : 0);
    }

    return newStudentId;
  });

  const studentId = saveStudentTx();

  res.status(201).json({
    success: true,
    message: shouldCreateAccount
      ? `Data siswa dan akun login "${cleanAccountUser}" berhasil ditambahkan.`
      : 'Data siswa berhasil ditambahkan.',
    student_id: studentId,
  });
});

apiRouter.put('/students/:id', (req: Request, res: Response): void => {
  const { nis, name, gender, class_name, photo_url, phone, address } = req.body;
  const id = req.params.id;

  if (!nis || !name || !gender || !class_name) {
    res.status(400).json({ success: false, message: 'NIS, Nama, Jenis Kelamin, dan Kelas wajib diisi.' });
    return;
  }

  // Check unique NIS except current student
  const existing = db.prepare('SELECT id FROM students WHERE nis = ? AND id != ?').get(nis.trim(), id);
  if (existing) {
    res.status(400).json({ success: false, message: `NIS ${nis} sudah digunakan oleh siswa lain.` });
    return;
  }

  const updateStudent = db.prepare(`
    UPDATE students 
    SET nis = ?, name = ?, gender = ?, class_name = ?, photo_url = ?, phone = ?, address = ?
    WHERE id = ?
  `);

  const result = updateStudent.run(
    nis.trim(),
    name.trim(),
    gender,
    class_name.trim(),
    photo_url || null,
    phone || null,
    address || null,
    id
  );

  if (result.changes === 0) {
    res.status(404).json({ success: false, message: 'Data siswa tidak ditemukan.' });
    return;
  }

  res.json({ success: true, message: 'Data siswa berhasil diperbarui.' });
});

apiRouter.delete('/students/:id', (req: Request, res: Response): void => {
  const id = req.params.id;
  const deleteStudent = db.prepare('DELETE FROM students WHERE id = ?');
  const result = deleteStudent.run(id);

  if (result.changes === 0) {
    res.status(404).json({ success: false, message: 'Data siswa tidak ditemukan.' });
    return;
  }

  res.json({ success: true, message: 'Data siswa dan seluruh relasi riwayat berhasil dihapus.' });
});

// Save multiple face samples for a student
apiRouter.post('/students/:id/face-samples', (req: Request, res: Response): void => {
  const studentId = req.params.id;
  const { descriptors, photo_url } = req.body;

  if (!Array.isArray(descriptors) || descriptors.length === 0) {
    res.status(400).json({ success: false, message: 'Sampel wajah tidak valid.' });
    return;
  }

  // Delete previous face samples to replace with fresh set
  db.prepare('DELETE FROM face_data WHERE student_id = ?').run(studentId);

  const insertFace = db.prepare(`
    INSERT INTO face_data (student_id, descriptor, sample_index)
    VALUES (?, ?, ?)
  `);

  descriptors.forEach((desc: number[], idx: number) => {
    insertFace.run(studentId, JSON.stringify(desc), idx + 1);
  });

  // Optionally update student photo
  if (photo_url) {
    db.prepare('UPDATE students SET photo_url = ? WHERE id = ?').run(photo_url, studentId);
  }

  res.json({
    success: true,
    message: `${descriptors.length} sampel wajah berhasil didaftarkan.`
  });
});

// ==========================================
// 4. ATTENDANCE (RECORDS & LOGGING)
// ==========================================
apiRouter.get('/attendance', (req: Request, res: Response) => {
  const { date, startDate, endDate, class_name, q, status } = req.query;

  let sql = `
    SELECT 
      a.id, a.student_id, a.date, a.time, a.status, a.method, a.notes, a.created_at,
      s.name as student_name, s.nis, s.class_name, s.photo_url, s.gender
    FROM attendances a
    INNER JOIN students s ON a.student_id = s.id
  `;

  const conditions: string[] = [];
  const params: unknown[] = [];

  if (date) {
    conditions.push('a.date = ?');
    params.push(date);
  } else if (startDate && endDate) {
    conditions.push('a.date BETWEEN ? AND ?');
    params.push(startDate, endDate);
  }

  if (class_name && class_name !== 'Semua Kelas') {
    conditions.push('s.class_name = ?');
    params.push(class_name);
  }

  if (status && status !== 'Semua Status') {
    conditions.push('a.status = ?');
    params.push(status);
  }

  if (q) {
    conditions.push('(s.name LIKE ? OR s.nis LIKE ?)');
    params.push(`%${q}%`, `%${q}%`);
  }

  if (conditions.length > 0) {
    sql += ' WHERE ' + conditions.join(' AND ');
  }

  sql += ' ORDER BY a.date DESC, a.time DESC';

  const attendances = db.prepare(sql).all(...params);
  res.json({ success: true, attendances });
});

// Record new attendance
apiRouter.post('/attendance', (req: Request, res: Response): void => {
  const { student_id, status: requestedStatus, method = 'face', notes = '' } = req.body;

  if (!student_id) {
    res.status(400).json({ success: false, message: 'ID Siswa wajib disertakan.' });
    return;
  }

  const student = db.prepare('SELECT id, name, nis, class_name, photo_url FROM students WHERE id = ?').get(student_id) as {
    id: number;
    name: string;
    nis: string;
    class_name: string;
    photo_url: string;
  } | undefined;

  if (!student) {
    res.status(404).json({ success: false, message: 'Siswa tidak ditemukan.' });
    return;
  }

  const now = new Date();
  // Format current date in YYYY-MM-DD (WIB / Asia/Jakarta)
  const dateStr = getWIBDateString(now);
  // Format current time in HH:MM:SS (WIB / Asia/Jakarta)
  const timeStr = getWIBTimeString(now);

  // Check duplicate attendance on same date
  const existing = db.prepare(`
    SELECT id, time, status, method FROM attendances 
    WHERE student_id = ? AND date = ?
  `).get(student_id, dateStr) as { id: number; time: string; status: string; method: string } | undefined;

  if (existing) {
    res.status(409).json({
      success: false,
      message: `${student.name} (NIS: ${student.nis}) sudah melakukan absensi hari ini pada pukul ${existing.time} dengan status "${existing.status}".`,
      isDuplicate: true,
      existing
    });
    return;
  }

  // Determine status (Hadir vs Terlambat vs Izin)
  let finalStatus: 'Hadir' | 'Terlambat' | 'Izin' = 'Hadir';

  if (requestedStatus === 'Izin') {
    finalStatus = 'Izin';
  } else if (requestedStatus === 'Hadir' || requestedStatus === 'Terlambat') {
    finalStatus = requestedStatus;
  } else {
    // Determine automatically based on late cutoff time from settings
    const cutoffSetting = db.prepare("SELECT value FROM settings WHERE key_name = 'late_cutoff_time'").get() as { value: string } | undefined;
    const cutoff = cutoffSetting ? cutoffSetting.value : '07:15';
    // Compare HH:MM:SS
    const currentHHMM = timeStr.slice(0, 5);
    if (currentHHMM > cutoff) {
      finalStatus = 'Terlambat';
    } else {
      finalStatus = 'Hadir';
    }
  }

  const insertStmt = db.prepare(`
    INSERT INTO attendances (student_id, date, time, status, method, notes)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const result = insertStmt.run(
    student_id,
    dateStr,
    timeStr,
    finalStatus,
    method,
    notes || (method === 'face' ? 'Presensi AI Wajah' : 'Presensi Manual Admin')
  );

  res.status(201).json({
    success: true,
    message: `Absensi ${student.name} berhasil dicatat sebagai "${finalStatus}".`,
    record: {
      id: result.lastInsertRowid,
      student_id,
      student_name: student.name,
      nis: student.nis,
      class_name: student.class_name,
      photo_url: student.photo_url,
      date: dateStr,
      time: timeStr,
      status: finalStatus,
      method,
      notes
    }
  });
});

// Dashboard stats: today
apiRouter.get('/attendance/stats/today', (_req: Request, res: Response) => {
  const today = getWIBDateString();

  const totalStudents = (db.prepare('SELECT COUNT(*) as count FROM students').get() as { count: number }).count;

  const todayStats = db.prepare(`
    SELECT 
      COUNT(CASE WHEN status = 'Hadir' THEN 1 END) as hadir,
      COUNT(CASE WHEN status = 'Terlambat' THEN 1 END) as terlambat,
      COUNT(CASE WHEN status = 'Izin' THEN 1 END) as izin,
      COUNT(*) as total_attendance
    FROM attendances 
    WHERE date = ?
  `).get(today) as { hadir: number; terlambat: number; izin: number; total_attendance: number };

  const presentCount = (todayStats.hadir || 0) + (todayStats.terlambat || 0);
  const absentCount = Math.max(0, totalStudents - presentCount - (todayStats.izin || 0));
  const percentage = totalStudents > 0 ? Math.round((presentCount / totalStudents) * 100) : 0;

  const cutoffSetting = db.prepare("SELECT value FROM settings WHERE key_name = 'late_cutoff_time'").get() as { value: string } | undefined;
  const schoolSetting = db.prepare("SELECT value FROM settings WHERE key_name = 'school_name'").get() as { value: string } | undefined;

  // Recent 5 attendances today
  const recentAttendances = db.prepare(`
    SELECT 
      a.id, a.student_id, a.date, a.time, a.status, a.method,
      s.name as student_name, s.nis, s.class_name, s.photo_url
    FROM attendances a
    INNER JOIN students s ON a.student_id = s.id
    WHERE a.date = ?
    ORDER BY a.time DESC LIMIT 5
  `).all(today);

  res.json({
    success: true,
    stats: {
      total_students: totalStudents,
      present_today: presentCount,
      late_today: todayStats.terlambat || 0,
      permission_today: todayStats.izin || 0,
      absent_today: absentCount,
      attendance_percentage: percentage,
      late_cutoff_time: cutoffSetting ? cutoffSetting.value : '07:15',
      school_name: schoolSetting ? schoolSetting.value : 'SMK Negeri 1 Prestasi'
    },
    recentAttendances
  });
});

// Dashboard stats: 7-day trend
apiRouter.get('/attendance/stats/trends', (_req: Request, res: Response) => {
  const days = [];
  const dayNames = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

  for (let i = 6; i >= 0; i--) {
    const { dateStr, dayIndex, dayOfMonth, month } = getWIBDayInfo(i);
    const dayLabel = `${dayNames[dayIndex]} (${dayOfMonth}/${month})`;

    const stats = db.prepare(`
      SELECT 
        COUNT(CASE WHEN status = 'Hadir' THEN 1 END) as hadir,
        COUNT(CASE WHEN status = 'Terlambat' THEN 1 END) as terlambat,
        COUNT(CASE WHEN status = 'Izin' THEN 1 END) as izin
      FROM attendances
      WHERE date = ?
    `).get(dateStr) as { hadir: number; terlambat: number; izin: number };

    days.push({
      date: dateStr,
      day_label: dayLabel,
      hadir: stats.hadir || 0,
      terlambat: stats.terlambat || 0,
      izin: stats.izin || 0,
      total: (stats.hadir || 0) + (stats.terlambat || 0) + (stats.izin || 0)
    });
  }

  res.json({ success: true, trends: days });
});

// ==========================================
// 5. ADMIN: STUDENT LOGIN ACCOUNTS CRUD
// ==========================================
apiRouter.get('/student-accounts', (req: Request, res: Response) => {
  const q = String(req.query.q || '').trim();
  const className = String(req.query.class_name || '').trim();
  const status = String(req.query.status || '').trim();

  const allRows = db.prepare(`
    SELECT 
      s.id as student_id,
      s.nis,
      s.name,
      s.gender,
      s.class_name,
      s.photo_url,
      s.phone,
      COUNT(f.id) as face_samples_count,
      sa.id as account_id,
      sa.username,
      sa.is_active,
      sa.created_at as account_created_at,
      sa.updated_at as account_updated_at
    FROM students s
    LEFT JOIN student_accounts sa ON s.id = sa.student_id
    LEFT JOIN face_data f ON s.id = f.student_id
    GROUP BY s.id
    ORDER BY (sa.id IS NULL) ASC, s.name ASC
  `).all() as Array<{
    student_id: number;
    nis: string;
    name: string;
    gender: 'L' | 'P';
    class_name: string;
    photo_url?: string;
    phone?: string;
    face_samples_count: number;
    account_id: number | null;
    username: string | null;
    is_active: number | null;
    account_created_at: string | null;
    account_updated_at: string | null;
  }>;

  const summary = {
    total_students: allRows.length,
    with_account: allRows.filter((r) => r.account_id !== null).length,
    active_accounts: allRows.filter((r) => r.account_id !== null && r.is_active === 1).length,
    inactive_accounts: allRows.filter((r) => r.account_id !== null && r.is_active === 0).length,
    without_account: allRows.filter((r) => r.account_id === null).length,
  };

  const filtered = allRows.filter((row) => {
    if (className && className !== 'Semua Kelas' && row.class_name !== className) {
      return false;
    }
    if (status === 'Aktif' && !(row.account_id !== null && row.is_active === 1)) {
      return false;
    }
    if (status === 'Nonaktif' && !(row.account_id !== null && row.is_active === 0)) {
      return false;
    }
    if (status === 'Belum Ada Akun' && row.account_id !== null) {
      return false;
    }
    if (q) {
      const needle = q.toLowerCase();
      const matchName = row.name.toLowerCase().includes(needle);
      const matchNis = row.nis.toLowerCase().includes(needle);
      const matchUser = (row.username || '').toLowerCase().includes(needle);
      if (!matchName && !matchNis && !matchUser) {
        return false;
      }
    }
    return true;
  });

  const classes = Array.from(
    new Set(allRows.map((r) => r.class_name).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b));

  res.json({ success: true, accounts: filtered, summary, classes });
});

apiRouter.post('/student-accounts', (req: Request, res: Response): void => {
  const {
    mode = req.body?.student_id ? 'existing_student' : 'new_student',
    student_id,
    nis,
    name,
    gender = 'L',
    class_name,
    phone,
    username,
    password,
    is_active = true,
  } = req.body || {};

  const cleanUsername = String(username || '').trim();
  const rawPassword = typeof password === 'string' ? password.trim() : '';
  const cleanPassword = rawPassword || DEFAULT_STUDENT_PASSWORD;

  if (!cleanUsername) {
    res.status(400).json({ success: false, message: 'Username login wajib diisi.' });
    return;
  }

  if (cleanPassword.length < 4) {
    res.status(400).json({ success: false, message: 'Password akun siswa minimal 4 karakter.' });
    return;
  }

  // Ensure username is unique across student_accounts
  const duplicateUsername = db
    .prepare('SELECT id FROM student_accounts WHERE LOWER(username) = LOWER(?)')
    .get(cleanUsername);
  if (duplicateUsername) {
    res.status(400).json({
      success: false,
      message: `Username "${cleanUsername}" sudah digunakan oleh akun siswa lain.`,
    });
    return;
  }

  const passwordHash = bcrypt.hashSync(cleanPassword, 10);
  const activeFlag = is_active ? 1 : 0;

  if (mode === 'existing_student' && student_id) {
    const student = db
      .prepare('SELECT id, name, nis FROM students WHERE id = ?')
      .get(student_id) as { id: number; name: string; nis: string } | undefined;

    if (!student) {
      res.status(404).json({ success: false, message: 'Data siswa tidak ditemukan.' });
      return;
    }

    const existingAcc = db
      .prepare('SELECT id FROM student_accounts WHERE student_id = ?')
      .get(student.id);
    if (existingAcc) {
      res.status(400).json({
        success: false,
        message: `${student.name} sudah memiliki akun login.`,
      });
      return;
    }

    const info = db
      .prepare(
        `INSERT INTO student_accounts (student_id, username, password_hash, is_active)
         VALUES (?, ?, ?, ?)`
      )
      .run(student.id, cleanUsername, passwordHash, activeFlag);

    res.status(201).json({
      success: true,
      message: `Akun login untuk ${student.name} berhasil dibuat.`,
      account_id: info.lastInsertRowid,
      student_id: student.id,
    });
    return;
  }

  // mode === 'new_student': Atomic transaction creating both student & login account
  const cleanNis = String(nis || '').trim();
  const cleanName = String(name || '').trim();
  const cleanClass = String(class_name || '').trim();
  const cleanGender = gender === 'P' ? 'P' : 'L';

  if (!cleanNis || !cleanName || !cleanClass) {
    res.status(400).json({
      success: false,
      message: 'NIS, Nama Lengkap, dan Kelas siswa wajib diisi.',
    });
    return;
  }

  const duplicateNis = db.prepare('SELECT id FROM students WHERE nis = ?').get(cleanNis);
  if (duplicateNis) {
    res.status(400).json({
      success: false,
      message: `Siswa dengan NIS ${cleanNis} sudah terdaftar. Gunakan tombol Buat Akun pada siswa tersebut.`,
    });
    return;
  }

  const createStudentAndAccount = db.transaction(() => {
    const studentResult = db
      .prepare(
        `INSERT INTO students (nis, name, gender, class_name, phone)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(cleanNis, cleanName, cleanGender, cleanClass, phone ? String(phone).trim() : null);

    const newStudentId = studentResult.lastInsertRowid as number;

    const accountResult = db
      .prepare(
        `INSERT INTO student_accounts (student_id, username, password_hash, is_active)
         VALUES (?, ?, ?, ?)`
      )
      .run(newStudentId, cleanUsername, passwordHash, activeFlag);

    return {
      studentId: newStudentId,
      accountId: accountResult.lastInsertRowid as number,
    };
  });

  const created = createStudentAndAccount();

  res.status(201).json({
    success: true,
    message: `Siswa "${cleanName}" beserta akun login "${cleanUsername}" berhasil dibuat.`,
    student_id: created.studentId,
    account_id: created.accountId,
  });
});

apiRouter.put('/student-accounts/:id', (req: Request, res: Response): void => {
  const accountId = req.params.id;
  const { username, password, is_active } = req.body || {};

  const existing = db
    .prepare('SELECT id, student_id, username, is_active FROM student_accounts WHERE id = ?')
    .get(accountId) as { id: number; student_id: number; username: string; is_active: number } | undefined;

  if (!existing) {
    res.status(404).json({ success: false, message: 'Akun siswa tidak ditemukan.' });
    return;
  }

  const nextUsername =
    typeof username === 'string' && username.trim().length > 0
      ? username.trim()
      : existing.username;

  if (nextUsername.toLowerCase() !== existing.username.toLowerCase()) {
    const duplicate = db
      .prepare('SELECT id FROM student_accounts WHERE LOWER(username) = LOWER(?) AND id != ?')
      .get(nextUsername, accountId);
    if (duplicate) {
      res.status(400).json({
        success: false,
        message: `Username "${nextUsername}" sudah digunakan oleh akun lain.`,
      });
      return;
    }
  }

  const nextActive =
    typeof is_active === 'boolean'
      ? is_active
        ? 1
        : 0
      : typeof is_active === 'number'
      ? is_active
        ? 1
        : 0
      : existing.is_active;

  if (typeof password === 'string' && password.trim().length > 0) {
    const cleanPass = password.trim();
    if (cleanPass.length < 4) {
      res.status(400).json({ success: false, message: 'Password baru minimal 4 karakter.' });
      return;
    }
    const newHash = bcrypt.hashSync(cleanPass, 10);
    db.prepare(
      `UPDATE student_accounts
       SET username = ?, password_hash = ?, is_active = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(nextUsername, newHash, nextActive, accountId);
  } else {
    db.prepare(
      `UPDATE student_accounts
       SET username = ?, is_active = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(nextUsername, nextActive, accountId);
  }

  res.json({ success: true, message: 'Akun login siswa berhasil diperbarui.' });
});

apiRouter.delete('/student-accounts/:id', (req: Request, res: Response): void => {
  const result = db.prepare('DELETE FROM student_accounts WHERE id = ?').run(req.params.id);
  if (result.changes === 0) {
    res.status(404).json({ success: false, message: 'Akun siswa tidak ditemukan.' });
    return;
  }
  res.json({
    success: true,
    message: 'Akun login siswa berhasil dihapus. Biodata dan riwayat absensi tetap tersimpan.',
  });
});

// ==========================================
// 6. STUDENT AUTHENTICATION & PORTAL (/siswa)
// ==========================================
apiRouter.post('/student-auth/login', (req: Request, res: Response): void => {
  const identifier = String(req.body?.identifier || req.body?.nis || req.body?.username || '').trim();
  const password = String(req.body?.password || '');

  if (!identifier || !password) {
    res.status(400).json({
      success: false,
      message: 'Username / NIS dan Password siswa wajib diisi.',
    });
    return;
  }

  const accountRow = db.prepare(`
    SELECT 
      sa.id as account_id,
      sa.username,
      sa.password_hash,
      sa.is_active,
      s.id,
      s.nis,
      s.name,
      s.gender,
      s.class_name,
      s.photo_url,
      s.phone,
      s.address,
      COUNT(f.id) as face_samples_count
    FROM student_accounts sa
    INNER JOIN students s ON sa.student_id = s.id
    LEFT JOIN face_data f ON s.id = f.student_id
    WHERE LOWER(sa.username) = LOWER(?) OR s.nis = ?
    GROUP BY s.id
  `).get(identifier, identifier) as {
    account_id: number;
    username: string;
    password_hash: string;
    is_active: number;
    id: number;
    nis: string;
    name: string;
    gender: 'L' | 'P';
    class_name: string;
    photo_url?: string;
    phone?: string;
    address?: string;
    face_samples_count: number;
  } | undefined;

  if (!accountRow) {
    const studentExistsWithoutAccount = db
      .prepare('SELECT id FROM students WHERE nis = ?')
      .get(identifier);
    if (studentExistsWithoutAccount) {
      res.status(401).json({
        success: false,
        message: 'Akun login Anda belum dibuat oleh Admin Sekolah.',
      });
      return;
    }

    res.status(401).json({
      success: false,
      message: 'Username / NIS atau Password siswa tidak sesuai.',
    });
    return;
  }

  if (accountRow.is_active !== 1) {
    res.status(403).json({
      success: false,
      message: 'Akun siswa Anda sedang dinonaktifkan oleh Admin Sekolah.',
    });
    return;
  }

  const isMatch = bcrypt.compareSync(password, accountRow.password_hash);
  if (!isMatch) {
    res.status(401).json({
      success: false,
      message: 'Username / NIS atau Password siswa tidak sesuai.',
    });
    return;
  }

  const token = createStudentToken(accountRow.id, accountRow.nis);
  const isDefaultPassword = bcrypt.compareSync(DEFAULT_STUDENT_PASSWORD, accountRow.password_hash);
  const {
    password_hash: _omitted,
    account_id: _accId,
    is_active: _active,
    ...safeStudent
  } = accountRow;

  res.json({
    success: true,
    message: `Login berhasil! Selamat datang, ${accountRow.name}.`,
    token,
    student: {
      ...safeStudent,
      is_default_password: isDefaultPassword,
    },
  });
});

apiRouter.post('/student-auth/logout', (_req: Request, res: Response) => {
  res.json({ success: true, message: 'Logout siswa berhasil.' });
});

apiRouter.put('/student-auth/password', (req: Request, res: Response): void => {
  const auth = verifyStudentToken(req.headers.authorization);
  if (!auth) {
    res.status(401).json({ success: false, message: 'Sesi siswa tidak valid atau sudah berakhir.' });
    return;
  }

  const currentPassword = String(req.body?.current_password || '');
  const newPassword = String(req.body?.new_password || '').trim();

  if (!currentPassword || !newPassword) {
    res.status(400).json({ success: false, message: 'Password lama dan baru wajib diisi.' });
    return;
  }

  if (newPassword.length < 4) {
    res.status(400).json({ success: false, message: 'Password baru minimal 4 karakter.' });
    return;
  }

  const account = db
    .prepare('SELECT id, password_hash, is_active FROM student_accounts WHERE student_id = ?')
    .get(auth.student_id) as {
    id: number;
    password_hash: string;
    is_active: number;
  } | undefined;

  if (!account || account.is_active !== 1) {
    res.status(401).json({ success: false, message: 'Akun siswa tidak aktif atau tidak ditemukan.' });
    return;
  }

  if (!bcrypt.compareSync(currentPassword, account.password_hash)) {
    res.status(401).json({ success: false, message: 'Password lama tidak sesuai.' });
    return;
  }

  const newHash = bcrypt.hashSync(newPassword, 10);
  db.prepare(
    'UPDATE student_accounts SET password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
  ).run(newHash, account.id);

  res.json({
    success: true,
    message: 'Password akun siswa berhasil diperbarui.',
    is_default_password: newPassword === DEFAULT_STUDENT_PASSWORD,
  });
});

apiRouter.get('/student-portal/me', (req: Request, res: Response): void => {
  const auth = verifyStudentToken(req.headers.authorization);
  if (!auth) {
    res.status(401).json({ success: false, message: 'Silakan login sebagai siswa terlebih dahulu.' });
    return;
  }

  const student = db.prepare(`
    SELECT 
      s.id, s.nis, sa.username, s.name, s.gender, s.class_name, s.photo_url, s.phone, s.address,
      sa.is_active, sa.password_hash,
      COUNT(f.id) as face_samples_count
    FROM student_accounts sa
    INNER JOIN students s ON sa.student_id = s.id
    LEFT JOIN face_data f ON s.id = f.student_id
    WHERE s.id = ?
    GROUP BY s.id
  `).get(auth.student_id) as {
    id: number;
    nis: string;
    username: string;
    name: string;
    gender: 'L' | 'P';
    class_name: string;
    photo_url?: string;
    phone?: string;
    address?: string;
    is_active: number;
    password_hash: string;
    face_samples_count: number;
  } | undefined;

  if (!student || student.is_active !== 1) {
    res.status(401).json({ success: false, message: 'Akun siswa tidak aktif atau belum dibuat.' });
    return;
  }

  const isDefaultPassword = bcrypt.compareSync(DEFAULT_STUDENT_PASSWORD, student.password_hash);
  const { is_active: _active, password_hash: _hash, ...safeStudentBase } = student;
  const safeStudent = {
    ...safeStudentBase,
    is_default_password: isDefaultPassword,
  };

  const faceRows = db.prepare('SELECT descriptor FROM face_data WHERE student_id = ?').all(safeStudent.id) as {
    descriptor: string;
  }[];
  const descriptors: number[][] = [];
  for (const row of faceRows) {
    try {
      descriptors.push(JSON.parse(row.descriptor));
    } catch {
      // Ignore malformed descriptor row
    }
  }

  const today = getWIBDateString();
  const attendances = db.prepare(`
    SELECT id, student_id, date, time, status, method, notes, created_at
    FROM attendances
    WHERE student_id = ?
    ORDER BY date DESC, time DESC
  `).all(safeStudent.id) as Array<{
    id: number;
    student_id: number;
    date: string;
    time: string;
    status: 'Hadir' | 'Terlambat' | 'Izin';
    method: 'face' | 'manual';
    notes?: string;
    created_at?: string;
  }>;

  const todayAttendance = attendances.find((a) => a.date === today) || null;
  const totalHadir = attendances.filter((a) => a.status === 'Hadir').length;
  const totalTerlambat = attendances.filter((a) => a.status === 'Terlambat').length;
  const totalIzin = attendances.filter((a) => a.status === 'Izin').length;
  const totalPresent = totalHadir + totalTerlambat;
  const onTimeRate = totalPresent > 0 ? Math.round((totalHadir / totalPresent) * 100) : 0;

  res.json({
    success: true,
    student: safeStudent,
    descriptors,
    todayDate: today,
    todayAttendance,
    summary: {
      total_hadir: totalHadir,
      total_terlambat: totalTerlambat,
      total_izin: totalIzin,
      total_records: attendances.length,
      on_time_rate: onTimeRate,
    },
    attendances,
  });
});

