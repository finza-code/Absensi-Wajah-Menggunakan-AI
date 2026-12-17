import express, { Request, Response, Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { db, isServerlessRuntime } from './db.js';
import { getWIBDateString, getWIBTimeString, getWIBDayInfo } from './timezone.js';
import {
  parseSettingsFromRows,
  parseWeeklyHolidays,
  parseHolidayEntries,
  parseBlockOnHoliday,
  checkDateHoliday,
} from './holidayUtils.js';
import {
  checkSupabaseStatus,
  isSupabaseActive,
  invalidateSupabaseStatusCache,
  getSupabaseSchemaSql,
} from './supabase.js';
import * as supabaseStore from './supabaseStore.js';

export const apiRouter = Router();

const RUNTIME_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');
const STUDENT_TOKEN_SECRET = process.env.STUDENT_TOKEN_SECRET || RUNTIME_FALLBACK_SECRET;
const STAFF_TOKEN_SECRET =
  process.env.STAFF_TOKEN_SECRET || process.env.STUDENT_TOKEN_SECRET || RUNTIME_FALLBACK_SECRET;
const DEFAULT_STUDENT_PASSWORD = '12345678';

function createStaffToken(user: supabaseStore.StaffUserInfo): string {
  const payload = Buffer.from(
    JSON.stringify({
      user_id: user.id,
      username: user.username,
      role: user.role,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000, // 7 days
    })
  ).toString('base64url');
  const signature = crypto
    .createHmac('sha256', STAFF_TOKEN_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${signature}`;
}

function verifyStaffToken(authHeader?: string): {
  user_id: number;
  username: string;
  role: 'admin' | 'walikelas';
} | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [payload, signature] = parts;
  const expectedSig = crypto
    .createHmac('sha256', STAFF_TOKEN_SECRET)
    .update(payload)
    .digest('base64url');

  const sigBuf = Buffer.from(signature);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      user_id: number;
      username: string;
      role: string;
      exp: number;
    };
    if (!decoded.user_id || !decoded.username || Date.now() > decoded.exp) {
      return null;
    }
    return {
      user_id: decoded.user_id,
      username: decoded.username,
      role: decoded.role === 'walikelas' ? 'walikelas' : 'admin',
    };
  } catch {
    return null;
  }
}

async function requireStaffAuth(
  req: Request,
  res: Response
): Promise<supabaseStore.StaffUserInfo | null> {
  const decoded = verifyStaffToken(req.headers.authorization);
  if (!decoded) {
    res.status(401).json({
      success: false,
      message: 'Sesi login staf tidak valid atau telah berakhir. Silakan login kembali.',
    });
    return null;
  }

  let staffUser: supabaseStore.StaffUserInfo | null = null;

  if (await isSupabaseActive()) {
    staffUser = await supabaseStore.supabaseGetStaffUserById(decoded.user_id);
  } else {
    const row = db
      .prepare(
        'SELECT id, username, name, role, assigned_class, is_active FROM users WHERE id = ?'
      )
      .get(decoded.user_id) as
      | {
          id: number;
          username: string;
          name: string;
          role: string;
          assigned_class?: string | null;
          is_active?: number;
        }
      | undefined;

    if (row) {
      staffUser = {
        id: row.id,
        username: row.username,
        name: row.name,
        role: row.role === 'walikelas' ? 'walikelas' : 'admin',
        assigned_class: row.assigned_class ? String(row.assigned_class).trim() : null,
        is_active: typeof row.is_active === 'number' ? row.is_active : 1,
      };
    }
  }

  if (!staffUser || staffUser.is_active !== 1) {
    res.status(401).json({
      success: false,
      message: 'Akun staf tidak aktif atau sudah dihapus. Silakan login kembali.',
    });
    return null;
  }

  if (staffUser.role === 'walikelas' && !staffUser.assigned_class) {
    res.status(403).json({
      success: false,
      message: 'Akun Wali Kelas belum memiliki kelas binaan.',
    });
    return null;
  }

  return staffUser;
}

async function requireAdminOnly(
  req: Request,
  res: Response
): Promise<supabaseStore.StaffUserInfo | null> {
  const staff = await requireStaffAuth(req, res);
  if (!staff) return null;
  if (staff.role !== 'admin') {
    res.status(403).json({
      success: false,
      message: 'Akses ditolak. Fitur ini hanya dapat diakses oleh Administrator Sekolah.',
    });
    return null;
  }
  return staff;
}

function getScopedClass(staff: supabaseStore.StaffUserInfo): string | null {
  return staff.role === 'walikelas' ? staff.assigned_class || '__UNASSIGNED__' : null;
}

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

// Middleware: Parse JSON safely across both Node Express and Vercel serverless
const jsonParser = express.json({ limit: '25mb' });
apiRouter.use((req, res, next) => {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    next();
    return;
  }
  jsonParser(req, res, next);
});

apiRouter.get('/health', (_req: Request, res: Response) => {
  res.json({ ok: true, serverless: isServerlessRuntime });
});

// On serverless platforms (Vercel), SQLite is unavailable so Supabase must be ready
apiRouter.use(async (req: Request, res: Response, next) => {
  if (!isServerlessRuntime) {
    next();
    return;
  }

  if (
    req.path === '/health' ||
    req.path === '/supabase/status' ||
    req.path === '/supabase/sync' ||
    req.path === '/supabase/schema'
  ) {
    next();
    return;
  }

  if (!(await isSupabaseActive())) {
    const status = await checkSupabaseStatus(true);
    res.status(503).json({
      success: false,
      message: status.errorMessage
        ? `Koneksi Supabase gagal (${status.supabaseUrl}): ${status.errorMessage}`
        : status.missingTables.length > 0
        ? `Database Supabase belum siap pada ${status.supabaseUrl} (tabel belum tersedia: ${status.missingTables.join(', ')}). Pastikan SUPABASE_URL di Vercel mengarah ke https://xahkdfqayqzzmtrabouw.supabase.co.`
        : 'Koneksi Supabase belum aktif. Periksa Environment Variables SUPABASE_URL dan SUPABASE_PUBLISHABLE_KEY di Vercel.',
      supabaseStatus: status,
    });
    return;
  }

  next();
});

async function sendStoreResult(
  res: Response,
  task: () => Promise<supabaseStore.StoreResult>
): Promise<void> {
  try {
    const result = await task();
    res.status(result.statusCode).json(result.body);
  } catch (err: unknown) {
    const msg =
      err instanceof Error ? err.message : 'Terjadi kesalahan saat mengakses database Supabase.';
    res.status(500).json({ success: false, message: msg });
  }
}

// ==========================================
// 0. SUPABASE CONNECTION & MIGRATION
// ==========================================
apiRouter.get('/supabase/status', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireAdminOnly(req, res);
  if (!staff) return;
  try {
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const status = await checkSupabaseStatus(forceRefresh);
    res.json({
      success: true,
      status,
      schemaSql: status.tablesReady ? '' : getSupabaseSchemaSql(),
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Gagal memeriksa koneksi Supabase.';
    res.status(500).json({ success: false, message: msg });
  }
});

apiRouter.post('/supabase/sync', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireAdminOnly(req, res);
  if (!staff) return;
  try {
    invalidateSupabaseStatusCache();
    const status = await checkSupabaseStatus(true);
    if (!status.tablesReady) {
      res.status(400).json({
        success: false,
        message:
          'Tabel di Supabase belum tersedia. Jalankan script supabase_schema.sql di SQL Editor Supabase terlebih dahulu.',
        status,
      });
      return;
    }

    const result = await supabaseStore.syncSqliteToSupabase(db);
    res.status(result.statusCode).json(result.body);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Gagal menyinkronkan database ke Supabase.';
    res.status(500).json({ success: false, message: msg });
  }
});

// ==========================================
// 1. AUTHENTICATION (ADMIN & WALI KELAS)
// ==========================================
apiRouter.post('/auth/login', async (req: Request, res: Response): Promise<void> => {
  const { username, identifier, name, password } = req.body;
  const cleanIdentifier = String(identifier || username || name || '').trim();
  if (await isSupabaseActive()) {
    await sendStoreResult(res, () =>
      supabaseStore.supabaseAuthLogin(
        cleanIdentifier,
        String(password || ''),
        createStaffToken
      )
    );
    return;
  }

  if (!cleanIdentifier || !password) {
    res.status(400).json({
      success: false,
      message: 'Username dan password wajib diisi.',
    });
    return;
  }

  const candidateUsers = db
    .prepare(
      'SELECT id, username, password_hash, name, role, assigned_class, is_active FROM users WHERE LOWER(TRIM(username)) = LOWER(?) OR LOWER(TRIM(name)) = LOWER(?)'
    )
    .all(cleanIdentifier, cleanIdentifier) as Array<{
    id: number;
    username: string;
    password_hash: string;
    name: string;
    role: string;
    assigned_class: string | null;
    is_active: number;
  }>;

  const matchedUsers = candidateUsers.filter((u) => bcrypt.compareSync(password, u.password_hash));

  if (matchedUsers.length > 1) {
    res.status(409).json({
      success: false,
      message:
        'Ditemukan lebih dari satu akun dengan nama lengkap tersebut. Gunakan Username untuk login.',
    });
    return;
  }

  const user = matchedUsers[0];
  if (!user) {
    res.status(401).json({
      success: false,
      message: 'Username atau password salah.',
    });
    return;
  }

  if (user.is_active === 0) {
    res.status(403).json({
      success: false,
      message: 'Akun Anda sedang dinonaktifkan oleh Administrator Sekolah.',
    });
    return;
  }

  const normalizedRole: 'admin' | 'walikelas' =
    user.role === 'walikelas' ? 'walikelas' : 'admin';
  const assignedClass = user.assigned_class ? String(user.assigned_class).trim() : null;

  if (normalizedRole === 'walikelas' && !assignedClass) {
    res.status(403).json({
      success: false,
      message: 'Akun Wali Kelas belum memiliki kelas binaan. Hubungi Administrator.',
    });
    return;
  }

  const safeUser: supabaseStore.StaffUserInfo = {
    id: user.id,
    username: user.username,
    name: user.name,
    role: normalizedRole,
    assigned_class: assignedClass,
    is_active: user.is_active ?? 1,
  };
  const token = createStaffToken(safeUser);

  res.json({
    success: true,
    message:
      normalizedRole === 'walikelas'
        ? `Login berhasil! Selamat datang, Wali Kelas ${assignedClass}.`
        : 'Login berhasil! Selamat datang Admin.',
    token,
    user: safeUser,
  });
});

apiRouter.post('/auth/logout', (_req: Request, res: Response) => {
  res.json({ success: true, message: 'Logout berhasil.' });
});

apiRouter.get('/auth/me', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireStaffAuth(req, res);
  if (!staff) return;
  res.json({ success: true, user: staff });
});

