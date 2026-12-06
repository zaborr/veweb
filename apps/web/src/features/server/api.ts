import { queryOptions } from '@tanstack/react-query';
import { api } from '../../lib/api';

export type ServerAction = 'status' | 'update' | 'apt' | 'reboot' | 'backup' | 'restart' | 'prune';

export interface ServerInfo {
  server: {
    installed: boolean;
    busy: boolean;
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
      offsite: { enabled: boolean; okAt: string | null; failedAt: string | null; error: string | null };
      system: { pending: number; security: number; automatic: boolean } | null;
      rebootRequired: boolean;
    } | null;
    lastTask: {
      id: string;
      action: ServerAction;
      by: string;
      startedAt: string | null;
      finishedAt: string | null;
      ok: boolean;
      detail: string;
      log: string;
    } | null;
  };
  mail: {
    provider: string;
    limit: number;
    sentToday: number;
    queued: number;
    failedLastDay: number;
    resetsAt: string;
    brevoRemaining: number | null;
  };
}

export const serverQuery = queryOptions({
  queryKey: ['admin', 'server'],
  queryFn: () => api<ServerInfo>('/admin/server'),
  // While something runs, look again every few seconds.
  refetchInterval: (query) => (query.state.data?.server.busy ? 4000 : 60_000),
});

export const serverApi = {
  run: (action: ServerAction) => api<{ id: string }>('/admin/server/actions', { body: { action } }),
};
