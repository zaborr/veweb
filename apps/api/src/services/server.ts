import { randomUUID } from 'node:crypto';
import { readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { emailOutbox } from '@veweb/db';
import { and, count, eq, gte } from 'drizzle-orm';
import type { Account, Deps } from '../context';
import { ApiError } from '../lib/errors';

/**
 * The Servidor page. The API never runs anything on the server: it reads what
 * the maintenance scripts (deploy/host) write in a shared folder, and leaves a
 * request there for them.
 */

/**
 * Leaves out where the code comes from: repository addresses and the
 * account and branch names in merge messages.
 */
export function hideSource(text: string): string {
  return text
    .split('\n')
    .filter((line) => !/^\s*From\s+\S*github\.com/i.test(line))
    .join('\n')
    .replace(/Merge pull request #\d+ from \S+/g, 'Merge')
    .replace(/Merge branch '[^']*'(?: of \S+)?(?: into \S+)?/g, 'Merge')
    .replace(/(?:https?:\/\/|git@)github\.com[/:]\S*/gi, '')
    .replace(/\b[\w.-]+\/[\w.-]+\.git\b/g, '');
}

export const SERVER_ACTIONS = ['status', 'update', 'apt', 'reboot', 'backup', 'restart', 'prune'] as const;
export type ServerAction = (typeof SERVER_ACTIONS)[number];

/** `key=value` lines, as the scripts write them. */
export function parseKeyValues(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const at = line.indexOf('=');
    if (at > 0) out[line.slice(0, at)] = line.slice(at + 1).trim();
  }
  return out;
}

const num = (value: string | undefined) => (value === undefined || value === '' ? null : Number(value));
const seconds = (value: string | undefined) => {
  const n = num(value);
  return n === null || Number.isNaN(n) ? null : new Date(n * 1000).toISOString();
};

async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

export interface ServerState {
  installed: boolean;
  status: {
    checkedAt: string | null;
    uptimeSeconds: number | null;
    load: string | null;
    cpus: number | null;
    memory: { totalKb: number; availableKb: number } | null;
    disk: { totalKb: number; availableKb: number } | null;
    services: { name: string; state: string }[];
    version: string | null;
    versionDate: string | null;
    updates: number;
    updatesLatest: string | null;
    backup: { at: string; bytes: number } | null;
    /** The encrypted copy in Backblaze B2. */
    offsite: { enabled: boolean; okAt: string | null; failedAt: string | null; error: string | null };
    system: { pending: number; security: number; automatic: boolean } | null;
    rebootRequired: boolean;
  } | null;
  /** Asked for and not finished yet. */
  busy: boolean;
  lastTask: {
    id: string;
    action: string;
    by: string;
    startedAt: string | null;
    finishedAt: string | null;
    ok: boolean;
    detail: string;
    log: string;
  } | null;
}

export async function serverState(dir: string | undefined): Promise<ServerState> {
  if (!dir) return { installed: false, status: null, busy: false, lastTask: null };
  const statusText = await readText(join(dir, 'status'));
  const s = statusText ? parseKeyValues(statusText) : null;
  const lastText = await readText(join(dir, 'last-task'));
  const t = lastText ? parseKeyValues(lastText) : null;
  const pending = (await exists(join(dir, 'task'))) || (await exists(join(dir, 'task-running')));

  const memTotal = num(s?.mem_total);
  const memAvail = num(s?.mem_avail);
  const diskTotal = num(s?.disk_total);
  const diskAvail = num(s?.disk_avail);
  const backupAt = seconds(s?.backup_last);
  return {
    installed: statusText !== null,
    status: s && {
      checkedAt: seconds(s.checked),
      uptimeSeconds: num(s.uptime),
      load: s.load ?? null,
      cpus: num(s.cpus),
      memory: memTotal !== null && memAvail !== null ? { totalKb: memTotal, availableKb: memAvail } : null,
      disk: diskTotal !== null && diskAvail !== null ? { totalKb: diskTotal, availableKb: diskAvail } : null,
      services: (s.services ?? '')
        .split(' ')
        .filter(Boolean)
        .map((pair) => {
          const [name = '', state = ''] = pair.split(':');
          return { name, state };
        }),
      version: s.version || null,
      versionDate: seconds(s.version_date),
      updates: num(s.updates) ?? 0,
      updatesLatest: hideSource(s.updates_latest ?? '') || null,
      backup: backupAt ? { at: backupAt, bytes: num(s.backup_size) ?? 0 } : null,
      offsite: {
        enabled: s.offsite === 'on',
        okAt: seconds(s.offsite_ok),
        failedAt: seconds(s.offsite_failed),
        error: s.offsite_error || null,
      },
      system:
        s.apt_pending !== undefined
          ? {
              pending: num(s.apt_pending) ?? 0,
              security: num(s.apt_security) ?? 0,
              automatic: s.unattended === 'on',
            }
          : null,
      rebootRequired: s.reboot === '1',
    },
    busy: pending || (t !== null && !t.finished),
    lastTask: t && {
      id: t.id ?? '',
      action: t.action ?? '',
      by: t.by ?? '',
      startedAt: seconds(t.started),
      finishedAt: seconds(t.finished),
      ok: t.ok === '1',
      detail: t.detail ?? '',
      log: hideSource((await readText(join(dir, 'last-task.log'))) ?? '')
        .split('\n')
        .slice(-30)
        .join('\n')
        .slice(-4000),
    },
  };
}

/** Leaves the request for the scripts; one at a time. */
export async function requestServerAction(
  dir: string | undefined,
  actor: Account,
  action: ServerAction,
): Promise<string> {
  const state = await serverState(dir);
  if (!dir || !state.installed) {
    throw ApiError.badRequest(
      'not_installed',
      'El servidor no tiene instalada esta parte. Mira deploy/README.md.',
    );
  }
  if (state.busy) {
    throw ApiError.conflict('busy', 'Ya hay una tarea en marcha. Espera a que termine.');
  }
  const id = randomUUID();
  const by = actor.email ?? actor.legacyUsername ?? actor.id;
  const body = `id=${id}\naction=${action}\nby=${by}\n`;
  try {
    await writeFile(join(dir, 'task.tmp'), body, { mode: 0o640 });
    await rename(join(dir, 'task.tmp'), join(dir, 'task'));
  } catch {
    throw ApiError.badRequest(
      'not_writable',
      'No se pudo dejar la tarea al servidor: revisa la instalación.',
    );
  }
  return id;
}

const startOfUtcDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

let brevoCache: { at: number; value: number | null } | null = null;

/** Brevo's own count of what is left today, when Brevo is in use (cached 5 minutes). */
async function brevoCredits(deps: Deps, fetchImpl: typeof fetch): Promise<number | null> {
  const key = deps.config.BREVO_API_KEY;
  if (deps.config.MAIL_PROVIDER !== 'brevo' || !key) return null;
  const now = Date.now();
  if (brevoCache && now - brevoCache.at < 5 * 60_000) return brevoCache.value;
  let value: number | null = null;
  try {
    const res = await fetchImpl('https://api.brevo.com/v3/account', {
      headers: { 'api-key': key, accept: 'application/json' },
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) {
      const body = (await res.json()) as {
        plan?: { type?: string; creditsType?: string; credits?: number }[];
      };
      const plan = body.plan?.find((p) => p.type !== 'sms' && p.creditsType === 'sendLimit');
      value = typeof plan?.credits === 'number' ? Math.floor(plan.credits) : null;
    }
  } catch {
    value = null;
  }
  brevoCache = { at: now, value };
  return value;
}

export function resetBrevoCache() {
  brevoCache = null;
}

/** Emails today against the daily limit (it resets at 00:00 UTC). */
export async function mailUsage(deps: Deps, fetchImpl: typeof fetch = fetch) {
  const now = deps.now();
  const since = startOfUtcDay(now);
  const [sent] = await deps.db
    .select({ n: count() })
    .from(emailOutbox)
    .where(and(eq(emailOutbox.status, 'sent'), gte(emailOutbox.sentAt, since)));
  const [queued] = await deps.db
    .select({ n: count() })
    .from(emailOutbox)
    .where(eq(emailOutbox.status, 'pending'));
  const [failed] = await deps.db
    .select({ n: count() })
    .from(emailOutbox)
    .where(
      and(eq(emailOutbox.status, 'failed'), gte(emailOutbox.createdAt, new Date(now.getTime() - 86_400_000))),
    );
  return {
    provider: deps.config.MAIL_PROVIDER,
    limit: deps.config.MAIL_DAILY_LIMIT,
    sentToday: sent?.n ?? 0,
    queued: queued?.n ?? 0,
    failedLastDay: failed?.n ?? 0,
    resetsAt: new Date(since.getTime() + 86_400_000).toISOString(),
    brevoRemaining: await brevoCredits(deps, fetchImpl),
  };
}