apiRouter.put('/auth/password', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireStaffAuth(req, res);
  if (!staff) return;

  const currentPassword = String(req.body?.current_password || '');
  const newPassword = String(req.body?.new_password || '').trim();

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () =>
      supabaseStore.supabaseChangeAdminPassword(staff.id, currentPassword, newPassword)
    );
    return;
  }

  if (!currentPassword || !newPassword) {
    res.status(400).json({
      success: false,
      message: 'Password saat ini dan password baru wajib diisi.',
    });
    return;
  }

  if (newPassword.length < 4) {
    res.status(400).json({
      success: false,
      message: 'Password baru minimal 4 karakter.',
    });
    return;
  }

  const user = db
    .prepare('SELECT id, username, password_hash FROM users WHERE id = ?')
    .get(staff.id) as { id: number; username: string; password_hash: string } | undefined;

  if (!user) {
    res.status(404).json({ success: false, message: 'Akun pengguna tidak ditemukan.' });
    return;
  }

  if (!bcrypt.compareSync(currentPassword, user.password_hash)) {
    res.status(401).json({ success: false, message: 'Password saat ini tidak sesuai.' });
    return;
  }

  const newHash = bcrypt.hashSync(newPassword, 10);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, user.id);

  res.json({
    success: true,
    message: 'Password akun berhasil diperbarui.',
  });
});

apiRouter.post('/auth/unified-login', async (req: Request, res: Response): Promise<void> => {
  const identifier = String(
    req.body?.identifier || req.body?.username || req.body?.nis || req.body?.name || ''
  ).trim();
  const password = String(req.body?.password || '');

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () =>
      supabaseStore.supabaseUnifiedLogin(
        identifier,
        password,
        createStudentToken,
        createStaffToken
      )
    );
    return;
  }

  if (!identifier || !password) {
    res.status(400).json({
      success: false,
      message: 'Username dan Password wajib diisi.',
    });
    return;
  }

  // 1. Check Staff users table (Admin & Wali Kelas, by username or full name)
  const staffCandidates = db
    .prepare(
      'SELECT id, username, password_hash, name, role, assigned_class, is_active FROM users WHERE LOWER(TRIM(username)) = LOWER(?) OR LOWER(TRIM(name)) = LOWER(?)'
    )
    .all(identifier, identifier) as Array<{
    id: number;
    username: string;
    password_hash: string;
    name: string;
    role: string;
    assigned_class: string | null;
    is_active: number;
  }>;

  const matchedStaff = staffCandidates.filter((u) => bcrypt.compareSync(password, u.password_hash));

  if (matchedStaff.length > 1) {
    res.status(409).json({
      success: false,
      message:
        'Ditemukan lebih dari satu akun dengan nama lengkap tersebut. Gunakan Username untuk login.',
    });
    return;
  }

  const adminUser = matchedStaff[0];
  if (adminUser) {
    if (adminUser.is_active === 0) {
      res.status(403).json({
        success: false,
        message: 'Akun Anda sedang dinonaktifkan oleh Administrator Sekolah.',
      });
      return;
    }

    const normalizedRole: 'admin' | 'walikelas' =
      adminUser.role === 'walikelas' ? 'walikelas' : 'admin';
    const assignedClass = adminUser.assigned_class
      ? String(adminUser.assigned_class).trim()
      : null;

    if (normalizedRole === 'walikelas' && !assignedClass) {
      res.status(403).json({
        success: false,
        message: 'Akun Wali Kelas belum memiliki kelas binaan. Hubungi Administrator.',
      });
      return;
    }

    const safeUser: supabaseStore.StaffUserInfo = {
      id: adminUser.id,
      username: adminUser.username,
      name: adminUser.name,
      role: normalizedRole,
      assigned_class: assignedClass,
      is_active: adminUser.is_active ?? 1,
    };
    const token = createStaffToken(safeUser);

    res.json({
      success: true,
      accountType: 'admin',
      message:
        normalizedRole === 'walikelas'
          ? `Login berhasil! Selamat datang, Wali Kelas ${assignedClass}.`
          : 'Login berhasil! Selamat datang Admin.',
      token,
      user: safeUser,
    });
    return;
  }

  // 2. Check Student account by username, NIS, or full name
  const studentCandidates = db
    .prepare(`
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
      WHERE LOWER(TRIM(sa.username)) = LOWER(?)
         OR LOWER(TRIM(s.nis)) = LOWER(?)
         OR LOWER(TRIM(s.name)) = LOWER(?)
      GROUP BY s.id, sa.id
    `)
    .all(identifier, identifier, identifier) as Array<{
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
  }>;

  const matchedStudents = studentCandidates.filter((row) =>
    bcrypt.compareSync(password, row.password_hash)
  );

  if (matchedStudents.length > 1) {
    res.status(409).json({
      success: false,
      message:
        'Ditemukan lebih dari satu siswa dengan nama lengkap tersebut. Gunakan Username atau NIS untuk login.',
    });
    return;
  }

  const accountRow = matchedStudents[0];
  if (accountRow) {
    if (accountRow.is_active !== 1) {
      res.status(403).json({
        success: false,
        message: 'Akun siswa Anda sedang dinonaktifkan oleh Admin Sekolah.',
      });
      return;
    }

    const token = createStudentToken(accountRow.id, accountRow.nis);
    const isDefaultPassword = bcrypt.compareSync(
      DEFAULT_STUDENT_PASSWORD,
      accountRow.password_hash
    );
    const {
      password_hash: _omitted,
      account_id: _accId,
      is_active: _active,
      ...safeStudent
    } = accountRow;

    res.json({
      success: true,
      accountType: 'siswa',
      message: `Login berhasil! Selamat datang, ${accountRow.name}.`,
      token,
      student: {
        ...safeStudent,
        is_default_password: isDefaultPassword,
      },
    });
    return;
  }

  if (staffCandidates.length === 0 && studentCandidates.length === 0) {
    const studentExistsWithoutAccount = db
      .prepare('SELECT id FROM students WHERE LOWER(TRIM(nis)) = LOWER(?) OR LOWER(TRIM(name)) = LOWER(?)')
      .get(identifier, identifier);
    if (studentExistsWithoutAccount) {
      res.status(401).json({
        success: false,
        message: 'Akun login siswa Anda belum dibuat oleh Admin Sekolah.',
      });
      return;
    }
  }

  res.status(401).json({
    success: false,
    message: 'Username atau Password tidak sesuai.',
  });
});

// ==========================================
// 1B. ADMIN ONLY: WALI KELAS ACCOUNTS CRUD
// ==========================================
apiRouter.get('/wali-kelas', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireAdminOnly(req, res);
  if (!staff) return;

  const q = String(req.query.q || '').trim();
  const status = String(req.query.status || '').trim();

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () => supabaseStore.supabaseListWaliKelas({ q, status }));
    return;
  }

  const waliRows = db
    .prepare(
      `SELECT id, username, name, role, assigned_class, is_active, created_at
       FROM users
       WHERE role = 'walikelas'
       ORDER BY assigned_class ASC, name ASC`
    )
    .all() as Array<{
    id: number;
    username: string;
    name: string;
    role: string;
    assigned_class: string | null;
    is_active: number;
    created_at?: string;
  }>;

  const studentCounts = db
    .prepare(
      `SELECT class_name, COUNT(*) as count
       FROM students
       WHERE class_name != ''
       GROUP BY class_name`
    )
    .all() as Array<{ class_name: string; count: number }>;

  const countMap = new Map<string, number>();
  for (const row of studentCounts) {
    countMap.set(row.class_name, row.count);
  }
  const availableClasses = studentCounts
    .map((r) => r.class_name)
    .sort((a, b) => a.localeCompare(b));

  const allAccounts = waliRows.map((row) => ({
    id: row.id,
    username: row.username,
    name: row.name,
    role: 'walikelas' as const,
    assigned_class: String(row.assigned_class || ''),
    is_active: row.is_active ?? 1,
    created_at: row.created_at,
    student_count: countMap.get(String(row.assigned_class || '')) || 0,
  }));

  const summary = {
    total: allAccounts.length,
    active: allAccounts.filter((a) => a.is_active === 1).length,
    inactive: allAccounts.filter((a) => a.is_active === 0).length,
    covered_classes: new Set(
      allAccounts.filter((a) => a.is_active === 1 && a.assigned_class).map((a) => a.assigned_class)
    ).size,
  };

  const qNeedle = q.toLowerCase();
  const accounts = allAccounts.filter((acc) => {
    if (status === 'Aktif' && acc.is_active !== 1) return false;
    if (status === 'Nonaktif' && acc.is_active !== 0) return false;
    if (qNeedle) {
      const mName = acc.name.toLowerCase().includes(qNeedle);
      const mUser = acc.username.toLowerCase().includes(qNeedle);
      const mClass = acc.assigned_class.toLowerCase().includes(qNeedle);
      if (!mName && !mUser && !mClass) return false;
    }
    return true;
  });

  const classOptions = availableClasses.map((name) => ({
    name,
    student_count: countMap.get(name) || 0,
  }));

  res.json({
    success: true,
    accounts,
    summary,
    classes: availableClasses,
    class_options: classOptions,
  });
});

apiRouter.post('/wali-kelas', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireAdminOnly(req, res);
  if (!staff) return;

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () => supabaseStore.supabaseCreateWaliKelas(req.body || {}));
    return;
  }

  const cleanName = String(req.body?.name || '').trim();
  const cleanUsername = String(req.body?.username || '').trim();
  const cleanClass = String(req.body?.assigned_class || '').trim();
  const rawPassword = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
  const isActive = req.body?.is_active === false || req.body?.is_active === 0 ? 0 : 1;

  if (!cleanName || !cleanUsername || !cleanClass || !rawPassword) {
    res.status(400).json({
      success: false,
      message: 'Nama Lengkap, Username Login, Kelas Binaan, dan Password wajib diisi.',
    });
    return;
  }

  if (rawPassword.length < 4) {
    res.status(400).json({
      success: false,
      message: 'Password akun Wali Kelas minimal 4 karakter.',
    });
    return;
  }

  const dupStaff = db
    .prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?)')
    .get(cleanUsername);
  const dupStudent = db
    .prepare('SELECT id FROM student_accounts WHERE LOWER(username) = LOWER(?)')
    .get(cleanUsername);

  if (dupStaff || dupStudent) {
    res.status(400).json({
      success: false,
      message: `Username "${cleanUsername}" sudah digunakan oleh akun lain.`,
    });
    return;
  }

  const existingClasses = (
    db
      .prepare("SELECT DISTINCT TRIM(class_name) as class_name FROM students WHERE TRIM(class_name) != ''")
      .all() as Array<{ class_name: string }>
  ).map((r) => r.class_name);

  if (existingClasses.length === 0) {
    res.status(400).json({
      success: false,
      message: 'Belum ada data kelas siswa. Tambahkan siswa terlebih dahulu di menu Data Siswa.',
    });
    return;
  }

  const matchedClass = existingClasses.find(
    (c) => c.trim().toLowerCase() === cleanClass.toLowerCase()
  );
  if (!matchedClass) {
    res.status(400).json({
      success: false,
      message: `Kelas "${cleanClass}" belum ada di data siswa saat ini.`,
    });
    return;
  }

  const passwordHash = bcrypt.hashSync(rawPassword, 10);
  const info = db
    .prepare(
      `INSERT INTO users (username, password_hash, name, role, assigned_class, is_active)
       VALUES (?, ?, ?, 'walikelas', ?, ?)`
    )
    .run(cleanUsername, passwordHash, cleanName, matchedClass, isActive);

  const created = db
    .prepare(
      'SELECT id, username, name, role, assigned_class, is_active, created_at FROM users WHERE id = ?'
    )
    .get(info.lastInsertRowid);

  res.status(201).json({
    success: true,
    message: `Akun Wali Kelas untuk ${cleanName} (Kelas ${matchedClass}) berhasil dibuat.`,
    account: created,
  });
});

