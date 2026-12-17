import bcrypt from 'bcryptjs';
import type Database from 'better-sqlite3';
import { supabase } from './supabase.js';
import { getWIBDateString, getWIBTimeString, getWIBDayInfo } from './timezone.js';
import {
  parseSettingsFromRows,
  parseWeeklyHolidays,
  parseHolidayEntries,
  parseBlockOnHoliday,
  checkDateHoliday,
} from './holidayUtils.js';

const DEFAULT_STUDENT_PASSWORD = '12345678';

export interface StoreResult<T = Record<string, unknown>> {
  statusCode: number;
  body: T;
}

interface StudentRow {
  id: number;
  nis: string;
  name: string;
  gender: 'L' | 'P';
  class_name: string;
  photo_url: string | null;
  phone: string | null;
  address: string | null;
  created_at: string;
}

interface FaceDataRow {
  id: number;
  student_id: number;
  descriptor: string;
  sample_index: number;
  created_at: string;
}

interface StudentAccountRow {
  id: number;
  student_id: number;
  username: string;
  password_hash: string;
  is_active: number;
  created_at: string;
  updated_at: string;
}

interface AttendanceRow {
  id: number;
  student_id: number;
  date: string;
  time: string;
  status: 'Hadir' | 'Terlambat' | 'Izin' | 'Sakit';
  method: 'face' | 'manual';
  notes: string | null;
  created_at: string;
}

interface SettingRow {
  id?: number;
  key_name: string;
  value: string;
  description?: string | null;
}

async function fetchAllRows<T>(
  table: string,
  columns: string,
  orderBy?: { column: string; ascending?: boolean }
): Promise<T[]> {
  const pageSize = 1000;
  let from = 0;
  const rows: T[] = [];

  while (true) {
    let query = supabase.from(table).select(columns).range(from, from + pageSize - 1);
    if (orderBy) {
      query = query.order(orderBy.column, { ascending: orderBy.ascending ?? true });
    }
    const { data, error } = await query;
    if (error) {
      throw new Error(`Supabase query failed on "${table}": ${error.message}`);
    }
    const batch = (data || []) as T[];
    rows.push(...batch);
    if (batch.length < pageSize) {
      break;
    }
    from += pageSize;
  }

  return rows;
}

async function insertInBatches(
  table: string,
  rows: Array<Record<string, unknown>>,
  batchSize = 250
): Promise<void> {
  for (let i = 0; i < rows.length; i += batchSize) {
    const chunk = rows.slice(i, i + batchSize);
    const { error } = await supabase.from(table).insert(chunk);
    if (error) {
      throw new Error(`Gagal menyimpan batch ke tabel "${table}": ${error.message}`);
    }
  }
}

export interface StaffUserInfo {
  id: number;
  username: string;
  name: string;
  role: 'admin' | 'walikelas';
  assigned_class: string | null;
  is_active: number;
}

function isMissingUserColumnError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  return (
    err.code === '42703' ||
    err.code === 'PGRST204' ||
    Boolean(err.message && (err.message.includes('assigned_class') || err.message.includes('is_active')))
  );
}

function escapeIlikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

function isExactCaseInsensitiveMatch(a: string | null | undefined, b: string): boolean {
  return String(a || '').trim().toLowerCase() === b.trim().toLowerCase();
}

interface StaffCandidateRow {
  id: number;
  username: string;
  password_hash: string;
  name: string;
  role: string;
  assigned_class?: string | null;
  is_active?: number;
}

async function findStaffUsersByIdentifier(
  cleanId: string
): Promise<{ rows: StaffCandidateRow[]; errorMessage?: string }> {
  const escaped = escapeIlikePattern(cleanId);

  const [byUsernameRes, byNameRes] = await Promise.all([
    supabase
      .from('users')
      .select('id, username, password_hash, name, role, assigned_class, is_active')
      .ilike('username', escaped),
    supabase
      .from('users')
      .select('id, username, password_hash, name, role, assigned_class, is_active')
      .ilike('name', escaped),
  ]);

  let combined: StaffCandidateRow[] = [];
  if (
    isMissingUserColumnError(byUsernameRes.error) ||
    isMissingUserColumnError(byNameRes.error)
  ) {
    const [legacyUserRes, legacyNameRes] = await Promise.all([
      supabase
        .from('users')
        .select('id, username, password_hash, name, role')
        .ilike('username', escaped),
      supabase
        .from('users')
        .select('id, username, password_hash, name, role')
        .ilike('name', escaped),
    ]);
    const legacyErr = legacyUserRes.error || legacyNameRes.error;
    if (legacyErr) {
      return { rows: [], errorMessage: legacyErr.message };
    }
    combined = [
      ...((legacyUserRes.data || []) as StaffCandidateRow[]),
      ...((legacyNameRes.data || []) as StaffCandidateRow[]),
    ];
  } else {
    const err = byUsernameRes.error || byNameRes.error;
    if (err) {
      return { rows: [], errorMessage: err.message };
    }
    combined = [
      ...((byUsernameRes.data || []) as StaffCandidateRow[]),
      ...((byNameRes.data || []) as StaffCandidateRow[]),
    ];
  }

  const deduped = new Map<number, StaffCandidateRow>();
  for (const row of combined) {
    if (
      isExactCaseInsensitiveMatch(row.username, cleanId) ||
      isExactCaseInsensitiveMatch(row.name, cleanId)
    ) {
      deduped.set(row.id, row);
    }
  }
  return { rows: Array.from(deduped.values()) };
}

interface StudentAccountCandidateRow {
  id: number;
  student_id: number;
  username: string;
  password_hash: string;
  is_active: number;
}

async function findStudentAccountsByIdentifier(cleanId: string): Promise<{
  accounts: StudentAccountCandidateRow[];
  hasStudentWithoutAccount: boolean;
}> {
  const escaped = escapeIlikePattern(cleanId);

  const [byUsernameRes, studentsByNisRes, studentsByNameRes] = await Promise.all([
    supabase
      .from('student_accounts')
      .select('id, student_id, username, password_hash, is_active')
      .ilike('username', escaped),
    supabase.from('students').select('id, nis, name').ilike('nis', escaped),
    supabase.from('students').select('id, nis, name').ilike('name', escaped),
  ]);

  const matchedStudentIds = new Set<number>();
  for (const s of (studentsByNisRes.data || []) as Array<{ id: number; nis: string; name: string }>) {
    if (isExactCaseInsensitiveMatch(s.nis, cleanId)) {
      matchedStudentIds.add(s.id);
    }
  }
  for (const s of (studentsByNameRes.data || []) as Array<{ id: number; nis: string; name: string }>) {
    if (isExactCaseInsensitiveMatch(s.name, cleanId)) {
      matchedStudentIds.add(s.id);
    }
  }

  const accountMap = new Map<number, StudentAccountCandidateRow>();
  for (const acc of (byUsernameRes.data || []) as StudentAccountCandidateRow[]) {
    if (isExactCaseInsensitiveMatch(acc.username, cleanId)) {
      accountMap.set(acc.id, acc);
    }
  }

  if (matchedStudentIds.size > 0) {
    const { data: accountsByStudentId } = await supabase
      .from('student_accounts')
      .select('id, student_id, username, password_hash, is_active')
      .in('student_id', Array.from(matchedStudentIds));

    for (const acc of (accountsByStudentId || []) as StudentAccountCandidateRow[]) {
      accountMap.set(acc.id, acc);
    }
  }

  const accounts = Array.from(accountMap.values());
  return {
    accounts,
    hasStudentWithoutAccount: matchedStudentIds.size > 0 && accounts.length === 0,
  };
}

// ==========================================
// 1. STAFF AUTH & WALI KELAS MANAGEMENT
// ==========================================
export async function supabaseGetStaffUserById(userId: number): Promise<StaffUserInfo | null> {
  const { data, error } = await supabase
    .from('users')
    .select('id, username, name, role, assigned_class, is_active')
    .eq('id', userId)
    .maybeSingle();

  if (error && isMissingUserColumnError(error)) {
    const { data: legacyData } = await supabase
      .from('users')
      .select('id, username, name, role')
      .eq('id', userId)
      .maybeSingle();
    if (!legacyData) return null;
    return {
      id: legacyData.id,
      username: legacyData.username,
      name: legacyData.name,
      role: legacyData.role === 'walikelas' ? 'walikelas' : 'admin',
      assigned_class: null,
      is_active: 1,
    };
  }

  if (error || !data) return null;
  return {
    id: data.id,
    username: data.username,
    name: data.name,
    role: data.role === 'walikelas' ? 'walikelas' : 'admin',
    assigned_class: data.assigned_class ?? null,
    is_active: typeof data.is_active === 'number' ? data.is_active : 1,
  };
}

export async function supabaseAuthLogin(
  username: string,
  password: string,
  createStaffToken?: (user: StaffUserInfo) => string
): Promise<StoreResult> {
  const cleanIdentifier = String(username || '').trim();
  if (!cleanIdentifier || !password) {
    return {
      statusCode: 400,
      body: { success: false, message: 'Username dan password wajib diisi.' },
    };
  }

  const { rows: candidateUsers, errorMessage } = await findStaffUsersByIdentifier(cleanIdentifier);
  if (errorMessage) {
    return {
      statusCode: 500,
      body: { success: false, message: `Gagal memeriksa akun: ${errorMessage}` },
    };
  }

  const matchedUsers = candidateUsers.filter((u) => bcrypt.compareSync(password, u.password_hash));

  if (matchedUsers.length > 1) {
    return {
      statusCode: 409,
      body: {
        success: false,
        message:
          'Ditemukan lebih dari satu akun dengan nama lengkap tersebut. Gunakan Username untuk login.',
      },
    };
  }

  const userRow = matchedUsers[0];
  if (!userRow) {
    return {
      statusCode: 401,
      body: { success: false, message: 'Username atau password salah.' },
    };
  }

  if (userRow.is_active === 0) {
    return {
      statusCode: 403,
      body: {
        success: false,
        message: 'Akun Anda sedang dinonaktifkan oleh Administrator Sekolah.',
      },
    };
  }

  const normalizedRole: 'admin' | 'walikelas' =
    userRow.role === 'walikelas' ? 'walikelas' : 'admin';
  const assignedClass = userRow.assigned_class ? String(userRow.assigned_class).trim() : null;

  if (normalizedRole === 'walikelas' && !assignedClass) {
    return {
      statusCode: 403,
      body: {
        success: false,
        message: 'Akun Wali Kelas belum memiliki kelas binaan. Hubungi Administrator.',
      },
    };
  }

  const safeUser: StaffUserInfo = {
    id: userRow.id,
    username: userRow.username,
    name: userRow.name,
    role: normalizedRole,
    assigned_class: assignedClass,
    is_active: typeof userRow.is_active === 'number' ? userRow.is_active : 1,
  };

  const token = createStaffToken ? createStaffToken(safeUser) : undefined;

  return {
    statusCode: 200,
    body: {
      success: true,
      message:
        normalizedRole === 'walikelas'
          ? `Login berhasil! Selamat datang, Wali Kelas ${assignedClass}.`
          : 'Login berhasil! Selamat datang Admin.',
      token,
      user: safeUser,
    },
  };
}

export async function supabaseChangeAdminPassword(
  userId: number,
  currentPassword: string,
  newPassword: string
): Promise<StoreResult> {
  if (!currentPassword || !newPassword) {
    return {
      statusCode: 400,
      body: { success: false, message: 'Password saat ini dan password baru wajib diisi.' },
    };
  }
  const cleanNewPassword = newPassword.trim();
  if (cleanNewPassword.length < 4) {
    return {
      statusCode: 400,
      body: { success: false, message: 'Password baru minimal 4 karakter.' },
    };
  }

  const { data: user, error: fetchErr } = await supabase
    .from('users')
    .select('id, username, password_hash')
    .eq('id', userId)
    .maybeSingle();

  if (fetchErr) {
    return { statusCode: 500, body: { success: false, message: fetchErr.message } };
  }
  if (!user) {
    return { statusCode: 404, body: { success: false, message: 'Akun pengguna tidak ditemukan.' } };
  }

  if (!bcrypt.compareSync(currentPassword, user.password_hash)) {
    return { statusCode: 401, body: { success: false, message: 'Password saat ini tidak sesuai.' } };
  }

  const newHash = bcrypt.hashSync(cleanNewPassword, 10);
  const { error: updateErr } = await supabase
    .from('users')
    .update({ password_hash: newHash })
    .eq('id', user.id);

  if (updateErr) {
    return { statusCode: 500, body: { success: false, message: updateErr.message } };
  }

  return {
    statusCode: 200,
    body: { success: true, message: 'Password akun berhasil diperbarui.' },
  };
}

