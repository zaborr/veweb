import { accounts, orderItems, orders } from '@veweb/db';
import { tr, type Lang } from '@veweb/domain';
import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import type { Deps } from '../context';
import { decryptText } from '../lib/crypto';
import { buildCsv, buildXlsx, type CellValue, type Sheet } from '../lib/export/xlsx';
import type { Gb } from './gbs';
import type { AddressData } from './orders';

/** Which orders: all that go ahead, paid ones still to ship, or shipped ones. */
export const EXPORT_SCOPES = ['todos', 'por-enviar', 'enviados'] as const;
export type ExportScope = (typeof EXPORT_SCOPES)[number];

const STATUS: Record<string, string> = {
  awaiting_payment: 'Esperando pago',
  payment_review: 'Pago por revisar',
  paid: 'Pagado',
  shipped: 'Enviado',
  cancelled: 'Cancelado',
};

const text = (value: string | null | undefined): string => value ?? '';

/**
 * In CSV and pasted text a spreadsheet runs a cell that starts with = + - @
 * as a formula: texts people typed are made plain text there. (Excel files
 * keep text as text.)
 */
const plain = (rows: CellValue[][]): CellValue[][] =>
  rows.map((row) => row.map((v) => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v)));

const money = (cents: number): CellValue => ({ money: cents / 100 });

interface Row {
  order: typeof orders.$inferSelect;
  email: string | null;
  username: string | null;
  address: AddressData | null;
  lines: (typeof orderItems.$inferSelect)[];
}

async function load(deps: Deps, gb: Gb, scope: ExportScope): Promise<Row[]> {
  const where =
    scope === 'por-enviar'
      ? eq(orders.status, 'paid')
      : scope === 'enviados'
        ? eq(orders.status, 'shipped')
        : ne(orders.status, 'cancelled');
  const rows = await deps.db
    .select({ order: orders, email: accounts.email, username: accounts.legacyUsername })
    .from(orders)
    .leftJoin(accounts, eq(accounts.id, orders.accountId))
    .where(and(eq(orders.gbId, gb.id), where))
    .orderBy(asc(orders.number));
  const ids = rows.map((r) => r.order.id);
  const lines =
    ids.length === 0
      ? []
      : await deps.db
          .select()
          .from(orderItems)
          .where(inArray(orderItems.orderId, ids))
          .orderBy(asc(orderItems.id));
  return rows.map(({ order, email, username }) => ({
    order,
    email,
    username,
    address: order.addressData
      ? (JSON.parse(decryptText(deps.dataKey, order.addressData)) as AddressData)
      : null,
    lines: lines.filter((l) => l.orderId === order.id),
  }));
}

/** One row per order, with where it goes: what a shipping sheet needs. */
function ordersSheet(rows: Row[], lang: Lang): Sheet {
  const h = (es: string) => tr(lang, es);
  return {
    name: h('Pedidos'),
    widths: [9, 17, 16, 28, 26, 34, 12, 18, 16, 14, 16, 16, 44, 11, 11, 11, 20, 30],
    rows: [
      [
        h('Pedido'),
        h('Fecha'),
        h('Estado'),
        h('Correo'),
        h('Nombre'),
        h('Dirección'),
        h('Código postal'),
        h('Ciudad'),
        h('Provincia'),
        h('País'),
        h('Teléfono'),
        h('Zona'),
        h('Productos'),
        h('Envío'),
        h('Total'),
        h('Pagado'),
        h('Seguimiento'),
        h('Datos extra'),
      ],
      ...rows.map(({ order, email, username, address, lines }) => [
        order.number,
        { date: order.createdAt },
        h(STATUS[order.status] ?? order.status),
        text(email ?? username),
        text(address?.name),
        text([address?.line1, address?.line2].filter(Boolean).join(', ')),
        text(address?.postcode),
        text(address?.city),
        text(address?.region),
        text(address?.country),
        text(address?.phone),
        text(order.zoneName),
        text(lines.map((l) => `${l.quantity} × ${l.productName} (${l.variantName})`).join('; ')),
        money(order.shippingCents),
        money(order.totalCents),
        money(order.paidCents),
        text([order.carrier, order.tracking].filter(Boolean).join(' ')),
        text((order.extraFields ?? []).map((f) => `${f.label}: ${f.value}`).join('; ')),
      ]),
    ],
  };
}