apiRouter.put('/wali-kelas/:id', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireAdminOnly(req, res);
  if (!staff) return;

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () =>
      supabaseStore.supabaseUpdateWaliKelas(String(req.params.id), req.body || {})
    );
    return;
  }

  const id = Number(req.params.id);
  const existing = db
    .prepare(
      "SELECT id, username, name, role, assigned_class, is_active FROM users WHERE id = ? AND role = 'walikelas'"
    )
    .get(id) as
    | {
        id: number;
        username: string;
        name: string;
        role: string;
        assigned_class: string | null;
        is_active: number;
      }
    | undefined;

  if (!existing) {
    res.status(404).json({ success: false, message: 'Akun Wali Kelas tidak ditemukan.' });
    return;
  }

  const nextName =
    typeof req.body?.name === 'string' && req.body.name.trim()
      ? req.body.name.trim()
      : existing.name;
  const nextUsername =
    typeof req.body?.username === 'string' && req.body.username.trim()
      ? req.body.username.trim()
      : existing.username;
  const requestedClass =
    typeof req.body?.assigned_class === 'string' && req.body.assigned_class.trim()
      ? req.body.assigned_class.trim()
      : '';
  let nextClass = requestedClass || String(existing.assigned_class || '');

  if (!nextName || !nextUsername || !nextClass) {
    res.status(400).json({
      success: false,
      message: 'Nama, Username, dan Kelas Binaan tidak boleh kosong.',
    });
    return;
  }

  if (
    requestedClass &&
    requestedClass.toLowerCase() !== String(existing.assigned_class || '').trim().toLowerCase()
  ) {
    const existingClasses = (
      db
        .prepare("SELECT DISTINCT TRIM(class_name) as class_name FROM students WHERE TRIM(class_name) != ''")
        .all() as Array<{ class_name: string }>
    ).map((r) => r.class_name);

    const matchedClass = existingClasses.find(
      (c) => c.trim().toLowerCase() === requestedClass.toLowerCase()
    );
    if (!matchedClass) {
      res.status(400).json({
        success: false,
        message: `Kelas "${requestedClass}" belum ada di data siswa saat ini.`,
      });
      return;
    }
    nextClass = matchedClass;
  }

  if (nextUsername.toLowerCase() !== existing.username.toLowerCase()) {
    const dupStaff = db
      .prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?) AND id != ?')
      .get(nextUsername, id);
    const dupStudent = db
      .prepare('SELECT id FROM student_accounts WHERE LOWER(username) = LOWER(?)')
      .get(nextUsername);
    if (dupStaff || dupStudent) {
      res.status(400).json({
        success: false,
        message: `Username "${nextUsername}" sudah digunakan oleh akun lain.`,
      });
      return;
    }
  }

  const nextActive =
    typeof req.body?.is_active === 'boolean'
      ? req.body.is_active
        ? 1
        : 0
      : typeof req.body?.is_active === 'number'
      ? req.body.is_active
        ? 1
        : 0
      : existing.is_active;

  if (typeof req.body?.password === 'string' && req.body.password.trim().length > 0) {
    const cleanPass = req.body.password.trim();
    if (cleanPass.length < 4) {
      res.status(400).json({ success: false, message: 'Password baru minimal 4 karakter.' });
      return;
    }
    const newHash = bcrypt.hashSync(cleanPass, 10);
    db.prepare(
      `UPDATE users
       SET name = ?, username = ?, assigned_class = ?, is_active = ?, password_hash = ?
       WHERE id = ? AND role = 'walikelas'`
    ).run(nextName, nextUsername, nextClass, nextActive, newHash, id);
  } else {
    db.prepare(
      `UPDATE users
       SET name = ?, username = ?, assigned_class = ?, is_active = ?
       WHERE id = ? AND role = 'walikelas'`
    ).run(nextName, nextUsername, nextClass, nextActive, id);
  }

  res.json({
    success: true,
    message: `Akun Wali Kelas ${nextName} berhasil diperbarui.`,
  });
});

apiRouter.delete('/wali-kelas/:id', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireAdminOnly(req, res);
  if (!staff) return;

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () =>
      supabaseStore.supabaseDeleteWaliKelas(String(req.params.id))
    );
    return;
  }

  const id = Number(req.params.id);
  const target = db
    .prepare("SELECT id, name FROM users WHERE id = ? AND role = 'walikelas'")
    .get(id) as { id: number; name: string } | undefined;

  if (!target) {
    res.status(404).json({ success: false, message: 'Akun Wali Kelas tidak ditemukan.' });
    return;
  }

  db.prepare("DELETE FROM users WHERE id = ? AND role = 'walikelas'").run(id);
  res.json({
    success: true,
    message: `Akun Wali Kelas "${target.name}" berhasil dihapus.`,
  });
});

// ==========================================
// 2. SETTINGS
// ==========================================
apiRouter.get('/settings', async (_req: Request, res: Response): Promise<void> => {
  if (await isSupabaseActive()) {
    await sendStoreResult(res, () => supabaseStore.supabaseGetSettings());
    return;
  }
  const rows = db.prepare('SELECT key_name, value FROM settings').all() as { key_name: string; value: string }[];
  const settings = parseSettingsFromRows(rows);
  res.json({ success: true, settings });
});

apiRouter.put('/settings', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireAdminOnly(req, res);
  if (!staff) return;

  const {
    late_cutoff_time,
    school_name,
    academic_year,
    weekly_holidays,
    holidays,
    block_attendance_on_holiday,
  } = req.body;
  if (await isSupabaseActive()) {
    await sendStoreResult(res, () =>
      supabaseStore.supabaseUpdateSettings({
        late_cutoff_time,
        school_name,
        academic_year,
        weekly_holidays,
        holidays,
        block_attendance_on_holiday,
      })
    );
    return;
  }
  const updateStmt = db.prepare(`
    INSERT INTO settings (key_name, value) VALUES (?, ?)
    ON CONFLICT(key_name) DO UPDATE SET value = excluded.value
  `);

  if (late_cutoff_time) updateStmt.run('late_cutoff_time', late_cutoff_time);
  if (school_name) updateStmt.run('school_name', school_name);
  if (academic_year) updateStmt.run('academic_year', academic_year);
  if (weekly_holidays !== undefined) {
    updateStmt.run('weekly_holidays', JSON.stringify(parseWeeklyHolidays(weekly_holidays)));
  }
  if (holidays !== undefined) {
    updateStmt.run('holidays', JSON.stringify(parseHolidayEntries(holidays)));
  }
  if (block_attendance_on_holiday !== undefined) {
    updateStmt.run(
      'block_attendance_on_holiday',
      parseBlockOnHoliday(block_attendance_on_holiday) ? 'true' : 'false'
    );
  }

  const rows = db.prepare('SELECT key_name, value FROM settings').all() as { key_name: string; value: string }[];
  const settings = parseSettingsFromRows(rows);
  res.json({ success: true, message: 'Pengaturan berhasil diperbarui.', settings });
});

// ==========================================
// 3. DATA SISWA (STUDENTS CRUD & DESCRIPTORS)
// ==========================================
apiRouter.get('/students', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireStaffAuth(req, res);
  if (!staff) return;
  const scopedClass = getScopedClass(staff);

  const { q, class_name } = req.query;
  if (await isSupabaseActive()) {
    await sendStoreResult(res, () =>
      supabaseStore.supabaseListStudents({
        q: q ? String(q) : undefined,
        class_name: class_name ? String(class_name) : undefined,
        scopedClass,
      })
    );
    return;
  }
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

  if (scopedClass) {
    conditions.push('s.class_name = ?');
    params.push(scopedClass);
  } else if (class_name && class_name !== 'Semua Kelas') {
    conditions.push('s.class_name = ?');
    params.push(class_name);
  }

  if (conditions.length > 0) {
    sql += ' WHERE ' + conditions.join(' AND ');
  }

  sql += ' GROUP BY s.id ORDER BY s.name ASC';

  const students = db.prepare(sql).all(...params);
  const classRows = scopedClass
    ? [{ class_name: scopedClass }]
    : (db
        .prepare("SELECT DISTINCT class_name FROM students WHERE class_name != '' ORDER BY class_name ASC")
        .all() as { class_name: string }[]);

  res.json({
    success: true,
    students,
    classes: classRows.map((c) => c.class_name),
  });
});

// Returns student list with their face descriptors for browser face recognition matcher
apiRouter.get('/students/descriptors', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireStaffAuth(req, res);
  if (!staff) return;
  const scopedClass = getScopedClass(staff);

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () => supabaseStore.supabaseGetStudentDescriptors(scopedClass));
    return;
  }

  const students = (scopedClass
    ? db
        .prepare(
          `SELECT s.id, s.nis, s.name, s.gender, s.class_name, s.photo_url
           FROM students s
           WHERE s.class_name = ?`
        )
        .all(scopedClass)
    : db
        .prepare(
          `SELECT s.id, s.nis, s.name, s.gender, s.class_name, s.photo_url
           FROM students s`
        )
        .all()) as { id: number; nis: string; name: string; gender: string; class_name: string; photo_url: string }[];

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