export async function supabaseListWaliKelas(params: {
  q?: string;
  status?: string;
}): Promise<StoreResult> {
  const studentRows = await fetchAllRows<{ class_name: string }>('students', 'class_name');
  const classCountMap = new Map<string, number>();
  for (const s of studentRows) {
    const cls = String(s.class_name || '').trim();
    if (cls) {
      classCountMap.set(cls, (classCountMap.get(cls) || 0) + 1);
    }
  }

  const availableClasses = Array.from(classCountMap.keys()).sort((a, b) => a.localeCompare(b));
  const classOptions = availableClasses.map((name) => ({
    name,
    student_count: classCountMap.get(name) || 0,
  }));

  const { data: waliRows, error } = await supabase
    .from('users')
    .select('id, username, name, role, assigned_class, is_active, created_at')
    .eq('role', 'walikelas')
    .order('assigned_class', { ascending: true })
    .order('name', { ascending: true });

  if (error) {
    if (isMissingUserColumnError(error)) {
      return {
        statusCode: 200,
        body: {
          success: true,
          accounts: [],
          summary: { total: 0, active: 0, inactive: 0, covered_classes: 0 },
          classes: availableClasses,
          class_options: classOptions,
          schema_warning:
            'Kolom assigned_class / is_active belum ada pada tabel users di Supabase. Jalankan query migrasi SQL di Supabase SQL Editor agar akun Wali Kelas dapat disimpan.',
        },
      };
    }
    return { statusCode: 500, body: { success: false, message: error.message } };
  }

  const allAccounts = (waliRows || []).map((row) => ({
    id: row.id as number,
    username: String(row.username || ''),
    name: String(row.name || ''),
    role: 'walikelas' as const,
    assigned_class: String(row.assigned_class || ''),
    is_active: typeof row.is_active === 'number' ? row.is_active : 1,
    created_at: row.created_at as string | undefined,
    student_count: classCountMap.get(String(row.assigned_class || '')) || 0,
  }));

  const summary = {
    total: allAccounts.length,
    active: allAccounts.filter((a) => a.is_active === 1).length,
    inactive: allAccounts.filter((a) => a.is_active === 0).length,
    covered_classes: new Set(
      allAccounts.filter((a) => a.is_active === 1 && a.assigned_class).map((a) => a.assigned_class)
    ).size,
  };

  const qNeedle = String(params.q || '').trim().toLowerCase();
  const statusFilter = String(params.status || '').trim();

  const accounts = allAccounts.filter((acc) => {
    if (statusFilter === 'Aktif' && acc.is_active !== 1) return false;
    if (statusFilter === 'Nonaktif' && acc.is_active !== 0) return false;
    if (qNeedle) {
      const mName = acc.name.toLowerCase().includes(qNeedle);
      const mUser = acc.username.toLowerCase().includes(qNeedle);
      const mClass = acc.assigned_class.toLowerCase().includes(qNeedle);
      if (!mName && !mUser && !mClass) return false;
    }
    return true;
  });

  return {
    statusCode: 200,
    body: {
      success: true,
      accounts,
      summary,
      classes: availableClasses,
      class_options: classOptions,
    },
  };
}

export async function supabaseCreateWaliKelas(body: Record<string, unknown>): Promise<StoreResult> {
  const cleanName = String(body.name || '').trim();
  const cleanUsername = String(body.username || '').trim();
  const cleanClass = String(body.assigned_class || '').trim();
  const rawPassword = typeof body.password === 'string' ? body.password.trim() : '';
  const isActive = body.is_active === false || body.is_active === 0 ? 0 : 1;

  if (!cleanName || !cleanUsername || !cleanClass || !rawPassword) {
    return {
      statusCode: 400,
      body: {
        success: false,
        message: 'Nama Lengkap, Username Login, Kelas Binaan, dan Password wajib diisi.',
      },
    };
  }
  if (rawPassword.length < 4) {
    return {
      statusCode: 400,
      body: { success: false, message: 'Password akun Wali Kelas minimal 4 karakter.' },
    };
  }

  const [{ data: existingUser }, { data: existingStudentAcc }] = await Promise.all([
    supabase.from('users').select('id').ilike('username', cleanUsername).maybeSingle(),
    supabase.from('student_accounts').select('id').ilike('username', cleanUsername).maybeSingle(),
  ]);

  if (existingUser || existingStudentAcc) {
    return {
      statusCode: 400,
      body: {
        success: false,
        message: `Username "${cleanUsername}" sudah digunakan oleh akun lain.`,
      },
    };
  }

  const studentClasses = await fetchAllRows<{ class_name: string }>('students', 'class_name');
  const existingClasses = Array.from(
    new Set(studentClasses.map((s) => String(s.class_name || '').trim()).filter(Boolean))
  );

  if (existingClasses.length === 0) {
    return {
      statusCode: 400,
      body: {
        success: false,
        message: 'Belum ada data kelas siswa. Tambahkan siswa terlebih dahulu di menu Data Siswa.',
      },
    };
  }

  const matchedClass = existingClasses.find(
    (c) => c.trim().toLowerCase() === cleanClass.toLowerCase()
  );
  if (!matchedClass) {
    return {
      statusCode: 400,
      body: {
        success: false,
        message: `Kelas "${cleanClass}" belum ada di data siswa saat ini.`,
      },
    };
  }

  const passwordHash = bcrypt.hashSync(rawPassword, 10);
  const { data: inserted, error } = await supabase
    .from('users')
    .insert({
      username: cleanUsername,
      password_hash: passwordHash,
      name: cleanName,
      role: 'walikelas',
      assigned_class: matchedClass,
      is_active: isActive,
    })
    .select('id, username, name, role, assigned_class, is_active, created_at')
    .single();

  if (error || !inserted) {
    return {
      statusCode: 400,
      body: {
        success: false,
        message: isMissingUserColumnError(error)
          ? 'Kolom assigned_class / is_active belum ditambahkan pada tabel users di Supabase.'
          : error?.message || 'Gagal membuat akun Wali Kelas.',
      },
    };
  }

  return {
    statusCode: 201,
    body: {
      success: true,
      message: `Akun Wali Kelas untuk ${cleanName} (Kelas ${matchedClass}) berhasil dibuat.`,
      account: inserted,
    },
  };
}

export async function supabaseUpdateWaliKelas(
  rawId: string,
  body: Record<string, unknown>
): Promise<StoreResult> {
  const id = Number(rawId);
  if (!Number.isFinite(id) || id <= 0) {
    return { statusCode: 404, body: { success: false, message: 'Akun Wali Kelas tidak ditemukan.' } };
  }

  const { data: existing, error: fetchErr } = await supabase
    .from('users')
    .select('id, username, name, role, assigned_class, is_active')
    .eq('id', id)
    .eq('role', 'walikelas')
    .maybeSingle();

  if (fetchErr) {
    return { statusCode: 500, body: { success: false, message: fetchErr.message } };
  }
  if (!existing) {
    return { statusCode: 404, body: { success: false, message: 'Akun Wali Kelas tidak ditemukan.' } };
  }

  const nextName =
    typeof body.name === 'string' && body.name.trim() ? body.name.trim() : existing.name;
  const nextUsername =
    typeof body.username === 'string' && body.username.trim()
      ? body.username.trim()
      : existing.username;
  const requestedClass =
    typeof body.assigned_class === 'string' && body.assigned_class.trim()
      ? body.assigned_class.trim()
      : '';
  let nextClass = requestedClass || String(existing.assigned_class || '');

  if (!nextName || !nextUsername || !nextClass) {
    return {
      statusCode: 400,
      body: { success: false, message: 'Nama, Username, dan Kelas Binaan tidak boleh kosong.' },
    };
  }

  if (
    requestedClass &&
    requestedClass.toLowerCase() !== String(existing.assigned_class || '').trim().toLowerCase()
  ) {
    const studentClasses = await fetchAllRows<{ class_name: string }>('students', 'class_name');
    const existingClasses = Array.from(
      new Set(studentClasses.map((s) => String(s.class_name || '').trim()).filter(Boolean))
    );
    const matchedClass = existingClasses.find(
      (c) => c.trim().toLowerCase() === requestedClass.toLowerCase()
    );
    if (!matchedClass) {
      return {
        statusCode: 400,
        body: {
          success: false,
          message: `Kelas "${requestedClass}" belum ada di data siswa saat ini.`,
        },
      };
    }
    nextClass = matchedClass;
  }

  if (nextUsername.toLowerCase() !== existing.username.toLowerCase()) {
    const [{ data: dupUser }, { data: dupStudent }] = await Promise.all([
      supabase
        .from('users')
        .select('id')
        .ilike('username', nextUsername)
        .neq('id', id)
        .maybeSingle(),
      supabase.from('student_accounts').select('id').ilike('username', nextUsername).maybeSingle(),
    ]);

    if (dupUser || dupStudent) {
      return {
        statusCode: 400,
        body: {
          success: false,
          message: `Username "${nextUsername}" sudah digunakan oleh akun lain.`,
        },
      };
    }
  }

  const nextActive =
    typeof body.is_active === 'boolean'
      ? body.is_active
        ? 1
        : 0
      : typeof body.is_active === 'number'
      ? body.is_active
        ? 1
        : 0
      : typeof existing.is_active === 'number'
      ? existing.is_active
      : 1;

  const updatePayload: Record<string, unknown> = {
    name: nextName,
    username: nextUsername,
    assigned_class: nextClass,
    is_active: nextActive,
  };

  if (typeof body.password === 'string' && body.password.trim().length > 0) {
    const cleanPass = body.password.trim();
    if (cleanPass.length < 4) {
      return {
        statusCode: 400,
        body: { success: false, message: 'Password baru minimal 4 karakter.' },
      };
    }
    updatePayload.password_hash = bcrypt.hashSync(cleanPass, 10);
  }

  const { error: updateErr } = await supabase
    .from('users')
    .update(updatePayload)
    .eq('id', id)
    .eq('role', 'walikelas');

  if (updateErr) {
    return { statusCode: 400, body: { success: false, message: updateErr.message } };
  }

  return {
    statusCode: 200,
    body: { success: true, message: `Akun Wali Kelas ${nextName} berhasil diperbarui.` },
  };
}

export async function supabaseDeleteWaliKelas(rawId: string): Promise<StoreResult> {
  const id = Number(rawId);
  if (!Number.isFinite(id) || id <= 0) {
    return { statusCode: 404, body: { success: false, message: 'Akun Wali Kelas tidak ditemukan.' } };
  }

  const { data: deleted, error } = await supabase
    .from('users')
    .delete()
    .eq('id', id)
    .eq('role', 'walikelas')
    .select('id, name');

  if (error) {
    return { statusCode: 500, body: { success: false, message: error.message } };
  }
  if (!deleted || deleted.length === 0) {
    return { statusCode: 404, body: { success: false, message: 'Akun Wali Kelas tidak ditemukan.' } };
  }

  return {
    statusCode: 200,
    body: {
      success: true,
      message: `Akun Wali Kelas "${deleted[0].name}" berhasil dihapus.`,
    },
  };
}

// ==========================================
// 2. SETTINGS
// ==========================================
export async function supabaseGetSettings(): Promise<StoreResult> {
  const { data: rows, error } = await supabase.from('settings').select('key_name, value');
  if (error) {
    return { statusCode: 500, body: { success: false, message: error.message } };
  }

  const settings = parseSettingsFromRows(
    (rows || []) as Array<{ key_name: string; value: string }>
  );

  return { statusCode: 200, body: { success: true, settings } };
}

export async function supabaseUpdateSettings(payload: {
  late_cutoff_time?: string;
  school_name?: string;
  academic_year?: string;
  weekly_holidays?: unknown;
  holidays?: unknown;
  block_attendance_on_holiday?: unknown;
}): Promise<StoreResult> {
  const entries: Array<{ key_name: string; value: string }> = [];
  if (payload.late_cutoff_time) {
    entries.push({ key_name: 'late_cutoff_time', value: String(payload.late_cutoff_time) });
  }
  if (payload.school_name) {
    entries.push({ key_name: 'school_name', value: String(payload.school_name) });
  }
  if (payload.academic_year) {
    entries.push({ key_name: 'academic_year', value: String(payload.academic_year) });
  }
  if (payload.weekly_holidays !== undefined) {
    entries.push({
      key_name: 'weekly_holidays',
      value: JSON.stringify(parseWeeklyHolidays(payload.weekly_holidays)),
    });
  }
  if (payload.holidays !== undefined) {
    entries.push({
      key_name: 'holidays',
      value: JSON.stringify(parseHolidayEntries(payload.holidays)),
    });
  }
  if (payload.block_attendance_on_holiday !== undefined) {
    entries.push({
      key_name: 'block_attendance_on_holiday',
      value: parseBlockOnHoliday(payload.block_attendance_on_holiday) ? 'true' : 'false',
    });
  }

  if (entries.length > 0) {
    const { error } = await supabase
      .from('settings')
      .upsert(entries, { onConflict: 'key_name' });
    if (error) {
      return { statusCode: 500, body: { success: false, message: error.message } };
    }
  }

  const refreshed = await supabaseGetSettings();
  return {
    statusCode: 200,
    body: {
      success: true,
      message: 'Pengaturan berhasil diperbarui.',
      settings: refreshed.body.settings,
    },
  };
}

