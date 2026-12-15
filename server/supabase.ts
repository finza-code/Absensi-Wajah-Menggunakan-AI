import 'dotenv/config';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import fs from 'fs';
import path from 'path';

function normalizeSupabaseBaseUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/\/rest\/v1\/?$/i, '').replace(/\/+$/, '');
}

function extractProjectRefFromUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    const match = parsed.hostname.match(/^([a-z0-9-]+)\.supabase\.co$/i);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

function extractJwtProjectRef(token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      ref?: string;
    };
    return typeof payload?.ref === 'string' ? payload.ref : null;
  } catch {
    return null;
  }
}

export const SUPABASE_URL = normalizeSupabaseBaseUrl(
  process.env.SUPABASE_URL || 'https://xahkdfqayqzzmtrabouw.supabase.co'
);

const urlProjectRef = extractProjectRefFromUrl(SUPABASE_URL);

export const SUPABASE_PROJECT_NAME =
  process.env.SUPABASE_PROJECT_NAME || "finza-code's Project Presensi Pintar AI";
export const SUPABASE_PROJECT_ID =
  urlProjectRef || process.env.SUPABASE_PROJECT_ID || 'xahkdfqayqzzmtrabouw';

function resolveSupabaseKey(): string {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';
  const publishableKey =
    process.env.SUPABASE_PUBLISHABLE_KEY?.trim() ||
    process.env.SUPABASE_ANON_KEY?.trim() ||
    '';

  if (serviceKey) {
    const serviceRef = extractJwtProjectRef(serviceKey);
    if (!serviceRef || !urlProjectRef || serviceRef === urlProjectRef) {
      return serviceKey;
    }
    console.warn(
      `[Supabase] SUPABASE_SERVICE_ROLE_KEY cocok dengan proyek "${serviceRef}" bukan "${urlProjectRef}", beralih ke SUPABASE_PUBLISHABLE_KEY.`
    );
  }

  if (publishableKey) {
    const pubRef = extractJwtProjectRef(publishableKey);
    if (!pubRef || !urlProjectRef || pubRef === urlProjectRef) {
      return publishableKey;
    }
  }

  return 'sb_publishable_cmiguFYBOJskRSEgKUOJaA_lv42-g1y';
}

function buildSupabaseClient(key: string): SupabaseClient {
  return createClient(SUPABASE_URL, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

let activeSupabaseKey = resolveSupabaseKey();
let activeSupabaseClient: SupabaseClient = buildSupabaseClient(activeSupabaseKey);

export const SUPABASE_KEY = activeSupabaseKey;

export const REQUIRED_SUPABASE_TABLES = [
  'users',
  'students',
  'face_data',
  'attendances',
  'settings',
  'student_accounts',
] as const;

export const supabase: SupabaseClient = new Proxy({} as SupabaseClient, {
  get(_target, prop) {
    const client = activeSupabaseClient as unknown as Record<PropertyKey, unknown>;
    const val = client[prop];
    return typeof val === 'function' ? val.bind(client) : val;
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

async function testTablesWithClient(client: SupabaseClient): Promise<{
  connected: boolean;
  missingTables: string[];
  errorMessage?: string;
}> {
  const missingTables: string[] = [];
  let connected = false;
  let errorMessage: string | undefined;

  for (const table of REQUIRED_SUPABASE_TABLES) {
    try {
      const { error } = await client.from(table).select('id').limit(1);
      if (!error) {
        connected = true;
      } else if (
        error.code === 'PGRST205' ||
        error.code === '42P01' ||
        error.message?.includes('schema cache') ||
        error.message?.includes('Could not find the table')
      ) {
        connected = true;
        missingTables.push(table);
      } else {
        if (error.code) {
          connected = true;
        }
        errorMessage = error.message || errorMessage;
      }
    } catch (err: unknown) {
      errorMessage = err instanceof Error ? err.message : 'Tidak dapat menghubungi server Supabase.';
    }
  }

  return { connected, missingTables, errorMessage };
}

export async function checkSupabaseStatus(forceRefresh = false): Promise<SupabaseStatus> {
  const now = Date.now();
  if (!forceRefresh && cachedStatus && now - cachedStatus.checkedAt < STATUS_CACHE_TTL_MS) {
    return cachedStatus.status;
  }

  let result = await testTablesWithClient(activeSupabaseClient);

  // If an inherited/old SUPABASE_SERVICE_ROLE_KEY fails with an API key error,
  // try falling back to SUPABASE_PUBLISHABLE_KEY / default publishable key automatically.
  if (result.errorMessage) {
    const fallbackCandidates = [
      process.env.SUPABASE_PUBLISHABLE_KEY?.trim() || '',
      process.env.SUPABASE_ANON_KEY?.trim() || '',
      'sb_publishable_cmiguFYBOJskRSEgKUOJaA_lv42-g1y',
    ].filter((k) => k && k !== activeSupabaseKey);

    for (const candidateKey of fallbackCandidates) {
      const candidateClient = buildSupabaseClient(candidateKey);
      const candidateResult = await testTablesWithClient(candidateClient);
      if (candidateResult.connected && candidateResult.missingTables.length === 0 && !candidateResult.errorMessage) {
        activeSupabaseKey = candidateKey;
        activeSupabaseClient = candidateClient;
        result = candidateResult;
        break;
      }
    }
  }

  const status: SupabaseStatus = {
    configured: Boolean(SUPABASE_URL && activeSupabaseKey),
    connected: result.connected,
    tablesReady: result.connected && result.missingTables.length === 0 && !result.errorMessage,
    projectName: SUPABASE_PROJECT_NAME,
    projectId: SUPABASE_PROJECT_ID,
    supabaseUrl: SUPABASE_URL,
    missingTables: result.missingTables,
    errorMessage: result.errorMessage,
  };

  cachedStatus = { status, checkedAt: now };
  return status;
}

export async function isSupabaseActive(): Promise<boolean> {
  const status = await checkSupabaseStatus(false);
  return status.tablesReady;
}