apiRouter.get('/students/:id', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireStaffAuth(req, res);
  if (!staff) return;
  const scopedClass = getScopedClass(staff);

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () =>
      supabaseStore.supabaseGetStudentById(String(req.params.id), scopedClass)
    );
    return;
  }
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
  `).get(req.params.id) as { class_name: string } | undefined;

  if (!student) {
    res.status(404).json({ success: false, message: 'Data siswa tidak ditemukan.' });
    return;
  }

  if (scopedClass && student.class_name !== scopedClass) {
    res.status(403).json({
      success: false,
      message: `Akses ditolak. Siswa berada di kelas ${student.class_name}, bukan kelas binaan Anda (${scopedClass}).`,
    });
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

apiRouter.post('/students', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireStaffAuth(req, res);
  if (!staff) return;
  const scopedClass = getScopedClass(staff);

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () =>
      supabaseStore.supabaseCreateStudent(req.body || {}, scopedClass)
    );
    return;
  }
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

  const effectiveClass = scopedClass
    ? String(class_name || scopedClass).trim()
    : String(class_name || '').trim();

  if (!nis || !name || !gender || !effectiveClass) {
    res.status(400).json({ success: false, message: 'NIS, Nama, Jenis Kelamin, dan Kelas wajib diisi.' });
    return;
  }

  if (scopedClass && effectiveClass !== scopedClass) {
    res.status(403).json({
      success: false,
      message: `Wali Kelas hanya dapat menambahkan siswa untuk kelas binaan (${scopedClass}).`,
    });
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
  const cleanAccountUser = String(account_username || name || '').trim();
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
    const duplicateStaff = db
      .prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?)')
      .get(cleanAccountUser);
    if (duplicateUser || duplicateStaff) {
      res.status(400).json({
        success: false,
        message: `Username "${cleanAccountUser}" sudah digunakan oleh akun lain.`,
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
      effectiveClass,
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

apiRouter.put('/students/:id', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireStaffAuth(req, res);
  if (!staff) return;
  const scopedClass = getScopedClass(staff);

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () =>
      supabaseStore.supabaseUpdateStudent(String(req.params.id), req.body || {}, scopedClass)
    );
    return;
  }
  const { nis, name, gender, class_name, photo_url, phone, address } = req.body;
  const id = req.params.id;
  const effectiveClass = scopedClass
    ? String(class_name || scopedClass).trim()
    : String(class_name || '').trim();

  if (!nis || !name || !gender || !effectiveClass) {
    res.status(400).json({ success: false, message: 'NIS, Nama, Jenis Kelamin, dan Kelas wajib diisi.' });
    return;
  }

  if (scopedClass) {
    const target = db.prepare('SELECT id, class_name FROM students WHERE id = ?').get(id) as
      | { id: number; class_name: string }
      | undefined;
    if (!target) {
      res.status(404).json({ success: false, message: 'Data siswa tidak ditemukan.' });
      return;
    }
    if (target.class_name !== scopedClass) {
      res.status(403).json({
        success: false,
        message: `Akses ditolak. Siswa berada di kelas ${target.class_name}, bukan kelas binaan Anda (${scopedClass}).`,
      });
      return;
    }
    if (effectiveClass !== scopedClass) {
      res.status(403).json({
        success: false,
        message: `Wali Kelas tidak diperbolehkan memindahkan siswa ke kelas lain (${effectiveClass}).`,
      });
      return;
    }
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
    effectiveClass,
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

apiRouter.delete('/students', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireStaffAuth(req, res);
  if (!staff) return;
  const scopedClass = getScopedClass(staff);

  const { mode = 'selected', ids, q, class_name, confirmation } = req.body || {};

  const cleanConfirm = String(confirmation ?? '').trim().toLowerCase();
  if (cleanConfirm !== 'hapus data') {
    res.status(400).json({
      success: false,
      message: 'Validasi gagal. Ketik "hapus data" untuk menghapus data siswa.',
    });
    return;
  }

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () =>
      supabaseStore.supabaseDeleteStudentsBulk({ mode, ids, q, class_name, scopedClass })
    );
    return;
  }

  if (mode === 'all') {
    if (scopedClass) {
      res.status(403).json({
        success: false,
        message: 'Wali Kelas tidak diperbolehkan menghapus seluruh data siswa sekolah.',
      });
      return;
    }
    const result = db.prepare('DELETE FROM students').run();
    res.json({
      success: true,
      deleted_count: result.changes,
      message: `Seluruh data siswa (${result.changes} siswa) berhasil dihapus.`,
    });
    return;
  }

  if (mode === 'selected') {
    const cleanIds = Array.isArray(ids)
      ? Array.from(
          new Set(ids.map((v) => Number(v)).filter((n) => Number.isFinite(n) && n > 0))
        )
      : [];
    if (cleanIds.length === 0) {
      res.status(400).json({
        success: false,
        message: 'Pilih minimal 1 data siswa yang ingin dihapus.',
      });
      return;
    }
    const placeholders = cleanIds.map(() => '?').join(',');
    if (scopedClass) {
      const selectedRows = db
        .prepare(`SELECT id, class_name FROM students WHERE id IN (${placeholders})`)
        .all(...cleanIds) as Array<{ id: number; class_name: string }>;
      if (selectedRows.some((r) => r.class_name !== scopedClass)) {
        res.status(403).json({
          success: false,
          message: `Terdapat siswa dari kelas lain. Wali Kelas hanya dapat menghapus siswa kelas ${scopedClass}.`,
        });
        return;
      }
    }
    const result = db
      .prepare(`DELETE FROM students WHERE id IN (${placeholders})`)
      .run(...cleanIds);

    res.json({
      success: true,
      deleted_count: result.changes,
      message: `${result.changes} data siswa pilihan beserta relasi terkait berhasil dihapus.`,
    });
    return;
  }

  let selectSql = `
    SELECT s.id
    FROM students s
    LEFT JOIN student_accounts sa ON s.id = sa.student_id
  `;
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (q) {
    conditions.push('(s.name LIKE ? OR s.nis LIKE ? OR sa.username LIKE ?)');
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (scopedClass) {
    conditions.push('s.class_name = ?');
    params.push(scopedClass);
  } else if (class_name && class_name !== 'Semua Kelas') {
    conditions.push('s.class_name = ?');
    params.push(class_name);
  }
  if (conditions.length > 0) {
    selectSql += ' WHERE ' + conditions.join(' AND ');
  }

  const result = db.prepare(`DELETE FROM students WHERE id IN (${selectSql})`).run(...params);
  res.json({
    success: true,
    deleted_count: result.changes,
    message: `${result.changes} data siswa beserta relasi terkait berhasil dihapus.`,
  });
});

apiRouter.delete('/students/:id', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireStaffAuth(req, res);
  if (!staff) return;
  const scopedClass = getScopedClass(staff);

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () =>
      supabaseStore.supabaseDeleteStudent(String(req.params.id), scopedClass)
    );
    return;
  }
  const id = req.params.id;
  if (scopedClass) {
    const target = db.prepare('SELECT id, class_name FROM students WHERE id = ?').get(id) as
      | { id: number; class_name: string }
      | undefined;
    if (!target) {
      res.status(404).json({ success: false, message: 'Data siswa tidak ditemukan.' });
      return;
    }
    if (target.class_name !== scopedClass) {
      res.status(403).json({
        success: false,
        message: `Akses ditolak. Siswa berada di kelas ${target.class_name}, bukan kelas binaan Anda (${scopedClass}).`,
      });
      return;
    }
  }

  const deleteStudent = db.prepare('DELETE FROM students WHERE id = ?');
  const result = deleteStudent.run(id);

  if (result.changes === 0) {
    res.status(404).json({ success: false, message: 'Data siswa tidak ditemukan.' });
    return;
  }

  res.json({ success: true, message: 'Data siswa dan seluruh relasi riwayat berhasil dihapus.' });
});

// Bulk import students without face data (.xlsx / .csv parsed rows)
apiRouter.post('/students/import', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireStaffAuth(req, res);
  if (!staff) return;
  const scopedClass = getScopedClass(staff);

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () =>
      supabaseStore.supabaseImportStudents(req.body || {}, scopedClass)
    );
    return;
  }
  const { rows, create_accounts = false } = req.body || {};

  if (!Array.isArray(rows) || rows.length === 0) {
    res.status(400).json({
      success: false,
      message: 'Data siswa yang diimpor kosong atau tidak valid.',
    });
    return;
  }

  const normalizeGender = (val: unknown): 'L' | 'P' | null => {
    const raw = String(val ?? '').trim().toLowerCase();
    if (['l', 'laki-laki', 'laki', 'lk', 'male', 'm', 'pria'].includes(raw)) return 'L';
    if (['p', 'perempuan', 'pr', 'wanita', 'female', 'f'].includes(raw)) return 'P';
    return null;
  };

  const existingNisSet = new Set(
    (db.prepare('SELECT nis FROM students').all() as { nis: string }[]).map((r) =>
      r.nis.trim().toLowerCase()
    )
  );
  const existingUsernameSet = new Set([
    ...(db.prepare('SELECT username FROM student_accounts').all() as { username: string }[]).map(
      (r) => r.username.trim().toLowerCase()
    ),
    ...(db.prepare('SELECT username FROM users').all() as { username: string }[]).map((r) =>
      r.username.trim().toLowerCase()
    ),
  ]);

  const seenImportNis = new Set<string>();
  const validEntries: Array<{
    nis: string;
    name: string;
    gender: 'L' | 'P';
    class_name: string;
    phone: string | null;
    address: string | null;
  }> = [];
  const skippedItems: Array<{ nis: string; name: string; reason: string }> = [];
  const errors: Array<{ row: number; reason: string }> = [];

  rows.forEach((rawRow: Record<string, unknown>, index: number) => {
    const rowNumber = index + 1;
    const nis = String(rawRow?.nis ?? '').trim();
    const name = String(rawRow?.name ?? '').trim();
    const rawClassName = String(rawRow?.class_name ?? '').trim();
    const className = scopedClass && !rawClassName ? scopedClass : rawClassName;
    const gender = normalizeGender(rawRow?.gender);
    const phone = String(rawRow?.phone ?? '').trim() || null;
    const address = String(rawRow?.address ?? '').trim() || null;

    if (!nis || !name || !className || !gender) {
      const missing: string[] = [];
      if (!nis) missing.push('NIS');
      if (!name) missing.push('Nama');
      if (!gender) missing.push('Jenis Kelamin (L/P)');
      if (!className) missing.push('Kelas');
      errors.push({
        row: rowNumber,
        reason: `Kolom wajib tidak valid: ${missing.join(', ')}`,
      });
      return;
    }

    if (scopedClass && className !== scopedClass) {
      errors.push({
        row: rowNumber,
        reason: `Kelas "${className}" ditolak. Wali Kelas hanya boleh mengimpor siswa kelas "${scopedClass}".`,
      });
      return;
    }

    const nisKey = nis.toLowerCase();
    if (existingNisSet.has(nisKey)) {
      skippedItems.push({ nis, name, reason: 'NIS sudah terdaftar di database' });
      return;
    }
    if (seenImportNis.has(nisKey)) {
      skippedItems.push({ nis, name, reason: 'NIS duplikat di dalam file impor' });
      return;
    }

    seenImportNis.add(nisKey);
    validEntries.push({
      nis,
      name,
      gender,
      class_name: className,
      phone,
      address,
    });
  });

  if (validEntries.length === 0) {
    res.status(400).json({
      success: false,
      message:
        skippedItems.length > 0
          ? 'Semua data siswa pada file sudah terdaftar atau duplikat.'
          : errors.length > 0
          ? errors[0].reason
          : 'Tidak ada baris data siswa yang valid untuk diimpor.',
      imported_count: 0,
      skipped_count: skippedItems.length,
      accounts_created_count: 0,
      skipped_items: skippedItems,
      errors,
    });
    return;
  }

  const shouldCreateAccounts = Boolean(create_accounts);
  const defaultPasswordHash = shouldCreateAccounts
    ? bcrypt.hashSync(DEFAULT_STUDENT_PASSWORD, 10)
    : '';

  const runImportTx = db.transaction(() => {
    const insertStudent = db.prepare(`
      INSERT INTO students (nis, name, gender, class_name, photo_url, phone, address)
      VALUES (?, ?, ?, ?, NULL, ?, ?)
    `);
    const insertAccount = db.prepare(`
      INSERT INTO student_accounts (student_id, username, password_hash, is_active)
      VALUES (?, ?, ?, 1)
    `);

    let importedCount = 0;
    let accountsCreatedCount = 0;

    for (const entry of validEntries) {
      const result = insertStudent.run(
        entry.nis,
        entry.name,
        entry.gender,
        entry.class_name,
        entry.phone,
        entry.address
      );
      importedCount += 1;

      if (shouldCreateAccounts) {
        const cleanAccountUsername = entry.name.trim();
        const usernameKey = cleanAccountUsername.toLowerCase();
        if (cleanAccountUsername && !existingUsernameSet.has(usernameKey)) {
          insertAccount.run(result.lastInsertRowid, cleanAccountUsername, defaultPasswordHash);
          existingUsernameSet.add(usernameKey);
          accountsCreatedCount += 1;
        }
      }
    }

    return { importedCount, accountsCreatedCount };
  });

  const { importedCount, accountsCreatedCount } = runImportTx();

  res.status(201).json({
    success: true,
    message:
      `${importedCount} data siswa berhasil diimpor` +
      (shouldCreateAccounts ? ` (${accountsCreatedCount} akun login dibuat)` : '') +
      (skippedItems.length > 0 ? `, ${skippedItems.length} duplikat dilewati.` : '.'),
    imported_count: importedCount,
    skipped_count: skippedItems.length,
    accounts_created_count: accountsCreatedCount,
    skipped_items: skippedItems,
    errors,
  });
});

// Save multiple face samples for a student
apiRouter.post('/students/:id/face-samples', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireStaffAuth(req, res);
  if (!staff) return;
  const scopedClass = getScopedClass(staff);

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () =>
      supabaseStore.supabaseSaveFaceSamples(String(req.params.id), req.body || {}, scopedClass)
    );
    return;
  }
  const studentId = req.params.id;
  const { descriptors } = req.body;

  if (scopedClass) {
    const target = db.prepare('SELECT id, class_name FROM students WHERE id = ?').get(studentId) as
      | { id: number; class_name: string }
      | undefined;
    if (!target) {
      res.status(404).json({ success: false, message: 'Data siswa tidak ditemukan.' });
      return;
    }
    if (target.class_name !== scopedClass) {
      res.status(403).json({
        success: false,
        message: `Akses ditolak. Siswa berada di kelas ${target.class_name}, bukan kelas binaan Anda (${scopedClass}).`,
      });
      return;
    }
  }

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

  res.json({
    success: true,
    message: `${descriptors.length} sampel wajah berhasil didaftarkan.`
  });
});

// ==========================================
// 4. ATTENDANCE (RECORDS & LOGGING)
// ==========================================
apiRouter.get('/attendance', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireStaffAuth(req, res);
  if (!staff) return;
  const scopedClass = getScopedClass(staff);

  const { date, startDate, endDate, class_name, q, status } = req.query;
  if (await isSupabaseActive()) {
    await sendStoreResult(res, () =>
      supabaseStore.supabaseListAttendance({
        date: date ? String(date) : undefined,
        startDate: startDate ? String(startDate) : undefined,
        endDate: endDate ? String(endDate) : undefined,
        class_name: class_name ? String(class_name) : undefined,
        q: q ? String(q) : undefined,
        status: status ? String(status) : undefined,
        scopedClass,
      })
    );
    return;
  }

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

  if (scopedClass) {
    conditions.push('s.class_name = ?');
    params.push(scopedClass);
  } else if (class_name && class_name !== 'Semua Kelas') {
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
apiRouter.post('/attendance', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireStaffAuth(req, res);
  if (!staff) return;
  const scopedClass = getScopedClass(staff);

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () =>
      supabaseStore.supabaseCreateAttendance(req.body || {}, staff)
    );
    return;
  }
  const { student_id, status: requestedStatus, method = 'face', notes = '', date: requestedDate } = req.body;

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

  if (scopedClass && student.class_name !== scopedClass) {
    res.status(403).json({
      success: false,
      message: `Akses ditolak. ${student.name} berada di kelas ${student.class_name}, bukan kelas binaan Anda (${scopedClass}).`,
    });
    return;
  }

  const now = new Date();
  // Allow manual attendance to specify a date (YYYY-MM-DD), otherwise default to today WIB
  const cleanRequestedDate = typeof requestedDate === 'string' ? requestedDate.trim() : '';
  if (cleanRequestedDate && !/^\d{4}-\d{2}-\d{2}$/.test(cleanRequestedDate)) {
    res.status(400).json({ success: false, message: 'Format tanggal tidak valid (YYYY-MM-DD).' });
    return;
  }
  const dateStr = cleanRequestedDate || getWIBDateString(now);
  // Format current time in HH:MM:SS (WIB / Asia/Jakarta)
  const timeStr = getWIBTimeString(now);

  // Check if dateStr is a holiday and attendance is locked on holidays
  const settingRows = db.prepare('SELECT key_name, value FROM settings').all() as {
    key_name: string;
    value: string;
  }[];
  const parsedSettings = parseSettingsFromRows(settingRows);
  const holidayInfo = checkDateHoliday(dateStr, parsedSettings);
  if (holidayInfo.isHoliday && holidayInfo.blockAttendance) {
    res.status(403).json({
      success: false,
      isHoliday: true,
      holidayName: holidayInfo.name,
      message: `Presensi ditutup karena tanggal ${dateStr} adalah hari libur (${holidayInfo.name}). Anda dapat membuka kunci presensi hari libur di menu Pengaturan & Backup → Hari Libur.`,
    });
    return;
  }

  // Check duplicate attendance on same date
  const existing = db.prepare(`
    SELECT id, time, status, method FROM attendances 
    WHERE student_id = ? AND date = ?
  `).get(student_id, dateStr) as { id: number; time: string; status: string; method: string } | undefined;

  if (existing) {
    res.status(409).json({
      success: false,
      message: `${student.name} (NIS: ${student.nis}) sudah memiliki catatan absensi pada tanggal ${dateStr} (pukul ${existing.time}, status "${existing.status}").`,
      isDuplicate: true,
      existing
    });
    return;
  }

  // Determine status (Hadir vs Terlambat vs Izin vs Sakit)
  let finalStatus: 'Hadir' | 'Terlambat' | 'Izin' | 'Sakit' = 'Hadir';

  if (requestedStatus === 'Izin') {
    finalStatus = 'Izin';
  } else if (requestedStatus === 'Sakit') {
    finalStatus = 'Sakit';
  } else if (requestedStatus === 'Hadir' || requestedStatus === 'Terlambat') {
    finalStatus = requestedStatus;
  } else {
    // Determine automatically based on late cutoff time from settings
    const cutoff = parsedSettings.late_cutoff_time || '07:15';
    // Compare HH:MM:SS
    const currentHHMM = timeStr.slice(0, 5);
    if (currentHHMM > cutoff) {
      finalStatus = 'Terlambat';
    } else {
      finalStatus = 'Hadir';
    }
  }

  const actorLabel =
    staff.role === 'walikelas' ? `Wali Kelas (${staff.name})` : 'Admin';
  const defaultNotes =
    method === 'face'
      ? 'Presensi AI Wajah'
      : finalStatus === 'Izin'
      ? `Izin (dicatat manual oleh ${actorLabel})`
      : finalStatus === 'Sakit'
      ? `Sakit (dicatat manual oleh ${actorLabel})`
      : `Presensi Manual ${actorLabel}`;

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
    String(notes || '').trim() || defaultNotes
  );

  res.status(201).json({
    success: true,
    message: `Absensi ${student.name} (${dateStr}) berhasil dicatat sebagai "${finalStatus}".`,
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
      notes: String(notes || '').trim() || defaultNotes
    }
  });
});

// Delete a single attendance record (requires confirmation phrase "hapus data")
apiRouter.delete('/attendance/:id', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireStaffAuth(req, res);
  if (!staff) return;
  const scopedClass = getScopedClass(staff);

  const confirmation = String(
    req.body?.confirmation ?? req.query?.confirmation ?? ''
  )
    .trim()
    .toLowerCase();

  if (confirmation !== 'hapus data') {
    res.status(400).json({
      success: false,
      message: 'Validasi gagal. Ketik "hapus data" untuk menghapus data absensi.',
    });
    return;
  }

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () =>
      supabaseStore.supabaseDeleteAttendanceById(String(req.params.id), scopedClass)
    );
    return;
  }

  if (scopedClass) {
    const targetRow = db
      .prepare(
        `SELECT a.id, s.class_name
         FROM attendances a
         INNER JOIN students s ON a.student_id = s.id
         WHERE a.id = ?`
      )
      .get(req.params.id) as { id: number; class_name: string } | undefined;

    if (!targetRow) {
      res.status(404).json({ success: false, message: 'Data absensi tidak ditemukan.' });
      return;
    }
    if (targetRow.class_name !== scopedClass) {
      res.status(403).json({
        success: false,
        message: `Akses ditolak. Wali Kelas hanya dapat menghapus absensi kelas ${scopedClass}.`,
      });
      return;
    }
  }

  const result = db.prepare('DELETE FROM attendances WHERE id = ?').run(req.params.id);
  if (result.changes === 0) {
    res.status(404).json({ success: false, message: 'Data absensi tidak ditemukan.' });
    return;
  }

  res.json({
    success: true,
    deleted_count: result.changes,
    message: '1 catatan absensi berhasil dihapus.',
  });
});

// Bulk or filtered delete attendance records (requires confirmation phrase "hapus data")
apiRouter.delete('/attendance', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireStaffAuth(req, res);
  if (!staff) return;
  const scopedClass = getScopedClass(staff);

  const {
    mode = 'filtered',
    ids,
    date,
    startDate,
    endDate,
    class_name,
    status,
    q,
    confirmation,
  } = req.body || {};

  const cleanConfirm = String(confirmation ?? '').trim().toLowerCase();
  if (cleanConfirm !== 'hapus data') {
    res.status(400).json({
      success: false,
      message: 'Validasi gagal. Ketik "hapus data" untuk menghapus data absensi.',
    });
    return;
  }

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () =>
      supabaseStore.supabaseDeleteAttendanceBulk({
        mode,
        ids,
        date,
        startDate,
        endDate,
        class_name,
        status,
        q,
        scopedClass,
      })
    );
    return;
  }

  if (mode === 'all') {
    if (scopedClass) {
      res.status(403).json({
        success: false,
        message: 'Wali Kelas tidak diperbolehkan menghapus seluruh data absensi sekolah.',
      });
      return;
    }
    const result = db.prepare('DELETE FROM attendances').run();
    res.json({
      success: true,
      deleted_count: result.changes,
      message: `Seluruh data absensi (${result.changes} catatan) berhasil dihapus.`,
    });
    return;
  }

  if (mode === 'selected') {
    const cleanIds = Array.isArray(ids)
      ? Array.from(
          new Set(ids.map((v) => Number(v)).filter((n) => Number.isFinite(n) && n > 0))
        )
      : [];
    if (cleanIds.length === 0) {
      res.status(400).json({
        success: false,
        message: 'Pilih minimal 1 data absensi yang ingin dihapus.',
      });
      return;
    }
    const placeholders = cleanIds.map(() => '?').join(',');
    if (scopedClass) {
      const selectedRows = db
        .prepare(
          `SELECT a.id, s.class_name
           FROM attendances a
           INNER JOIN students s ON a.student_id = s.id
           WHERE a.id IN (${placeholders})`
        )
        .all(...cleanIds) as Array<{ id: number; class_name: string }>;
      if (selectedRows.some((r) => r.class_name !== scopedClass)) {
        res.status(403).json({
          success: false,
          message: `Terdapat absensi kelas lain. Wali Kelas hanya dapat menghapus absensi kelas ${scopedClass}.`,
        });
        return;
      }
    }
    const result = db
      .prepare(`DELETE FROM attendances WHERE id IN (${placeholders})`)
      .run(...cleanIds);
    res.json({
      success: true,
      deleted_count: result.changes,
      message: `${result.changes} data absensi pilihan berhasil dihapus.`,
    });
    return;
  }

  let selectSql = `
    SELECT a.id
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

  if (scopedClass) {
    conditions.push('s.class_name = ?');
    params.push(scopedClass);
  } else if (class_name && class_name !== 'Semua Kelas') {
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
    selectSql += ' WHERE ' + conditions.join(' AND ');
  }

  const result = db
    .prepare(`DELETE FROM attendances WHERE id IN (${selectSql})`)
    .run(...params);

  res.json({
    success: true,
    deleted_count: result.changes,
    message: `${result.changes} data absensi berhasil dihapus.`,
  });
});