// ==========================================
// 3. STUDENTS CRUD & FACE DESCRIPTORS
// ==========================================
export async function supabaseListStudents(params: {
  q?: string;
  class_name?: string;
  scopedClass?: string | null;
}): Promise<StoreResult> {
  const [students, faceRows, accountRows] = await Promise.all([
    fetchAllRows<StudentRow>(
      'students',
      'id, nis, name, gender, class_name, photo_url, phone, address, created_at',
      { column: 'name', ascending: true }
    ),
    fetchAllRows<{ student_id: number }>('face_data', 'student_id'),
    fetchAllRows<{ id: number; student_id: number; username: string; is_active: number }>(
      'student_accounts',
      'id, student_id, username, is_active'
    ),
  ]);

  const faceCountMap = new Map<number, number>();
  for (const row of faceRows) {
    faceCountMap.set(row.student_id, (faceCountMap.get(row.student_id) || 0) + 1);
  }

  const accountMap = new Map<number, { id: number; username: string; is_active: number }>();
  for (const acc of accountRows) {
    accountMap.set(acc.student_id, acc);
  }

  const legacyFacePhotoIds = students
    .filter((s) => typeof s.photo_url === 'string' && s.photo_url.startsWith('data:image/'))
    .map((s) => s.id);
  if (legacyFacePhotoIds.length > 0) {
    for (let i = 0; i < legacyFacePhotoIds.length; i += 200) {
      await supabase
        .from('students')
        .update({ photo_url: null })
        .in('id', legacyFacePhotoIds.slice(i, i + 200));
    }
  }

  const scoped = params.scopedClass ? String(params.scopedClass).trim() : '';
  const classes = scoped
    ? [scoped]
    : Array.from(
        new Set(students.map((s) => s.class_name).filter((c) => Boolean(c && c.trim())))
      ).sort((a, b) => a.localeCompare(b));

  const qNeedle = String(params.q || '').trim().toLowerCase();
  const classFilter = scoped || String(params.class_name || '').trim();

  const enriched = students
    .map((s) => {
      const acc = accountMap.get(s.id);
      const cleanPhotoUrl =
        typeof s.photo_url === 'string' && s.photo_url.startsWith('data:image/')
          ? null
          : s.photo_url;
      return {
        ...s,
        photo_url: cleanPhotoUrl,
        face_samples_count: faceCountMap.get(s.id) || 0,
        account_id: acc ? acc.id : null,
        account_username: acc ? acc.username : null,
        account_is_active: acc ? acc.is_active : null,
      };
    })
    .filter((s) => {
      if (classFilter && classFilter !== 'Semua Kelas' && s.class_name !== classFilter) {
        return false;
      }
      if (qNeedle) {
        const matchName = s.name.toLowerCase().includes(qNeedle);
        const matchNis = s.nis.toLowerCase().includes(qNeedle);
        const matchUser = (s.account_username || '').toLowerCase().includes(qNeedle);
        if (!matchName && !matchNis && !matchUser) return false;
      }
      return true;
    });

  return {
    statusCode: 200,
    body: {
      success: true,
      students: enriched,
      classes,
    },
  };
}

export async function supabaseGetStudentDescriptors(
  scopedClass?: string | null
): Promise<StoreResult> {
  const [students, faceRows] = await Promise.all([
    fetchAllRows<{
      id: number;
      nis: string;
      name: string;
      gender: string;
      class_name: string;
      photo_url: string | null;
    }>('students', 'id, nis, name, gender, class_name, photo_url'),
    fetchAllRows<{ student_id: number; descriptor: string }>('face_data', 'student_id, descriptor'),
  ]);

  const scoped = scopedClass ? String(scopedClass).trim() : '';

  const descriptorMap = new Map<number, number[][]>();
  for (const row of faceRows) {
    try {
      const parsed = JSON.parse(row.descriptor);
      if (Array.isArray(parsed)) {
        const list = descriptorMap.get(row.student_id) || [];
        list.push(parsed);
        descriptorMap.set(row.student_id, list);
      }
    } catch {
      // Ignore malformed descriptor row
    }
  }

  const descriptorsData: Array<{
    student_id: number;
    student_name: string;
    nis: string;
    class_name: string;
    photo_url?: string;
    descriptors: number[][];
  }> = [];

  for (const student of students) {
    if (scoped && student.class_name !== scoped) {
      continue;
    }
    const parsedDescriptors = descriptorMap.get(student.id);
    if (parsedDescriptors && parsedDescriptors.length > 0) {
      descriptorsData.push({
        student_id: student.id,
        student_name: student.name,
        nis: student.nis,
        class_name: student.class_name,
        photo_url: student.photo_url || undefined,
        descriptors: parsedDescriptors,
      });
    }
  }

  return { statusCode: 200, body: { success: true, data: descriptorsData } };
}

export async function supabaseGetStudentById(
  rawId: string,
  scopedClass?: string | null
): Promise<StoreResult> {
  const id = Number(rawId);
  if (!Number.isFinite(id)) {
    return { statusCode: 404, body: { success: false, message: 'Data siswa tidak ditemukan.' } };
  }

  const [{ data: studentRow, error: studentErr }, { count: faceCount }, { data: accountRow }, { data: recentAttendances }] =
    await Promise.all([
      supabase
        .from('students')
        .select('id, nis, name, gender, class_name, photo_url, phone, address, created_at')
        .eq('id', id)
        .maybeSingle(),
      supabase.from('face_data').select('id', { count: 'exact', head: true }).eq('student_id', id),
      supabase
        .from('student_accounts')
        .select('id, username, is_active')
        .eq('student_id', id)
        .maybeSingle(),
      supabase
        .from('attendances')
        .select('date, time, status, method, notes')
        .eq('student_id', id)
        .order('date', { ascending: false })
        .limit(10),
    ]);

  if (studentErr) {
    return { statusCode: 500, body: { success: false, message: studentErr.message } };
  }
  if (!studentRow) {
    return { statusCode: 404, body: { success: false, message: 'Data siswa tidak ditemukan.' } };
  }
  if (scopedClass && studentRow.class_name !== scopedClass) {
    return {
      statusCode: 403,
      body: {
        success: false,
        message: `Akses ditolak. Siswa ini berada di kelas ${studentRow.class_name}, bukan kelas binaan Anda (${scopedClass}).`,
      },
    };
  }

  return {
    statusCode: 200,
    body: {
      success: true,
      student: {
        ...studentRow,
        face_samples_count: faceCount || 0,
        account_id: accountRow ? accountRow.id : null,
        account_username: accountRow ? accountRow.username : null,
        account_is_active: accountRow ? accountRow.is_active : null,
      },
      recentAttendances: recentAttendances || [],
    },
  };
}

export async function supabaseCreateStudent(
  body: Record<string, unknown>,
  scopedClass?: string | null
): Promise<StoreResult> {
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
  } = body;

  const effectiveClass = scopedClass
    ? String(class_name || scopedClass).trim()
    : String(class_name || '').trim();

  if (!nis || !name || !gender || !effectiveClass) {
    return {
      statusCode: 400,
      body: { success: false, message: 'NIS, Nama, Jenis Kelamin, dan Kelas wajib diisi.' },
    };
  }

  if (scopedClass && effectiveClass !== scopedClass) {
    return {
      statusCode: 403,
      body: {
        success: false,
        message: `Wali Kelas hanya dapat menambahkan siswa untuk kelas binaan (${scopedClass}).`,
      },
    };
  }

  const cleanNis = String(nis).trim();
  const { data: existingNis } = await supabase
    .from('students')
    .select('id')
    .eq('nis', cleanNis)
    .maybeSingle();

  if (existingNis) {
    return {
      statusCode: 400,
      body: { success: false, message: `Siswa dengan NIS ${cleanNis} sudah terdaftar.` },
    };
  }

  const shouldCreateAccount = Boolean(create_account);
  const cleanAccountUser = String(account_username || name || '').trim();
  const rawAccountPass = typeof account_password === 'string' ? account_password.trim() : '';
  const cleanAccountPass = rawAccountPass || DEFAULT_STUDENT_PASSWORD;

  if (shouldCreateAccount) {
    if (!cleanAccountUser) {
      return {
        statusCode: 400,
        body: {
          success: false,
          message: 'Username login wajib diisi jika membuat akun sekaligus.',
        },
      };
    }
    if (cleanAccountPass.length < 4) {
      return {
        statusCode: 400,
        body: {
          success: false,
          message: 'Password akun siswa minimal 4 karakter.',
        },
      };
    }

    const [{ data: duplicateUser }, { data: duplicateStaff }] = await Promise.all([
      supabase.from('student_accounts').select('id').ilike('username', cleanAccountUser).maybeSingle(),
      supabase.from('users').select('id').ilike('username', cleanAccountUser).maybeSingle(),
    ]);

    if (duplicateUser || duplicateStaff) {
      return {
        statusCode: 400,
        body: {
          success: false,
          message: `Username "${cleanAccountUser}" sudah digunakan oleh akun lain.`,
        },
      };
    }
  }

  const { data: insertedStudent, error: insertErr } = await supabase
    .from('students')
    .insert({
      nis: cleanNis,
      name: String(name).trim(),
      gender: gender === 'P' ? 'P' : 'L',
      class_name: effectiveClass,
      photo_url: photo_url ? String(photo_url) : null,
      phone: phone ? String(phone) : null,
      address: address ? String(address) : null,
    })
    .select('id')
    .single();

  if (insertErr || !insertedStudent) {
    return {
      statusCode: 400,
      body: { success: false, message: insertErr?.message || 'Gagal menambahkan data siswa.' },
    };
  }

  const newStudentId = insertedStudent.id as number;

  try {
    if (Array.isArray(descriptors) && descriptors.length > 0) {
      const faceRows = descriptors.map((desc, idx) => ({
        student_id: newStudentId,
        descriptor: JSON.stringify(desc),
        sample_index: idx + 1,
      }));
      await insertInBatches('face_data', faceRows);
    }

    if (shouldCreateAccount) {
      const passwordHash = bcrypt.hashSync(cleanAccountPass, 10);
      const { error: accErr } = await supabase.from('student_accounts').insert({
        student_id: newStudentId,
        username: cleanAccountUser,
        password_hash: passwordHash,
        is_active: account_is_active ? 1 : 0,
      });
      if (accErr) {
        throw new Error(accErr.message);
      }
    }
  } catch (childErr: unknown) {
    await supabase.from('students').delete().eq('id', newStudentId);
    const msg = childErr instanceof Error ? childErr.message : 'Gagal menyimpan relasi siswa.';
    return { statusCode: 400, body: { success: false, message: msg } };
  }

  return {
    statusCode: 201,
    body: {
      success: true,
      message: shouldCreateAccount
        ? `Data siswa dan akun login "${cleanAccountUser}" berhasil ditambahkan.`
        : 'Data siswa berhasil ditambahkan.',
      student_id: newStudentId,
    },
  };
}

export async function supabaseUpdateStudent(
  rawId: string,
  body: Record<string, unknown>,
  scopedClass?: string | null
): Promise<StoreResult> {
  const id = Number(rawId);
  const { nis, name, gender, class_name, photo_url, phone, address } = body;

  const effectiveClass = scopedClass
    ? String(class_name || scopedClass).trim()
    : String(class_name || '').trim();

  if (!nis || !name || !gender || !effectiveClass) {
    return {
      statusCode: 400,
      body: { success: false, message: 'NIS, Nama, Jenis Kelamin, dan Kelas wajib diisi.' },
    };
  }

  if (scopedClass) {
    const { data: targetStudent } = await supabase
      .from('students')
      .select('id, class_name')
      .eq('id', id)
      .maybeSingle();
    if (!targetStudent) {
      return { statusCode: 404, body: { success: false, message: 'Data siswa tidak ditemukan.' } };
    }
    if (targetStudent.class_name !== scopedClass) {
      return {
        statusCode: 403,
        body: {
          success: false,
          message: `Akses ditolak. Siswa berada di kelas ${targetStudent.class_name}, bukan kelas binaan Anda (${scopedClass}).`,
        },
      };
    }
    if (effectiveClass !== scopedClass) {
      return {
        statusCode: 403,
        body: {
          success: false,
          message: `Wali Kelas tidak diperbolehkan memindahkan siswa ke kelas lain (${effectiveClass}).`,
        },
      };
    }
  }

  const cleanNis = String(nis).trim();
  const { data: existing } = await supabase
    .from('students')
    .select('id')
    .eq('nis', cleanNis)
    .neq('id', id)
    .maybeSingle();

  if (existing) {
    return {
      statusCode: 400,
      body: { success: false, message: `NIS ${cleanNis} sudah digunakan oleh siswa lain.` },
    };
  }

  const { data: updated, error } = await supabase
    .from('students')
    .update({
      nis: cleanNis,
      name: String(name).trim(),
      gender: gender === 'P' ? 'P' : 'L',
      class_name: effectiveClass,
      photo_url: photo_url ? String(photo_url) : null,
      phone: phone ? String(phone) : null,
      address: address ? String(address) : null,
    })
    .eq('id', id)
    .select('id');

  if (error) {
    return { statusCode: 400, body: { success: false, message: error.message } };
  }
  if (!updated || updated.length === 0) {
    return { statusCode: 404, body: { success: false, message: 'Data siswa tidak ditemukan.' } };
  }

  return {
    statusCode: 200,
    body: { success: true, message: 'Data siswa berhasil diperbarui.' },
  };
}

