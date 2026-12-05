-- ========================================================
-- DATABASE SCHEMA: WEB ABSENSI SISWA BERBASIS AI FACE RECOGNITION
-- DBMS Target: MySQL 8.0+ / MariaDB 10.5+
-- ========================================================

CREATE DATABASE IF NOT EXISTS `db_absensi_siswa` 
DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

USE `db_absensi_siswa`;

-- --------------------------------------------------------
-- Table: users (Akun Admin)
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `users` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `username` VARCHAR(50) NOT NULL UNIQUE,
  `password_hash` VARCHAR(255) NOT NULL,
  `name` VARCHAR(100) NOT NULL,
  `role` ENUM('admin') NOT NULL DEFAULT 'admin',
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table: students (Data Siswa)
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `students` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `nis` VARCHAR(30) NOT NULL UNIQUE,
  `name` VARCHAR(100) NOT NULL,
  `gender` ENUM('L', 'P') NOT NULL,
  `class_name` VARCHAR(50) NOT NULL,
  `photo_url` TEXT NULL,
  `phone` VARCHAR(20) NULL,
  `address` TEXT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX `idx_class_name` (`class_name`),
  INDEX `idx_nis` (`nis`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table: face_data (Data Embedding Wajah Siswa)
-- Menyimpan vektor embedding (128 dimensi) dari face-api.js
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `face_data` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `student_id` INT NOT NULL,
  `descriptor` LONGTEXT NOT NULL COMMENT 'JSON array of 128 float values',
  `sample_index` INT DEFAULT 1,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT `fk_face_student` FOREIGN KEY (`student_id`) 
    REFERENCES `students` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  INDEX `idx_student_face` (`student_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table: attendances (Riwayat Absensi)
-- Satu siswa hanya bisa memiliki satu absensi per hari (UNIQUE)
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `attendances` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `student_id` INT NOT NULL,
  `date` DATE NOT NULL,
  `time` TIME NOT NULL,
  `status` ENUM('Hadir', 'Terlambat', 'Izin') NOT NULL DEFAULT 'Hadir',
  `method` ENUM('face', 'manual') NOT NULL DEFAULT 'face',
  `notes` VARCHAR(255) NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT `fk_attendance_student` FOREIGN KEY (`student_id`) 
    REFERENCES `students` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  UNIQUE KEY `unique_student_daily_attendance` (`student_id`, `date`),
  INDEX `idx_attendance_date` (`date`),
  INDEX `idx_attendance_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- Table: settings (Pengaturan Sistem)
-- --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `settings` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `key_name` VARCHAR(50) NOT NULL UNIQUE,
  `value` VARCHAR(255) NOT NULL,
  `description` VARCHAR(255) NULL,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------
-- SEED DATA AWAL
-- --------------------------------------------------------

-- Akun Default Admin (Password: admin123)
-- Hash bcrypt '$2a$10$w8k2iTflL2VwRz2Wc5D6l.Qy/1uF9n4sTzWcT7m9L8V/yD.zD7q5y'
INSERT INTO `users` (`username`, `password_hash`, `name`, `role`) 
VALUES ('admin', '$2a$10$tZ8G33p0yWvKzK04YtC2aOXyZ8eQn28r4E4K4d.N1bZ7uKkK.q12e', 'Administrator Sekolah', 'admin')
ON DUPLICATE KEY UPDATE `username`=`username`;

-- Pengaturan Batas Waktu Masuk
INSERT INTO `settings` (`key_name`, `value`, `description`)
VALUES 
  ('late_cutoff_time', '07:15', 'Batas jam masuk sekolah, setelah jam ini status adalah Terlambat'),
  ('school_name', 'SMK Negeri 1 Prestasi', 'Nama sekolah'),
  ('academic_year', '2026/2027', 'Tahun ajaran aktif')
ON DUPLICATE KEY UPDATE `key_name`=`key_name`;

-- Data Contoh Siswa
INSERT INTO `students` (`id`, `nis`, `name`, `gender`, `class_name`, `photo_url`, `phone`, `address`) VALUES
(1, '202601001', 'Ahmad Rizky Pratama', 'L', 'XII RPL 1', 'https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?auto=format&fit=crop&w=300&q=80', '081234567801', 'Jl. Merdeka No. 12, Jakarta'),
(2, '202601002', 'Siti Nur Aisyah', 'P', 'XII RPL 1', 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=300&q=80', '081234567802', 'Jl. Melati No. 45, Jakarta'),
(3, '202601003', 'Budi Santoso', 'L', 'XI TKJ 2', 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=300&q=80', '081234567803', 'Jl. Kenanga No. 8, Jakarta'),
(4, '202601004', 'Dewi Lestari', 'P', 'XI TKJ 2', 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=300&q=80', '081234567804', 'Jl. Cempaka No. 23, Jakarta'),
(5, '202601005', 'Fajar Ramadhan', 'L', 'X DKV 1', 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?auto=format&fit=crop&w=300&q=80', '081234567805', 'Jl. Dahlia No. 17, Jakarta'),
(6, '202601006', 'Nabila Zahra', 'P', 'X DKV 1', 'https://images.unsplash.com/photo-1438761681033-6461ffad8d80?auto=format&fit=crop&w=300&q=80', '081234567806', 'Jl. Anggrek No. 31, Jakarta')
ON DUPLICATE KEY UPDATE `nis`=`nis`;
