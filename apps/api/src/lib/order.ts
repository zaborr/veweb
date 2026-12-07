import { z } from 'zod';

/** The body of a reorder: the ids in their new order. */
export const orderBody = z.object({
  ids: z.array(z.uuid()).min(1).max(1000),
});