// Dashboard stats: today
apiRouter.get('/attendance/stats/today', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireStaffAuth(req, res);
  if (!staff) return;
  const scopedClass = getScopedClass(staff);

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () => supabaseStore.supabaseGetTodayStats(scopedClass));
    return;
  }
  const today = getWIBDateString();

  const totalStudents = (scopedClass
    ? (db.prepare('SELECT COUNT(*) as count FROM students WHERE class_name = ?').get(scopedClass) as {
        count: number;
      })
    : (db.prepare('SELECT COUNT(*) as count FROM students').get() as { count: number })).count;

  const todayStats = (scopedClass
    ? db
        .prepare(`
          SELECT 
            COUNT(CASE WHEN a.status = 'Hadir' THEN 1 END) as hadir,
            COUNT(CASE WHEN a.status = 'Terlambat' THEN 1 END) as terlambat,
            COUNT(CASE WHEN a.status = 'Izin' THEN 1 END) as izin,
            COUNT(CASE WHEN a.status = 'Sakit' THEN 1 END) as sakit,
            COUNT(*) as total_attendance
          FROM attendances a
          INNER JOIN students s ON a.student_id = s.id
          WHERE a.date = ? AND s.class_name = ?
        `)
        .get(today, scopedClass)
    : db
        .prepare(`
          SELECT 
            COUNT(CASE WHEN status = 'Hadir' THEN 1 END) as hadir,
            COUNT(CASE WHEN status = 'Terlambat' THEN 1 END) as terlambat,
            COUNT(CASE WHEN status = 'Izin' THEN 1 END) as izin,
            COUNT(CASE WHEN status = 'Sakit' THEN 1 END) as sakit,
            COUNT(*) as total_attendance
          FROM attendances 
          WHERE date = ?
        `)
        .get(today)) as {
    hadir: number;
    terlambat: number;
    izin: number;
    sakit: number;
    total_attendance: number;
  };

  const presentCount = (todayStats.hadir || 0) + (todayStats.terlambat || 0);
  const absentCount = Math.max(
    0,
    totalStudents - presentCount - (todayStats.izin || 0) - (todayStats.sakit || 0)
  );
  const percentage = totalStudents > 0 ? Math.round((presentCount / totalStudents) * 100) : 0;

  const settingRows = db.prepare('SELECT key_name, value FROM settings').all() as {
    key_name: string;
    value: string;
  }[];
  const parsedSettings = parseSettingsFromRows(settingRows);
  const todayHoliday = checkDateHoliday(today, parsedSettings);

  // Recent 5 attendances today
  const recentAttendances = scopedClass
    ? db
        .prepare(`
          SELECT 
            a.id, a.student_id, a.date, a.time, a.status, a.method,
            s.name as student_name, s.nis, s.class_name, s.photo_url
          FROM attendances a
          INNER JOIN students s ON a.student_id = s.id
          WHERE a.date = ? AND s.class_name = ?
          ORDER BY a.time DESC LIMIT 5
        `)
        .all(today, scopedClass)
    : db
        .prepare(`
          SELECT 
            a.id, a.student_id, a.date, a.time, a.status, a.method,
            s.name as student_name, s.nis, s.class_name, s.photo_url
          FROM attendances a
          INNER JOIN students s ON a.student_id = s.id
          WHERE a.date = ?
          ORDER BY a.time DESC LIMIT 5
        `)
        .all(today);

  res.json({
    success: true,
    stats: {
      total_students: totalStudents,
      present_today: presentCount,
      late_today: todayStats.terlambat || 0,
      permission_today: todayStats.izin || 0,
      sick_today: todayStats.sakit || 0,
      absent_today: absentCount,
      attendance_percentage: percentage,
      late_cutoff_time: parsedSettings.late_cutoff_time,
      school_name: parsedSettings.school_name,
      today_holiday: todayHoliday,
    },
    recentAttendances
  });
});