export async function supabaseDeleteStudent(
  rawId: string,
  scopedClass?: string | null
): Promise<StoreResult> {
  const id = Number(rawId);

  if (scopedClass) {
    const { data: targetStudent } = await supabase
      .from('students')
      .select('id, class_name')
      .eq('id', id)
      .maybeSingle();
    if (!targetStudent) {
      return { statusCode: 404, body: { success: false, message: 'Data siswa tidak ditemukan.' } };
    }
    if (targetStudent.class_name !== scopedClass) {
      return {
        statusCode: 403,
        body: {
          success: false,
          message: `Akses ditolak. Siswa berada di kelas ${targetStudent.class_name}, bukan kelas binaan Anda (${scopedClass}).`,
        },
      };
    }
  }

  const { data: deleted, error } = await supabase
    .from('students')
    .delete()
    .eq('id', id)
    .select('id');

  if (error) {
    return { statusCode: 500, body: { success: false, message: error.message } };
  }
  if (!deleted || deleted.length === 0) {
    return { statusCode: 404, body: { success: false, message: 'Data siswa tidak ditemukan.' } };
  }

  return {
    statusCode: 200,
    body: {
      success: true,
      message: 'Data siswa dan seluruh relasi riwayat berhasil dihapus.',
    },
  };
}

export async function supabaseDeleteStudentsBulk(params: {
  mode?: string;
  ids?: unknown[];
  q?: string;
  class_name?: string;
  scopedClass?: string | null;
}): Promise<StoreResult> {
  const scopedClass = params.scopedClass || null;

  if (params.mode === 'all') {
    if (scopedClass) {
      return {
        statusCode: 403,
        body: {
          success: false,
          message: 'Wali Kelas tidak diperbolehkan menghapus seluruh data siswa sekolah.',
        },
      };
    }
    const { data: allRows, error: fetchErr } = await supabase.from('students').select('id');
    if (fetchErr) {
      return { statusCode: 500, body: { success: false, message: fetchErr.message } };
    }
    const totalCount = (allRows || []).length;
    const { error: delErr } = await supabase.from('students').delete().neq('id', 0);
    if (delErr) {
      return { statusCode: 500, body: { success: false, message: delErr.message } };
    }
    return {
      statusCode: 200,
      body: {
        success: true,
        deleted_count: totalCount,
        message: `Seluruh data siswa (${totalCount} siswa) berhasil dihapus.`,
      },
    };
  }

  let targetIds: number[] = [];
  if (params.mode === 'selected') {
    targetIds = Array.isArray(params.ids)
      ? Array.from(
          new Set(params.ids.map((v) => Number(v)).filter((n) => Number.isFinite(n) && n > 0))
        )
      : [];
    if (targetIds.length === 0) {
      return {
        statusCode: 400,
        body: { success: false, message: 'Pilih minimal 1 data siswa yang ingin dihapus.' },
      };
    }

    if (scopedClass) {
      const { data: selectedRows, error: selErr } = await supabase
        .from('students')
        .select('id, class_name')
        .in('id', targetIds);
      if (selErr) {
        return { statusCode: 500, body: { success: false, message: selErr.message } };
      }
      const forbidden = (selectedRows || []).some((row) => row.class_name !== scopedClass);
      if (forbidden) {
        return {
          statusCode: 403,
          body: {
            success: false,
            message: `Terdapat siswa dari kelas lain. Wali Kelas hanya dapat menghapus siswa kelas ${scopedClass}.`,
          },
        };
      }
    }
  } else {
    const listRes = await supabaseListStudents({
      q: params.q,
      class_name: params.class_name,
      scopedClass,
    });
    const matched = (listRes.body.students as Array<{ id: number }>) || [];
    targetIds = matched.map((s) => s.id);
  }

  let deletedCount = 0;
  for (let i = 0; i < targetIds.length; i += 200) {
    const chunk = targetIds.slice(i, i + 200);
    const { data, error } = await supabase
      .from('students')
      .delete()
      .in('id', chunk)
      .select('id');
    if (error) {
      return { statusCode: 500, body: { success: false, message: error.message } };
    }
    deletedCount += (data || []).length;
  }

  return {
    statusCode: 200,
    body: {
      success: true,
      deleted_count: deletedCount,
      message: `${deletedCount} data siswa beserta relasi terkait berhasil dihapus.`,
    },
  };
}

export async function supabaseImportStudents(
  body: Record<string, unknown>,
  scopedClass?: string | null
): Promise<StoreResult> {
  const { rows, create_accounts = false } = body || {};

  if (!Array.isArray(rows) || rows.length === 0) {
    return {
      statusCode: 400,
      body: {
        success: false,
        message: 'Data siswa yang diimpor kosong atau tidak valid.',
      },
    };
  }

  const normalizeGender = (val: unknown): 'L' | 'P' | null => {
    const raw = String(val ?? '').trim().toLowerCase();
    if (['l', 'laki-laki', 'laki', 'lk', 'male', 'm', 'pria'].includes(raw)) return 'L';
    if (['p', 'perempuan', 'pr', 'wanita', 'female', 'f'].includes(raw)) return 'P';
    return null;
  };

  const [existingStudents, existingAccounts] = await Promise.all([
    fetchAllRows<{ nis: string }>('students', 'nis'),
    fetchAllRows<{ username: string }>('student_accounts', 'username'),
  ]);

  const existingNisSet = new Set(existingStudents.map((r) => r.nis.trim().toLowerCase()));
  const existingUsernameSet = new Set(existingAccounts.map((r) => r.username.trim().toLowerCase()));

  const seenImportNis = new Set<string>();
  const validEntries: Array<{
    nis: string;
    name: string;
    gender: 'L' | 'P';
    class_name: string;
    photo_url: null;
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
      photo_url: null,
      phone,
      address,
    });
  });

  if (validEntries.length === 0) {
    return {
      statusCode: 400,
      body: {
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
      },
    };
  }

  const insertedStudents: Array<{ id: number; nis: string; name: string }> = [];
  for (let i = 0; i < validEntries.length; i += 200) {
    const chunk = validEntries.slice(i, i + 200);
    const { data, error } = await supabase
      .from('students')
      .insert(chunk)
      .select('id, nis, name');
    if (error) {
      return {
        statusCode: 400,
        body: { success: false, message: `Gagal mengimpor siswa: ${error.message}` },
      };
    }
    insertedStudents.push(...((data || []) as Array<{ id: number; nis: string; name: string }>));
  }

  const shouldCreateAccounts = Boolean(create_accounts);
  let accountsCreatedCount = 0;

  if (shouldCreateAccounts && insertedStudents.length > 0) {
    const defaultPasswordHash = bcrypt.hashSync(DEFAULT_STUDENT_PASSWORD, 10);
    const accountsToInsert: Array<{
      student_id: number;
      username: string;
      password_hash: string;
      is_active: number;
    }> = [];

    for (const s of insertedStudents) {
      const cleanAccountUsername = s.name.trim();
      const usernameKey = cleanAccountUsername.toLowerCase();
      if (cleanAccountUsername && !existingUsernameSet.has(usernameKey)) {
        existingUsernameSet.add(usernameKey);
        accountsToInsert.push({
          student_id: s.id,
          username: cleanAccountUsername,
          password_hash: defaultPasswordHash,
          is_active: 1,
        });
      }
    }

    if (accountsToInsert.length > 0) {
      await insertInBatches('student_accounts', accountsToInsert);
      accountsCreatedCount = accountsToInsert.length;
    }
  }

  return {
    statusCode: 201,
    body: {
      success: true,
      message:
        `${insertedStudents.length} data siswa berhasil diimpor` +
        (shouldCreateAccounts ? ` (${accountsCreatedCount} akun login dibuat)` : '') +
        (skippedItems.length > 0 ? `, ${skippedItems.length} duplikat dilewati.` : '.'),
      imported_count: insertedStudents.length,
      skipped_count: skippedItems.length,
      accounts_created_count: accountsCreatedCount,
      skipped_items: skippedItems,
      errors,
    },
  };
}

export async function supabaseSaveFaceSamples(
  rawStudentId: string,
  body: Record<string, unknown>,
  scopedClass?: string | null
): Promise<StoreResult> {
  const studentId = Number(rawStudentId);
  const { descriptors } = body;

  if (scopedClass) {
    const { data: targetStudent } = await supabase
      .from('students')
      .select('id, class_name')
      .eq('id', studentId)
      .maybeSingle();
    if (!targetStudent) {
      return { statusCode: 404, body: { success: false, message: 'Data siswa tidak ditemukan.' } };
    }
    if (targetStudent.class_name !== scopedClass) {
      return {
        statusCode: 403,
        body: {
          success: false,
          message: `Akses ditolak. Siswa berada di kelas ${targetStudent.class_name}, bukan kelas binaan Anda (${scopedClass}).`,
        },
      };
    }
  }

  if (!Array.isArray(descriptors) || descriptors.length === 0) {
    return {
      statusCode: 400,
      body: { success: false, message: 'Sampel wajah tidak valid.' },
    };
  }

  const { error: delErr } = await supabase.from('face_data').delete().eq('student_id', studentId);
  if (delErr) {
    return { statusCode: 500, body: { success: false, message: delErr.message } };
  }

  const faceRows = descriptors.map((desc, idx) => ({
    student_id: studentId,
    descriptor: JSON.stringify(desc),
    sample_index: idx + 1,
  }));
  await insertInBatches('face_data', faceRows);

  return {
    statusCode: 200,
    body: {
      success: true,
      message: `${descriptors.length} sampel wajah berhasil didaftarkan.`,
    },
  };
}

// ==========================================
// 4. ATTENDANCE
// ==========================================
interface JoinedAttendanceRow extends AttendanceRow {
  students: {
    name: string;
    nis: string;
    class_name: string;
    photo_url: string | null;
    gender: 'L' | 'P';
  } | null;
}

async function queryFilteredAttendances(params: {
  date?: string;
  startDate?: string;
  endDate?: string;
  class_name?: string;
  q?: string;
  status?: string;
  scopedClass?: string | null;
}) {
  const pageSize = 1000;
  let from = 0;
  const rows: JoinedAttendanceRow[] = [];

  while (true) {
    let query = supabase
      .from('attendances')
      .select(
        'id, student_id, date, time, status, method, notes, created_at, students!inner(name, nis, class_name, photo_url, gender)'
      )
      .order('date', { ascending: false })
      .order('time', { ascending: false })
      .range(from, from + pageSize - 1);

    if (params.date) {
      query = query.eq('date', params.date);
    } else if (params.startDate && params.endDate) {
      query = query.gte('date', params.startDate).lte('date', params.endDate);
    }

    if (params.status && params.status !== 'Semua Status') {
      query = query.eq('status', params.status);
    }

    if (params.scopedClass) {
      query = query.eq('students.class_name', params.scopedClass);
    }

    const { data, error } = await query;
    if (error) {
      throw new Error(error.message);
    }
    const batch = (data || []) as unknown as JoinedAttendanceRow[];
    rows.push(...batch);
    if (batch.length < pageSize) break;
    from += pageSize;
  }

  const classFilter = params.scopedClass || String(params.class_name || '').trim();
  const qNeedle = String(params.q || '').trim().toLowerCase();

  return rows
    .map((row) => {
      const s = row.students;
      return {
        id: row.id,
        student_id: row.student_id,
        date: row.date,
        time: row.time,
        status: row.status,
        method: row.method,
        notes: row.notes,
        created_at: row.created_at,
        student_name: s?.name || '',
        nis: s?.nis || '',
        class_name: s?.class_name || '',
        photo_url: s?.photo_url || null,
        gender: s?.gender || 'L',
      };
    })
    .filter((item) => {
      if (classFilter && classFilter !== 'Semua Kelas' && item.class_name !== classFilter) {
        return false;
      }
      if (qNeedle) {
        const matchName = item.student_name.toLowerCase().includes(qNeedle);
        const matchNis = item.nis.toLowerCase().includes(qNeedle);
        if (!matchName && !matchNis) return false;
      }
      return true;
    });
}

export async function supabaseListAttendance(params: {
  date?: string;
  startDate?: string;
  endDate?: string;
  class_name?: string;
  q?: string;
  status?: string;
  scopedClass?: string | null;
}): Promise<StoreResult> {
  const attendances = await queryFilteredAttendances(params);
  return { statusCode: 200, body: { success: true, attendances } };
}

