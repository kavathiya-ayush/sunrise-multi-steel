import { mkdir, writeFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { withTransaction, query, audit } from '../config/db.js';
import { HttpError, notFound } from '../utils/http.js';

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_FILES_PER_PURCHASE = 10;

// Trust the file's first bytes, never its name or the browser's label.
const KINDS = [
  { mime: 'image/jpeg', ext: 'jpg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/png', ext: 'png', test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: 'image/webp', ext: 'webp', test: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
  { mime: 'application/pdf', ext: 'pdf', test: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-' },
];
export const UPLOAD_TYPES = KINDS.map((k) => k.mime);

const cleanName = (name, ext) => {
  const base = String(name || '').replace(/\.[^.]*$/, '').replace(/[^\w\- ().]+/g, ' ').trim().slice(0, 100) || 'bill';
  return `${base}.${ext}`;
};

export function listFiles(purchaseId) {
  return query(`SELECT f.id, f.file_name, f.mime_type, f.size_bytes, f.uploaded_at, u.name AS uploaded_by
    FROM purchase_files f JOIN users u ON u.id = f.uploaded_by WHERE f.purchase_id = ? ORDER BY f.id`, [purchaseId]);
}

export async function addFile(purchaseId, body, originalName, user) {
  if (!Buffer.isBuffer(body) || !body.length) throw new HttpError(400, 'Choose a photo or PDF of the bill');
  if (body.length > MAX_FILE_BYTES) throw new HttpError(413, 'The file is too big. The limit is 10 MB');
  const kind = KINDS.find((k) => k.test(body));
  if (!kind) throw new HttpError(400, 'Only photos (JPG, PNG, WebP) and PDF files can be attached');

  await mkdir(env.uploadDir, { recursive: true });
  const storedName = `${randomUUID()}.${kind.ext}`;
  const fileName = cleanName(originalName, kind.ext);
  await writeFile(path.join(env.uploadDir, storedName), body, { flag: 'wx' });
  try {
    return await withTransaction(async (conn) => {
      const [[p]] = await conn.query('SELECT id, purchase_no FROM purchases WHERE id = ? FOR UPDATE', [purchaseId]);
      if (!p) throw notFound('Purchase');
      const [[{ n }]] = await conn.query('SELECT COUNT(*) AS n FROM purchase_files WHERE purchase_id = ?', [purchaseId]);
      if (n >= MAX_FILES_PER_PURCHASE) throw new HttpError(400, `A purchase can have at most ${MAX_FILES_PER_PURCHASE} files`);
      const [r] = await conn.query(`INSERT INTO purchase_files (purchase_id, file_name, stored_name, mime_type, size_bytes, uploaded_by)
        VALUES (?, ?, ?, ?, ?, ?)`, [purchaseId, fileName, storedName, kind.mime, body.length, user.id]);
      await audit(conn, user.id, 'CREATED', 'purchase_file', r.insertId, { purchase_no: p.purchase_no, file_name: fileName, size: body.length });
      return { id: r.insertId, file_name: fileName, mime_type: kind.mime, size_bytes: body.length };
    });
  } catch (e) {
    await unlink(path.join(env.uploadDir, storedName)).catch(() => {}); // no orphan files on disk
    throw e;
  }
}

/** Where a file is on disk, checked against its purchase so ids cannot be mixed up. */
export async function filePath(purchaseId, fileId) {
  const [f] = await query('SELECT * FROM purchase_files WHERE id = ? AND purchase_id = ?', [fileId, purchaseId]);
  if (!f) throw notFound('File');
  return { ...f, fullPath: path.join(env.uploadDir, f.stored_name) };
}

export async function removeFile(purchaseId, fileId, user) {
  const f = await filePath(purchaseId, fileId);
  await withTransaction(async (conn) => {
    await conn.query('DELETE FROM purchase_files WHERE id = ?', [f.id]);
    await audit(conn, user.id, 'DELETED', 'purchase_file', f.id, { purchase_id: purchaseId, file_name: f.file_name });
  });
  await unlink(f.fullPath).catch(() => {});
  return { id: f.id };
}
