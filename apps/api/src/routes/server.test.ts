import { mkdtempSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emailOutbox } from '@veweb/db';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { hideSource, mailUsage, parseKeyValues, resetBrevoCache } from '../services/server';
import { createAccount, signedIn } from '../test/accounts';
import { TEST_DATABASE_URL, useTestApi } from '../test/helpers';

const dir = mkdtempSync(join(tmpdir(), 'veweb-host-'));

const STATUS = `checked=1764583200
uptime=86400
load=0.10 0.20 0.30
cpus=2
mem_total=2000000
mem_avail=1500000
disk_total=40000000
disk_avail=30000000
services=api:running db:running web:running worker:running
version=abc1234
version_date=1764500000
updates=2
updates_latest=Web: something new
backup_last=1764560000
backup_size=123456
offsite=on
offsite_failed=1764570000
offsite_error=rclone
apt_pending=5
apt_security=1
unattended=on
reboot=1
`;

describe('server status files', () => {
  it('reads key=value lines, keeping "=" in values', () => {
    expect(parseKeyValues('a=1\nb=x=y\nbad\n')).toEqual({ a: '1', b: 'x=y' });
  });
});

describe.skipIf(!TEST_DATABASE_URL)('Servidor page', () => {
  const t = useTestApi({ HOST_RUNTIME_DIR: dir, MAIL_DAILY_LIMIT: 300 });

  beforeEach(async () => {
    await rm(dir, { recursive: true, force: true });
    const { mkdir } = await import('node:fs/promises');
    await mkdir(dir, { recursive: true });
    resetBrevoCache();
  });

  afterAll(() => rm(dir, { recursive: true, force: true }));

  async function superadmin() {
    await createAccount(t, 'sara@example.com', { superadmin: true });
    return signedIn(t, 'sara@example.com', true);
  }

  it('says when the server part is not installed', async () => {
    const admin = await superadmin();
    const res = await admin.call('GET', '/admin/server');
    expect(res.body?.server).toMatchObject({ installed: false, busy: false });
    const ask = await admin.call('POST', '/admin/server/actions', { action: 'prune' });
    expect(ask.body?.error.code).toBe('not_installed');
  });

  it('shows the state the scripts wrote', async () => {
    await writeFile(join(dir, 'status'), STATUS);
    const admin = await superadmin();
    const { body } = await admin.call('GET', '/admin/server');
    expect(body?.server.installed).toBe(true);
    expect(body?.server.status).toMatchObject({
      uptimeSeconds: 86400,
      cpus: 2,
      disk: { totalKb: 40000000, availableKb: 30000000 },
      version: 'abc1234',
      updates: 2,
      updatesLatest: 'Web: something new',
      backup: { bytes: 123456 },
      offsite: { enabled: true, okAt: null, error: 'rclone' },
      system: { pending: 5, security: 1, automatic: true },
      rebootRequired: true,
    });
    expect(body?.server.status.services).toContainEqual({ name: 'web', state: 'running' });
  });

  it('leaves one request at a time for the scripts, and reports the result', async () => {
    await writeFile(join(dir, 'status'), STATUS);
    const admin = await superadmin();
    const res = await admin.call('POST', '/admin/server/actions', { action: 'prune' });
    expect(res.status).toBe(202);
    const task = parseKeyValues(await readFile(join(dir, 'task'), 'utf8'));
    expect(task).toEqual({ id: res.body?.id, action: 'prune', by: 'sara@example.com' });
    expect((await admin.call('GET', '/admin/server')).body?.server.busy).toBe(true);
    const again = await admin.call('POST', '/admin/server/actions', { action: 'apt' });
    expect(again.body?.error.code).toBe('busy');

    // The script picks it up and finishes.
    await rm(join(dir, 'task'));
    await writeFile(
      join(dir, 'last-task'),
      `id=${res.body?.id}\naction=prune\nby=sara@example.com\nstarted=1764583200\nfinished=1764583260\nok=1\ndetail=512\n`,
    );
    await writeFile(join(dir, 'last-task.log'), 'Total reclaimed space: 512MB\n');
    const { body } = await admin.call('GET', '/admin/server');
    expect(body?.server.busy).toBe(false);
    expect(body?.server.lastTask).toMatchObject({ action: 'prune', ok: true, detail: '512' });
    expect(body?.server.lastTask.log).toContain('512MB');
  });

  it('refuses unknown actions, and everyone but superadmins', async () => {
    await writeFile(join(dir, 'status'), STATUS);
    const admin = await superadmin();
    expect((await admin.call('POST', '/admin/server/actions', { action: 'rm -rf' })).status).toBe(400);
    await createAccount(t, 'ana@example.com', { totp: true });
    const other = await signedIn(t, 'ana@example.com', true);
    expect((await other.call('GET', '/admin/server')).status).toBe(403);
    expect((await other.call('POST', '/admin/server/actions', { action: 'reboot' })).status).toBe(403);
  });

  it('counts emails sent today against the limit, and asks Brevo what is left', async () => {
    const now = t.deps.now();
    await t.deps.db.insert(emailOutbox).values([
      { toEmail: 'a@example.com', template: 'news', status: 'sent', sentAt: now },
      { toEmail: 'b@example.com', template: 'news', status: 'sent', sentAt: now },
      {
        toEmail: 'c@example.com',
        template: 'news',
        status: 'sent',
        sentAt: new Date(now.getTime() - 2 * 86_400_000),
      },
      { toEmail: 'd@example.com', template: 'news', status: 'pending' },
      { toEmail: 'e@example.com', template: 'news', status: 'failed' },
    ]);
    const plain = await mailUsage(t.deps);
    expect(plain).toMatchObject({
      limit: 300,
      sentToday: 2,
      queued: 1,
      failedLastDay: 1,
      brevoRemaining: null,
    });

    const asked: string[] = [];
    const fakeFetch = (async (url: string) => {
      asked.push(url);
      return new Response(
        JSON.stringify({ plan: [{ type: 'free', creditsType: 'sendLimit', credits: 298 }] }),
      );
    }) as unknown as typeof fetch;
    const brevo = await mailUsage(
      { ...t.deps, config: { ...t.deps.config, MAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'key' } },
      fakeFetch,
    );
    expect(brevo.brevoRemaining).toBe(298);
    expect(asked).toEqual(['https://api.brevo.com/v3/account']);
  });
});

describe('hideSource', () => {
  it('leaves out the repository and the GitHub account', () => {
    const log = [
      'From https://github.com/someone/somerepo',
      '   abc..def  main -> origin/main',
      'Updated to 1a2b3c Merge pull request #46 from someone/feat-x',
      "Merge branch 'main' of github.com:someone/somerepo",
      'see git@github.com:someone/somerepo.git',
    ].join('\n');
    const out = hideSource(log);
    expect(out).not.toMatch(/someone|somerepo|github/i);
    expect(out).toContain('Updated to 1a2b3c Merge');
  });
});