export async function supabaseCreateAttendance(
  body: Record<string, unknown>,
  staff?: StaffUserInfo
): Promise<StoreResult> {
  const { student_id, status: requestedStatus, method = 'face', notes = '', date: requestedDate } =
    body;

  if (!student_id) {
    return {
      statusCode: 400,
      body: { success: false, message: 'ID Siswa wajib disertakan.' },
    };
  }

  const studentIdNum = Number(student_id);
  const { data: student, error: studentErr } = await supabase
    .from('students')
    .select('id, name, nis, class_name, photo_url')
    .eq('id', studentIdNum)
    .maybeSingle();

  if (studentErr) {
    return { statusCode: 500, body: { success: false, message: studentErr.message } };
  }
  if (!student) {
    return { statusCode: 404, body: { success: false, message: 'Siswa tidak ditemukan.' } };
  }

  if (
    staff?.role === 'walikelas' &&
    staff.assigned_class &&
    student.class_name !== staff.assigned_class
  ) {
    return {
      statusCode: 403,
      body: {
        success: false,
        message: `Akses ditolak. ${student.name} berada di kelas ${student.class_name}, bukan kelas binaan Anda (${staff.assigned_class}).`,
      },
    };
  }

  const now = new Date();
  const cleanRequestedDate = typeof requestedDate === 'string' ? requestedDate.trim() : '';
  if (cleanRequestedDate && !/^\d{4}-\d{2}-\d{2}$/.test(cleanRequestedDate)) {
    return {
      statusCode: 400,
      body: { success: false, message: 'Format tanggal tidak valid (YYYY-MM-DD).' },
    };
  }

  const dateStr = cleanRequestedDate || getWIBDateString(now);
  const timeStr = getWIBTimeString(now);

  // Load settings to check holiday status and late cutoff time
  const { data: settingRows } = await supabase.from('settings').select('key_name, value');
  const parsedSettings = parseSettingsFromRows(
    (settingRows || []) as Array<{ key_name: string; value: string }>
  );

  const holidayInfo = checkDateHoliday(dateStr, parsedSettings);
  if (holidayInfo.isHoliday && holidayInfo.blockAttendance) {
    return {
      statusCode: 403,
      body: {
        success: false,
        isHoliday: true,
        holidayName: holidayInfo.name,
        message: `Presensi ditutup karena tanggal ${dateStr} adalah hari libur (${holidayInfo.name}). Anda dapat membuka kunci presensi hari libur di menu Pengaturan & Backup → Hari Libur.`,
      },
    };
  }

  const { data: existing } = await supabase
    .from('attendances')
    .select('id, time, status, method')
    .eq('student_id', student.id)
    .eq('date', dateStr)
    .maybeSingle();

  if (existing) {
    return {
      statusCode: 409,
      body: {
        success: false,
        message: `${student.name} (NIS: ${student.nis}) sudah memiliki catatan absensi pada tanggal ${dateStr} (pukul ${existing.time}, status "${existing.status}").`,
        isDuplicate: true,
        existing,
      },
    };
  }

  let finalStatus: 'Hadir' | 'Terlambat' | 'Izin' | 'Sakit' = 'Hadir';
  if (requestedStatus === 'Izin') {
    finalStatus = 'Izin';
  } else if (requestedStatus === 'Sakit') {
    finalStatus = 'Sakit';
  } else if (requestedStatus === 'Hadir' || requestedStatus === 'Terlambat') {
    finalStatus = requestedStatus;
  } else {
    const cutoff = parsedSettings.late_cutoff_time || '07:15';
    const currentHHMM = timeStr.slice(0, 5);
    finalStatus = currentHHMM > cutoff ? 'Terlambat' : 'Hadir';
  }

  const actorLabel =
    staff?.role === 'walikelas' ? `Wali Kelas (${staff.name})` : 'Admin';
  const cleanMethod: 'face' | 'manual' = method === 'manual' ? 'manual' : 'face';
  const defaultNotes =
    cleanMethod === 'face'
      ? 'Presensi AI Wajah'
      : finalStatus === 'Izin'
      ? `Izin (dicatat manual oleh ${actorLabel})`
      : finalStatus === 'Sakit'
      ? `Sakit (dicatat manual oleh ${actorLabel})`
      : `Presensi Manual ${actorLabel}`;

  const finalNotes = String(notes || '').trim() || defaultNotes;

  const { data: inserted, error: insertErr } = await supabase
    .from('attendances')
    .insert({
      student_id: student.id,
      date: dateStr,
      time: timeStr,
      status: finalStatus,
      method: cleanMethod,
      notes: finalNotes,
    })
    .select('id')
    .single();

  if (insertErr) {
    if (insertErr.code === '23505') {
      return {
        statusCode: 409,
        body: {
          success: false,
          message: `${student.name} (NIS: ${student.nis}) sudah memiliki catatan absensi pada tanggal ${dateStr}.`,
          isDuplicate: true,
        },
      };
    }
    return { statusCode: 400, body: { success: false, message: insertErr.message } };
  }

  return {
    statusCode: 201,
    body: {
      success: true,
      message: `Absensi ${student.name} (${dateStr}) berhasil dicatat sebagai "${finalStatus}".`,
      record: {
        id: inserted.id,
        student_id: student.id,
        student_name: student.name,
        nis: student.nis,
        class_name: student.class_name,
        photo_url: student.photo_url,
        date: dateStr,
        time: timeStr,
        status: finalStatus,
        method: cleanMethod,
        notes: finalNotes,
      },
    },
  };
}

export async function supabaseDeleteAttendanceById(
  rawId: string,
  scopedClass?: string | null
): Promise<StoreResult> {
  const id = Number(rawId);

  if (scopedClass) {
    const { data: targetRow } = await supabase
      .from('attendances')
      .select('id, students!inner(class_name)')
      .eq('id', id)
      .maybeSingle();

    if (!targetRow) {
      return { statusCode: 404, body: { success: false, message: 'Data absensi tidak ditemukan.' } };
    }
    const rowStudent = (targetRow as unknown as { students?: { class_name?: string } | null }).students;
    if (rowStudent?.class_name !== scopedClass) {
      return {
        statusCode: 403,
        body: {
          success: false,
          message: `Akses ditolak. Wali Kelas hanya dapat menghapus absensi kelas ${scopedClass}.`,
        },
      };
    }
  }

  const { data: deleted, error } = await supabase
    .from('attendances')
    .delete()
    .eq('id', id)
    .select('id');

  if (error) {
    return { statusCode: 500, body: { success: false, message: error.message } };
  }
  if (!deleted || deleted.length === 0) {
    return { statusCode: 404, body: { success: false, message: 'Data absensi tidak ditemukan.' } };
  }

  return {
    statusCode: 200,
    body: {
      success: true,
      deleted_count: deleted.length,
      message: '1 catatan absensi berhasil dihapus.',
    },
  };
}

export async function supabaseDeleteAttendanceBulk(params: {
  mode?: string;
  ids?: unknown[];
  date?: string;
  startDate?: string;
  endDate?: string;
  class_name?: string;
  status?: string;
  q?: string;
  scopedClass?: string | null;
}): Promise<StoreResult> {
  const scopedClass = params.scopedClass || null;

  if (params.mode === 'all') {
    if (scopedClass) {
      return {
        statusCode: 403,
        body: {
          success: false,
          message: 'Wali Kelas tidak diperbolehkan menghapus seluruh data absensi sekolah.',
        },
      };
    }
    const { data: allRows, error: fetchErr } = await supabase
      .from('attendances')
      .select('id');
    if (fetchErr) {
      return { statusCode: 500, body: { success: false, message: fetchErr.message } };
    }
    const totalCount = (allRows || []).length;
    const { error: delErr } = await supabase.from('attendances').delete().neq('id', 0);
    if (delErr) {
      return { statusCode: 500, body: { success: false, message: delErr.message } };
    }
    return {
      statusCode: 200,
      body: {
        success: true,
        deleted_count: totalCount,
        message: `Seluruh data absensi (${totalCount} catatan) berhasil dihapus.`,
      },
    };
  }

  let ids: number[] = [];
  if (params.mode === 'selected') {
    ids = Array.isArray(params.ids)
      ? Array.from(
          new Set(params.ids.map((v) => Number(v)).filter((n) => Number.isFinite(n) && n > 0))
        )
      : [];
    if (ids.length === 0) {
      return {
        statusCode: 400,
        body: { success: false, message: 'Pilih minimal 1 data absensi yang ingin dihapus.' },
      };
    }
    if (scopedClass) {
      const { data: selectedRows, error: selErr } = await supabase
        .from('attendances')
        .select('id, students!inner(class_name)')
        .in('id', ids);
      if (selErr) {
        return { statusCode: 500, body: { success: false, message: selErr.message } };
      }
      const forbidden = (
        (selectedRows || []) as unknown as Array<{ students?: { class_name?: string } | null }>
      ).some((r) => r.students?.class_name !== scopedClass);
      if (forbidden) {
        return {
          statusCode: 403,
          body: {
            success: false,
            message: `Terdapat absensi kelas lain. Wali Kelas hanya dapat menghapus absensi kelas ${scopedClass}.`,
          },
        };
      }
    }
  } else {
    const matched = await queryFilteredAttendances(params);
    ids = matched.map((m) => m.id);
  }

  let deletedCount = 0;

  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const { data, error } = await supabase
      .from('attendances')
      .delete()
      .in('id', chunk)
      .select('id');
    if (error) {
      return { statusCode: 500, body: { success: false, message: error.message } };
    }
    deletedCount += (data || []).length;
  }

  return {
    statusCode: 200,
    body: {
      success: true,
      deleted_count: deletedCount,
      message: `${deletedCount} data absensi berhasil dihapus.`,
    },
  };
}

export async function supabaseGetTodayStats(scopedClass?: string | null): Promise<StoreResult> {
  const today = getWIBDateString();

  let studentsQuery = supabase.from('students').select('id', { count: 'exact', head: true });
  let todayAttQuery = supabase
    .from('attendances')
    .select('id, student_id, date, time, status, method, students!inner(name, nis, class_name, photo_url)')
    .eq('date', today)
    .order('time', { ascending: false });

  if (scopedClass) {
    studentsQuery = studentsQuery.eq('class_name', scopedClass);
    todayAttQuery = todayAttQuery.eq('students.class_name', scopedClass);
  }

  const [studentsCountRes, todayRowsRes, settingsRes] = await Promise.all([
    studentsQuery,
    todayAttQuery,
    supabase.from('settings').select('key_name, value'),
  ]);

  const totalStudents = studentsCountRes.count || 0;
  const todayRows = (todayRowsRes.data || []) as unknown as Array<{
    id: number;
    student_id: number;
    date: string;
    time: string;
    status: string;
    method: string;
    students: { name: string; nis: string; class_name: string; photo_url: string | null } | null;
  }>;

  let hadir = 0;
  let terlambat = 0;
  let izin = 0;
  let sakit = 0;
  for (const row of todayRows) {
    if (row.status === 'Hadir') hadir += 1;
    else if (row.status === 'Terlambat') terlambat += 1;
    else if (row.status === 'Izin') izin += 1;
    else if (row.status === 'Sakit') sakit += 1;
  }

  const presentCount = hadir + terlambat;
  const absentCount = Math.max(0, totalStudents - presentCount - izin - sakit);
  const percentage = totalStudents > 0 ? Math.round((presentCount / totalStudents) * 100) : 0;

  const parsedSettings = parseSettingsFromRows(
    (settingsRes.data || []) as Array<{ key_name: string; value: string }>
  );
  const todayHoliday = checkDateHoliday(today, parsedSettings);

  const recentAttendances = todayRows.slice(0, 5).map((r) => ({
    id: r.id,
    student_id: r.student_id,
    date: r.date,
    time: r.time,
    status: r.status,
    method: r.method,
    student_name: r.students?.name || '',
    nis: r.students?.nis || '',
    class_name: r.students?.class_name || '',
    photo_url: r.students?.photo_url || null,
  }));

  return {
    statusCode: 200,
    body: {
      success: true,
      stats: {
        total_students: totalStudents,
        present_today: presentCount,
        late_today: terlambat,
        permission_today: izin,
        sick_today: sakit,
        absent_today: absentCount,
        attendance_percentage: percentage,
        late_cutoff_time: parsedSettings.late_cutoff_time,
        school_name: parsedSettings.school_name,
        today_holiday: todayHoliday,
      },
      recentAttendances,
    },
  };
}

export async function supabaseGetTrendStats(scopedClass?: string | null): Promise<StoreResult> {
  const dayNames = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
  const dayMetas = [];
  for (let i = 6; i >= 0; i--) {
    const info = getWIBDayInfo(i);
    dayMetas.push({
      dateStr: info.dateStr,
      dayLabel: `${dayNames[info.dayIndex]} (${info.dayOfMonth}/${info.month})`,
    });
  }

  const minDate = dayMetas[0].dateStr;
  const maxDate = dayMetas[dayMetas.length - 1].dateStr;

  let query = supabase
    .from('attendances')
    .select(scopedClass ? 'date, status, students!inner(class_name)' : 'date, status')
    .gte('date', minDate)
    .lte('date', maxDate);

  if (scopedClass) {
    query = query.eq('students.class_name', scopedClass);
  }

  const { data: rows, error } = await query;

  if (error) {
    return { statusCode: 500, body: { success: false, message: error.message } };
  }

  const statsMap = new Map<
    string,
    { hadir: number; terlambat: number; izin: number; sakit: number }
  >();
  for (const row of (rows || []) as unknown as { date: string; status: string }[]) {
    const entry = statsMap.get(row.date) || { hadir: 0, terlambat: 0, izin: 0, sakit: 0 };
    if (row.status === 'Hadir') entry.hadir += 1;
    else if (row.status === 'Terlambat') entry.terlambat += 1;
    else if (row.status === 'Izin') entry.izin += 1;
    else if (row.status === 'Sakit') entry.sakit += 1;
    statsMap.set(row.date, entry);
  }

  const trends = dayMetas.map((meta) => {
    const s = statsMap.get(meta.dateStr) || { hadir: 0, terlambat: 0, izin: 0, sakit: 0 };
    return {
      date: meta.dateStr,
      day_label: meta.dayLabel,
      hadir: s.hadir,
      terlambat: s.terlambat,
      izin: s.izin,
      sakit: s.sakit,
      total: s.hadir + s.terlambat + s.izin + s.sakit,
    };
  });

  return { statusCode: 200, body: { success: true, trends } };
}

