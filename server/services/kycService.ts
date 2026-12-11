import { db, runInTransaction } from '../db/database';
import {
  evaluateCustomerKycStatus,
  maskAadhaarNumber,
  maskGenericIdNumber,
  maskPanNumber,
  type KycEvaluationResult,
} from '../../shared/kycEngine';
import type {
  AuthUser,
  CustomerKycStatus,
  KycDocumentCategory,
  KycIdentityMode,
  KycVerificationStatus,
} from '../../shared/types';
import { getActorUserId, recordAuditLog } from '../security/auth';
import { deletePrivateKycFile } from './kycStorageService';

export function loadKycCategories(): KycDocumentCategory[] {
  const rows = db
    .prepare(
      `SELECT id, code, label, description, is_mandatory_by_default, is_alternative_id, is_active, sort_order
       FROM kyc_document_categories
       ORDER BY sort_order ASC, id ASC`,
    )
    .all() as Array<{
    id: number;
    code: string;
    label: string;
    description: string;
    is_mandatory_by_default: number;
    is_alternative_id: number;
    is_active: number;
    sort_order: number;
  }>;

  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    label: r.label,
    description: r.description,
    isMandatoryByDefault: Boolean(r.is_mandatory_by_default),
    isAlternativeId: Boolean(r.is_alternative_id),
    isActive: Boolean(r.is_active),
    sortOrder: r.sort_order,
  }));
}

export function maskOptionalIdForDocument(documentType: string, rawNumber?: string | null): string | null {
  if (!rawNumber || !rawNumber.trim()) return null;
  if (documentType === 'AADHAAR_FRONT' || documentType === 'AADHAAR_BACK') {
    return maskAadhaarNumber(rawNumber);
  }
  if (documentType === 'PAN_CARD') {
    return maskPanNumber(rawNumber);
  }
  return maskGenericIdNumber(rawNumber);
}

