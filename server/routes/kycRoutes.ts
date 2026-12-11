import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { db } from '../db/database';
import { KYC_MAX_FILE_SIZE_BYTES } from '../../shared/kycEngine';
import {
  requireAuth,
  requirePermission,
  type AuthenticatedRequest,
} from '../security/auth';
import {
  createSignedDocumentToken,
  detectVerifiedMimeType,
  readPrivateKycFile,
  savePrivateKycFile,
  verifySignedDocumentToken,
} from '../services/kycStorageService';
import {
  getCustomerKycSummary,
  loadKycCategories,
  maskOptionalIdForDocument,
  recalculateAndSyncCustomerKyc,
  recordKycAudit,
  removePendingCustomerDocument,
  reviewCustomerDocument,
  saveUploadedCustomerDocument,
} from '../services/kycService';

export const kycRouter = Router();

function getConfiguredMaxFileSize(): number {
  const row = db
    .prepare('SELECT kyc_max_file_size_bytes FROM company_settings LIMIT 1')
    .get() as { kyc_max_file_size_bytes?: number } | undefined;
  return row?.kyc_max_file_size_bytes && row.kyc_max_file_size_bytes > 0
    ? row.kyc_max_file_size_bytes
    : KYC_MAX_FILE_SIZE_BYTES;
}

const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 15 * 1024 * 1024, // Hard upper cap; exact configured limit checked cleanly inside handler
    files: 1,
  },
});

kycRouter.get('/categories', requireAuth, requirePermission('kyc.view'), (_req, res) => {
  res.json({ categories: loadKycCategories(), maxFileSizeBytes: getConfiguredMaxFileSize() });
});

kycRouter.post(
  '/categories',
  requireAuth,
  requirePermission('settings.manage'),
  (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      code: z
        .string()
        .trim()
        .min(2)
        .max(40)
        .regex(/^[A-Z0-9_]+$/),
      label: z.string().trim().min(2).max(120),
      description: z.string().max(300).default(''),
      isMandatoryByDefault: z.boolean().default(false),
      isAlternativeId: z.boolean().default(false),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid category payload', issues: parsed.error.issues });
      return;
    }

    const d = parsed.data;
    const dup = db.prepare('SELECT id FROM kyc_document_categories WHERE code = ?').get(d.code);
    if (dup) {
      res.status(409).json({ error: `Document category code "${d.code}" already exists.` });
      return;
    }

    const maxSort = (
      db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM kyc_document_categories').get() as {
        m: number;
      }
    ).m;

    const resInsert = db
      .prepare(
        `INSERT INTO kyc_document_categories (code, label, description, is_mandatory_by_default, is_alternative_id, is_active, sort_order)
         VALUES (?, ?, ?, ?, ?, 1, ?)`,
      )
      .run(
        d.code,
        d.label,
        d.description,
        d.isMandatoryByDefault ? 1 : 0,
        d.isAlternativeId ? 1 : 0,
        maxSort + 1,
      );

    res.status(201).json({ id: Number(resInsert.lastInsertRowid), categories: loadKycCategories() });
  },
);

kycRouter.patch(
  '/categories/:id',
  requireAuth,
  requirePermission('settings.manage'),
  (req, res) => {
    const id = Number(req.params.id);
    const schema = z.object({
      isMandatoryByDefault: z.boolean().optional(),
      isActive: z.boolean().optional(),
      label: z.string().min(2).max(120).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid category update' });
      return;
    }

    const existing = db.prepare('SELECT * FROM kyc_document_categories WHERE id = ?').get(id) as
      | {
          id: number;
          label: string;
          is_mandatory_by_default: number;
          is_active: number;
        }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Category not found' });
      return;
    }

    db.prepare(
      `UPDATE kyc_document_categories
       SET label = ?, is_mandatory_by_default = ?, is_active = ?, updated_at = datetime('now')
       WHERE id = ?`,
    ).run(
      parsed.data.label ?? existing.label,
      parsed.data.isMandatoryByDefault !== undefined
        ? parsed.data.isMandatoryByDefault
          ? 1
          : 0
        : existing.is_mandatory_by_default,
      parsed.data.isActive !== undefined ? (parsed.data.isActive ? 1 : 0) : existing.is_active,
      id,
    );

    res.json({ categories: loadKycCategories() });
  },
);