// Dashboard stats: 7-day trend
apiRouter.get('/attendance/stats/trends', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireStaffAuth(req, res);
  if (!staff) return;
  const scopedClass = getScopedClass(staff);

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () => supabaseStore.supabaseGetTrendStats(scopedClass));
    return;
  }
  const days = [];
  const dayNames = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

  for (let i = 6; i >= 0; i--) {
    const { dateStr, dayIndex, dayOfMonth, month } = getWIBDayInfo(i);
    const dayLabel = `${dayNames[dayIndex]} (${dayOfMonth}/${month})`;

    const stats = (scopedClass
      ? db
          .prepare(`
            SELECT 
              COUNT(CASE WHEN a.status = 'Hadir' THEN 1 END) as hadir,
              COUNT(CASE WHEN a.status = 'Terlambat' THEN 1 END) as terlambat,
              COUNT(CASE WHEN a.status = 'Izin' THEN 1 END) as izin,
              COUNT(CASE WHEN a.status = 'Sakit' THEN 1 END) as sakit
            FROM attendances a
            INNER JOIN students s ON a.student_id = s.id
            WHERE a.date = ? AND s.class_name = ?
          `)
          .get(dateStr, scopedClass)
      : db
          .prepare(`
            SELECT 
              COUNT(CASE WHEN status = 'Hadir' THEN 1 END) as hadir,
              COUNT(CASE WHEN status = 'Terlambat' THEN 1 END) as terlambat,
              COUNT(CASE WHEN status = 'Izin' THEN 1 END) as izin,
              COUNT(CASE WHEN status = 'Sakit' THEN 1 END) as sakit
            FROM attendances
            WHERE date = ?
          `)
          .get(dateStr)) as { hadir: number; terlambat: number; izin: number; sakit: number };

    days.push({
      date: dateStr,
      day_label: dayLabel,
      hadir: stats.hadir || 0,
      terlambat: stats.terlambat || 0,
      izin: stats.izin || 0,
      sakit: stats.sakit || 0,
      total: (stats.hadir || 0) + (stats.terlambat || 0) + (stats.izin || 0) + (stats.sakit || 0)
    });
  }

  res.json({ success: true, trends: days });
});

// Staff notification feed: recent student Izin / Sakit submissions
apiRouter.get('/notifications/leave', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireStaffAuth(req, res);
  if (!staff) return;
  const scopedClass = getScopedClass(staff);

  const limitParam = Math.min(Math.max(Number(req.query.limit) || 20, 1), 50);

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () =>
      supabaseStore.supabaseListLeaveNotifications(limitParam, scopedClass)
    );
    return;
  }

  const notifications = scopedClass
    ? db
        .prepare(`
          SELECT
            a.id,
            a.student_id,
            s.name as student_name,
            s.nis,
            s.class_name,
            s.photo_url,
            a.status,
            a.date,
            a.time,
            a.notes,
            a.created_at
          FROM attendances a
          INNER JOIN students s ON a.student_id = s.id
          WHERE a.status IN ('Izin', 'Sakit') AND s.class_name = ?
          ORDER BY a.created_at DESC, a.date DESC, a.time DESC
          LIMIT ?
        `)
        .all(scopedClass, limitParam)
    : db
        .prepare(`
          SELECT
            a.id,
            a.student_id,
            s.name as student_name,
            s.nis,
            s.class_name,
            s.photo_url,
            a.status,
            a.date,
            a.time,
            a.notes,
            a.created_at
          FROM attendances a
          INNER JOIN students s ON a.student_id = s.id
          WHERE a.status IN ('Izin', 'Sakit')
          ORDER BY a.created_at DESC, a.date DESC, a.time DESC
          LIMIT ?
        `)
        .all(limitParam);

  res.json({ success: true, notifications });
});