export function recordKycAudit(params: {
  customerId: number;
  documentId?: number | null;
  adminId?: number | null;
  action: string;
  description: string;
  user?: AuthUser | null;
  ipAddress?: string | null;
}): void {
  db.prepare(
    `INSERT INTO kyc_audit_logs (customer_id, document_id, admin_id, action, description)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(
    params.customerId,
    params.documentId ?? null,
    params.adminId !== undefined ? (params.adminId && params.adminId > 0 ? params.adminId : null) : getActorUserId(params.user),
    params.action,
    params.description,
  );

  // Never log raw Aadhaar/PAN numbers in application logs
  recordAuditLog({
    user: params.user,
    action: params.action,
    entityType: 'customer_documents',
    entityId: params.documentId ?? params.customerId,
    details: { customerId: params.customerId, summary: params.description },
    ipAddress: params.ipAddress,
  });
}

/**
 * Re-evaluates and persists customers.kyc_status from current non-removed documents.
 */
export function recalculateAndSyncCustomerKyc(customerId: number): KycEvaluationResult {
  const customer = db
    .prepare(
      `SELECT id, kyc_identity_mode, kyc_alternative_id_type FROM customers WHERE id = ?`,
    )
    .get(customerId) as
    | {
        id: number;
        kyc_identity_mode: KycIdentityMode;
        kyc_alternative_id_type: string | null;
      }
    | undefined;

  if (!customer) {
    throw new Error('Customer not found');
  }

  const categories = loadKycCategories();
  const docs = db
    .prepare(
      `SELECT document_type, verification_status, upload_status
       FROM customer_documents
       WHERE customer_id = ? AND is_current = 1 AND upload_status != 'REMOVED'`,
    )
    .all(customerId) as Array<{
    document_type: string;
    verification_status: KycVerificationStatus;
    upload_status: 'UPLOADED' | 'SUBMITTED' | 'REPLACED' | 'REMOVED';
  }>;

  const evaluation = evaluateCustomerKycStatus({
    identityMode: customer.kyc_identity_mode || 'AADHAAR_AND_PAN',
    alternativeIdType: customer.kyc_alternative_id_type,
    categories,
    currentDocuments: docs.map((d) => ({
      documentType: d.document_type,
      verificationStatus: d.verification_status,
      uploadStatus: d.upload_status,
    })),
  });

  db.prepare(
    `UPDATE customers SET kyc_status = ?, updated_at = datetime('now') WHERE id = ?`,
  ).run(evaluation.overallStatus, customerId);

  return evaluation;
}

export function getCustomerKycSummary(customerId: number) {
  const customer = db
    .prepare(
      `SELECT id, customer_code, full_name, kyc_status, kyc_identity_mode, kyc_alternative_id_type, kyc_consent_given, kyc_consent_at
       FROM customers WHERE id = ?`,
    )
    .get(customerId) as
    | {
        id: number;
        customer_code: string;
        full_name: string;
        kyc_status: CustomerKycStatus;
        kyc_identity_mode: KycIdentityMode;
        kyc_alternative_id_type: string | null;
        kyc_consent_given: number;
        kyc_consent_at: string | null;
      }
    | undefined;

  if (!customer) throw new Error('Customer not found');

  const categories = loadKycCategories();
  const currentDocs = db
    .prepare(
      `SELECT cd.id, cd.customer_id, cd.document_type, cd.file_name, cd.file_type, cd.file_size,
              cd.upload_status, cd.verification_status, cd.rejection_reason,
              cd.uploaded_at, cd.uploaded_by, cd.verified_by, cd.verified_at,
              cd.version_number, cd.is_current, cd.masked_id_number, cd.consent_recorded,
              u.full_name as verified_by_name
       FROM customer_documents cd
       LEFT JOIN users u ON u.id = cd.verified_by
       WHERE cd.customer_id = ? AND cd.is_current = 1 AND cd.upload_status != 'REMOVED'
       ORDER BY cd.id DESC`,
    )
    .all(customerId);

  const versionHistory = db
    .prepare(
      `SELECT cd.id, cd.document_type, cd.file_name, cd.file_type, cd.file_size,
              cd.upload_status, cd.verification_status, cd.rejection_reason,
              cd.uploaded_at, cd.verified_at, cd.version_number, cd.is_current,
              u.full_name as verified_by_name
       FROM customer_documents cd
       LEFT JOIN users u ON u.id = cd.verified_by
       WHERE cd.customer_id = ?
       ORDER BY cd.document_type ASC, cd.version_number DESC`,
    )
    .all(customerId);

  const auditLogs = db
    .prepare(
      `SELECT kl.*, u.username as admin_username, u.full_name as admin_name
       FROM kyc_audit_logs kl
       LEFT JOIN users u ON u.id = kl.admin_id
       WHERE kl.customer_id = ?
       ORDER BY kl.id DESC
       LIMIT 60`,
    )
    .all(customerId);

  const evaluation = recalculateAndSyncCustomerKyc(customerId);

  return {
    customer: {
      id: customer.id,
      customerCode: customer.customer_code,
      fullName: customer.full_name,
      kycStatus: evaluation.overallStatus,
      identityMode: customer.kyc_identity_mode,
      alternativeIdType: customer.kyc_alternative_id_type,
      consentGiven: Boolean(customer.kyc_consent_given),
      consentAt: customer.kyc_consent_at,
    },
    evaluation,
    categories,
    documents: currentDocs,
    versionHistory,
    auditLogs,
  };
}

export function saveUploadedCustomerDocument(params: {
  customerId: number;
  documentType: string;
  storagePath: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  maskedIdNumber: string | null;
  consentRecorded: boolean;
  user: AuthUser;
  ipAddress?: string | null;
}) {
  return runInTransaction(() => {
    const existingCurrent = db
      .prepare(
        `SELECT id, version_number, verification_status, storage_path
         FROM customer_documents
         WHERE customer_id = ? AND document_type = ? AND is_current = 1
         ORDER BY version_number DESC LIMIT 1`,
      )
      .get(params.customerId, params.documentType) as
      | { id: number; version_number: number; verification_status: string; storage_path: string }
      | undefined;

    const nextVersion = existingCurrent ? existingCurrent.version_number + 1 : 1;

    if (existingCurrent) {
      db.prepare(
        `UPDATE customer_documents
         SET is_current = 0, upload_status = 'REPLACED', updated_at = datetime('now')
         WHERE id = ?`,
      ).run(existingCurrent.id);
    }

    const res = db
      .prepare(
        `INSERT INTO customer_documents (
          customer_id, document_type, storage_path, file_name, file_type, file_size,
          upload_status, verification_status, uploaded_by, version_number, is_current,
          masked_id_number, consent_recorded
        ) VALUES (?, ?, ?, ?, ?, ?, 'SUBMITTED', 'PENDING', ?, ?, 1, ?, ?)`,
      )
      .run(
        params.customerId,
        params.documentType,
        params.storagePath,
        params.fileName,
        params.fileType,
        params.fileSize,
        getActorUserId(params.user),
        nextVersion,
        params.maskedIdNumber,
        params.consentRecorded ? 1 : 0,
      );

    const newDocId = Number(res.lastInsertRowid);

    if (params.consentRecorded) {
      db.prepare(
        `UPDATE customers
         SET kyc_consent_given = 1, kyc_consent_at = COALESCE(kyc_consent_at, datetime('now'))
         WHERE id = ?`,
      ).run(params.customerId);
    }

    const evaluation = recalculateAndSyncCustomerKyc(params.customerId);

    recordKycAudit({
      customerId: params.customerId,
      documentId: newDocId,
      user: params.user,
      action: existingCurrent ? 'KYC_DOCUMENT_REPLACED' : 'KYC_DOCUMENT_UPLOADED',
      description: existingCurrent
        ? `Replaced ${params.documentType} with version v${nextVersion} (${params.fileName}) for verification.`
        : `Uploaded ${params.documentType} v1 (${params.fileName}) for verification.`,
      ipAddress: params.ipAddress,
    });

    return { documentId: newDocId, evaluation };
  });
}

export function removePendingCustomerDocument(params: {
  documentId: number;
  user: AuthUser;
  ipAddress?: string | null;
}) {
  return runInTransaction(() => {
    const doc = db
      .prepare(
        `SELECT id, customer_id, document_type, file_name, storage_path, verification_status, is_current
         FROM customer_documents WHERE id = ?`,
      )
      .get(params.documentId) as
      | {
          id: number;
          customer_id: number;
          document_type: string;
          file_name: string;
          storage_path: string;
          verification_status: string;
          is_current: number;
        }
      | undefined;

    if (!doc) throw new Error('Document not found');
    if (doc.verification_status === 'APPROVED') {
      throw new Error('Approved KYC documents cannot be deleted. Upload a replacement version instead.');
    }

    db.prepare(
      `UPDATE customer_documents
       SET is_current = 0, upload_status = 'REMOVED', updated_at = datetime('now')
       WHERE id = ?`,
    ).run(doc.id);

    // Delete binary from private storage for unapproved removed document
    try {
      deletePrivateKycFile(doc.storage_path);
    } catch {
      // Ignore if file already absent
    }

    const evaluation = recalculateAndSyncCustomerKyc(doc.customer_id);

    recordKycAudit({
      customerId: doc.customer_id,
      documentId: doc.id,
      user: params.user,
      action: 'KYC_DOCUMENT_REMOVED',
      description: `Removed unapproved ${doc.document_type} (${doc.file_name}).`,
      ipAddress: params.ipAddress,
    });

    return { evaluation };
  });
}

export function reviewCustomerDocument(params: {
  documentId: number;
  decision: 'UNDER_REVIEW' | 'APPROVED' | 'REJECTED';
  rejectionReason?: string | null;
  requestReupload?: boolean;
  user: AuthUser;
  ipAddress?: string | null;
}) {
  return runInTransaction(() => {
    const doc = db
      .prepare(
        `SELECT cd.*, c.full_name as customer_name
         FROM customer_documents cd
         JOIN customers c ON c.id = cd.customer_id
         WHERE cd.id = ? AND cd.is_current = 1`,
      )
      .get(params.documentId) as
      | {
          id: number;
          customer_id: number;
          customer_name: string;
          document_type: string;
          version_number: number;
          upload_status: string;
        }
      | undefined;

    if (!doc || doc.upload_status === 'REMOVED') {
      throw new Error('Active KYC document not found.');
    }

    if (params.decision === 'REJECTED' && (!params.rejectionReason || params.rejectionReason.trim().length < 5)) {
      throw new Error('A clear rejection reason (minimum 5 characters) is required.');
    }

    const reasonText =
      params.decision === 'REJECTED'
        ? `${params.rejectionReason!.trim()}${params.requestReupload ? ' (Re-upload requested)' : ''}`
        : null;

    db.prepare(
      `UPDATE customer_documents
       SET verification_status = ?, rejection_reason = ?,
           verified_by = ?, verified_at = CASE WHEN ? IN ('APPROVED','REJECTED') THEN datetime('now') ELSE verified_at END,
           updated_at = datetime('now')
       WHERE id = ?`,
    ).run(params.decision, reasonText, getActorUserId(params.user), params.decision, doc.id);

    const evaluation = recalculateAndSyncCustomerKyc(doc.customer_id);

    const action =
      params.decision === 'APPROVED'
        ? 'KYC_DOCUMENT_APPROVED'
        : params.decision === 'REJECTED'
          ? params.requestReupload
            ? 'KYC_REUPLOAD_REQUESTED'
            : 'KYC_DOCUMENT_REJECTED'
          : 'KYC_DOCUMENT_UNDER_REVIEW';

    const description =
      params.decision === 'APPROVED'
        ? `Approved ${doc.document_type} (v${doc.version_number}). Customer KYC status: ${evaluation.overallStatus}.`
        : params.decision === 'REJECTED'
          ? `Rejected ${doc.document_type} (v${doc.version_number}). Reason: ${reasonText}`
          : `Marked ${doc.document_type} (v${doc.version_number}) as Under Review.`;

    recordKycAudit({
      customerId: doc.customer_id,
      documentId: doc.id,
      user: params.user,
      action,
      description,
      ipAddress: params.ipAddress,
    });

    if (params.decision === 'REJECTED' || evaluation.overallStatus === 'VERIFIED') {
      db.prepare(
        `INSERT INTO notifications (type, title, message, severity, related_entity_type, related_entity_id)
         VALUES ('SYSTEM', ?, ?, ?, 'customers', ?)`,
      ).run(
        evaluation.overallStatus === 'VERIFIED'
          ? `KYC Verified — ${doc.customer_name}`
          : `KYC Document Rejected — ${doc.customer_name}`,
        description,
        evaluation.overallStatus === 'VERIFIED' ? 'SUCCESS' : 'WARNING',
        doc.customer_id,
      );
    }

    return { evaluation };
  });
}
