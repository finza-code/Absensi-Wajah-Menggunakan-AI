import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { AttendanceRecord } from '../types/index.ts';
import { getWIBDateString, getWIBDisplayDate } from './timezone.ts';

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
    ['Total Hadir', metadata.totalHadir, 'Total Terlambat', metadata.totalTerlambat, 'Total Izin', metadata.totalIzin],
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
  doc.setFontSize(9);
  doc.setTextColor(6, 95, 70); // Green 800
  doc.text(`TOTAL HADIR: ${metadata.totalHadir}`, 22, 45);
  doc.setTextColor(180, 83, 9); // Amber 700
  doc.text(`TERLAMBAT: ${metadata.totalTerlambat}`, 75, 45);
  doc.setTextColor(59, 130, 246); // Blue 500
  doc.text(`IZIN: ${metadata.totalIzin}`, 128, 45);
  doc.setTextColor(71, 85, 105);
  doc.text(`TOTAL LOG: ${records.length}`, 165, 45);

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
