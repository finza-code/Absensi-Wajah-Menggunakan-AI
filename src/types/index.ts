export interface User {
  id: number;
  username: string;
  name: string;
  role: 'admin' | 'walikelas';
  assigned_class?: string | null;
  is_active?: number;
}

export interface WaliKelasAccount {
  id: number;
  username: string;
  name: string;
  role: 'walikelas';
  assigned_class: string;
  is_active: number;
  created_at?: string;
  student_count?: number;
}

export interface StudentSession {
  token: string;
  student: Student;
}

export interface Student {
  id: number;
  nis: string;
  username?: string;
  name: string;
  gender: 'L' | 'P';
  class_name: string;
  photo_url?: string;
  phone?: string;
  address?: string;
  face_samples_count?: number;
  account_id?: number | null;
  account_username?: string | null;
  account_is_active?: number | null;
  is_default_password?: boolean;
  descriptor?: number[];
  created_at?: string;
}

export interface StudentAccountItem {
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
}

export interface StudentAccountSummary {
  total_students: number;
  with_account: number;
  active_accounts: number;
  inactive_accounts: number;
  without_account: number;
}

export interface AttendanceRecord {
  id: number;
  student_id: number;
  student_name: string;
  nis: string;
  class_name: string;
  photo_url?: string;
  date: string;
  time: string;
  status: 'Hadir' | 'Terlambat' | 'Izin' | 'Sakit';
  method: 'face' | 'manual';
  notes?: string;
  created_at?: string;
}

export interface HolidayEntry {
  date: string; // YYYY-MM-DD
  name: string;
}

export interface HolidayInfo {
  isHoliday: boolean;
  type: 'weekly' | 'custom' | null;
  name: string;
  blockAttendance: boolean;
}

export interface DashboardStats {
  total_students: number;
  present_today: number;
  absent_today: number;
  late_today: number;
  permission_today: number;
  sick_today?: number;
  attendance_percentage: number;
  late_cutoff_time: string;
  school_name?: string;
  today_holiday?: HolidayInfo;
}

export interface AttendanceTrendDay {
  date: string;
  day_label: string;
  hadir: number;
  terlambat: number;
  izin: number;
  sakit?: number;
  total: number;
}

export interface SystemSettings {
  late_cutoff_time: string;
  school_name?: string;
  academic_year: string;
  weekly_holidays?: number[];
  holidays?: HolidayEntry[];
  block_attendance_on_holiday?: boolean;
}

export interface FaceDescriptorData {
  student_id: number;
  student_name: string;
  nis: string;
  class_name: string;
  photo_url?: string;
  descriptor: number[];
}

export interface LeaveNotificationItem {
  id: number;
  student_id: number;
  student_name: string;
  nis: string;
  class_name: string;
  photo_url?: string | null;
  status: 'Izin' | 'Sakit';
  date: string;
  time: string;
  notes?: string;
  created_at?: string;
}
