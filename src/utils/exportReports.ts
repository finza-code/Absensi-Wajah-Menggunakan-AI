import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { AttendanceRecord, Student } from '../types/index.ts';
import { getWIBDateString, getWIBDisplayDate } from './timezone.ts';

export interface ParsedImportStudentRow {
  rowNumber: number;
  nis: string;
  name: string;
  gender: 'L' | 'P' | '';
  class_name: string;
  phone: string;
  address: string;
  isValid: boolean;
  error?: string;
}

export function exportToExcel(
  records: AttendanceRecord[],
  metadata: {
    schoolName: string;
    academicYear: string;
    filterDate?: string;
    filterClass?: string;
    totalHadir: number;
    totalTerlambat: number;
    totalIzin: number;
    totalSakit?: number;
  }
) {
  const wb = XLSX.utils.book_new();

  // Prepare header rows
  const data: Array<Array<string | number>> = [
    [metadata.schoolName.toUpperCase()],
    ['LAPORAN REKAPITULASI PRESENSI SISWA'],
    [`Tahun Ajaran: ${metadata.academicYear} | Filter: ${metadata.filterClass || 'Semua Kelas'} | Tanggal: ${metadata.filterDate || 'Semua Periode'}`],
    [''],
    ['RINGKASAN KEHADIRAN:'],
    [
      'Total Hadir',
      metadata.totalHadir,
      'Total Terlambat',
      metadata.totalTerlambat,
      'Total Izin',
      metadata.totalIzin,
      'Total Sakit',
      metadata.totalSakit ?? 0,
    ],
    [''],
    ['No', 'Tanggal', 'Jam', 'NIS', 'Nama Siswa', 'Kelas', 'Status Kehadiran', 'Metode', 'Keterangan']
  ];

  // Append records
  records.forEach((r, idx) => {
    data.push([
      idx + 1,
      r.date,
      r.time,
      r.nis,
      r.student_name,
      r.class_name,
      r.status,
      r.method === 'face' ? 'AI Wajah' : 'Manual',
      r.notes || '-'
    ]);
  });

  const ws = XLSX.utils.aoa_to_sheet(data);

  // Set column widths
  ws['!cols'] = [
    { wch: 6 },  // No
    { wch: 14 }, // Tanggal
    { wch: 10 }, // Jam
    { wch: 14 }, // NIS
    { wch: 28 }, // Nama
    { wch: 14 }, // Kelas
    { wch: 16 }, // Status
    { wch: 12 }, // Metode
    { wch: 24 }  // Keterangan
  ];

  XLSX.utils.book_append_sheet(wb, ws, 'Rekap Absensi');

  const fileName = `Rekap_Absensi_${getWIBDateString()}.xlsx`;
  XLSX.writeFile(wb, fileName);
}

export function exportToPDF(
  records: AttendanceRecord[],
  metadata: {
    schoolName: string;
    academicYear: string;
    filterDate?: string;
    filterClass?: string;
    totalHadir: number;
    totalTerlambat: number;
    totalIzin: number;
    totalSakit?: number;
  }
) {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4'
  });

  // School Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(6, 78, 59); // Forest green
  doc.text(metadata.schoolName.toUpperCase(), 105, 18, { align: 'center' });

  doc.setFontSize(12);
  doc.setTextColor(30, 41, 59); // Slate 800
  doc.text('LAPORAN REKAPITULASI KEHADIRAN SISWA BERBASIS AI FACE RECOGNITION', 105, 25, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139); // Slate 500
  doc.text(
    `Tahun Ajaran: ${metadata.academicYear}   |   Periode: ${metadata.filterDate || 'Semua Tanggal'}   |   Kelas: ${metadata.filterClass || 'Semua Kelas'}`,
    105,
    31,
    { align: 'center' }
  );

  // Decorative green dividing line
  doc.setDrawColor(16, 185, 129); // Emerald 500
  doc.setLineWidth(0.8);
  doc.line(14, 34, 196, 34);

  // Summary box
  doc.setFillColor(240, 253, 244); // Green 50
  doc.roundedRect(14, 37, 182, 14, 2, 2, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(6, 95, 70); // Green 800
  doc.text(`HADIR: ${metadata.totalHadir}`, 18, 45);
  doc.setTextColor(180, 83, 9); // Amber 700
  doc.text(`TERLAMBAT: ${metadata.totalTerlambat}`, 52, 45);
  doc.setTextColor(37, 99, 235); // Blue 600
  doc.text(`IZIN: ${metadata.totalIzin}`, 93, 45);
  doc.setTextColor(109, 40, 217); // Violet 700
  doc.text(`SAKIT: ${metadata.totalSakit ?? 0}`, 124, 45);
  doc.setTextColor(71, 85, 105);
  doc.text(`TOTAL LOG: ${records.length}`, 160, 45);

  // Table
  const tableData = records.map((r, idx) => [
    (idx + 1).toString(),
    r.date,
    r.time,
    r.nis,
    r.student_name,
    r.class_name,
    r.status,
    r.method === 'face' ? 'AI Wajah' : 'Manual'
  ]);

  autoTable(doc, {
    startY: 55,
    head: [['No', 'Tanggal', 'Jam', 'NIS', 'Nama Siswa', 'Kelas', 'Status', 'Metode']],
    body: tableData,
    theme: 'grid',
    headStyles: {
      fillColor: [5, 150, 105], // Emerald 600
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 9,
      halign: 'center'
    },
    bodyStyles: {
      fontSize: 8.5,
      textColor: [30, 41, 59]
    },
    columnStyles: {
      0: { halign: 'center', cellWidth: 10 },
      1: { halign: 'center', cellWidth: 22 },
      2: { halign: 'center', cellWidth: 16 },
      3: { halign: 'center', cellWidth: 24 },
      4: { halign: 'left' },
      5: { halign: 'center', cellWidth: 24 },
      6: { halign: 'center', cellWidth: 22 },
      7: { halign: 'center', cellWidth: 20 }
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252]
    },
    margin: { left: 14, right: 14 }
  });

  // Footer & Signatures
  // @ts-expect-error autoTable adds lastAutoTable to doc
  const finalY = doc.lastAutoTable ? doc.lastAutoTable.finalY + 14 : 220;

  if (finalY < 250) {
    const todayStr = getWIBDisplayDate(new Date(), false);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(71, 85, 105);
    doc.text(`Dicetak pada: ${todayStr}`, 140, finalY);
    doc.text('Mengetahui,', 140, finalY + 5);
    doc.text('Admin / Kepala Tata Usaha', 140, finalY + 10);

    doc.setFont('helvetica', 'bold');
    doc.text('( ............................................. )', 140, finalY + 30);
  }

  const fileName = `Rekap_Absensi_${getWIBDateString()}.pdf`;
  doc.save(fileName);
}

