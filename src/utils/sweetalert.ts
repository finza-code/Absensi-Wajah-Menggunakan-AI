import Swal, { SweetAlertOptions } from 'sweetalert2';

// Base styling options for consistent Emerald Theme
const emeraldBase: SweetAlertOptions = {
  confirmButtonColor: '#059669', // Emerald 600
  cancelButtonColor: '#94a3b8',  // Slate 400
  color: '#1e293b',              // Slate 800
  background: '#ffffff',
  backdrop: 'rgba(6, 78, 59, 0.4)' // Forest green tint
};

export const showSuccess = (title: string, text?: string) => {
  return Swal.fire({
    ...emeraldBase,
    icon: 'success',
    title,
    text,
    timer: 2600,
    timerProgressBar: true,
    showConfirmButton: true,
    confirmButtonText: 'Oke, Mengerti'
  });
};

export const showQuickSuccess = (title: string, text?: string) => {
  return Swal.fire({
    ...emeraldBase,
    icon: 'success',
    title,
    text,
    timer: 1400,
    timerProgressBar: true,
    showConfirmButton: false
  });
};

export const showError = (title: string, text?: string) => {
  return Swal.fire({
    ...emeraldBase,
    icon: 'error',
    title,
    text,
    confirmButtonText: 'Tutup',
    confirmButtonColor: '#dc2626'
  });
};

export const showWarning = (title: string, text?: string) => {
  return Swal.fire({
    ...emeraldBase,
    icon: 'warning',
    title,
    text,
    confirmButtonText: 'Tutup',
    confirmButtonColor: '#d97706'
  });
};

export const showConfirm = async (
  title: string,
  text: string,
  confirmButtonText = 'Ya, Lanjutkan',
  cancelButtonText = 'Batal'
): Promise<boolean> => {
  const result = await Swal.fire({
    ...emeraldBase,
    icon: 'warning',
    title,
    text,
    showCancelButton: true,
    confirmButtonText,
    cancelButtonText,
    reverseButtons: true
  });
  return result.isConfirmed;
};

export const showTypedDeleteConfirm = async ({
  title,
  text,
  expectedText = 'hapus data',
  confirmButtonText = 'Ya, Hapus Data',
  cancelButtonText = 'Batal',
}: {
  title: string;
  text: string;
  expectedText?: string;
  confirmButtonText?: string;
  cancelButtonText?: string;
}): Promise<string | null> => {
  const result = await Swal.fire({
    ...emeraldBase,
    icon: 'warning',
    title,
    html: `
      <div style="text-align: center; font-size: 0.9rem; color: #334155;">
        <p style="margin-bottom: 12px;">${text}</p>
        <div style="background: #fef2f2; border: 1px solid #fecaca; border-radius: 10px; padding: 10px 12px; font-size: 0.82rem; color: #991b1b;">
          Untuk melanjutkan, ketik kata <b style="font-family: monospace;">${expectedText}</b> pada kolom di bawah ini:
        </div>
      </div>
    `,
    input: 'text',
    inputPlaceholder: `Ketik: ${expectedText}`,
    inputAttributes: {
      autocomplete: 'off',
      autocapitalize: 'off',
      spellcheck: 'false',
    },
    showCancelButton: true,
    confirmButtonText,
    confirmButtonColor: '#dc2626',
    cancelButtonText,
    reverseButtons: true,
    inputValidator: (value) => {
      if (!value || value.trim().toLowerCase() !== expectedText.toLowerCase()) {
        return `Anda harus mengetik "${expectedText}" dengan benar untuk menghapus data.`;
      }
      return null;
    },
  });

  if (result.isConfirmed && typeof result.value === 'string') {
    return result.value.trim().toLowerCase();
  }
  return null;
};

