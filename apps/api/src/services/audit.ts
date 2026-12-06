import { auditLog } from '@veweb/db';
import type { Account, Deps } from '../context';

/** Records an admin action. The root administrator shows as the platform. */
export async function audit(
  deps: Deps,
  actor: Account,
  action: string,
  target: { gbId?: string | null; type?: string; id?: string; details?: Record<string, unknown> } = {},
): Promise<void> {
  await deps.db.insert(auditLog).values({
    actorAccountId: actor.isRoot ? null : actor.id,
    actorIsRoot: actor.isRoot,
    action,
    gbId: target.gbId ?? null,
    targetType: target.type ?? null,
    targetId: target.id ?? null,
    details: target.details ?? null,
  });
}