// ==========================================
// 5. STAFF: STUDENT LOGIN ACCOUNTS CRUD
// ==========================================
apiRouter.get('/student-accounts', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireStaffAuth(req, res);
  if (!staff) return;
  const scopedClass = getScopedClass(staff);

  const q = String(req.query.q || '').trim();
  const className = scopedClass || String(req.query.class_name || '').trim();
  const status = String(req.query.status || '').trim();

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () =>
      supabaseStore.supabaseListStudentAccounts({ q, class_name: className, status, scopedClass })
    );
    return;
  }

  const baseQuery = `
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
    ${scopedClass ? 'WHERE s.class_name = ?' : ''}
    GROUP BY s.id
    ORDER BY (sa.id IS NULL) ASC, s.name ASC
  `;

  const allRows = (scopedClass
    ? db.prepare(baseQuery).all(scopedClass)
    : db.prepare(baseQuery).all()) as Array<{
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

apiRouter.post('/student-accounts', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireStaffAuth(req, res);
  if (!staff) return;
  const scopedClass = getScopedClass(staff);

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () =>
      supabaseStore.supabaseCreateStudentAccount(req.body || {}, scopedClass)
    );
    return;
  }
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

  const cleanUsername = String(username || name || '').trim();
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

  const duplicateUsername = db
    .prepare('SELECT id FROM student_accounts WHERE LOWER(username) = LOWER(?)')
    .get(cleanUsername);
  const duplicateStaff = db
    .prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?)')
    .get(cleanUsername);
  if (duplicateUsername || duplicateStaff) {
    res.status(400).json({
      success: false,
      message: `Username "${cleanUsername}" sudah digunakan oleh akun lain.`,
    });
    return;
  }

  const passwordHash = bcrypt.hashSync(cleanPassword, 10);
  const activeFlag = is_active ? 1 : 0;

  if (mode === 'existing_student' && student_id) {
    const student = db
      .prepare('SELECT id, name, nis, class_name FROM students WHERE id = ?')
      .get(student_id) as { id: number; name: string; nis: string; class_name: string } | undefined;

    if (!student) {
      res.status(404).json({ success: false, message: 'Data siswa tidak ditemukan.' });
      return;
    }

    if (scopedClass && student.class_name !== scopedClass) {
      res.status(403).json({
        success: false,
        message: `Akses ditolak. ${student.name} berada di kelas ${student.class_name}, bukan kelas binaan Anda (${scopedClass}).`,
      });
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
  const cleanClass = scopedClass
    ? String(class_name || scopedClass).trim()
    : String(class_name || '').trim();
  const cleanGender = gender === 'P' ? 'P' : 'L';

  if (!cleanNis || !cleanName || !cleanClass) {
    res.status(400).json({
      success: false,
      message: 'NIS, Nama Lengkap, dan Kelas siswa wajib diisi.',
    });
    return;
  }

  if (scopedClass && cleanClass !== scopedClass) {
    res.status(403).json({
      success: false,
      message: `Wali Kelas hanya dapat membuat akun siswa untuk kelas binaan (${scopedClass}).`,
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

apiRouter.put('/student-accounts/:id', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireStaffAuth(req, res);
  if (!staff) return;
  const scopedClass = getScopedClass(staff);

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () =>
      supabaseStore.supabaseUpdateStudentAccount(String(req.params.id), req.body || {}, scopedClass)
    );
    return;
  }
  const accountId = req.params.id;
  const { username, password, is_active } = req.body || {};

  const existing = db
    .prepare(
      `SELECT sa.id, sa.student_id, sa.username, sa.is_active, s.class_name
       FROM student_accounts sa
       INNER JOIN students s ON sa.student_id = s.id
       WHERE sa.id = ?`
    )
    .get(accountId) as
    | { id: number; student_id: number; username: string; is_active: number; class_name: string }
    | undefined;

  if (!existing) {
    res.status(404).json({ success: false, message: 'Akun siswa tidak ditemukan.' });
    return;
  }

  if (scopedClass && existing.class_name !== scopedClass) {
    res.status(403).json({
      success: false,
      message: `Akses ditolak. Akun siswa ini bukan dari kelas binaan Anda (${scopedClass}).`,
    });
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
    const duplicateStaff = db
      .prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?)')
      .get(nextUsername);
    if (duplicate || duplicateStaff) {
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

apiRouter.delete('/student-accounts/:id', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireStaffAuth(req, res);
  if (!staff) return;
  const scopedClass = getScopedClass(staff);

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () =>
      supabaseStore.supabaseDeleteStudentAccount(String(req.params.id), scopedClass)
    );
    return;
  }

  if (scopedClass) {
    const target = db
      .prepare(
        `SELECT sa.id, s.class_name
         FROM student_accounts sa
         INNER JOIN students s ON sa.student_id = s.id
         WHERE sa.id = ?`
      )
      .get(req.params.id) as { id: number; class_name: string } | undefined;

    if (!target) {
      res.status(404).json({ success: false, message: 'Akun siswa tidak ditemukan.' });
      return;
    }
    if (target.class_name !== scopedClass) {
      res.status(403).json({
        success: false,
        message: `Akses ditolak. Akun siswa ini bukan dari kelas binaan Anda (${scopedClass}).`,
      });
      return;
    }
  }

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
apiRouter.post('/student-auth/login', async (req: Request, res: Response): Promise<void> => {
  const identifier = String(
    req.body?.identifier || req.body?.nis || req.body?.username || req.body?.name || ''
  ).trim();
  const password = String(req.body?.password || '');

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () =>
      supabaseStore.supabaseStudentLogin(identifier, password, createStudentToken)
    );
    return;
  }

  if (!identifier || !password) {
    res.status(400).json({
      success: false,
      message: 'Username dan Password siswa wajib diisi.',
    });
    return;
  }

  const studentCandidates = db.prepare(`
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
    WHERE LOWER(TRIM(sa.username)) = LOWER(?)
       OR LOWER(TRIM(s.nis)) = LOWER(?)
       OR LOWER(TRIM(s.name)) = LOWER(?)
    GROUP BY s.id, sa.id
  `).all(identifier, identifier, identifier) as Array<{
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
  }>;

  if (studentCandidates.length === 0) {
    const studentExistsWithoutAccount = db
      .prepare('SELECT id FROM students WHERE LOWER(TRIM(nis)) = LOWER(?) OR LOWER(TRIM(name)) = LOWER(?)')
      .get(identifier, identifier);
    if (studentExistsWithoutAccount) {
      res.status(401).json({
        success: false,
        message: 'Akun login Anda belum dibuat oleh Admin Sekolah.',
      });
      return;
    }

    res.status(401).json({
      success: false,
      message: 'Username atau Password siswa tidak sesuai.',
    });
    return;
  }

  const matchedStudents = studentCandidates.filter((row) =>
    bcrypt.compareSync(password, row.password_hash)
  );

  if (matchedStudents.length > 1) {
    res.status(409).json({
      success: false,
      message:
        'Ditemukan lebih dari satu siswa dengan nama lengkap tersebut. Gunakan Username atau NIS untuk login.',
    });
    return;
  }

  const accountRow = matchedStudents[0];
  if (!accountRow) {
    res.status(401).json({
      success: false,
      message: 'Username atau Password siswa tidak sesuai.',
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

apiRouter.put('/student-auth/password', async (req: Request, res: Response): Promise<void> => {
  const auth = verifyStudentToken(req.headers.authorization);
  if (!auth) {
    res.status(401).json({ success: false, message: 'Sesi siswa tidak valid atau sudah berakhir.' });
    return;
  }

  const currentPassword = String(req.body?.current_password || '');
  const newPassword = String(req.body?.new_password || '').trim();

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () =>
      supabaseStore.supabaseChangeStudentPassword(auth.student_id, currentPassword, newPassword)
    );
    return;
  }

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

apiRouter.get('/student-portal/me', async (req: Request, res: Response): Promise<void> => {
  const auth = verifyStudentToken(req.headers.authorization);
  if (!auth) {
    res.status(401).json({ success: false, message: 'Silakan login sebagai siswa terlebih dahulu.' });
    return;
  }

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () => supabaseStore.supabaseGetStudentPortal(auth.student_id));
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
    status: 'Hadir' | 'Terlambat' | 'Izin' | 'Sakit';
    method: 'face' | 'manual';
    notes?: string;
    created_at?: string;
  }>;

  const settingRows = db.prepare('SELECT key_name, value FROM settings').all() as {
    key_name: string;
    value: string;
  }[];
  const parsedSettings = parseSettingsFromRows(settingRows);
  const todayHoliday = checkDateHoliday(today, parsedSettings);

  const todayAttendance = attendances.find((a) => a.date === today) || null;
  const totalHadir = attendances.filter((a) => a.status === 'Hadir').length;
  const totalTerlambat = attendances.filter((a) => a.status === 'Terlambat').length;
  const totalIzin = attendances.filter((a) => a.status === 'Izin').length;
  const totalSakit = attendances.filter((a) => a.status === 'Sakit').length;
  const totalPresent = totalHadir + totalTerlambat;
  const onTimeRate = totalPresent > 0 ? Math.round((totalHadir / totalPresent) * 100) : 0;

  res.json({
    success: true,
    student: safeStudent,
    descriptors,
    todayDate: today,
    todayHoliday,
    todayAttendance,
    summary: {
      total_hadir: totalHadir,
      total_terlambat: totalTerlambat,
      total_izin: totalIzin,
      total_sakit: totalSakit,
      total_records: attendances.length,
      on_time_rate: onTimeRate,
    },
    attendances,
  });
});

apiRouter.post('/student-portal/leave', async (req: Request, res: Response): Promise<void> => {
  const auth = verifyStudentToken(req.headers.authorization);
  if (!auth) {
    res.status(401).json({ success: false, message: 'Silakan login sebagai siswa terlebih dahulu.' });
    return;
  }

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () =>
      supabaseStore.supabaseSubmitStudentLeave(auth.student_id, req.body || {})
    );
    return;
  }

  const { status: requestedStatus, date: requestedDate, notes } = req.body || {};
  const cleanStatus =
    requestedStatus === 'Sakit' ? 'Sakit' : requestedStatus === 'Izin' ? 'Izin' : null;
  if (!cleanStatus) {
    res.status(400).json({
      success: false,
      message: 'Jenis pengajuan harus berupa "Izin" atau "Sakit".',
    });
    return;
  }

  const cleanDate =
    typeof requestedDate === 'string' && requestedDate.trim()
      ? requestedDate.trim()
      : getWIBDateString();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    res.status(400).json({ success: false, message: 'Format tanggal tidak valid (YYYY-MM-DD).' });
    return;
  }

  const cleanNotes = String(notes ?? '').trim();
  if (cleanNotes.length < 3) {
    res.status(400).json({
      success: false,
      message: 'Alasan / keterangan izin atau sakit wajib diisi (minimal 3 karakter).',
    });
    return;
  }

  const student = db.prepare(`
    SELECT s.id, s.nis, s.name, s.class_name, s.photo_url, sa.is_active
    FROM student_accounts sa
    INNER JOIN students s ON sa.student_id = s.id
    WHERE s.id = ?
  `).get(auth.student_id) as {
    id: number;
    nis: string;
    name: string;
    class_name: string;
    photo_url?: string;
    is_active: number;
  } | undefined;

  if (!student || student.is_active !== 1) {
    res.status(401).json({ success: false, message: 'Akun siswa tidak aktif atau tidak ditemukan.' });
    return;
  }

  const settingRows = db.prepare('SELECT key_name, value FROM settings').all() as {
    key_name: string;
    value: string;
  }[];
  const parsedSettings = parseSettingsFromRows(settingRows);
  const holidayInfo = checkDateHoliday(cleanDate, parsedSettings);
  if (holidayInfo.isHoliday && holidayInfo.blockAttendance) {
    res.status(403).json({
      success: false,
      isHoliday: true,
      holidayName: holidayInfo.name,
      message: `Pengajuan ${cleanStatus} pada ${cleanDate} ditutup karena hari libur (${holidayInfo.name}).`,
    });
    return;
  }

  const existing = db.prepare(`
    SELECT id, time, status, method FROM attendances
    WHERE student_id = ? AND date = ?
  `).get(student.id, cleanDate) as {
    id: number;
    time: string;
    status: string;
    method: string;
  } | undefined;

  if (existing) {
    res.status(409).json({
      success: false,
      isDuplicate: true,
      existing,
      message: `Anda sudah memiliki catatan "${existing.status}" pada tanggal ${cleanDate} (pukul ${existing.time} WIB).`,
    });
    return;
  }

  const timeStr = getWIBTimeString();
  const result = db.prepare(`
    INSERT INTO attendances (student_id, date, time, status, method, notes)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(student.id, cleanDate, timeStr, cleanStatus, 'manual', cleanNotes);

  res.status(201).json({
    success: true,
    message: `Pengajuan ${cleanStatus} untuk tanggal ${cleanDate} berhasil dicatat.`,
    record: {
      id: result.lastInsertRowid,
      student_id: student.id,
      student_name: student.name,
      nis: student.nis,
      class_name: student.class_name,
      photo_url: student.photo_url,
      date: cleanDate,
      time: timeStr,
      status: cleanStatus,
      method: 'manual',
      notes: cleanNotes,
    },
  });
});

// ==========================================
// 7. DATABASE BACKUP & RESTORE (ADMIN ONLY)
// ==========================================
apiRouter.get('/backup', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireAdminOnly(req, res);
  if (!staff) return;

  if (await isSupabaseActive()) {
    await sendStoreResult(res, () => supabaseStore.supabaseExportBackup());
    return;
  }
  const students = db.prepare('SELECT * FROM students ORDER BY id ASC').all();
  const face_data = db.prepare('SELECT * FROM face_data ORDER BY id ASC').all();
  const attendances = db.prepare('SELECT * FROM attendances ORDER BY id ASC').all();
  const student_accounts = db.prepare('SELECT * FROM student_accounts ORDER BY id ASC').all();
  const settings = db.prepare('SELECT * FROM settings ORDER BY key_name ASC').all();

  const exportedAt = new Date().toISOString();

  res.json({
    success: true,
    backup: {
      app: 'Presensi Pintar',
      version: 1,
      exported_at: exportedAt,
      counts: {
        students: students.length,
        face_data: face_data.length,
        attendances: attendances.length,
        student_accounts: student_accounts.length,
        settings: settings.length,
      },
      data: {
        students,
        face_data,
        attendances,
        student_accounts,
        settings,
      },
    },
  });
});

apiRouter.post('/restore', async (req: Request, res: Response): Promise<void> => {
  const staff = await requireAdminOnly(req, res);
  if (!staff) return;

  const rawPayload = req.body?.backup ?? req.body;
  if (await isSupabaseActive()) {
    await sendStoreResult(res, () => supabaseStore.supabaseRestoreBackup(rawPayload));
    return;
  }
  const data = rawPayload?.data;

  if (
    !data ||
    !Array.isArray(data.students) ||
    !Array.isArray(data.face_data) ||
    !Array.isArray(data.attendances) ||
    !Array.isArray(data.student_accounts) ||
    !Array.isArray(data.settings)
  ) {
    res.status(400).json({
      success: false,
      message: 'Format file backup tidak valid atau rusak. Pastikan file berasal dari fitur Backup Presensi Pintar.',
    });
    return;
  }

  try {
    const restoreTx = db.transaction(() => {
      db.prepare('DELETE FROM attendances').run();
      db.prepare('DELETE FROM face_data').run();
      db.prepare('DELETE FROM student_accounts').run();
      db.prepare('DELETE FROM students').run();
      db.prepare('DELETE FROM settings').run();

      const insertStudent = db.prepare(`
        INSERT INTO students (id, nis, name, gender, class_name, photo_url, phone, address, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))
      `);
      const validStudentIds = new Set<number>();

      for (const s of data.students as Array<Record<string, unknown>>) {
        const id = Number(s.id);
        const nis = String(s.nis ?? '').trim();
        const name = String(s.name ?? '').trim();
        const gender = s.gender === 'P' ? 'P' : 'L';
        const className = String(s.class_name ?? '').trim();
        if (!Number.isFinite(id) || !nis || !name || !className) {
          throw new Error('Data siswa pada file backup memiliki kolom wajib yang tidak valid.');
        }
        insertStudent.run(
          id,
          nis,
          name,
          gender,
          className,
          s.photo_url ? String(s.photo_url) : null,
          s.phone ? String(s.phone) : null,
          s.address ? String(s.address) : null,
          s.created_at ? String(s.created_at) : null
        );
        validStudentIds.add(id);
      }

      const insertFace = db.prepare(`
        INSERT INTO face_data (id, student_id, descriptor, sample_index, created_at)
        VALUES (?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))
      `);
      let restoredFaces = 0;
      for (const f of data.face_data as Array<Record<string, unknown>>) {
        const id = Number(f.id);
        const studentId = Number(f.student_id);
        const descriptor = typeof f.descriptor === 'string' ? f.descriptor : JSON.stringify(f.descriptor);
        if (!Number.isFinite(id) || !validStudentIds.has(studentId) || !descriptor) continue;
        insertFace.run(
          id,
          studentId,
          descriptor,
          Number.isFinite(Number(f.sample_index)) ? Number(f.sample_index) : 1,
          f.created_at ? String(f.created_at) : null
        );
        restoredFaces += 1;
      }

      const insertAccount = db.prepare(`
        INSERT INTO student_accounts (id, student_id, username, password_hash, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP), COALESCE(?, CURRENT_TIMESTAMP))
      `);
      let restoredAccounts = 0;
      for (const acc of data.student_accounts as Array<Record<string, unknown>>) {
        const id = Number(acc.id);
        const studentId = Number(acc.student_id);
        const username = String(acc.username ?? '').trim();
        const passwordHash = String(acc.password_hash ?? '');
        if (!Number.isFinite(id) || !validStudentIds.has(studentId) || !username || !passwordHash) {
          continue;
        }
        insertAccount.run(
          id,
          studentId,
          username,
          passwordHash,
          acc.is_active === 0 ? 0 : 1,
          acc.created_at ? String(acc.created_at) : null,
          acc.updated_at ? String(acc.updated_at) : null
        );
        restoredAccounts += 1;
      }

      const insertAttendance = db.prepare(`
        INSERT INTO attendances (id, student_id, date, time, status, method, notes, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))
      `);
      let restoredAttendances = 0;
      for (const att of data.attendances as Array<Record<string, unknown>>) {
        const id = Number(att.id);
        const studentId = Number(att.student_id);
        const date = String(att.date ?? '').trim();
        const time = String(att.time ?? '').trim();
        const status =
          att.status === 'Terlambat' || att.status === 'Izin' || att.status === 'Sakit'
            ? att.status
            : 'Hadir';
        const method = att.method === 'manual' ? 'manual' : 'face';
        if (!Number.isFinite(id) || !validStudentIds.has(studentId) || !date || !time) {
          continue;
        }
        insertAttendance.run(
          id,
          studentId,
          date,
          time,
          status,
          method,
          att.notes ? String(att.notes) : '',
          att.created_at ? String(att.created_at) : null
        );
        restoredAttendances += 1;
      }

      const insertSetting = db.prepare(`
        INSERT INTO settings (key_name, value) VALUES (?, ?)
        ON CONFLICT(key_name) DO UPDATE SET value = excluded.value
      `);
      const restoredSettingsMap: Record<string, string> = {
        late_cutoff_time: '07:15',
        school_name: '',
        academic_year: '2026/2027',
        weekly_holidays: '[]',
        holidays: '[]',
        block_attendance_on_holiday: 'true',
      };
      for (const st of data.settings as Array<Record<string, unknown>>) {
        const keyName = String(st.key_name ?? '').trim();
        const value = String(st.value ?? '');
        if (!keyName) continue;
        insertSetting.run(keyName, value);
        restoredSettingsMap[keyName] = value;
      }
      if (data.settings.length === 0) {
        for (const [k, v] of Object.entries(restoredSettingsMap)) {
          insertSetting.run(k, v);
        }
      }

      // Sync sqlite_sequence so future auto-increments never collide
      const tablesToSync = ['students', 'face_data', 'attendances', 'student_accounts'];
      for (const table of tablesToSync) {
        const maxRow = db.prepare(`SELECT MAX(id) as maxId FROM ${table}`).get() as {
          maxId: number | null;
        };
        db.prepare('DELETE FROM sqlite_sequence WHERE name = ?').run(table);
        if (maxRow?.maxId) {
          db.prepare('INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)').run(
            table,
            maxRow.maxId
          );
        }
      }

      const parsedRestoredSettings = parseSettingsFromRows(
        Object.entries(restoredSettingsMap).map(([key_name, value]) => ({ key_name, value }))
      );

      return {
        counts: {
          students: validStudentIds.size,
          face_data: restoredFaces,
          attendances: restoredAttendances,
          student_accounts: restoredAccounts,
        },
        settings: parsedRestoredSettings,
      };
    });

    const result = restoreTx();

    res.json({
      success: true,
      message: `Restore berhasil! ${result.counts.students} siswa, ${result.counts.face_data} sampel wajah, ${result.counts.student_accounts} akun, dan ${result.counts.attendances} catatan absensi telah dipulihkan.`,
      counts: result.counts,
      settings: result.settings,
    });
  } catch (err: unknown) {
    const errMsg = err instanceof Error ? err.message : 'Gagal memulihkan database dari file backup.';
    res.status(400).json({
      success: false,
      message: errMsg,
    });
  }
});