export async function supabaseListLeaveNotifications(
  limit = 20,
  scopedClass?: string | null
): Promise<StoreResult> {
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 50);

  let query = supabase
    .from('attendances')
    .select(
      'id, student_id, date, time, status, method, notes, created_at, students!inner(name, nis, class_name, photo_url)'
    )
    .in('status', ['Izin', 'Sakit'])
    .order('created_at', { ascending: false })
    .order('date', { ascending: false })
    .order('time', { ascending: false })
    .limit(safeLimit);

  if (scopedClass) {
    query = query.eq('students.class_name', scopedClass);
  }

  const { data: rows, error } = await query;

  if (error) {
    return { statusCode: 500, body: { success: false, message: error.message } };
  }

  const typedRows = (rows || []) as unknown as Array<{
    id: number;
    student_id: number;
    date: string;
    time: string;
    status: 'Izin' | 'Sakit';
    method: 'face' | 'manual';
    notes: string | null;
    created_at: string;
    students: {
      name: string;
      nis: string;
      class_name: string;
      photo_url: string | null;
    } | null;
  }>;

  const notifications = typedRows.map((row) => ({
    id: row.id,
    student_id: row.student_id,
    student_name: row.students?.name || '',
    nis: row.students?.nis || '',
    class_name: row.students?.class_name || '',
    photo_url: row.students?.photo_url || null,
    status: row.status,
    date: row.date,
    time: row.time,
    notes: row.notes || '',
    created_at: row.created_at,
  }));

  return {
    statusCode: 200,
    body: { success: true, notifications },
  };
}

// ==========================================
// 5. ADMIN: STUDENT LOGIN ACCOUNTS CRUD
// ==========================================
export async function supabaseListStudentAccounts(params: {
  q?: string;
  class_name?: string;
  status?: string;
  scopedClass?: string | null;
}): Promise<StoreResult> {
  const scopedClass = params.scopedClass || null;
  const [students, accounts, faceRows] = await Promise.all([
    fetchAllRows<StudentRow>(
      'students',
      'id, nis, name, gender, class_name, photo_url, phone, address, created_at',
      { column: 'name', ascending: true }
    ),
    fetchAllRows<StudentAccountRow>(
      'student_accounts',
      'id, student_id, username, is_active, created_at, updated_at'
    ),
    fetchAllRows<{ student_id: number }>('face_data', 'student_id'),
  ]);

  const scopedStudents = scopedClass
    ? students.filter((s) => s.class_name === scopedClass)
    : students;

  const faceCountMap = new Map<number, number>();
  for (const row of faceRows) {
    faceCountMap.set(row.student_id, (faceCountMap.get(row.student_id) || 0) + 1);
  }

  const accMap = new Map<number, StudentAccountRow>();
  for (const acc of accounts) {
    accMap.set(acc.student_id, acc);
  }

  const allRows = scopedStudents
    .map((s) => {
      const acc = accMap.get(s.id);
      return {
        student_id: s.id,
        nis: s.nis,
        name: s.name,
        gender: s.gender,
        class_name: s.class_name,
        photo_url: s.photo_url || undefined,
        phone: s.phone || undefined,
        face_samples_count: faceCountMap.get(s.id) || 0,
        account_id: acc ? acc.id : null,
        username: acc ? acc.username : null,
        is_active: acc ? acc.is_active : null,
        account_created_at: acc ? acc.created_at : null,
        account_updated_at: acc ? acc.updated_at : null,
      };
    })
    .sort((a, b) => {
      const aMissing = a.account_id === null ? 1 : 0;
      const bMissing = b.account_id === null ? 1 : 0;
      if (aMissing !== bMissing) return aMissing - bMissing;
      return a.name.localeCompare(b.name);
    });

  const summary = {
    total_students: allRows.length,
    with_account: allRows.filter((r) => r.account_id !== null).length,
    active_accounts: allRows.filter((r) => r.account_id !== null && r.is_active === 1).length,
    inactive_accounts: allRows.filter((r) => r.account_id !== null && r.is_active === 0).length,
    without_account: allRows.filter((r) => r.account_id === null).length,
  };

  const q = String(params.q || '').trim();
  const className = scopedClass || String(params.class_name || '').trim();
  const status = String(params.status || '').trim();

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
      if (!matchName && !matchNis && !matchUser) return false;
    }
    return true;
  });

  const classes = Array.from(new Set(allRows.map((r) => r.class_name).filter(Boolean))).sort((a, b) =>
    a.localeCompare(b)
  );

  return {
    statusCode: 200,
    body: { success: true, accounts: filtered, summary, classes },
  };
}

export async function supabaseCreateStudentAccount(
  body: Record<string, unknown>,
  scopedClass?: string | null
): Promise<StoreResult> {
  const {
    mode = body?.student_id ? 'existing_student' : 'new_student',
    student_id,
    nis,
    name,
    gender = 'L',
    class_name,
    phone,
    username,
    password,
    is_active = true,
  } = body || {};

  const cleanUsername = String(username || name || '').trim();
  const rawPassword = typeof password === 'string' ? password.trim() : '';
  const cleanPassword = rawPassword || DEFAULT_STUDENT_PASSWORD;

  if (!cleanUsername) {
    return { statusCode: 400, body: { success: false, message: 'Username login wajib diisi.' } };
  }
  if (cleanPassword.length < 4) {
    return {
      statusCode: 400,
      body: { success: false, message: 'Password akun siswa minimal 4 karakter.' },
    };
  }

  const [{ data: duplicateUsername }, { data: duplicateStaff }] = await Promise.all([
    supabase.from('student_accounts').select('id').ilike('username', cleanUsername).maybeSingle(),
    supabase.from('users').select('id').ilike('username', cleanUsername).maybeSingle(),
  ]);

  if (duplicateUsername || duplicateStaff) {
    return {
      statusCode: 400,
      body: {
        success: false,
        message: `Username "${cleanUsername}" sudah digunakan oleh akun lain.`,
      },
    };
  }

  const passwordHash = bcrypt.hashSync(cleanPassword, 10);
  const activeFlag = is_active ? 1 : 0;

  if (mode === 'existing_student' && student_id) {
    const studentIdNum = Number(student_id);
    const { data: student } = await supabase
      .from('students')
      .select('id, name, nis, class_name')
      .eq('id', studentIdNum)
      .maybeSingle();

    if (!student) {
      return { statusCode: 404, body: { success: false, message: 'Data siswa tidak ditemukan.' } };
    }

    if (scopedClass && student.class_name !== scopedClass) {
      return {
        statusCode: 403,
        body: {
          success: false,
          message: `Akses ditolak. ${student.name} berada di kelas ${student.class_name}, bukan kelas binaan Anda (${scopedClass}).`,
        },
      };
    }

    const { data: existingAcc } = await supabase
      .from('student_accounts')
      .select('id')
      .eq('student_id', student.id)
      .maybeSingle();

    if (existingAcc) {
      return {
        statusCode: 400,
        body: { success: false, message: `${student.name} sudah memiliki akun login.` },
      };
    }

    const { data: inserted, error } = await supabase
      .from('student_accounts')
      .insert({
        student_id: student.id,
        username: cleanUsername,
        password_hash: passwordHash,
        is_active: activeFlag,
      })
      .select('id')
      .single();

    if (error || !inserted) {
      return {
        statusCode: 400,
        body: { success: false, message: error?.message || 'Gagal membuat akun siswa.' },
      };
    }

    return {
      statusCode: 201,
      body: {
        success: true,
        message: `Akun login untuk ${student.name} berhasil dibuat.`,
        account_id: inserted.id,
        student_id: student.id,
      },
    };
  }

  const cleanNis = String(nis || '').trim();
  const cleanName = String(name || '').trim();
  const cleanClass = scopedClass
    ? String(class_name || scopedClass).trim()
    : String(class_name || '').trim();
  const cleanGender = gender === 'P' ? 'P' : 'L';

  if (!cleanNis || !cleanName || !cleanClass) {
    return {
      statusCode: 400,
      body: { success: false, message: 'NIS, Nama Lengkap, dan Kelas siswa wajib diisi.' },
    };
  }

  if (scopedClass && cleanClass !== scopedClass) {
    return {
      statusCode: 403,
      body: {
        success: false,
        message: `Wali Kelas hanya dapat membuat akun siswa untuk kelas binaan (${scopedClass}).`,
      },
    };
  }

  const { data: duplicateNis } = await supabase
    .from('students')
    .select('id')
    .eq('nis', cleanNis)
    .maybeSingle();

  if (duplicateNis) {
    return {
      statusCode: 400,
      body: {
        success: false,
        message: `Siswa dengan NIS ${cleanNis} sudah terdaftar. Gunakan tombol Buat Akun pada siswa tersebut.`,
      },
    };
  }

  const { data: studentInserted, error: studentErr } = await supabase
    .from('students')
    .insert({
      nis: cleanNis,
      name: cleanName,
      gender: cleanGender,
      class_name: cleanClass,
      phone: phone ? String(phone).trim() : null,
    })
    .select('id')
    .single();

  if (studentErr || !studentInserted) {
    return {
      statusCode: 400,
      body: { success: false, message: studentErr?.message || 'Gagal membuat data siswa baru.' },
    };
  }

  const { data: accountInserted, error: accountErr } = await supabase
    .from('student_accounts')
    .insert({
      student_id: studentInserted.id,
      username: cleanUsername,
      password_hash: passwordHash,
      is_active: activeFlag,
    })
    .select('id')
    .single();

  if (accountErr || !accountInserted) {
    await supabase.from('students').delete().eq('id', studentInserted.id);
    return {
      statusCode: 400,
      body: { success: false, message: accountErr?.message || 'Gagal membuat akun login siswa.' },
    };
  }

  return {
    statusCode: 201,
    body: {
      success: true,
      message: `Siswa "${cleanName}" beserta akun login "${cleanUsername}" berhasil dibuat.`,
      student_id: studentInserted.id,
      account_id: accountInserted.id,
    },
  };
}

