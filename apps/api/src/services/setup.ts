import { localized, type Lang } from '@veweb/domain';
import { paymentMethods, shippingZones } from '@veweb/db';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Deps } from '../context';
import { ApiError } from '../lib/errors';

const cents = z.number().int().min(0).max(100_000_000);

export const zoneBody = z.object({
  name: z.string().trim().min(1, 'Escribe el nombre de la zona, como «España».').max(60),
  nameEn: z
    .string()
    .trim()
    .max(60)
    .nullish()
    .transform((v) => (v === undefined ? undefined : v || null)),
  priceCents: cents,
  freeFromCents: cents.positive().nullable().default(null),
  active: z.boolean().default(true),
});

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export const methodBody = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('crypto'),
      chain: z.enum(['base', 'ethereum', 'solana']),
      token: z.enum(['USDC', 'EURC']),
      address: z.string().trim(),
      active: z.boolean().default(true),
    })
    .refine((m) => (m.chain === 'solana' ? SOLANA_ADDRESS : EVM_ADDRESS).test(m.address), {
      path: ['address'],
      message: 'Esa dirección no es de esta red. Cópiala otra vez desde la wallet.',
    }),
  z.object({
    kind: z.literal('manual'),
    name: z.string().trim().min(1, 'Escribe cómo se llama el método, como «Transferencia».').max(40),
    instructions: z.string().trim().min(1, 'Explica cómo se paga.').max(1000),
    nameEn: z
      .string()
      .trim()
      .max(40)
      .nullish()
      .transform((v) => (v === undefined ? undefined : v || null)),
    instructionsEn: z
      .string()
      .trim()
      .max(1000)
      .nullish()
      .transform((v) => (v === undefined ? undefined : v || null)),
    active: z.boolean().default(true),
  }),
]);

/** Official token contracts (EVM) and mints (Solana), 6 decimals both. */
export const TOKEN_CONTRACTS = {
  base: {
    USDC: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    EURC: '0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42',
  },
  ethereum: {
    USDC: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
    EURC: '0x1aBaEA1f7C830bD89Acc67eC4af516284b1bC33c',
  },
  solana: {
    USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    EURC: 'HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr',
  },
} as const;

export const CHAIN_NAMES = { base: 'Base', ethereum: 'Ethereum', solana: 'Solana' } as const;
export const EXPLORER_TX = {
  base: 'https://basescan.org/tx/',
  ethereum: 'https://etherscan.io/tx/',
  solana: 'https://solscan.io/tx/',
} as const;

export async function zonesOf(deps: Deps, gbId: string, onlyActive = false) {
  return deps.db
    .select()
    .from(shippingZones)
    .where(
      onlyActive
        ? and(eq(shippingZones.gbId, gbId), eq(shippingZones.active, true))
        : eq(shippingZones.gbId, gbId),
    )
    .orderBy(asc(shippingZones.position), asc(shippingZones.name));
}

export async function methodsOf(deps: Deps, gbId: string, onlyActive = false) {
  return deps.db
    .select()
    .from(paymentMethods)
    .where(
      onlyActive
        ? and(eq(paymentMethods.gbId, gbId), eq(paymentMethods.active, true))
        : eq(paymentMethods.gbId, gbId),
    )
    .orderBy(asc(paymentMethods.position));
}

export async function zoneOfGb(deps: Deps, gbId: string, zoneId: string) {
  const [zone] = await deps.db
    .select()
    .from(shippingZones)
    .where(and(eq(shippingZones.id, zoneId), eq(shippingZones.gbId, gbId)));
  if (!zone) throw ApiError.notFound('Esta zona de envío no existe.');
  return zone;
}

export async function methodOfGb(deps: Deps, gbId: string, methodId: string) {
  const [method] = await deps.db
    .select()
    .from(paymentMethods)
    .where(and(eq(paymentMethods.id, methodId), eq(paymentMethods.gbId, gbId)));
  if (!method) throw ApiError.notFound('Esta forma de pago no existe.');
  return method;
}

/** A payment method as customers see it: what to send, where, and the token's contract. */
export function publicMethod(m: typeof paymentMethods.$inferSelect, lang: Lang = 'es') {
  if (m.kind === 'manual')
    return {
      id: m.id,
      kind: 'manual' as const,
      name: localized(lang, m.name ?? '', m.nameEn),
      instructions: localized(lang, m.instructions ?? '', m.instructionsEn),
    };
  const chain = m.chain ?? 'base';
  const token = m.token ?? 'USDC';
  return {
    id: m.id,
    kind: 'crypto' as const,
    chain,
    chainName: CHAIN_NAMES[chain],
    token,
    address: m.address,
    contract: TOKEN_CONTRACTS[chain][token],
  };
}
