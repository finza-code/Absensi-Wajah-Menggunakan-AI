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

const DEFAULT_STUDENT_PASSWORD = 'absensipintar123';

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

// ==========================================
// 1. ADMIN AUTH
// ==========================================
export async function supabaseAuthLogin(
  username: string,
  password: string
): Promise<StoreResult> {
  if (!username || !password) {
    return {
      statusCode: 400,
      body: { success: false, message: 'Username dan password wajib diisi.' },
    };
  }

  const { data: user, error } = await supabase
    .from('users')
    .select('id, username, password_hash, name, role')
    .eq('username', username)
    .maybeSingle();

  if (error) {
    return {
      statusCode: 500,
      body: { success: false, message: `Gagal memeriksa akun admin: ${error.message}` },
    };
  }

  if (!user) {
    return {
      statusCode: 401,
      body: { success: false, message: 'Username atau password salah.' },
    };
  }

  const isMatch = bcrypt.compareSync(password, user.password_hash);
  if (!isMatch) {
    return {
      statusCode: 401,
      body: { success: false, message: 'Username atau password salah.' },
    };
  }

  return {
    statusCode: 200,
    body: {
      success: true,
      message: 'Login berhasil! Selamat datang Admin.',
      user: {
        id: user.id,
        username: user.username,
        name: user.name,
        role: user.role,
      },
    },
  };
}

export async function supabaseAuthMe(): Promise<StoreResult> {
  const { data: user, error } = await supabase
    .from('users')
    .select('id, username, name, role')
    .limit(1)
    .maybeSingle();

  if (error) {
    return {
      statusCode: 500,
      body: { success: false, message: error.message },
    };
  }

  return {
    statusCode: 200,
    body: { success: true, user: user || null },
  };
}