export function exportStudentsToExcel(
  students: Student[],
  metadata: {
    schoolName: string;
    academicYear: string;
    filterClass?: string;
  }
) {
  const wb = XLSX.utils.book_new();

  const data: Array<Array<string | number>> = [
    [metadata.schoolName.toUpperCase()],
    ['DATA INDUK SISWA (TANPA DATA WAJAH)'],
    [`Tahun Ajaran: ${metadata.academicYear} | Filter Kelas: ${metadata.filterClass || 'Semua Kelas'} | Total: ${students.length} Siswa`],
    [''],
    ['No', 'NIS', 'Nama Lengkap', 'Jenis Kelamin', 'Kelas', 'No Telepon', 'Alamat', 'Status Wajah', 'Username Akun', 'Status Akun'],
  ];

  students.forEach((s, idx) => {
    const hasFace = (s.face_samples_count || 0) > 0;
    const hasAccount = Boolean(s.account_id);
    data.push([
      idx + 1,
      s.nis,
      s.name,
      s.gender,
      s.class_name,
      s.phone || '-',
      s.address || '-',
      hasFace ? 'Terdaftar' : 'Belum Terdaftar',
      s.account_username || '-',
      hasAccount ? (s.account_is_active === 1 ? 'Aktif' : 'Nonaktif') : 'Belum Ada Akun',
    ]);
  });

  const ws = XLSX.utils.aoa_to_sheet(data);
  ws['!cols'] = [
    { wch: 6 },
    { wch: 16 },
    { wch: 28 },
    { wch: 14 },
    { wch: 16 },
    { wch: 16 },
    { wch: 28 },
    { wch: 16 },
    { wch: 18 },
    { wch: 16 },
  ];

  XLSX.utils.book_append_sheet(wb, ws, 'Data Siswa');
  XLSX.writeFile(wb, `Data_Siswa_${getWIBDateString()}.xlsx`);
}

