import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { files } from '@veweb/db';
import { eq } from 'drizzle-orm';
import type { Account, Deps } from '../context';
import { ApiError } from '../lib/errors';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** The real type of an image, from its first bytes (never from its name). */
export function imageType(bytes: Uint8Array): { mime: string; ext: string } | null {
  const b = (i: number) => bytes[i] ?? -1;
  if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47)
    return { mime: 'image/png', ext: 'png' };
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  return null;
}

/** A PDF, from its first bytes. */
export function pdfType(bytes: Uint8Array): { mime: string; ext: string } | null {
  return String.fromCharCode(...bytes.slice(0, 5)) === '%PDF-'
    ? { mime: 'application/pdf', ext: 'pdf' }
    : null;
}

export const MAX_REPORT_BYTES = 20 * 1024 * 1024;

/** Saves an uploaded product image under a random name. */
export function saveImage(deps: Deps, actor: Account, gbId: string, bytes: Uint8Array) {
  if (bytes.length > MAX_IMAGE_BYTES) {
    throw ApiError.badRequest('file_too_big', 'La imagen pesa demasiado: el máximo son 5 MB.');
  }
  const type = imageType(bytes);
  if (bytes.length > 0 && !type)
    throw ApiError.badRequest('bad_image', 'Solo se pueden subir fotos JPG, PNG o WEBP.');
  return saveFile(deps, actor, gbId, 'image', bytes, type);
}

/** Saves a lab report: a PDF or a photo, up to 20 MB. */
export function saveReport(deps: Deps, actor: Account, gbId: string, bytes: Uint8Array) {
  if (bytes.length > MAX_REPORT_BYTES) {
    throw ApiError.badRequest('file_too_big', 'El archivo pesa demasiado: el máximo son 20 MB.');
  }
  const type = pdfType(bytes) ?? imageType(bytes);
  if (bytes.length > 0 && !type) throw ApiError.badRequest('bad_file', 'Sube el informe en PDF o como foto.');
  return saveFile(deps, actor, gbId, 'report', bytes, type);
}

/** Saves a shipping label a customer uploads: a PDF or a photo, up to 20 MB. */
export function saveLabel(deps: Deps, actor: Account, gbId: string, bytes: Uint8Array) {
  if (bytes.length > MAX_REPORT_BYTES) {
    throw ApiError.badRequest('file_too_big', 'El archivo pesa demasiado: el máximo son 20 MB.');
  }
  const type = pdfType(bytes) ?? imageType(bytes);
  if (bytes.length > 0 && !type)
    throw ApiError.badRequest('bad_file', 'Sube la etiqueta en PDF o como foto.');
  return saveFile(deps, actor, gbId, 'label', bytes, type);
}

async function saveFile(
  deps: Deps,
  actor: Account,
  gbId: string,
  kind: 'image' | 'report' | 'label',
  bytes: Uint8Array,
  type: { mime: string; ext: string } | null,
) {
  if (bytes.length === 0 || !type) throw ApiError.badRequest('empty_file', 'El archivo está vacío.');
  const folder = kind === 'image' ? 'images' : kind === 'label' ? 'labels' : 'reports';
  const storageKey = join(folder, `${randomUUID()}.${type.ext}`);
  const root = resolve(deps.config.UPLOADS_DIR);
  await mkdir(join(root, folder), { recursive: true });
  await writeFile(join(root, storageKey), bytes, { flag: 'wx' });
  const [row] = await deps.db
    .insert(files)
    .values({
      kind,
      storageKey,
      mime: type.mime,
      size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      gbId,
      createdBy: actor.isRoot ? null : actor.id,
    })
    .returning();
  if (!row) throw new Error('File not stored');
  return row;
}

/** A stored image and its bytes, or a 404. */
export function readImage(deps: Deps, id: string) {
  return readFileOfKind(deps, id, 'image');
}

/** A stored file of one kind and its bytes, or a 404. */
export async function readFileOfKind(deps: Deps, id: string, kind: 'image' | 'report' | 'label') {
  const [row] = await deps.db.select().from(files).where(eq(files.id, id));
  if (!row || row.kind !== kind) throw ApiError.notFound();
  const root = resolve(deps.config.UPLOADS_DIR);
  const path = resolve(root, row.storageKey);
  // The key comes from our own database, but a path is still never allowed out of the folder.
  if (!path.startsWith(root)) throw ApiError.notFound();
  const bytes = await readFile(path).catch(() => {
    throw ApiError.notFound();
  });
  return { row, bytes };
}