function linesSheet(rows: Row[], lang: Lang): Sheet {
  const h = (es: string) => tr(lang, es);
  return {
    name: h('Líneas'),
    widths: [9, 16, 30, 22, 9, 12, 12],
    rows: [
      [h('Pedido'), h('Estado'), h('Producto'), h('Versión'), h('Unidades'), h('Precio'), h('Total')],
      ...rows.flatMap(({ order, lines }) =>
        lines.map((l) => [
          order.number,
          h(STATUS[order.status] ?? order.status),
          text(l.productName),
          text(l.variantName),
          l.quantity,
          money(l.unitPriceCents),
          money(l.lineCents),
        ]),
      ),
    ],
  };
}

/** Units of each version: ordered, and in paid (or shipped) orders: what to order from the supplier. */
function productsSheet(rows: Row[], lang: Lang): Sheet {
  const h = (es: string) => tr(lang, es);
  const totals = new Map<
    string,
    { product: string; variant: string; units: number; paid: number; cents: number }
  >();
  for (const { order, lines } of rows) {
    const paid = order.status === 'paid' || order.status === 'shipped';
    for (const l of lines) {
      const key = `${l.productName}\u0000${l.variantName}`;
      const row = totals.get(key) ?? {
        product: l.productName,
        variant: l.variantName,
        units: 0,
        paid: 0,
        cents: 0,
      };
      row.units += l.quantity;
      if (paid) row.paid += l.quantity;
      row.cents += l.lineCents;
      totals.set(key, row);
    }
  }
  const sorted = [...totals.values()].sort(
    (a, b) => a.product.localeCompare(b.product) || a.variant.localeCompare(b.variant),
  );
  return {
    name: h('Productos'),
    widths: [30, 22, 12, 12, 12],
    rows: [
      [h('Producto'), h('Versión'), h('Unidades'), h('Pagadas'), h('Total')],
      ...sorted.map((r) => [text(r.product), text(r.variant), r.units, r.paid, money(r.cents)]),
    ],
  };
}

export interface ExportFile {
  body: Buffer;
  type: string;
  filename: string;
}

/**
 * The orders of a GB as a file: Excel (orders, lines and products sheets),
 * CSV (the orders sheet), or tab-separated text to paste into a spreadsheet.
 */
export async function exportOrders(
  deps: Deps,
  gb: Gb,
  scope: ExportScope,
  format: 'xlsx' | 'csv' | 'tsv',
  lang: Lang,
): Promise<ExportFile> {
  const rows = await load(deps, gb, scope);
  const options = { timeZone: 'Europe/Madrid' };
  const date = deps.now().toISOString().slice(0, 10);
  const base = `${gb.slug}-${scope}-${date}`;
  const orders = ordersSheet(rows, lang);
  if (format === 'xlsx') {
    return {
      body: buildXlsx([orders, linesSheet(rows, lang), productsSheet(rows, lang)], options),
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      filename: `${base}.xlsx`,
    };
  }
  if (format === 'csv') {
    return {
      body: buildCsv(plain(orders.rows), options),
      type: 'text/csv; charset=utf-8',
      filename: `${base}.csv`,
    };
  }
  return {
    body: Buffer.from(toTsv(plain(orders.rows), options.timeZone), 'utf8'),
    type: 'text/plain; charset=utf-8',
    filename: `${base}.tsv`,
  };
}

/** Rows as tab-separated text: pasted into a spreadsheet, each value lands in its own cell. */
function toTsv(rows: CellValue[][], timeZone: string): string {
  const when = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' });
  const show = (value: CellValue): string => {
    if (value === null) return '';
    if (typeof value === 'string') return value;
    if (typeof value === 'number') return String(value);
    if ('money' in value) return value.money.toFixed(2);
    if ('date' in value) return when.format(value.date);
    return value.link;
  };
  return rows.map((row) => row.map((v) => show(v).replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\n');
}