export function downloadStudentImportTemplate() {
  const wb = XLSX.utils.book_new();

  const templateData: Array<Array<string>> = [
    ['NIS', 'Nama Lengkap', 'Jenis Kelamin (L/P)', 'Kelas', 'No Telepon', 'Alamat'],
  ];
  const ws = XLSX.utils.aoa_to_sheet(templateData);
  ws['!cols'] = [
    { wch: 16 },
    { wch: 28 },
    { wch: 22 },
    { wch: 16 },
    { wch: 18 },
    { wch: 32 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Data Siswa');

  const guideData: Array<Array<string>> = [
    ['PETUNJUK PENGISIAN TEMPLATE IMPORT DATA SISWA (TANPA WAJAH)'],
    [''],
    ['Kolom', 'Wajib?', 'Keterangan / Format'],
    ['NIS', 'Wajib', 'Nomor Induk Siswa unik (contoh: 202601001). Tidak boleh duplikat.'],
    ['Nama Lengkap', 'Wajib', 'Nama lengkap siswa.'],
    ['Jenis Kelamin (L/P)', 'Wajib', 'Isi L atau Laki-laki, P atau Perempuan.'],
    ['Kelas', 'Wajib', 'Nama kelas siswa (contoh: XII RPL 1).'],
    ['No Telepon', 'Opsional', 'Nomor telepon atau WhatsApp siswa/wali.'],
    ['Alamat', 'Opsional', 'Alamat tempat tinggal siswa.'],
    [''],
    ['Catatan:', '', 'Data wajah tidak perlu diisi di Excel. Wajah siswa dapat direkam menyusul melalui menu Data Siswa -> Daftarkan Wajah.'],
  ];
  const guideWs = XLSX.utils.aoa_to_sheet(guideData);
  guideWs['!cols'] = [{ wch: 22 }, { wch: 10 }, { wch: 64 }];
  XLSX.utils.book_append_sheet(wb, guideWs, 'Petunjuk Pengisian');

  XLSX.writeFile(wb, 'Template_Import_Siswa.xlsx');
}

function normalizeHeaderKey(header: string): string {
  return header
    .toLowerCase()
    .replace(/\(.*?\)/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function normalizeImportGender(raw: unknown): 'L' | 'P' | '' {
  const val = String(raw ?? '').trim().toLowerCase();
  if (['l', 'lakilaki', 'laki-laki', 'laki', 'lk', 'male', 'm', 'pria'].includes(val)) return 'L';
  if (['p', 'perempuan', 'pr', 'wanita', 'female', 'f'].includes(val)) return 'P';
  return '';
}

export async function parseStudentImportFile(file: File): Promise<ParsedImportStudentRow[]> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = wb.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('File Excel/CSV tidak memiliki sheet data.');
  }

  const ws = wb.Sheets[firstSheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });

  // Find header row (first row containing NIS and Nama/Kelas)
  let headerRowIdx = -1;
  let colMap: Record<string, number> = {};

  for (let i = 0; i < Math.min(matrix.length, 15); i++) {
    const row = matrix[i];
    if (!Array.isArray(row)) continue;
    const candidateMap: Record<string, number> = {};

    row.forEach((cell, colIdx) => {
      const key = normalizeHeaderKey(String(cell ?? ''));
      if (!key) return;
      if (key === 'nis' || key === 'nomorinduk' || key === 'nomorinduksiswa') {
        candidateMap.nis = colIdx;
      } else if (
        key === 'nama' ||
        key === 'namalengkap' ||
        key === 'namasiswa' ||
        key === 'name'
      ) {
        candidateMap.name = colIdx;
      } else if (
        key === 'jk' ||
        key === 'jeniskelamin' ||
        key === 'kelamin' ||
        key === 'gender'
      ) {
        candidateMap.gender = colIdx;
      } else if (key === 'kelas' || key === 'classname' || key === 'class') {
        candidateMap.class_name = colIdx;
      } else if (
        key === 'telepon' ||
        key === 'notelepon' ||
        key === 'telp' ||
        key === 'notelp' ||
        key === 'hp' ||
        key === 'nohp' ||
        key === 'whatsapp' ||
        key === 'phone'
      ) {
        candidateMap.phone = colIdx;
      } else if (key === 'alamat' || key === 'address') {
        candidateMap.address = colIdx;
      }
    });

    if (
      candidateMap.nis !== undefined &&
      (candidateMap.name !== undefined || candidateMap.class_name !== undefined)
    ) {
      headerRowIdx = i;
      colMap = candidateMap;
      break;
    }
  }

  if (headerRowIdx === -1) {
    throw new Error(
      'Header kolom tidak ditemukan. Gunakan kolom: NIS, Nama Lengkap, Jenis Kelamin (L/P), Kelas.'
    );
  }

  const parsed: ParsedImportStudentRow[] = [];
  for (let i = headerRowIdx + 1; i < matrix.length; i++) {
    const row = matrix[i];
    if (!Array.isArray(row)) continue;

    const getCell = (key: string) => {
      const idx = colMap[key];
      if (idx === undefined) return '';
      const raw = row[idx];
      return raw === null || raw === undefined ? '' : String(raw).trim();
    };

    const nis = getCell('nis');
    const name = getCell('name');
    const rawGender = getCell('gender');
    const gender = normalizeImportGender(rawGender);
    const class_name = getCell('class_name');
    const phone = getCell('phone');
    const address = getCell('address');

    // Skip completely blank trailing rows
    if (!nis && !name && !rawGender && !class_name && !phone && !address) {
      continue;
    }

    const missing: string[] = [];
    if (!nis) missing.push('NIS');
    if (!name) missing.push('Nama');
    if (!gender) missing.push('JK (L/P)');
    if (!class_name) missing.push('Kelas');

    parsed.push({
      rowNumber: i + 1,
      nis,
      name,
      gender,
      class_name,
      phone: phone === '-' ? '' : phone,
      address: address === '-' ? '' : address,
      isValid: missing.length === 0,
      error: missing.length > 0 ? `Kolom wajib tidak valid: ${missing.join(', ')}` : undefined,
    });
  }

  return parsed;
}
