import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_KYC_CATEGORIES,
  evaluateCustomerKycStatus,
  maskAadhaarNumber,
  maskPanNumber,
} from '@shared/kycEngine';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chitflow-kyc-test-'));
const tempDbPath = path.join(tempDir, 'kyc-test.db');
const tempStoragePath = path.join(tempDir, 'private_kyc');

process.env.SQLITE_DB_PATH = tempDbPath;
process.env.KYC_STORAGE_DIR = tempStoragePath;
process.env.NODE_ENV = 'test';

let server: Server;
let baseUrl = '';
let superCookie = '';
let secondAdminCookie = '';
let customerId = 0;

// Minimal valid magic-byte buffers for JPEG, PNG, and PDF
const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const VALID_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const VALID_PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF');

async function jsonReq(pathname: string, options: RequestInit & { cookie?: string } = {}) {
  const { cookie, ...init } = options;
  const res = await fetch(`${baseUrl}${pathname}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
      ...(init.headers || {}),
    },
  });
  const setCookie = res.headers.get('set-cookie');
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body, setCookie };
}

async function uploadDoc(params: {
  custId: number;
  cookie?: string;
  documentType: string;
  fileName: string;
  mimeType: string;
  buffer: Buffer;
  consentGiven?: boolean;
  idNumber?: string;
}) {
  const form = new FormData();
  const blob = new Blob([new Uint8Array(params.buffer)], { type: params.mimeType });
  form.append('file', blob, params.fileName);
  form.append('documentType', params.documentType);
  form.append('consentGiven', String(params.consentGiven ?? true));
  if (params.idNumber) form.append('idNumber', params.idNumber);

  const res = await fetch(`${baseUrl}/api/kyc/customers/${params.custId}/documents`, {
    method: 'POST',
    headers: params.cookie ? { Cookie: params.cookie } : undefined,
    body: form,
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

beforeAll(async () => {
  const mod = await import('../server/index');
  server = mod.app.listen(0);
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;

  const setup = await jsonReq('/api/auth/setup', {
    method: 'POST',
    body: JSON.stringify({
      superAdmin: {
        fullName: 'KYC Super Admin',
        username: 'kyc_super',
        email: 'kyc_super@test.in',
        password: 'StrongPassword123!',
      },
      secondAdmin: {
        fullName: 'KYC Ops Admin',
        username: 'kyc_ops',
        email: 'kyc_ops@test.in',
        password: 'StrongPassword456!',
      },
    }),
  });
  superCookie = setup.setCookie!.split(';')[0];

  const login2 = await jsonReq('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: 'kyc_ops', password: 'StrongPassword456!' }),
  });
  secondAdminCookie = login2.setCookie!.split(';')[0];

  const custRes = await jsonReq('/api/customers', {
    method: 'POST',
    cookie: superCookie,
    body: JSON.stringify({
      fullName: 'KYC Test Customer',
      mobile: '9888777666',
      email: 'kyc.cust@test.in',
      address: '100 Brigade Road, Bengaluru',
      registrationDate: '2026-12-01',
      governmentIdRef: '123456789012',
      status: 'ACTIVE',
    }),
  });
  customerId = custRes.body.customer.id;
  // Verify governmentIdRef was automatically masked on save
  expect(custRes.body.customer.government_id_ref).toBe('XXXX-XXXX-9012');
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  const dbMod = await import('../server/db/database');
  dbMod.db.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe('KYC Pure Engine & Masking Unit Rules', () => {
  it('masks Aadhaar and PAN strictly without retaining full digits', () => {
    expect(maskAadhaarNumber('1234 5678 9012')).toBe('XXXX-XXXX-9012');
    expect(() => maskAadhaarNumber('12345')).toThrow();
    expect(maskPanNumber('abcde1234f')).toBe('ABXXX1234F');
    expect(() => maskPanNumber('INVALID')).toThrow();
  });

  it('calculates KYC statuses accurately across Aadhaar mode and Alternative ID mode', () => {
    const categories = DEFAULT_KYC_CATEGORIES.map((c, idx) => ({ ...c, id: idx + 1 }));

    // 0 docs -> NOT_SUBMITTED
    expect(
      evaluateCustomerKycStatus({
        identityMode: 'AADHAAR_AND_PAN',
        categories,
        currentDocuments: [],
      }).overallStatus,
    ).toBe('NOT_SUBMITTED');

    // 1 doc -> INCOMPLETE
    const inc = evaluateCustomerKycStatus({
      identityMode: 'AADHAAR_AND_PAN',
      categories,
      currentDocuments: [
        { documentType: 'AADHAAR_FRONT', verificationStatus: 'APPROVED', uploadStatus: 'SUBMITTED' },
      ],
    });
    expect(inc.overallStatus).toBe('INCOMPLETE');
    expect(inc.completionPercentage).toBe(33);

    // Alternative ID mode: Passport + PAN approved -> VERIFIED without Aadhaar
    const altVerified = evaluateCustomerKycStatus({
      identityMode: 'ALTERNATIVE_ID_AND_PAN',
      alternativeIdType: 'PASSPORT',
      categories,
      currentDocuments: [
        { documentType: 'PASSPORT', verificationStatus: 'APPROVED', uploadStatus: 'SUBMITTED' },
        { documentType: 'PAN_CARD', verificationStatus: 'APPROVED', uploadStatus: 'SUBMITTED' },
      ],
    });
    expect(altVerified.overallStatus).toBe('VERIFIED');
    expect(altVerified.completionPercentage).toBe(100);
  });
});

describe('KYC Upload, Validation, Versioning, Approval/Rejection & Storage Security', () => {
  let aadhaarFrontId = 0;
  let aadhaarBackId = 0;
  let panDocId = 0;

  it('rejects unauthenticated uploads, missing consent, invalid file signatures, and oversized files', async () => {
    // 1. Unauthenticated upload blocked
    const unauth = await uploadDoc({
      custId: customerId,
      documentType: 'AADHAAR_FRONT',
      fileName: 'front.jpg',
      mimeType: 'image/jpeg',
      buffer: VALID_JPEG,
    });
    expect(unauth.status).toBe(401);

    // 2. Missing consent rejected
    const noConsent = await uploadDoc({
      custId: customerId,
      cookie: superCookie,
      documentType: 'AADHAAR_FRONT',
      fileName: 'front.jpg',
      mimeType: 'image/jpeg',
      buffer: VALID_JPEG,
      consentGiven: false,
    });
    expect(noConsent.status).toBe(400);
    expect(noConsent.body.error).toMatch(/consent/i);

    // 3. Spoofed file signature rejected (EXE/text renamed to .jpg)
    const invalidSig = await uploadDoc({
      custId: customerId,
      cookie: superCookie,
      documentType: 'AADHAAR_FRONT',
      fileName: 'malicious.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.from('MZ_FAKE_EXECUTABLE_PAYLOAD'),
      consentGiven: true,
    });
    expect(invalidSig.status).toBe(400);
    expect(invalidSig.body.error).toMatch(/signature/i);

    // 4. Oversized file (>5 MB) rejected
    const oversized = await uploadDoc({
      custId: customerId,
      cookie: superCookie,
      documentType: 'AADHAAR_FRONT',
      fileName: 'huge.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.concat([VALID_PDF, Buffer.alloc(6 * 1024 * 1024)]),
      consentGiven: true,
    });
    expect(oversized.status).toBe(400);
    expect(oversized.body.error).toMatch(/exceeds maximum/i);
  });

  it('uploads Aadhaar Front (JPEG), Aadhaar Back (PNG), and PAN (PDF) into private storage with status tracking', async () => {
    const fRes = await uploadDoc({
      custId: customerId,
      cookie: superCookie,
      documentType: 'AADHAAR_FRONT',
      fileName: 'aadhaar_front.jpg',
      mimeType: 'image/jpeg',
      buffer: VALID_JPEG,
      idNumber: '111122223333',
    });
    expect(fRes.status).toBe(201);
    aadhaarFrontId = fRes.body.documentId;
    expect(fRes.body.evaluation.overallStatus).toBe('INCOMPLETE');

    const bRes = await uploadDoc({
      custId: customerId,
      cookie: superCookie,
      documentType: 'AADHAAR_BACK',
      fileName: 'aadhaar_back.png',
      mimeType: 'image/png',
      buffer: VALID_PNG,
    });
    expect(bRes.status).toBe(201);
    aadhaarBackId = bRes.body.documentId;
    expect(bRes.body.evaluation.overallStatus).toBe('INCOMPLETE');

    const pRes = await uploadDoc({
      custId: customerId,
      cookie: superCookie,
      documentType: 'PAN_CARD',
      fileName: 'pan_card.pdf',
      mimeType: 'application/pdf',
      buffer: VALID_PDF,
      idNumber: 'ABCDE1234F',
    });
    expect(pRes.status).toBe(201);
    panDocId = pRes.body.documentId;
    expect(pRes.body.evaluation.overallStatus).toBe('PENDING_VERIFICATION');

    // Verify metadata never leaks storage_path or raw Aadhaar/PAN
    const kycInfo = await jsonReq(`/api/kyc/customers/${customerId}`, { cookie: superCookie });
    expect(kycInfo.status).toBe(200);
    expect(kycInfo.body.documents).toHaveLength(3);
    for (const d of kycInfo.body.documents) {
      expect(d.storage_path).toBeUndefined();
    }
    const panDoc = kycInfo.body.documents.find((d: { id: number }) => d.id === panDocId);
    expect(panDoc.masked_id_number).toBe('ABXXX1234F');
  });

  it('enforces short-lived signed URLs and blocks unauthorized/cross-admin file retrieval', async () => {
    // Direct file retrieval without signed token blocked
    const noToken = await fetch(`${baseUrl}/api/kyc/documents/${panDocId}/file`, {
      headers: { Cookie: superCookie },
    });
    expect(noToken.status).toBe(403);

    // Generate short-lived signed URL for Super Admin
    const signedRes = await jsonReq(`/api/kyc/documents/${panDocId}/signed-url`, {
      method: 'POST',
      cookie: superCookie,
    });
    expect(signedRes.status).toBe(200);
    expect(signedRes.body.signedUrl).toContain('token=');

    // Second admin trying to reuse Super Admin's signed URL token is blocked (403)
    const crossAdmin = await fetch(`${baseUrl}${signedRes.body.signedUrl}`, {
      headers: { Cookie: secondAdminCookie },
    });
    expect(crossAdmin.status).toBe(403);

    // Unauthenticated request with signed token is also blocked (401)
    const noAuth = await fetch(`${baseUrl}${signedRes.body.signedUrl}`);
    expect(noAuth.status).toBe(401);

    // Authorized owner of signed URL retrieves PDF securely with private no-store headers
    const validFetch = await fetch(`${baseUrl}${signedRes.body.signedUrl}`, {
      headers: { Cookie: superCookie },
    });
    expect(validFetch.status).toBe(200);
    expect(validFetch.headers.get('content-type')).toBe('application/pdf');
    expect(validFetch.headers.get('cache-control')).toContain('no-store');
    const fetchedBuf = Buffer.from(await validFetch.arrayBuffer());
    expect(fetchedBuf.equals(VALID_PDF)).toBe(true);
  });

  it('handles Under Review, Rejection with reason, Re-upload versioning, Approval, and Verification RBAC', async () => {
    // 1. Mark Aadhaar Front as UNDER_REVIEW -> customer KYC becomes UNDER_REVIEW
    const reviewRes = await jsonReq(`/api/kyc/documents/${aadhaarFrontId}/review`, {
      method: 'POST',
      cookie: superCookie,
      body: JSON.stringify({ decision: 'UNDER_REVIEW' }),
    });
    expect(reviewRes.status).toBe(200);
    expect(reviewRes.body.evaluation.overallStatus).toBe('UNDER_REVIEW');

    // 2. Reject without reason fails (400)
    const badReject = await jsonReq(`/api/kyc/documents/${aadhaarBackId}/review`, {
      method: 'POST',
      cookie: superCookie,
      body: JSON.stringify({ decision: 'REJECTED', rejectionReason: '' }),
    });
    expect(badReject.status).toBe(400);

    // 3. Reject Aadhaar Back with valid reason & request re-upload -> customer KYC becomes REJECTED
    const rejectRes = await jsonReq(`/api/kyc/documents/${aadhaarBackId}/review`, {
      method: 'POST',
      cookie: superCookie,
      body: JSON.stringify({
        decision: 'REJECTED',
        rejectionReason: 'Address side is cropped and unreadable',
        requestReupload: true,
      }),
    });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.evaluation.overallStatus).toBe('REJECTED');

    // 4. Replace rejected Aadhaar Back -> v2 created, v1 preserved in history, overall status returns to UNDER_REVIEW
    const replaceRes = await uploadDoc({
      custId: customerId,
      cookie: superCookie,
      documentType: 'AADHAAR_BACK',
      fileName: 'aadhaar_back_clear.png',
      mimeType: 'image/png',
      buffer: VALID_PNG,
    });
    expect(replaceRes.status).toBe(201);
    const newBackId = replaceRes.body.documentId;
    expect(newBackId).not.toBe(aadhaarBackId);
    expect(replaceRes.body.evaluation.overallStatus).toBe('UNDER_REVIEW');

    // Verify version history preserved v1 + v2
    const kycCheck = await jsonReq(`/api/kyc/customers/${customerId}`, { cookie: superCookie });
    const backVersions = kycCheck.body.versionHistory.filter(
      (v: { document_type: string }) => v.document_type === 'AADHAAR_BACK',
    );
    expect(backVersions).toHaveLength(2);
    expect(backVersions[0].version_number).toBe(2);
    expect(backVersions[1].version_number).toBe(1);

    // 5. Approve all 3 documents -> customer KYC becomes VERIFIED
    await jsonReq(`/api/kyc/documents/${aadhaarFrontId}/review`, {
      method: 'POST',
      cookie: superCookie,
      body: JSON.stringify({ decision: 'APPROVED' }),
    });
    await jsonReq(`/api/kyc/documents/${newBackId}/review`, {
      method: 'POST',
      cookie: superCookie,
      body: JSON.stringify({ decision: 'APPROVED' }),
    });
    const finalApprove = await jsonReq(`/api/kyc/documents/${panDocId}/review`, {
      method: 'POST',
      cookie: superCookie,
      body: JSON.stringify({ decision: 'APPROVED' }),
    });
    expect(finalApprove.status).toBe(200);
    expect(finalApprove.body.evaluation.overallStatus).toBe('VERIFIED');
    expect(finalApprove.body.evaluation.completionPercentage).toBe(100);

    // 6. Approved documents cannot be deleted
    const delApproved = await jsonReq(`/api/kyc/documents/${panDocId}`, {
      method: 'DELETE',
      cookie: superCookie,
    });
    expect(delApproved.status).toBe(400);

    // 7. Verify dashboard KYC summary & queue filters reflect real DB counts
    const dash = await jsonReq('/api/dashboard/summary', { cookie: superCookie });
    expect(dash.status).toBe(200);
    expect(dash.body.kyc.summary.verifiedCount).toBe(1);

    const queueApproved = await jsonReq('/api/kyc/queue?status=APPROVED', { cookie: superCookie });
    expect(queueApproved.status).toBe(200);
    expect(queueApproved.body.queue).toHaveLength(1);
    expect(queueApproved.body.queue[0].customer_id).toBe(customerId);

    // 8. Verify permission restriction when kyc.verify is removed from ADMIN role
    const usersRes = await jsonReq('/api/admin/users', { cookie: superCookie });
    const adminRole = usersRes.body.roles.find((r: { name: string }) => r.name === 'ADMIN');
    await jsonReq(`/api/admin/roles/${adminRole.id}/permissions`, {
      method: 'PUT',
      cookie: superCookie,
      body: JSON.stringify({
        permissions: adminRole.permissions.filter((p: string) => p !== 'kyc.verify'),
      }),
    });

    const forbiddenVerify = await jsonReq(`/api/kyc/documents/${panDocId}/review`, {
      method: 'POST',
      cookie: secondAdminCookie,
      body: JSON.stringify({ decision: 'APPROVED' }),
    });
    expect(forbiddenVerify.status).toBe(403);
  });
});