kycRouter.get(
  '/customers/:customerId',
  requireAuth,
  requirePermission('kyc.view'),
  (req, res) => {
    const customerId = Number(req.params.customerId);
    try {
      const summary = getCustomerKycSummary(customerId);
      res.json(summary);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Customer not found' });
    }
  },
);

kycRouter.patch(
  '/customers/:customerId/preferences',
  requireAuth,
  requirePermission('customers.manage'),
  (req: AuthenticatedRequest, res) => {
    const customerId = Number(req.params.customerId);
    const schema = z.object({
      identityMode: z.enum(['AADHAAR_AND_PAN', 'ALTERNATIVE_ID_AND_PAN']),
      alternativeIdType: z.string().max(40).optional().nullable(),
      consentGiven: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid KYC identity preference', issues: parsed.error.issues });
      return;
    }

    const customer = db.prepare('SELECT id FROM customers WHERE id = ?').get(customerId);
    if (!customer) {
      res.status(404).json({ error: 'Customer not found' });
      return;
    }

    const d = parsed.data;
    db.prepare(
      `UPDATE customers
       SET kyc_identity_mode = ?, kyc_alternative_id_type = ?,
           kyc_consent_given = COALESCE(?, kyc_consent_given),
           kyc_consent_at = CASE WHEN ? = 1 AND kyc_consent_at IS NULL THEN datetime('now') ELSE kyc_consent_at END,
           updated_at = datetime('now')
       WHERE id = ?`,
    ).run(
      d.identityMode,
      d.identityMode === 'ALTERNATIVE_ID_AND_PAN' ? d.alternativeIdType || 'PASSPORT' : null,
      d.consentGiven !== undefined ? (d.consentGiven ? 1 : 0) : null,
      d.consentGiven ? 1 : 0,
      customerId,
    );

    const evaluation = recalculateAndSyncCustomerKyc(customerId);
    recordKycAudit({
      customerId,
      user: req.user,
      action: 'KYC_PREFERENCES_UPDATED',
      description: `Identity verification mode set to ${d.identityMode}${
        d.identityMode === 'ALTERNATIVE_ID_AND_PAN'
          ? ` (${d.alternativeIdType || 'PASSPORT'})`
          : ''
      }.`,
      ipAddress: req.ip,
    });

    res.json({ evaluation });
  },
);

kycRouter.post(
  '/customers/:customerId/documents',
  requireAuth,
  requirePermission('customers.manage'),
  uploadMiddleware.single('file'),
  (req: AuthenticatedRequest, res) => {
    const customerId = Number(req.params.customerId);
    const customer = db.prepare('SELECT id FROM customers WHERE id = ?').get(customerId);
    if (!customer) {
      res.status(404).json({ error: 'Customer not found' });
      return;
    }

    if (!req.file) {
      res.status(400).json({ error: 'Document file is required.' });
      return;
    }

    const maxBytes = getConfiguredMaxFileSize();
    if (req.file.size > maxBytes) {
      res.status(400).json({
        error: `File size (${(req.file.size / (1024 * 1024)).toFixed(2)} MB) exceeds maximum allowed ${(maxBytes / (1024 * 1024)).toFixed(1)} MB.`,
      });
      return;
    }

    const documentType = String(req.body.documentType || '').trim().toUpperCase();
    const consentRecorded =
      req.body.consentGiven === 'true' || req.body.consentGiven === true || req.body.consentGiven === '1';
    const rawIdNumber = req.body.idNumber ? String(req.body.idNumber) : null;

    if (!consentRecorded) {
      res.status(400).json({
        error: 'Customer consent must be confirmed before collecting and storing identity documents.',
      });
      return;
    }

    const categories = loadKycCategories();
    if (!categories.some((c) => c.code === documentType && c.isActive)) {
      res.status(400).json({ error: `Unsupported or inactive document category: ${documentType}` });
      return;
    }

    try {
      const verifiedMime = detectVerifiedMimeType(
        req.file.buffer,
        req.file.mimetype,
        req.file.originalname,
      );
      const maskedIdNumber = maskOptionalIdForDocument(documentType, rawIdNumber);

      const storagePath = savePrivateKycFile({
        customerId,
        documentType,
        mimeType: verifiedMime,
        buffer: req.file.buffer,
      });

      const outcome = saveUploadedCustomerDocument({
        customerId,
        documentType,
        storagePath,
        fileName: req.file.originalname.replace(/[^\w.\-\s()]/g, '_').slice(0, 180),
        fileType: verifiedMime,
        fileSize: req.file.size,
        maskedIdNumber,
        consentRecorded,
        user: req.user!,
        ipAddress: req.ip,
      });

      res.status(201).json(outcome);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Document upload failed.' });
    }
  },
);

kycRouter.delete(
  '/documents/:documentId',
  requireAuth,
  requirePermission('customers.manage'),
  (req: AuthenticatedRequest, res) => {
    const documentId = Number(req.params.documentId);
    try {
      const outcome = removePendingCustomerDocument({
        documentId,
        user: req.user!,
        ipAddress: req.ip,
      });
      res.json(outcome);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to remove document.' });
    }
  },
);

kycRouter.post(
  '/documents/:documentId/review',
  requireAuth,
  requirePermission('kyc.verify'),
  (req: AuthenticatedRequest, res) => {
    const documentId = Number(req.params.documentId);
    const schema = z.object({
      decision: z.enum(['UNDER_REVIEW', 'APPROVED', 'REJECTED']),
      rejectionReason: z.string().max(500).optional().nullable(),
      requestReupload: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid verification decision', issues: parsed.error.issues });
      return;
    }

    try {
      const outcome = reviewCustomerDocument({
        documentId,
        decision: parsed.data.decision,
        rejectionReason: parsed.data.rejectionReason,
        requestReupload: parsed.data.requestReupload,
        user: req.user!,
        ipAddress: req.ip,
      });
      res.json(outcome);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Verification failed' });
    }
  },
);

kycRouter.post(
  '/documents/:documentId/signed-url',
  requireAuth,
  requirePermission('kyc.view'),
  (req: AuthenticatedRequest, res) => {
    const documentId = Number(req.params.documentId);
    const doc = db
      .prepare(
        `SELECT id, customer_id, document_type, file_type, upload_status
         FROM customer_documents WHERE id = ? AND upload_status != 'REMOVED'`,
      )
      .get(documentId) as
      | { id: number; customer_id: number; document_type: string; file_type: string; upload_status: string }
      | undefined;

    if (!doc) {
      res.status(404).json({ error: 'Document not found' });
      return;
    }

    const { token, expiresAt } = createSignedDocumentToken(doc.id, req.user!.id);

    recordKycAudit({
      customerId: doc.customer_id,
      documentId: doc.id,
      user: req.user,
      action: 'KYC_DOCUMENT_PREVIEWED',
      description: `Generated short-lived signed preview URL for ${doc.document_type}.`,
      ipAddress: req.ip,
    });

    res.json({
      signedUrl: `/api/kyc/documents/${doc.id}/file?token=${encodeURIComponent(token)}`,
      expiresAt,
      fileType: doc.file_type,
    });
  },
);

kycRouter.get(
  '/documents/:documentId/file',
  requireAuth,
  requirePermission('kyc.view'),
  (req: AuthenticatedRequest, res) => {
    const documentId = Number(req.params.documentId);
    const token = String(req.query.token || '');
    if (!token) {
      res.status(403).json({ error: 'Signed access token is required to retrieve private documents.' });
      return;
    }

    try {
      const payload = verifySignedDocumentToken(token, documentId);
      if (payload.userId !== req.user!.id) {
        res.status(403).json({ error: 'Signed token does not belong to the active administrator session.' });
        return;
      }

      const doc = db
        .prepare(
          `SELECT id, storage_path, file_name, file_type, upload_status
           FROM customer_documents WHERE id = ? AND upload_status != 'REMOVED'`,
        )
        .get(documentId) as
        | { id: number; storage_path: string; file_name: string; file_type: string; upload_status: string }
        | undefined;

      if (!doc) {
        res.status(404).json({ error: 'Document not found' });
        return;
      }

      const buffer = readPrivateKycFile(doc.storage_path);
      res.setHeader('Content-Type', doc.file_type);
      res.setHeader('Content-Length', String(buffer.length));
      res.setHeader('Content-Disposition', `inline; filename="${doc.file_name}"`);
      res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(buffer);
    } catch (err) {
      res.status(403).json({ error: err instanceof Error ? err.message : 'Unauthorized document access' });
    }
  },
);

kycRouter.get('/queue', requireAuth, requirePermission('kyc.view'), (req, res) => {
  const filter = String(req.query.status || 'ALL').toUpperCase();

  const summary = {
    verifiedCount: (
      db.prepare(`SELECT COUNT(*) as cnt FROM customers WHERE kyc_status = 'VERIFIED'`).get() as {
        cnt: number;
      }
    ).cnt,
    pendingVerificationCount: (
      db
        .prepare(
          `SELECT COUNT(*) as cnt FROM customers WHERE kyc_status IN ('PENDING_VERIFICATION', 'UNDER_REVIEW')`,
        )
        .get() as { cnt: number }
    ).cnt,
    rejectedDocumentsCount: (
      db
        .prepare(
          `SELECT COUNT(*) as cnt FROM customer_documents WHERE is_current = 1 AND upload_status != 'REMOVED' AND verification_status = 'REJECTED'`,
        )
        .get() as { cnt: number }
    ).cnt,
    incompleteCount: (
      db
        .prepare(
          `SELECT COUNT(*) as cnt FROM customers WHERE kyc_status IN ('NOT_SUBMITTED', 'INCOMPLETE')`,
        )
        .get() as { cnt: number }
    ).cnt,
  };

  let statusWhere = `WHERE EXISTS (SELECT 1 FROM customer_documents cd2 WHERE cd2.customer_id = c.id AND cd2.is_current = 1 AND cd2.upload_status != 'REMOVED')`;
  const params: string[] = [];

  if (filter === 'PENDING') {
    statusWhere += ` AND c.kyc_status = 'PENDING_VERIFICATION'`;
  } else if (filter === 'UNDER_REVIEW') {
    statusWhere += ` AND c.kyc_status = 'UNDER_REVIEW'`;
  } else if (filter === 'APPROVED') {
    statusWhere += ` AND c.kyc_status = 'VERIFIED'`;
  } else if (filter === 'REJECTED') {
    statusWhere += ` AND c.kyc_status = 'REJECTED'`;
  }

  const rows = db
    .prepare(
      `SELECT c.id as customer_id, c.customer_code, c.full_name as customer_name, c.kyc_status,
              MAX(cd.uploaded_at) as submitted_date,
              COUNT(cd.id) as document_count,
              SUM(CASE WHEN cd.verification_status = 'APPROVED' THEN 1 ELSE 0 END) as approved_count,
              SUM(CASE WHEN cd.verification_status = 'REJECTED' THEN 1 ELSE 0 END) as rejected_count,
              GROUP_CONCAT(cd.document_type, ', ') as document_types
       FROM customers c
       JOIN customer_documents cd ON cd.customer_id = c.id AND cd.is_current = 1 AND cd.upload_status != 'REMOVED'
       ${statusWhere}
       GROUP BY c.id
       ORDER BY MAX(cd.uploaded_at) DESC`,
    )
    .all(...params);

  res.json({ summary, queue: rows });
});
