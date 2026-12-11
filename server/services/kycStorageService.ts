import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const defaultKycRoot = process.env.VERCEL
  ? path.join(os.tmpdir(), 'private_storage', 'kyc')
  : path.resolve(process.cwd(), 'private_storage', 'kyc');
const PRIVATE_KYC_ROOT = process.env.KYC_STORAGE_DIR || defaultKycRoot;

fs.mkdirSync(PRIVATE_KYC_ROOT, { recursive: true });

const SIGNED_URL_TTL_MS = 120 * 1000; // 2 minutes short-lived access
const EPHEMERAL_SIGNING_KEY = crypto.randomBytes(32).toString('hex');

function getSigningKey(): string {
  return process.env.KYC_SIGNING_SECRET || process.env.SESSION_SECRET || EPHEMERAL_SIGNING_KEY;
}

/**
 * Inspects file magic bytes to prevent spoofed file extensions or MIME types.
 */
export function detectVerifiedMimeType(
  buffer: Buffer,
  declaredMime: string,
  originalName: string,
): 'image/jpeg' | 'image/png' | 'application/pdf' {
  if (!buffer || buffer.length < 4) {
    throw new Error('Uploaded file is empty or corrupted.');
  }

  const ext = path.extname(originalName).toLowerCase();
  const allowedExts = ['.jpg', '.jpeg', '.png', '.pdf'];
  if (!allowedExts.includes(ext)) {
    throw new Error('Unsupported file extension. Allowed: JPG, JPEG, PNG, PDF.');
  }

  // JPEG: FF D8 FF
  const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  const isPng =
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47;
  // PDF: 25 50 44 46 (%PDF)
  const isPdf =
    buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46;

  if (isJpeg && (declaredMime === 'image/jpeg' || declaredMime === 'image/jpg' || ext === '.jpg' || ext === '.jpeg')) {
    return 'image/jpeg';
  }
  if (isPng && (declaredMime === 'image/png' || ext === '.png')) {
    return 'image/png';
  }
  if (isPdf && (declaredMime === 'application/pdf' || ext === '.pdf')) {
    return 'application/pdf';
  }

  throw new Error(
    'File content signature does not match an accepted JPG, JPEG, PNG, or PDF document.',
  );
}

/**
 * Stores binary document buffer inside the private vault outside any static/public directory.
 * Returns a relative internal storage key (never a public URL).
 */
export function savePrivateKycFile(params: {
  customerId: number;
  documentType: string;
  mimeType: 'image/jpeg' | 'image/png' | 'application/pdf';
  buffer: Buffer;
}): string {
  const ext =
    params.mimeType === 'image/png'
      ? '.png'
      : params.mimeType === 'application/pdf'
        ? '.pdf'
        : '.jpg';

  const customerFolder = `cust_${params.customerId}`;
  const fileKey = `${customerFolder}/${params.documentType.toLowerCase()}_${crypto.randomUUID()}${ext}`;
  const fullPath = resolveSafeStoragePath(fileKey);

  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, params.buffer);
  return fileKey;
}

export function readPrivateKycFile(storagePath: string): Buffer {
  const fullPath = resolveSafeStoragePath(storagePath);
  if (!fs.existsSync(fullPath)) {
    throw new Error('Document file not found in private storage.');
  }
  return fs.readFileSync(fullPath);
}

export function deletePrivateKycFile(storagePath: string): void {
  const fullPath = resolveSafeStoragePath(storagePath);
  if (fs.existsSync(fullPath)) {
    fs.unlinkSync(fullPath);
  }
}

function resolveSafeStoragePath(storagePath: string): string {
  const root = path.resolve(PRIVATE_KYC_ROOT);
  const resolved = path.resolve(root, storagePath);
  if (!resolved.startsWith(root + path.sep)) {
    throw new Error('Invalid private storage path traversal rejected.');
  }
  return resolved;
}

interface SignedDocPayload {
  docId: number;
  userId: number;
  exp: number;
  nonce: string;
}

/**
 * Generates a short-lived HMAC-signed token bound to document ID + user ID + expiration.
 */
export function createSignedDocumentToken(docId: number, userId: number): {
  token: string;
  expiresAt: string;
} {
  const exp = Date.now() + SIGNED_URL_TTL_MS;
  const payload: SignedDocPayload = {
    docId,
    userId,
    exp,
    nonce: crypto.randomBytes(8).toString('hex'),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningKey())
    .update(encoded)
    .digest('base64url');
  return {
    token: `${encoded}.${sig}`,
    expiresAt: new Date(exp).toISOString(),
  };
}

export function verifySignedDocumentToken(token: string, expectedDocId: number): SignedDocPayload {
  const parts = token.split('.');
  if (parts.length !== 2) {
    throw new Error('Malformed signed document token.');
  }
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSigningKey())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    throw new Error('Invalid document signature.');
  }

  const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SignedDocPayload;
  if (parsed.docId !== expectedDocId) {
    throw new Error('Signed URL token does not match requested document.');
  }
  if (!parsed.exp || parsed.exp < Date.now()) {
    throw new Error('Signed document URL has expired. Request a new preview link.');
  }
  return parsed;
}