export async function supabaseUpdateStudentAccount(
  rawId: string,
  body: Record<string, unknown>,
  scopedClass?: string | null
): Promise<StoreResult> {
  const accountId = Number(rawId);
  const { username, password, is_active } = body || {};

  const { data: existing, error: fetchErr } = await supabase
    .from('student_accounts')
    .select('id, student_id, username, is_active')
    .eq('id', accountId)
    .maybeSingle();

  if (fetchErr) {
    return { statusCode: 500, body: { success: false, message: fetchErr.message } };
  }
  if (!existing) {
    return { statusCode: 404, body: { success: false, message: 'Akun siswa tidak ditemukan.' } };
  }

  if (scopedClass) {
    const { data: studentRow } = await supabase
      .from('students')
      .select('class_name')
      .eq('id', existing.student_id)
      .maybeSingle();
    if (!studentRow || studentRow.class_name !== scopedClass) {
      return {
        statusCode: 403,
        body: {
          success: false,
          message: `Akses ditolak. Akun siswa ini bukan dari kelas binaan Anda (${scopedClass}).`,
        },
      };
    }
  }

  const nextUsername =
    typeof username === 'string' && username.trim().length > 0
      ? username.trim()
      : existing.username;

  if (nextUsername.toLowerCase() !== existing.username.toLowerCase()) {
    const [{ data: duplicate }, { data: duplicateStaff }] = await Promise.all([
      supabase
        .from('student_accounts')
        .select('id')
        .ilike('username', nextUsername)
        .neq('id', accountId)
        .maybeSingle(),
      supabase.from('users').select('id').ilike('username', nextUsername).maybeSingle(),
    ]);

    if (duplicate || duplicateStaff) {
      return {
        statusCode: 400,
        body: {
          success: false,
          message: `Username "${nextUsername}" sudah digunakan oleh akun lain.`,
        },
      };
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

  const updatePayload: Record<string, unknown> = {
    username: nextUsername,
    is_active: nextActive,
    updated_at: new Date().toISOString(),
  };

  if (typeof password === 'string' && password.trim().length > 0) {
    const cleanPass = password.trim();
    if (cleanPass.length < 4) {
      return {
        statusCode: 400,
        body: { success: false, message: 'Password baru minimal 4 karakter.' },
      };
    }
    updatePayload.password_hash = bcrypt.hashSync(cleanPass, 10);
  }

  const { error: updateErr } = await supabase
    .from('student_accounts')
    .update(updatePayload)
    .eq('id', accountId);

  if (updateErr) {
    return { statusCode: 400, body: { success: false, message: updateErr.message } };
  }

  return {
    statusCode: 200,
    body: { success: true, message: 'Akun login siswa berhasil diperbarui.' },
  };
}

export async function supabaseDeleteStudentAccount(
  rawId: string,
  scopedClass?: string | null
): Promise<StoreResult> {
  const accountId = Number(rawId);

  if (scopedClass) {
    const { data: existing } = await supabase
      .from('student_accounts')
      .select('id, student_id')
      .eq('id', accountId)
      .maybeSingle();
    if (!existing) {
      return { statusCode: 404, body: { success: false, message: 'Akun siswa tidak ditemukan.' } };
    }
    const { data: studentRow } = await supabase
      .from('students')
      .select('class_name')
      .eq('id', existing.student_id)
      .maybeSingle();
    if (!studentRow || studentRow.class_name !== scopedClass) {
      return {
        statusCode: 403,
        body: {
          success: false,
          message: `Akses ditolak. Akun siswa ini bukan dari kelas binaan Anda (${scopedClass}).`,
        },
      };
    }
  }

  const { data: deleted, error } = await supabase
    .from('student_accounts')
    .delete()
    .eq('id', accountId)
    .select('id');

  if (error) {
    return { statusCode: 500, body: { success: false, message: error.message } };
  }
  if (!deleted || deleted.length === 0) {
    return { statusCode: 404, body: { success: false, message: 'Akun siswa tidak ditemukan.' } };
  }

  return {
    statusCode: 200,
    body: {
      success: true,
      message: 'Akun login siswa berhasil dihapus. Biodata dan riwayat absensi tetap tersimpan.',
    },
  };
}

// ==========================================
// 6. STUDENT AUTH & PORTAL
// ==========================================
export async function supabaseStudentLogin(
  identifier: string,
  password: string,
  createStudentToken: (studentId: number, nis: string) => string
): Promise<StoreResult> {
  const cleanId = String(identifier || '').trim();
  if (!cleanId || !password) {
    return {
      statusCode: 400,
      body: {
        success: false,
        message: 'Username dan Password siswa wajib diisi.',
      },
    };
  }

  const { accounts, hasStudentWithoutAccount } = await findStudentAccountsByIdentifier(cleanId);

  if (accounts.length === 0) {
    if (hasStudentWithoutAccount) {
      return {
        statusCode: 401,
        body: {
          success: false,
          message: 'Akun login Anda belum dibuat oleh Admin Sekolah.',
        },
      };
    }
    return {
      statusCode: 401,
      body: {
        success: false,
        message: 'Username atau Password siswa tidak sesuai.',
      },
    };
  }

  const matchedAccounts = accounts.filter((acc) => bcrypt.compareSync(password, acc.password_hash));

  if (matchedAccounts.length > 1) {
    return {
      statusCode: 409,
      body: {
        success: false,
        message:
          'Ditemukan lebih dari satu siswa dengan nama lengkap tersebut. Gunakan Username atau NIS untuk login.',
      },
    };
  }

  const accountMatch = matchedAccounts[0];
  if (!accountMatch) {
    return {
      statusCode: 401,
      body: {
        success: false,
        message: 'Username atau Password siswa tidak sesuai.',
      },
    };
  }

  if (accountMatch.is_active !== 1) {
    return {
      statusCode: 403,
      body: {
        success: false,
        message: 'Akun siswa Anda sedang dinonaktifkan oleh Admin Sekolah.',
      },
    };
  }

  const [{ data: studentRow }, { count: faceCount }] = await Promise.all([
    supabase
      .from('students')
      .select('id, nis, name, gender, class_name, photo_url, phone, address')
      .eq('id', accountMatch.student_id)
      .single(),
    supabase
      .from('face_data')
      .select('id', { count: 'exact', head: true })
      .eq('student_id', accountMatch.student_id),
  ]);

  if (!studentRow) {
    return {
      statusCode: 404,
      body: { success: false, message: 'Biodata siswa tidak ditemukan.' },
    };
  }

  const token = createStudentToken(studentRow.id, studentRow.nis);
  const isDefaultPassword = bcrypt.compareSync(DEFAULT_STUDENT_PASSWORD, accountMatch.password_hash);

  return {
    statusCode: 200,
    body: {
      success: true,
      message: `Login berhasil! Selamat datang, ${studentRow.name}.`,
      token,
      student: {
        username: accountMatch.username,
        id: studentRow.id,
        nis: studentRow.nis,
        name: studentRow.name,
        gender: studentRow.gender,
        class_name: studentRow.class_name,
        photo_url: studentRow.photo_url,
        phone: studentRow.phone,
        address: studentRow.address,
        face_samples_count: faceCount || 0,
        is_default_password: isDefaultPassword,
      },
    },
  };
}

export async function supabaseUnifiedLogin(
  identifier: string,
  password: string,
  createStudentToken: (studentId: number, nis: string) => string,
  createStaffToken?: (user: StaffUserInfo) => string
): Promise<StoreResult> {
  const cleanId = String(identifier || '').trim();
  if (!cleanId || !password) {
    return {
      statusCode: 400,
      body: {
        success: false,
        message: 'Username dan Password wajib diisi.',
      },
    };
  }

  // 1. Check Staff user first (Admin / Wali Kelas, by username or full name)
  const { rows: staffCandidates, errorMessage: staffErr } =
    await findStaffUsersByIdentifier(cleanId);
  if (staffErr) {
    return {
      statusCode: 500,
      body: { success: false, message: `Gagal memeriksa akun: ${staffErr}` },
    };
  }

  const matchedStaff = staffCandidates.filter((u) => bcrypt.compareSync(password, u.password_hash));

  if (matchedStaff.length > 1) {
    return {
      statusCode: 409,
      body: {
        success: false,
        message:
          'Ditemukan lebih dari satu akun dengan nama lengkap tersebut. Gunakan Username untuk login.',
      },
    };
  }

  const staffUserRow = matchedStaff[0];
  if (staffUserRow) {
    if (staffUserRow.is_active === 0) {
      return {
        statusCode: 403,
        body: {
          success: false,
          message: 'Akun Anda sedang dinonaktifkan oleh Administrator Sekolah.',
        },
      };
    }

    const normalizedRole: 'admin' | 'walikelas' =
      staffUserRow.role === 'walikelas' ? 'walikelas' : 'admin';
    const assignedClass = staffUserRow.assigned_class
      ? String(staffUserRow.assigned_class).trim()
      : null;

    if (normalizedRole === 'walikelas' && !assignedClass) {
      return {
        statusCode: 403,
        body: {
          success: false,
          message: 'Akun Wali Kelas belum memiliki kelas binaan. Hubungi Administrator.',
        },
      };
    }

    const safeUser: StaffUserInfo = {
      id: staffUserRow.id,
      username: staffUserRow.username,
      name: staffUserRow.name,
      role: normalizedRole,
      assigned_class: assignedClass,
      is_active: typeof staffUserRow.is_active === 'number' ? staffUserRow.is_active : 1,
    };

    const token = createStaffToken ? createStaffToken(safeUser) : undefined;

    return {
      statusCode: 200,
      body: {
        success: true,
        accountType: 'admin',
        message:
          normalizedRole === 'walikelas'
            ? `Login berhasil! Selamat datang, Wali Kelas ${assignedClass}.`
            : 'Login berhasil! Selamat datang Admin.',
        token,
        user: safeUser,
      },
    };
  }

  // 2. Check Student account (by username, NIS, or full name)
  const { accounts: studentAccounts, hasStudentWithoutAccount } =
    await findStudentAccountsByIdentifier(cleanId);

  const matchedStudents = studentAccounts.filter((acc) =>
    bcrypt.compareSync(password, acc.password_hash)
  );

  if (matchedStudents.length > 1) {
    return {
      statusCode: 409,
      body: {
        success: false,
        message:
          'Ditemukan lebih dari satu siswa dengan nama lengkap tersebut. Gunakan Username atau NIS untuk login.',
      },
    };
  }

  const accountMatch = matchedStudents[0];
  if (accountMatch) {
    if (accountMatch.is_active !== 1) {
      return {
        statusCode: 403,
        body: {
          success: false,
          message: 'Akun siswa Anda sedang dinonaktifkan oleh Admin Sekolah.',
        },
      };
    }

    const [{ data: studentRow }, { count: faceCount }] = await Promise.all([
      supabase
        .from('students')
        .select('id, nis, name, gender, class_name, photo_url, phone, address')
        .eq('id', accountMatch.student_id)
        .single(),
      supabase
        .from('face_data')
        .select('id', { count: 'exact', head: true })
        .eq('student_id', accountMatch.student_id),
    ]);

    if (studentRow) {
      const token = createStudentToken(studentRow.id, studentRow.nis);
      const isDefaultPassword = bcrypt.compareSync(
        DEFAULT_STUDENT_PASSWORD,
        accountMatch.password_hash
      );

      return {
        statusCode: 200,
        body: {
          success: true,
          accountType: 'siswa',
          message: `Login berhasil! Selamat datang, ${studentRow.name}.`,
          token,
          student: {
            username: accountMatch.username,
            id: studentRow.id,
            nis: studentRow.nis,
            name: studentRow.name,
            gender: studentRow.gender,
            class_name: studentRow.class_name,
            photo_url: studentRow.photo_url,
            phone: studentRow.phone,
            address: studentRow.address,
            face_samples_count: faceCount || 0,
            is_default_password: isDefaultPassword,
          },
        },
      };
    }
  }

  if (staffCandidates.length === 0 && hasStudentWithoutAccount) {
    return {
      statusCode: 401,
      body: {
        success: false,
        message: 'Akun login siswa Anda belum dibuat oleh Admin Sekolah.',
      },
    };
  }

  return {
    statusCode: 401,
    body: {
      success: false,
      message: 'Username atau Password tidak sesuai.',
    },
  };
}

export async function supabaseChangeStudentPassword(
  studentId: number,
  currentPassword: string,
  newPassword: string
): Promise<StoreResult> {
  if (!currentPassword || !newPassword) {
    return {
      statusCode: 400,
      body: { success: false, message: 'Password lama dan baru wajib diisi.' },
    };
  }
  if (newPassword.length < 4) {
    return {
      statusCode: 400,
      body: { success: false, message: 'Password baru minimal 4 karakter.' },
    };
  }

  const { data: account } = await supabase
    .from('student_accounts')
    .select('id, password_hash, is_active')
    .eq('student_id', studentId)
    .maybeSingle();

  if (!account || account.is_active !== 1) {
    return {
      statusCode: 401,
      body: { success: false, message: 'Akun siswa tidak aktif atau tidak ditemukan.' },
    };
  }

  if (!bcrypt.compareSync(currentPassword, account.password_hash)) {
    return { statusCode: 401, body: { success: false, message: 'Password lama tidak sesuai.' } };
  }

  const newHash = bcrypt.hashSync(newPassword, 10);
  const { error } = await supabase
    .from('student_accounts')
    .update({ password_hash: newHash, updated_at: new Date().toISOString() })
    .eq('id', account.id);

  if (error) {
    return { statusCode: 500, body: { success: false, message: error.message } };
  }

  return {
    statusCode: 200,
    body: {
      success: true,
      message: 'Password akun siswa berhasil diperbarui.',
      is_default_password: newPassword === DEFAULT_STUDENT_PASSWORD,
    },
  };
}

export async function supabaseGetStudentPortal(studentId: number): Promise<StoreResult> {
  const [{ data: account }, { data: studentRow }, { data: faceRows }, { data: attendanceRows }, { data: settingRows }] =
    await Promise.all([
      supabase
        .from('student_accounts')
        .select('username, is_active, password_hash')
        .eq('student_id', studentId)
        .maybeSingle(),
      supabase
        .from('students')
        .select('id, nis, name, gender, class_name, photo_url, phone, address')
        .eq('id', studentId)
        .maybeSingle(),
      supabase.from('face_data').select('descriptor').eq('student_id', studentId),
      supabase
        .from('attendances')
        .select('id, student_id, date, time, status, method, notes, created_at')
        .eq('student_id', studentId)
        .order('date', { ascending: false })
        .order('time', { ascending: false }),
      supabase.from('settings').select('key_name, value'),
    ]);

  if (!account || account.is_active !== 1 || !studentRow) {
    return {
      statusCode: 401,
      body: { success: false, message: 'Akun siswa tidak aktif atau belum dibuat.' },
    };
  }

  const descriptors: number[][] = [];
  for (const row of (faceRows || []) as { descriptor: string }[]) {
    try {
      const parsed = JSON.parse(row.descriptor);
      if (Array.isArray(parsed)) descriptors.push(parsed);
    } catch {
      // Ignore malformed descriptor row
    }
  }

  const attendances = (attendanceRows || []) as AttendanceRow[];
  const today = getWIBDateString();
  const parsedSettings = parseSettingsFromRows(
    (settingRows || []) as Array<{ key_name: string; value: string }>
  );
  const todayHoliday = checkDateHoliday(today, parsedSettings);
  const todayAttendance = attendances.find((a) => a.date === today) || null;
  const totalHadir = attendances.filter((a) => a.status === 'Hadir').length;
  const totalTerlambat = attendances.filter((a) => a.status === 'Terlambat').length;
  const totalIzin = attendances.filter((a) => a.status === 'Izin').length;
  const totalSakit = attendances.filter((a) => a.status === 'Sakit').length;
  const totalPresent = totalHadir + totalTerlambat;
  const onTimeRate = totalPresent > 0 ? Math.round((totalHadir / totalPresent) * 100) : 0;

  return {
    statusCode: 200,
    body: {
      success: true,
      student: {
        id: studentRow.id,
        nis: studentRow.nis,
        username: account.username,
        name: studentRow.name,
        gender: studentRow.gender,
        class_name: studentRow.class_name,
        photo_url: studentRow.photo_url,
        phone: studentRow.phone,
        address: studentRow.address,
        face_samples_count: descriptors.length,
        is_default_password: bcrypt.compareSync(DEFAULT_STUDENT_PASSWORD, account.password_hash),
      },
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
    },
  };
}

export async function supabaseSubmitStudentLeave(
  studentId: number,
  body: Record<string, unknown>
): Promise<StoreResult> {
  const cleanStatus = body.status === 'Sakit' ? 'Sakit' : body.status === 'Izin' ? 'Izin' : null;
  if (!cleanStatus) {
    return {
      statusCode: 400,
      body: { success: false, message: 'Jenis pengajuan harus berupa "Izin" atau "Sakit".' },
    };
  }

  const cleanDate =
    typeof body.date === 'string' && body.date.trim()
      ? body.date.trim()
      : getWIBDateString();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    return {
      statusCode: 400,
      body: { success: false, message: 'Format tanggal tidak valid (YYYY-MM-DD).' },
    };
  }

  const cleanNotes = String(body.notes ?? '').trim();
  if (cleanNotes.length < 3) {
    return {
      statusCode: 400,
      body: {
        success: false,
        message: 'Alasan / keterangan izin atau sakit wajib diisi (minimal 3 karakter).',
      },
    };
  }

  const [{ data: account }, { data: studentRow }, { data: settingRows }] = await Promise.all([
    supabase
      .from('student_accounts')
      .select('is_active')
      .eq('student_id', studentId)
      .maybeSingle(),
    supabase
      .from('students')
      .select('id, nis, name, class_name, photo_url')
      .eq('id', studentId)
      .maybeSingle(),
    supabase.from('settings').select('key_name, value'),
  ]);

  if (!account || account.is_active !== 1 || !studentRow) {
    return {
      statusCode: 401,
      body: { success: false, message: 'Akun siswa tidak aktif atau tidak ditemukan.' },
    };
  }

  const parsedSettings = parseSettingsFromRows(
    (settingRows || []) as Array<{ key_name: string; value: string }>
  );
  const holidayInfo = checkDateHoliday(cleanDate, parsedSettings);
  if (holidayInfo.isHoliday && holidayInfo.blockAttendance) {
    return {
      statusCode: 403,
      body: {
        success: false,
        isHoliday: true,
        holidayName: holidayInfo.name,
        message: `Pengajuan ${cleanStatus} pada ${cleanDate} ditutup karena hari libur (${holidayInfo.name}).`,
      },
    };
  }

  const { data: existing } = await supabase
    .from('attendances')
    .select('id, time, status, method')
    .eq('student_id', studentRow.id)
    .eq('date', cleanDate)
    .maybeSingle();

  if (existing) {
    return {
      statusCode: 409,
      body: {
        success: false,
        isDuplicate: true,
        existing,
        message: `Anda sudah memiliki catatan "${existing.status}" pada tanggal ${cleanDate} (pukul ${existing.time} WIB).`,
      },
    };
  }

  const timeStr = getWIBTimeString();
  const { data: inserted, error: insertErr } = await supabase
    .from('attendances')
    .insert({
      student_id: studentRow.id,
      date: cleanDate,
      time: timeStr,
      status: cleanStatus,
      method: 'manual',
      notes: cleanNotes,
    })
    .select('id')
    .single();

  if (insertErr) {
    if (insertErr.code === '23505') {
      return {
        statusCode: 409,
        body: {
          success: false,
          isDuplicate: true,
          message: `Anda sudah memiliki catatan kehadiran pada tanggal ${cleanDate}.`,
        },
      };
    }
    return { statusCode: 400, body: { success: false, message: insertErr.message } };
  }

  return {
    statusCode: 201,
    body: {
      success: true,
      message: `Pengajuan ${cleanStatus} untuk tanggal ${cleanDate} berhasil dicatat.`,
      record: {
        id: inserted.id,
        student_id: studentRow.id,
        student_name: studentRow.name,
        nis: studentRow.nis,
        class_name: studentRow.class_name,
        photo_url: studentRow.photo_url,
        date: cleanDate,
        time: timeStr,
        status: cleanStatus,
        method: 'manual',
        notes: cleanNotes,
      },
    },
  };
}

// ==========================================
// 7. BACKUP, RESTORE & SQLITE -> SUPABASE SYNC
// ==========================================
export async function supabaseExportBackup(): Promise<StoreResult> {
  const [students, face_data, attendances, student_accounts, settings] = await Promise.all([
    fetchAllRows<StudentRow>('students', '*', { column: 'id', ascending: true }),
    fetchAllRows<FaceDataRow>('face_data', '*', { column: 'id', ascending: true }),
    fetchAllRows<AttendanceRow>('attendances', '*', { column: 'id', ascending: true }),
    fetchAllRows<StudentAccountRow>('student_accounts', '*', { column: 'id', ascending: true }),
    fetchAllRows<SettingRow>('settings', '*', { column: 'key_name', ascending: true }),
  ]);

  return {
    statusCode: 200,
    body: {
      success: true,
      backup: {
        app: 'Presensi Pintar',
        version: 1,
        exported_at: new Date().toISOString(),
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
    },
  };
}

export async function supabaseRestoreBackup(rawPayload: unknown): Promise<StoreResult> {
  const payloadObj = rawPayload as { data?: Record<string, unknown> } | undefined;
  const data = payloadObj?.data;

  if (
    !data ||
    !Array.isArray(data.students) ||
    !Array.isArray(data.face_data) ||
    !Array.isArray(data.attendances) ||
    !Array.isArray(data.student_accounts) ||
    !Array.isArray(data.settings)
  ) {
    return {
      statusCode: 400,
      body: {
        success: false,
        message:
          'Format file backup tidak valid atau rusak. Pastikan file berasal dari fitur Backup Presensi Pintar.',
      },
    };
  }

  try {
    // Validate & transform rows first before deleting existing data
    const validStudentIds = new Set<number>();
    const studentsToInsert: Array<Record<string, unknown>> = [];

    for (const s of data.students as Array<Record<string, unknown>>) {
      const id = Number(s.id);
      const nis = String(s.nis ?? '').trim();
      const name = String(s.name ?? '').trim();
      const gender = s.gender === 'P' ? 'P' : 'L';
      const className = String(s.class_name ?? '').trim();
      if (!Number.isFinite(id) || !nis || !name || !className) {
        throw new Error('Data siswa pada file backup memiliki kolom wajib yang tidak valid.');
      }
      studentsToInsert.push({
        id,
        nis,
        name,
        gender,
        class_name: className,
        photo_url: s.photo_url ? String(s.photo_url) : null,
        phone: s.phone ? String(s.phone) : null,
        address: s.address ? String(s.address) : null,
        created_at: s.created_at ? String(s.created_at) : new Date().toISOString(),
      });
      validStudentIds.add(id);
    }

    const facesToInsert: Array<Record<string, unknown>> = [];
    for (const f of data.face_data as Array<Record<string, unknown>>) {
      const id = Number(f.id);
      const studentId = Number(f.student_id);
      const descriptor =
        typeof f.descriptor === 'string' ? f.descriptor : JSON.stringify(f.descriptor);
      if (!Number.isFinite(id) || !validStudentIds.has(studentId) || !descriptor) continue;
      facesToInsert.push({
        id,
        student_id: studentId,
        descriptor,
        sample_index: Number.isFinite(Number(f.sample_index)) ? Number(f.sample_index) : 1,
        created_at: f.created_at ? String(f.created_at) : new Date().toISOString(),
      });
    }

    const accountsToInsert: Array<Record<string, unknown>> = [];
    for (const acc of data.student_accounts as Array<Record<string, unknown>>) {
      const id = Number(acc.id);
      const studentId = Number(acc.student_id);
      const username = String(acc.username ?? '').trim();
      const passwordHash = String(acc.password_hash ?? '');
      if (!Number.isFinite(id) || !validStudentIds.has(studentId) || !username || !passwordHash) {
        continue;
      }
      accountsToInsert.push({
        id,
        student_id: studentId,
        username,
        password_hash: passwordHash,
        is_active: acc.is_active === 0 ? 0 : 1,
        created_at: acc.created_at ? String(acc.created_at) : new Date().toISOString(),
        updated_at: acc.updated_at ? String(acc.updated_at) : new Date().toISOString(),
      });
    }

    const attendancesToInsert: Array<Record<string, unknown>> = [];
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
      attendancesToInsert.push({
        id,
        student_id: studentId,
        date,
        time,
        status,
        method,
        notes: att.notes ? String(att.notes) : '',
        created_at: att.created_at ? String(att.created_at) : new Date().toISOString(),
      });
    }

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
      if (keyName) {
        restoredSettingsMap[keyName] = value;
      }
    }
    const settingsToInsert = Object.entries(restoredSettingsMap).map(([key_name, value]) => ({
      key_name,
      value,
    }));

    // Delete child tables first, then parent tables
    for (const table of ['attendances', 'face_data', 'student_accounts', 'students', 'settings']) {
      const { error } = await supabase.from(table).delete().neq('id', 0);
      if (error) {
        throw new Error(`Gagal membersihkan tabel "${table}": ${error.message}`);
      }
    }

    await insertInBatches('students', studentsToInsert);
    await insertInBatches('face_data', facesToInsert);
    await insertInBatches('student_accounts', accountsToInsert);
    await insertInBatches('attendances', attendancesToInsert);
    await insertInBatches('settings', settingsToInsert);

    // Sync identity sequences via helper RPC if present
    try {
      await supabase.rpc('sync_presensi_sequences');
    } catch {
      // Non-fatal if user didn't create optional RPC function
    }

    const counts = {
      students: validStudentIds.size,
      face_data: facesToInsert.length,
      attendances: attendancesToInsert.length,
      student_accounts: accountsToInsert.length,
    };

    const parsedRestoredSettings = parseSettingsFromRows(settingsToInsert);

    return {
      statusCode: 200,
      body: {
        success: true,
        message: `Restore berhasil! ${counts.students} siswa, ${counts.face_data} sampel wajah, ${counts.student_accounts} akun, dan ${counts.attendances} catatan absensi telah dipulihkan.`,
        counts,
        settings: parsedRestoredSettings,
      },
    };
  } catch (err: unknown) {
    const errMsg =
      err instanceof Error ? err.message : 'Gagal memulihkan database dari file backup.';
    return { statusCode: 400, body: { success: false, message: errMsg } };
  }
}