export async function supabaseChangeAdminPassword(
  username: string,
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

  let query = supabase.from('users').select('id, username, password_hash');
  if (username.trim()) {
    query = query.ilike('username', username.trim());
  } else {
    query = query.limit(1);
  }
  const { data: user, error: fetchErr } = await query.maybeSingle();

  if (fetchErr) {
    return { statusCode: 500, body: { success: false, message: fetchErr.message } };
  }
  if (!user) {
    return { statusCode: 404, body: { success: false, message: 'Akun admin tidak ditemukan.' } };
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
    body: { success: true, message: 'Password admin berhasil diperbarui.' },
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

  const classes = Array.from(
    new Set(students.map((s) => s.class_name).filter((c) => Boolean(c && c.trim())))
  ).sort((a, b) => a.localeCompare(b));

  const qNeedle = String(params.q || '').trim().toLowerCase();
  const classFilter = String(params.class_name || '').trim();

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

export async function supabaseGetStudentDescriptors(): Promise<StoreResult> {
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

export async function supabaseGetStudentById(rawId: string): Promise<StoreResult> {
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

export async function supabaseCreateStudent(body: Record<string, unknown>): Promise<StoreResult> {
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

  if (!nis || !name || !gender || !class_name) {
    return {
      statusCode: 400,
      body: { success: false, message: 'NIS, Nama, Jenis Kelamin, dan Kelas wajib diisi.' },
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
  const cleanAccountUser = String(account_username || cleanNis).trim();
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

    const { data: duplicateUser } = await supabase
      .from('student_accounts')
      .select('id')
      .ilike('username', cleanAccountUser)
      .maybeSingle();

    if (duplicateUser) {
      return {
        statusCode: 400,
        body: {
          success: false,
          message: `Username "${cleanAccountUser}" sudah digunakan oleh akun siswa lain.`,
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
      class_name: String(class_name).trim(),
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
  body: Record<string, unknown>
): Promise<StoreResult> {
  const id = Number(rawId);
  const { nis, name, gender, class_name, photo_url, phone, address } = body;

  if (!nis || !name || !gender || !class_name) {
    return {
      statusCode: 400,
      body: { success: false, message: 'NIS, Nama, Jenis Kelamin, dan Kelas wajib diisi.' },
    };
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
      class_name: String(class_name).trim(),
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

export async function supabaseDeleteStudent(rawId: string): Promise<StoreResult> {
  const id = Number(rawId);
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
}): Promise<StoreResult> {
  if (params.mode === 'all') {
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
  } else {
    const listRes = await supabaseListStudents({
      q: params.q,
      class_name: params.class_name,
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

export async function supabaseImportStudents(body: Record<string, unknown>): Promise<StoreResult> {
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
    const className = String(rawRow?.class_name ?? '').trim();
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
            : 'Tidak ada baris data siswa yang valid untuk diimpor.',
        imported_count: 0,
        skipped_count: skippedItems.length,
        accounts_created_count: 0,
        skipped_items: skippedItems,
        errors,
      },
    };
  }

  const insertedStudents: Array<{ id: number; nis: string }> = [];
  for (let i = 0; i < validEntries.length; i += 200) {
    const chunk = validEntries.slice(i, i + 200);
    const { data, error } = await supabase
      .from('students')
      .insert(chunk)
      .select('id, nis');
    if (error) {
      return {
        statusCode: 400,
        body: { success: false, message: `Gagal mengimpor siswa: ${error.message}` },
      };
    }
    insertedStudents.push(...((data || []) as Array<{ id: number; nis: string }>));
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
      const usernameKey = s.nis.trim().toLowerCase();
      if (!existingUsernameSet.has(usernameKey)) {
        existingUsernameSet.add(usernameKey);
        accountsToInsert.push({
          student_id: s.id,
          username: s.nis,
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
  body: Record<string, unknown>
): Promise<StoreResult> {
  const studentId = Number(rawStudentId);
  const { descriptors } = body;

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

    const { data, error } = await query;
    if (error) {
      throw new Error(error.message);
    }
    const batch = (data || []) as unknown as JoinedAttendanceRow[];
    rows.push(...batch);
    if (batch.length < pageSize) break;
    from += pageSize;
  }

  const classFilter = String(params.class_name || '').trim();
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
}): Promise<StoreResult> {
  const attendances = await queryFilteredAttendances(params);
  return { statusCode: 200, body: { success: true, attendances } };
}

export async function supabaseCreateAttendance(body: Record<string, unknown>): Promise<StoreResult> {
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

  const cleanMethod: 'face' | 'manual' = method === 'manual' ? 'manual' : 'face';
  const defaultNotes =
    cleanMethod === 'face'
      ? 'Presensi AI Wajah'
      : finalStatus === 'Izin'
      ? 'Izin (dicatat manual oleh Admin)'
      : finalStatus === 'Sakit'
      ? 'Sakit (dicatat manual oleh Admin)'
      : 'Presensi Manual Admin';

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

export async function supabaseDeleteAttendanceById(rawId: string): Promise<StoreResult> {
  const id = Number(rawId);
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
}): Promise<StoreResult> {
  if (params.mode === 'all') {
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

export async function supabaseGetTodayStats(): Promise<StoreResult> {
  const today = getWIBDateString();

  const [studentsCountRes, todayRowsRes, settingsRes] = await Promise.all([
    supabase.from('students').select('id', { count: 'exact', head: true }),
    supabase
      .from('attendances')
      .select('id, student_id, date, time, status, method, students!inner(name, nis, class_name, photo_url)')
      .eq('date', today)
      .order('time', { ascending: false }),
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

export async function supabaseGetTrendStats(): Promise<StoreResult> {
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

  const { data: rows, error } = await supabase
    .from('attendances')
    .select('date, status')
    .gte('date', minDate)
    .lte('date', maxDate);

  if (error) {
    return { statusCode: 500, body: { success: false, message: error.message } };
  }

  const statsMap = new Map<
    string,
    { hadir: number; terlambat: number; izin: number; sakit: number }
  >();
  for (const row of (rows || []) as { date: string; status: string }[]) {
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

export async function supabaseListLeaveNotifications(limit = 20): Promise<StoreResult> {
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 50);

  const { data: rows, error } = await supabase
    .from('attendances')
    .select(
      'id, student_id, date, time, status, method, notes, created_at, students!inner(name, nis, class_name, photo_url)'
    )
    .in('status', ['Izin', 'Sakit'])
    .order('created_at', { ascending: false })
    .order('date', { ascending: false })
    .order('time', { ascending: false })
    .limit(safeLimit);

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
}): Promise<StoreResult> {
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

  const faceCountMap = new Map<number, number>();
  for (const row of faceRows) {
    faceCountMap.set(row.student_id, (faceCountMap.get(row.student_id) || 0) + 1);
  }

  const accMap = new Map<number, StudentAccountRow>();
  for (const acc of accounts) {
    accMap.set(acc.student_id, acc);
  }

  const allRows = students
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
  const className = String(params.class_name || '').trim();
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
  body: Record<string, unknown>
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

  const cleanUsername = String(username || '').trim();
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

  const { data: duplicateUsername } = await supabase
    .from('student_accounts')
    .select('id')
    .ilike('username', cleanUsername)
    .maybeSingle();

  if (duplicateUsername) {
    return {
      statusCode: 400,
      body: {
        success: false,
        message: `Username "${cleanUsername}" sudah digunakan oleh akun siswa lain.`,
      },
    };
  }

  const passwordHash = bcrypt.hashSync(cleanPassword, 10);
  const activeFlag = is_active ? 1 : 0;

  if (mode === 'existing_student' && student_id) {
    const studentIdNum = Number(student_id);
    const { data: student } = await supabase
      .from('students')
      .select('id, name, nis')
      .eq('id', studentIdNum)
      .maybeSingle();

    if (!student) {
      return { statusCode: 404, body: { success: false, message: 'Data siswa tidak ditemukan.' } };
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
  const cleanClass = String(class_name || '').trim();
  const cleanGender = gender === 'P' ? 'P' : 'L';

  if (!cleanNis || !cleanName || !cleanClass) {
    return {
      statusCode: 400,
      body: { success: false, message: 'NIS, Nama Lengkap, dan Kelas siswa wajib diisi.' },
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
  body: Record<string, unknown>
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

  const nextUsername =
    typeof username === 'string' && username.trim().length > 0
      ? username.trim()
      : existing.username;

  if (nextUsername.toLowerCase() !== existing.username.toLowerCase()) {
    const { data: duplicate } = await supabase
      .from('student_accounts')
      .select('id')
      .ilike('username', nextUsername)
      .neq('id', accountId)
      .maybeSingle();

    if (duplicate) {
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

export async function supabaseDeleteStudentAccount(rawId: string): Promise<StoreResult> {
  const accountId = Number(rawId);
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
  if (!identifier || !password) {
    return {
      statusCode: 400,
      body: {
        success: false,
        message: 'Username / NIS dan Password siswa wajib diisi.',
      },
    };
  }

  // Try matching by account username (case-insensitive)
  let accountMatch: {
    id: number;
    student_id: number;
    username: string;
    password_hash: string;
    is_active: number;
  } | null = null;

  const { data: byUsername } = await supabase
    .from('student_accounts')
    .select('id, student_id, username, password_hash, is_active')
    .ilike('username', identifier)
    .maybeSingle();

  if (byUsername) {
    accountMatch = byUsername;
  } else {
    const { data: studentByNis } = await supabase
      .from('students')
      .select('id')
      .eq('nis', identifier)
      .maybeSingle();

    if (studentByNis) {
      const { data: byStudentId } = await supabase
        .from('student_accounts')
        .select('id, student_id, username, password_hash, is_active')
        .eq('student_id', studentByNis.id)
        .maybeSingle();

      if (byStudentId) {
        accountMatch = byStudentId;
      } else {
        return {
          statusCode: 401,
          body: {
            success: false,
            message: 'Akun login Anda belum dibuat oleh Admin Sekolah.',
          },
        };
      }
    }
  }

  if (!accountMatch) {
    return {
      statusCode: 401,
      body: {
        success: false,
        message: 'Username / NIS atau Password siswa tidak sesuai.',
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

  const isMatch = bcrypt.compareSync(password, accountMatch.password_hash);
  if (!isMatch) {
    return {
      statusCode: 401,
      body: {
        success: false,
        message: 'Username / NIS atau Password siswa tidak sesuai.',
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
  createStudentToken: (studentId: number, nis: string) => string
): Promise<StoreResult> {
  const cleanId = String(identifier || '').trim();
  if (!cleanId || !password) {
    return {
      statusCode: 400,
      body: { success: false, message: 'Username / NIS dan Password wajib diisi.' },
    };
  }

  // 1. Check Admin user first (case-insensitive username)
  const { data: adminUser, error: adminErr } = await supabase
    .from('users')
    .select('id, username, password_hash, name, role')
    .ilike('username', cleanId)
    .maybeSingle();

  if (adminErr) {
    return {
      statusCode: 500,
      body: { success: false, message: `Gagal memeriksa akun: ${adminErr.message}` },
    };
  }

  if (adminUser && bcrypt.compareSync(password, adminUser.password_hash)) {
    return {
      statusCode: 200,
      body: {
        success: true,
        accountType: 'admin',
        message: 'Login berhasil! Selamat datang Admin.',
        user: {
          id: adminUser.id,
          username: adminUser.username,
          name: adminUser.name,
          role: adminUser.role,
        },
      },
    };
  }

  // 2. Check Student account (by username or NIS)
  let accountMatch: {
    id: number;
    student_id: number;
    username: string;
    password_hash: string;
    is_active: number;
  } | null = null;
  let studentWithoutAccount = false;

  const { data: byUsername } = await supabase
    .from('student_accounts')
    .select('id, student_id, username, password_hash, is_active')
    .ilike('username', cleanId)
    .maybeSingle();

  if (byUsername) {
    accountMatch = byUsername;
  } else {
    const { data: studentByNis } = await supabase
      .from('students')
      .select('id')
      .ilike('nis', cleanId)
      .maybeSingle();

    if (studentByNis) {
      const { data: byStudentId } = await supabase
        .from('student_accounts')
        .select('id, student_id, username, password_hash, is_active')
        .eq('student_id', studentByNis.id)
        .maybeSingle();

      if (byStudentId) {
        accountMatch = byStudentId;
      } else {
        studentWithoutAccount = true;
      }
    }
  }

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

    if (bcrypt.compareSync(password, accountMatch.password_hash)) {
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
  }

  if (!adminUser && studentWithoutAccount) {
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
      message: 'Username / NIS atau Password tidak sesuai.',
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
      .prepare('SELECT username, password_hash, name, role FROM users')
      .all() as Array<{ username: string; password_hash: string; name: string; role: string }>;

    if (users.length > 0) {
      await supabase.from('users').upsert(users, { onConflict: 'username' });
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
