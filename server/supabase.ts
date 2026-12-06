import 'dotenv/config';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import fs from 'fs';
import path from 'path';

export const SUPABASE_PROJECT_NAME =
  process.env.SUPABASE_PROJECT_NAME || "finza-code's Project Presensi Pintar AI";
export const SUPABASE_PROJECT_ID =
  process.env.SUPABASE_PROJECT_ID || 'xahkdfqayqzzmtrabouw';

function normalizeSupabaseBaseUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/\/rest\/v1\/?$/i, '').replace(/\/+$/, '');
}

export const SUPABASE_URL = normalizeSupabaseBaseUrl(
  process.env.SUPABASE_URL || 'https://xahkdfqayqzzmtrabouw.supabase.co'
);

export const SUPABASE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
  process.env.SUPABASE_PUBLISHABLE_KEY?.trim() ||
  'sb_publishable_cmiguFYBOJskRSEgKUOJaA_lv42-g1y';

export const REQUIRED_SUPABASE_TABLES = [
  'users',
  'students',
  'face_data',
  'attendances',
  'settings',
  'student_accounts',
] as const;

export const supabase: SupabaseClient = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
});

export interface SupabaseStatus {
  configured: boolean;
  connected: boolean;
  tablesReady: boolean;
  projectName: string;
  projectId: string;
  supabaseUrl: string;
  missingTables: string[];
  errorMessage?: string;
}

let cachedStatus: { status: SupabaseStatus; checkedAt: number } | null = null;
const STATUS_CACHE_TTL_MS = 10_000;

export function invalidateSupabaseStatusCache(): void {
  cachedStatus = null;
}

export function getSupabaseSchemaSql(): string {
  try {
    const schemaPath = path.resolve(process.cwd(), 'supabase_schema.sql');
    return fs.readFileSync(schemaPath, 'utf8');
  } catch {
    return '';
  }
}

export async function checkSupabaseStatus(forceRefresh = false): Promise<SupabaseStatus> {
  const now = Date.now();
  if (!forceRefresh && cachedStatus && now - cachedStatus.checkedAt < STATUS_CACHE_TTL_MS) {
    return cachedStatus.status;
  }

  const missingTables: string[] = [];
  let connected = false;
  let errorMessage: string | undefined;

  for (const table of REQUIRED_SUPABASE_TABLES) {
    try {
      const { error } = await supabase.from(table).select('id').limit(1);
      if (!error) {
        connected = true;
      } else if (error.code === 'PGRST205' || error.message?.includes('schema cache')) {
        connected = true;
        missingTables.push(table);
      } else {
        // Other HTTP/PostgREST errors (e.g. RLS 42501 or network error)
        if (error.code) {
          connected = true;
        }
        missingTables.push(table);
        errorMessage = error.message || errorMessage;
      }
    } catch (err: unknown) {
      errorMessage = err instanceof Error ? err.message : 'Tidak dapat menghubungi server Supabase.';
    }
  }

  const status: SupabaseStatus = {
    configured: Boolean(SUPABASE_URL && SUPABASE_KEY),
    connected,
    tablesReady: connected && missingTables.length === 0 && !errorMessage,
    projectName: SUPABASE_PROJECT_NAME,
    projectId: SUPABASE_PROJECT_ID,
    supabaseUrl: SUPABASE_URL,
    missingTables,
    errorMessage,
  };

  cachedStatus = { status, checkedAt: now };
  return status;
}

export async function isSupabaseActive(): Promise<boolean> {
  const status = await checkSupabaseStatus(false);
  return status.tablesReady;
}