export async function syncSqliteToSupabase(db: Database.Database): Promise<StoreResult> {
  try {
    const users = db
      .prepare('SELECT username, password_hash, name, role, assigned_class, is_active FROM users')
      .all() as Array<{
        username: string;
        password_hash: string;
        name: string;
        role: string;
        assigned_class: string | null;
        is_active: number;
      }>;

    if (users.length > 0) {
      const { error: upsertErr } = await supabase
        .from('users')
        .upsert(users, { onConflict: 'username' });
      if (upsertErr && isMissingUserColumnError(upsertErr)) {
        const legacyUsers = users.map(({ username, password_hash, name, role }) => ({
          username,
          password_hash,
          name,
          role,
        }));
        await supabase.from('users').upsert(legacyUsers, { onConflict: 'username' });
      }
    }

    const students = db.prepare('SELECT * FROM students ORDER BY id ASC').all();
    const face_data = db.prepare('SELECT * FROM face_data ORDER BY id ASC').all();
    const attendances = db.prepare('SELECT * FROM attendances ORDER BY id ASC').all();
    const student_accounts = db.prepare('SELECT * FROM student_accounts ORDER BY id ASC').all();
    const settings = db.prepare('SELECT * FROM settings ORDER BY key_name ASC').all();

    const restoreResult = await supabaseRestoreBackup({
      data: {
        students,
        face_data,
        attendances,
        student_accounts,
        settings,
      },
    });

    if (restoreResult.statusCode !== 200) {
      return restoreResult;
    }

    const counts = restoreResult.body.counts as {
      students: number;
      face_data: number;
      attendances: number;
      student_accounts: number;
    };

    return {
      statusCode: 200,
      body: {
        success: true,
        message: `Sinkronisasi ke Supabase selesai! ${counts.students} siswa, ${counts.face_data} sampel wajah, ${counts.student_accounts} akun, dan ${counts.attendances} data absensi disinkronkan.`,
        counts,
        settings: restoreResult.body.settings,
      },
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Gagal menyinkronkan data ke Supabase.';
    return { statusCode: 500, body: { success: false, message: msg } };
  }
}