// Specialized alert for attendance success (Hadir vs Terlambat)
export const showAttendanceSuccess = (data: {
  studentName: string;
  nis: string;
  className: string;
  time: string;
  status: 'Hadir' | 'Terlambat' | 'Izin' | 'Sakit';
  photoUrl?: string;
}) => {
  const isLate = data.status === 'Terlambat';
  const isIzin = data.status === 'Izin';
  const isSakit = data.status === 'Sakit';
  const statusBadge = isLate
    ? `<span style="background-color: #fef3c7; color: #b45309; padding: 4px 12px; border-radius: 9999px; font-weight: 700; font-size: 0.85rem;">Terlambat</span>`
    : isIzin
    ? `<span style="background-color: #dbeafe; color: #1d4ed8; padding: 4px 12px; border-radius: 9999px; font-weight: 700; font-size: 0.85rem;">Izin</span>`
    : isSakit
    ? `<span style="background-color: #ede9fe; color: #6d28d9; padding: 4px 12px; border-radius: 9999px; font-weight: 700; font-size: 0.85rem;">Sakit</span>`
    : `<span style="background-color: #d1fae5; color: #065f46; padding: 4px 12px; border-radius: 9999px; font-weight: 700; font-size: 0.85rem;">Hadir Tepat Waktu</span>`;

  return Swal.fire({
    ...emeraldBase,
    icon: isLate ? 'warning' : 'success',
    title: isLate ? 'Absensi Tercatat (Terlambat)' : 'Absensi Berhasil!',
    html: `
      <div style="text-align: center; margin-top: 10px;">
        ${data.photoUrl ? `<img src="${data.photoUrl}" style="width: 72px; height: 72px; border-radius: 50%; object-fit: cover; margin: 0 auto 12px; border: 3px solid ${isLate ? '#f59e0b' : isIzin ? '#3b82f6' : isSakit ? '#7c3aed' : '#10b981'};" alt="Foto Siswa" />` : ''}
        <h3 style="font-size: 1.15rem; font-weight: 700; color: #064e3b; margin-bottom: 4px;">${data.studentName}</h3>
        <p style="color: #64748b; font-size: 0.875rem; margin-bottom: 12px;">NIS: <b>${data.nis}</b> | Kelas: <b>${data.className}</b></p>
        <div style="display: flex; justify-content: center; align-items: center; gap: 8px; margin-bottom: 8px;">
          ${statusBadge}
          <span style="font-family: monospace; font-size: 0.9rem; font-weight: 600; color: #334155;">Pukul ${data.time}</span>
        </div>
      </div>
    `,
    timer: 3000,
    timerProgressBar: true,
    confirmButtonText: 'Selesai',
    confirmButtonColor: isLate ? '#d97706' : '#059669'
  });
};

// Specialized alert for duplicate attendance
export const showDuplicateAlert = (studentName: string, time: string, status: string) => {
  return Swal.fire({
    ...emeraldBase,
    icon: 'warning',
    title: 'Sudah Absen Hari Ini!',
    html: `
      <div style="text-align: center; margin-top: 8px;">
        <p style="font-size: 1rem; color: #334155;">Siswa <b>${studentName}</b> sudah tercatat hadir hari ini.</p>
        <div style="background-color: #f1f5f9; border-radius: 10px; padding: 10px 16px; margin-top: 12px; display: inline-block;">
          <span style="color: #475569; font-size: 0.875rem;">Waktu Absen: <b>${time}</b> (${status})</span>
        </div>
      </div>
    `,
    timer: 3000,
    timerProgressBar: true,
    confirmButtonText: 'Tutup',
    confirmButtonColor: '#d97706'
  });
};

// Unrecognized face / unregistered student warning
export const showUnrecognizedAlert = () => {
  return Swal.fire({
    ...emeraldBase,
    icon: 'error',
    title: 'Siswa Tidak Terdaftar',
    text: 'Wajah tidak dikenali atau belum terdaftar di database siswa. Silakan daftarkan wajah di menu Data Siswa atau gunakan Input Absensi Manual.',
    timer: 3200,
    timerProgressBar: true,
    confirmButtonText: 'Coba Lagi',
    confirmButtonColor: '#dc2626'
  });
};

