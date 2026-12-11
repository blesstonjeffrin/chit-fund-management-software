import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Eye,
  FileText,
  History,
  Image as ImageIcon,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UploadCloud,
  XCircle,
} from 'lucide-react';
import { api, isApiPreviewMode } from '@/lib/api';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  ErrorBanner,
  InputField,
  LoadingState,
  Modal,
  SelectField,
  type BadgeTone,
} from '@/components/ui/Primitives';
import { useAuth } from '@/context/AuthContext';
import type {
  CustomerDocumentRecord,
  CustomerKycStatus,
  KycAuditLogRecord,
  KycDocumentCategory,
  KycIdentityMode,
  KycVerificationStatus,
} from '@shared/types';
import {
  KYC_ALLOWED_MIME_TYPES,
  KYC_MAX_FILE_SIZE_BYTES,
  type KycEvaluationResult,
} from '@shared/kycEngine';

export interface CustomerKycSummaryResponse {
  customer: {
    id: number;
    customerCode: string;
    fullName: string;
    kycStatus: CustomerKycStatus;
    identityMode: KycIdentityMode;
    alternativeIdType: string | null;
    consentGiven: boolean;
    consentAt: string | null;
  };
  evaluation: KycEvaluationResult;
  categories: KycDocumentCategory[];
  documents: Array<{
    id: number;
    customer_id: number;
    document_type: string;
    file_name: string;
    file_type: string;
    file_size: number;
    upload_status: 'UPLOADED' | 'SUBMITTED' | 'REPLACED' | 'REMOVED';
    verification_status: KycVerificationStatus;
    rejection_reason: string | null;
    uploaded_at: string;
    verified_by_name: string | null;
    verified_at: string | null;
    version_number: number;
    masked_id_number: string | null;
    consent_recorded: number;
  }>;
  versionHistory: Array<{
    id: number;
    document_type: string;
    file_name: string;
    file_type: string;
    file_size: number;
    upload_status: string;
    verification_status: KycVerificationStatus;
    rejection_reason: string | null;
    uploaded_at: string;
    verified_at: string | null;
    version_number: number;
    is_current: number;
    verified_by_name: string | null;
  }>;
  auditLogs: Array<{
    id: number;
    customer_id: number;
    document_id: number | null;
    admin_username: string | null;
    admin_name: string | null;
    action: string;
    description: string;
    created_at: string;
  }>;
}

export function kycStatusBadge(status: string) {
  const s = (status || 'NOT_SUBMITTED').toUpperCase();
  const toneMap: Record<string, BadgeTone> = {
    VERIFIED: 'success',
    APPROVED: 'success',
    PENDING_VERIFICATION: 'warning',
    PENDING: 'warning',
    UNDER_REVIEW: 'info',
    INCOMPLETE: 'warning',
    REJECTED: 'danger',
    NOT_SUBMITTED: 'neutral',
  };
  return <Badge tone={toneMap[s] || 'neutral'}>{s.replace(/_/g, ' ')}</Badge>;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function uploadFileWithProgress(
  customerId: number,
  formData: FormData,
  onProgress: (pct: number) => void,
): Promise<unknown> {
  if (isApiPreviewMode() && !import.meta.env.DEV) {
    return Promise.reject(
      new Error('Read-only preview mode: Sign in with administrator credentials to upload documents.'),
    );
  }
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/kyc/customers/${customerId}/documents`);
    xhr.withCredentials = true;
    if (import.meta.env.DEV && isApiPreviewMode()) {
      xhr.setRequestHeader('X-Dev-Preview', '1');
    }

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable) {
        onProgress(Math.round((evt.loaded / evt.total) * 100));
      }
    };

    xhr.onload = () => {
      try {
        const body = JSON.parse(xhr.responseText || '{}');
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(body);
        } else {
          reject(new Error(body.error || `Upload failed (${xhr.status})`));
        }
      } catch {
        reject(new Error(`Upload failed (${xhr.status})`));
      }
    };

    xhr.onerror = () => reject(new Error('Network error during document upload.'));
    xhr.send(formData);
  });
}

export function CustomerKycSection({
  customerId,
  onStatusChanged,
  compact = false,
}: {
  customerId: number;
  onStatusChanged?: () => void;
  compact?: boolean;
}) {
  const { hasPermission } = useAuth();
  const [data, setData] = useState<CustomerKycSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [maxFileBytes, setMaxFileBytes] = useState(KYC_MAX_FILE_SIZE_BYTES);

  // Upload state
  const [selectedDocType, setSelectedDocType] = useState('AADHAAR_FRONT');
  const [optionalIdNumber, setOptionalIdNumber] = useState('');
  const [consentChecked, setConsentChecked] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [queuedFile, setQueuedFile] = useState<File | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Secure preview state
  const [previewDoc, setPreviewDoc] = useState<{
    id: number;
    fileName: string;
    documentLabel: string;
    fileType: string;
    signedUrl: string;
    expiresAt: string;
    verificationStatus: KycVerificationStatus;
    rejectionReason: string | null;
    maskedIdNumber: string | null;
  } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  // Reject / Review modal state
  const [rejectDocId, setRejectDocId] = useState<number | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [requestReupload, setRequestReupload] = useState(true);
  const [reviewing, setReviewing] = useState(false);

  // Delete confirmation
  const [deleteDocId, setDeleteDocId] = useState<number | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [showAudit, setShowAudit] = useState(false);

  const loadKyc = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [summary, catRes] = await Promise.all([
        api.get<CustomerKycSummaryResponse>(`/api/kyc/customers/${customerId}`),
        api.get<{ maxFileSizeBytes: number }>('/api/kyc/categories'),
      ]);
      setData(summary);
      setConsentChecked(summary.customer.consentGiven);
      setMaxFileBytes(catRes.maxFileSizeBytes || KYC_MAX_FILE_SIZE_BYTES);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load KYC data');
    } finally {
      setLoading(false);
    }
  }, [customerId]);

  useEffect(() => {
    void loadKyc();
  }, [loadKyc]);

  const validateAndQueueFile = (file: File) => {
    setUploadError(null);
    if (!KYC_ALLOWED_MIME_TYPES.includes(file.type as (typeof KYC_ALLOWED_MIME_TYPES)[number])) {
      setUploadError('Invalid file format. Only JPG, JPEG, PNG, and PDF files are permitted.');
      return;
    }
    if (file.size > maxFileBytes) {
      setUploadError(
        `File exceeds maximum allowed size (${(maxFileBytes / (1024 * 1024)).toFixed(1)} MB).`,
      );
      return;
    }
    setQueuedFile(file);
  };

  const handleUploadSubmit = async () => {
    if (!queuedFile) {
      setUploadError('Select or drop a document file first.');
      return;
    }
    if (!consentChecked) {
      setUploadError('Please confirm customer KYC consent before uploading identity documents.');
      return;
    }

    setUploadError(null);
    setUploadProgress(0);
    try {
      const formData = new FormData();
      formData.append('file', queuedFile);
      formData.append('documentType', selectedDocType);
      formData.append('consentGiven', String(consentChecked));
      if (optionalIdNumber.trim()) {
        formData.append('idNumber', optionalIdNumber.trim());
      }

      await uploadFileWithProgress(customerId, formData, setUploadProgress);
      setQueuedFile(null);
      setOptionalIdNumber('');
      setUploadProgress(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      await loadKyc();
      onStatusChanged?.();
    } catch (err) {
      setUploadProgress(null);
      setUploadError(err instanceof Error ? err.message : 'Upload failed');
    }
  };

  const handlePreferenceChange = async (
    identityMode: KycIdentityMode,
    alternativeIdType?: string | null,
  ) => {
    try {
      await api.patch(`/api/kyc/customers/${customerId}/preferences`, {
        identityMode,
        alternativeIdType: alternativeIdType ?? data?.customer.alternativeIdType ?? 'PASSPORT',
      });
      await loadKyc();
      onStatusChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update identity preference');
    }
  };

  const handleOpenPreview = async (doc: CustomerKycSummaryResponse['documents'][number]) => {
    setPreviewLoading(true);
    setError(null);
    try {
      const res = await api.post<{ signedUrl: string; expiresAt: string; fileType: string }>(
        `/api/kyc/documents/${doc.id}/signed-url`,
      );
      const label =
        data?.categories.find((c) => c.code === doc.document_type)?.label || doc.document_type;
      setPreviewDoc({
        id: doc.id,
        fileName: doc.file_name,
        documentLabel: label,
        fileType: res.fileType,
        signedUrl: res.signedUrl,
        expiresAt: res.expiresAt,
        verificationStatus: doc.verification_status,
        rejectionReason: doc.rejection_reason,
        maskedIdNumber: doc.masked_id_number,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate secure preview link');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleReviewDecision = async (
    docId: number,
    decision: 'UNDER_REVIEW' | 'APPROVED' | 'REJECTED',
    reason?: string,
    reupload?: boolean,
  ) => {
    setReviewing(true);
    setError(null);
    try {
      await api.post(`/api/kyc/documents/${docId}/review`, {
        decision,
        rejectionReason: reason,
        requestReupload: reupload,
      });
      setRejectDocId(null);
      setRejectReason('');
      setPreviewDoc(null);
      await loadKyc();
      onStatusChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update verification status');
    } finally {
      setReviewing(false);
    }
  };

  const handleDeleteDocument = async () => {
    if (!deleteDocId) return;
    setDeleting(true);
    try {
      await api.delete(`/api/kyc/documents/${deleteDocId}`);
      setDeleteDocId(null);
      await loadKyc();
      onStatusChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove document');
    } finally {
      setDeleting(false);
    }
  };

  if (loading) return <LoadingState label="Loading KYC documents..." />;
  if (!data) return <ErrorBanner message={error || 'Unable to load KYC'} onRetry={loadKyc} />;

  const { customer, evaluation, categories, documents, versionHistory, auditLogs } = data;
  const activeCategories = categories.filter((c) => c.isActive);
  const altCategories = activeCategories.filter((c) => c.isAlternativeId);
  const docMap = new Map(documents.map((d) => [d.document_type, d]));
  const canManage = hasPermission('customers.manage');
  const canVerify = hasPermission('kyc.verify');

  const categoryLabel = (code: string) =>
    categories.find((c) => c.code === code)?.label || code.replace(/_/g, ' ');

  return (
    <div className="space-y-5">
      {error && <ErrorBanner message={error} />}

      {/* KYC Overall Status & Completion Header */}
      <div className="p-4 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-[#14243A]" />
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-[#182230]">Overall KYC Status</span>
                {kycStatusBadge(evaluation.overallStatus)}
              </div>
              <p className="text-[11px] text-[#758195] mt-0.5">
                {evaluation.approvedRequiredCount} of {evaluation.requiredDocumentCodes.length} required documents approved ({evaluation.completionPercentage}%)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {canManage && (
              <>
                <select
                  value={customer.identityMode}
                  onChange={(e) =>
                    handlePreferenceChange(
                      e.target.value as KycIdentityMode,
                      customer.alternativeIdType,
                    )
                  }
                  className="px-2.5 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-md text-[#182230]"
                >
                  <option value="AADHAAR_AND_PAN">Aadhaar (Front & Back) + PAN</option>
                  <option value="ALTERNATIVE_ID_AND_PAN">Alternative Gov ID + PAN (No Aadhaar)</option>
                </select>
                {customer.identityMode === 'ALTERNATIVE_ID_AND_PAN' && altCategories.length > 0 && (
                  <select
                    value={customer.alternativeIdType || altCategories[0].code}
                    onChange={(e) =>
                      handlePreferenceChange('ALTERNATIVE_ID_AND_PAN', e.target.value)
                    }
                    className="px-2.5 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-md text-[#182230]"
                  >
                    {altCategories.map((ac) => (
                      <option key={ac.code} value={ac.code}>
                        {ac.label}
                      </option>
                    ))}
                  </select>
                )}
              </>
            )}
          </div>
        </div>

        {/* Progress Bar */}
        <div className="w-full h-2 bg-[#E2E8F0] rounded-full overflow-hidden">
          <div
            className={`h-full transition-all duration-300 ${
              evaluation.overallStatus === 'VERIFIED'
                ? 'bg-[#16865C]'
                : evaluation.overallStatus === 'REJECTED'
                  ? 'bg-[#D94B4B]'
                  : 'bg-[#3676B8]'
            }`}
            style={{ width: `${evaluation.completionPercentage}%` }}
          />
        </div>

        {evaluation.pendingDocuments.length > 0 && (
          <div className="text-[11px] text-[#758195]">
            <span className="font-semibold text-[#182230]">Pending / Action Needed: </span>
            {evaluation.pendingDocuments.map(categoryLabel).join(' · ')}
          </div>
        )}
      </div>

      {/* Secure Document Upload Area */}
      {canManage && (
        <div className="border border-[#E2E8F0] rounded-lg p-4 bg-white space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-bold text-[#14243A] uppercase tracking-wider">
                Upload or Replace KYC Document
              </h4>
              <p className="text-[11px] text-[#758195]">
                Stored in private non-public storage. Accepted: JPG, JPEG, PNG, PDF up to{' '}
                {(maxFileBytes / (1024 * 1024)).toFixed(1)} MB.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <SelectField
              label="Document Category"
              value={selectedDocType}
              onChange={(e) => setSelectedDocType(e.target.value)}
            >
              {activeCategories.map((cat) => {
                const isReq = evaluation.requiredDocumentCodes.includes(cat.code);
                return (
                  <option key={cat.code} value={cat.code}>
                    {cat.label} {isReq ? '(Required)' : '(Optional)'}
                  </option>
                );
              })}
            </SelectField>
            <InputField
              label="Masked Document Number (Optional)"
              value={optionalIdNumber}
              onChange={(e) => setOptionalIdNumber(e.target.value)}
              placeholder={
                selectedDocType.startsWith('AADHAAR')
                  ? '12-digit Aadhaar (auto-masked to XXXX-XXXX-1234)'
                  : selectedDocType === 'PAN_CARD'
                    ? '10-char PAN (auto-masked on save)'
                    : 'Optional reference number (auto-masked)'
              }
            />
          </div>

          {/* Drag & Drop Zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              const f = e.dataTransfer.files?.[0];
              if (f) validateAndQueueFile(f);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`border-2 border-dashed rounded-lg p-5 text-center cursor-pointer transition-colors ${
              dragActive
                ? 'border-[#3676B8] bg-[#3676B8]/5'
                : 'border-[#CBD5E1] hover:border-[#3676B8] bg-[#F8FAFC]'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) validateAndQueueFile(f);
              }}
            />
            <UploadCloud className="w-7 h-7 text-[#3676B8] mx-auto mb-2" />
            {queuedFile ? (
              <div className="space-y-1">
                <p className="text-xs font-semibold text-[#182230]">{queuedFile.name}</p>
                <p className="text-[11px] text-[#16865C]">
                  {queuedFile.type} · {formatFileSize(queuedFile.size)} — Ready to upload
                </p>
              </div>
            ) : (
              <div>
                <p className="text-xs font-semibold text-[#182230]">
                  Drag & drop document here, or <span className="text-[#3676B8] underline">browse files</span>
                </p>
                <p className="text-[11px] text-[#758195] mt-1">
                  JPG, JPEG, PNG, or PDF (Max {(maxFileBytes / (1024 * 1024)).toFixed(1)} MB)
                </p>
              </div>
            )}
          </div>

          {uploadProgress !== null && (
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-[#244A73] font-medium">
                <span>Uploading securely to private storage...</span>
                <span>{uploadProgress}%</span>
              </div>
              <div className="h-1.5 bg-[#E2E8F0] rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#3676B8] transition-all"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
          )}

          {uploadError && <ErrorBanner message={uploadError} />}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <label className="flex items-start gap-2 text-xs text-[#475569] cursor-pointer">
              <input
                type="checkbox"
                checked={consentChecked}
                onChange={(e) => setConsentChecked(e.target.checked)}
                className="mt-0.5 rounded border-[#CBD5E1]"
              />
              <span>
                Customer consent obtained for identity document collection and KYC verification under applicable rules.
              </span>
            </label>
            <Button
              size="sm"
              disabled={!queuedFile || uploadProgress !== null}
              loading={uploadProgress !== null}
              icon={<UploadCloud className="w-3.5 h-3.5" />}
              onClick={handleUploadSubmit}
            >
              {docMap.has(selectedDocType) ? 'Upload Replacement Version' : 'Submit Document'}
            </Button>
          </div>
        </div>
      )}

      {/* Document Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {activeCategories
          .filter(
            (cat) =>
              evaluation.requiredDocumentCodes.includes(cat.code) || docMap.has(cat.code),
          )
          .map((cat) => {
            const doc = docMap.get(cat.code);
            const isRequired = evaluation.requiredDocumentCodes.includes(cat.code);
            return (
              <div
                key={cat.code}
                className="border border-[#E2E8F0] rounded-lg p-4 bg-white shadow-card flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-[#182230]">{cat.label}</span>
                        {isRequired ? (
                          <Badge tone="navy">Required</Badge>
                        ) : (
                          <Badge tone="neutral">Optional</Badge>
                        )}
                      </div>
                      <p className="text-[11px] text-[#758195] mt-0.5">{cat.description}</p>
                    </div>
                    {doc ? kycStatusBadge(doc.verification_status) : <Badge>Not Uploaded</Badge>}
                  </div>

                  {doc ? (
                    <div className="p-2.5 rounded-md bg-[#F8FAFC] border border-[#E2E8F0] text-[11px] space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#182230] truncate flex items-center gap-1.5">
                          {doc.file_type === 'application/pdf' ? (
                            <FileText className="w-3.5 h-3.5 text-[#D94B4B] shrink-0" />
                          ) : (
                            <ImageIcon className="w-3.5 h-3.5 text-[#3676B8] shrink-0" />
                          )}
                          {doc.file_name}
                        </span>
                        <Badge tone="info">v{doc.version_number}</Badge>
                      </div>
                      <div className="text-[#758195] flex flex-wrap gap-x-3 gap-y-0.5">
                        <span>{doc.file_type.split('/')[1]?.toUpperCase()} · {formatFileSize(doc.file_size)}</span>
                        <span>Uploaded: {doc.uploaded_at.slice(0, 16)}</span>
                        <span>Status: {doc.upload_status}</span>
                      </div>
                      {doc.masked_id_number && (
                        <div className="text-[#14243A] font-medium">
                          Masked Ref: <span className="font-mono">{doc.masked_id_number}</span>
                        </div>
                      )}
                      {doc.verified_at && (
                        <div className="text-[#16865C]">
                          Reviewed by {doc.verified_by_name || 'Admin'} at {doc.verified_at.slice(0, 16)}
                        </div>
                      )}
                      {doc.verification_status === 'REJECTED' && doc.rejection_reason && (
                        <div className="p-2 rounded bg-[#D94B4B]/10 text-[#B91C1C] font-medium mt-1">
                          Rejection Reason: {doc.rejection_reason}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="p-3 rounded-md border border-dashed border-[#CBD5E1] text-[11px] text-[#758195] text-center">
                      No file submitted yet for {cat.label}.
                    </div>
                  )}
                </div>

                {/* Card Actions */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#F1F5F9]">
                  {doc ? (
                    <>
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={previewLoading}
                          icon={<Eye className="w-3.5 h-3.5" />}
                          onClick={() => handleOpenPreview(doc)}
                        >
                          Preview
                        </Button>
                        {canManage && (
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={<RefreshCw className="w-3.5 h-3.5" />}
                            onClick={() => {
                              setSelectedDocType(cat.code);
                              fileInputRef.current?.click();
                            }}
                          >
                            Replace
                          </Button>
                        )}
                        {canManage && doc.verification_status !== 'APPROVED' && (
                          <Button
                            size="sm"
                            variant="ghost"
                            title="Remove unapproved document"
                            onClick={() => setDeleteDocId(doc.id)}
                          >
                            <Trash2 className="w-3.5 h-3.5 text-[#D94B4B]" />
                          </Button>
                        )}
                      </div>

                      {canVerify && (
                        <div className="flex items-center gap-1.5">
                          {doc.verification_status === 'PENDING' && (
                            <Button
                              size="sm"
                              variant="ghost"
                              icon={<Clock className="w-3.5 h-3.5 text-[#3676B8]" />}
                              onClick={() => handleReviewDecision(doc.id, 'UNDER_REVIEW')}
                            >
                              Review
                            </Button>
                          )}
                          {doc.verification_status !== 'APPROVED' && (
                            <Button
                              size="sm"
                              variant="secondary"
                              icon={<CheckCircle2 className="w-3.5 h-3.5 text-[#16865C]" />}
                              onClick={() => handleReviewDecision(doc.id, 'APPROVED')}
                            >
                              Approve
                            </Button>
                          )}
                          {doc.verification_status !== 'REJECTED' && (
                            <Button
                              size="sm"
                              variant="ghost"
                              icon={<XCircle className="w-3.5 h-3.5 text-[#D94B4B]" />}
                              onClick={() => {
                                setRejectDocId(doc.id);
                                setRejectReason('');
                                setRequestReupload(true);
                              }}
                            >
                              Reject
                            </Button>
                          )}
                        </div>
                      )}
                    </>
                  ) : (
                    canManage && (
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<UploadCloud className="w-3.5 h-3.5" />}
                        onClick={() => {
                          setSelectedDocType(cat.code);
                          fileInputRef.current?.click();
                        }}
                      >
                        Select {cat.label}
                      </Button>
                    )
                  )}
                </div>
              </div>
            );
          })}
      </div>

      {/* Audit & Version History Toggle */}
      {!compact && (
        <div className="border border-[#E2E8F0] rounded-lg bg-white overflow-hidden">
          <button
            type="button"
            onClick={() => setShowAudit((s) => !s)}
            className="w-full px-4 py-3 flex items-center justify-between text-xs font-semibold text-[#14243A] hover:bg-[#F8FAFC] cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <History className="w-4 h-4 text-[#3676B8]" />
              Document Version History ({versionHistory.length}) & KYC Audit Trail ({auditLogs.length})
            </span>
            <span className="text-[#758195]">{showAudit ? 'Hide' : 'Show'}</span>
          </button>

          {showAudit && (
            <div className="p-4 border-t border-[#E2E8F0] grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
              <div>
                <h5 className="font-semibold text-[#182230] mb-2">Version History</h5>
                {versionHistory.length === 0 ? (
                  <p className="text-[#758195]">No document versions recorded.</p>
                ) : (
                  <div className="space-y-2 max-h-64 overflow-y-auto">
                    {versionHistory.map((v) => (
                      <div key={v.id} className="p-2.5 rounded border border-[#E2E8F0] bg-[#F8FAFC]">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold">
                            {categoryLabel(v.document_type)} · v{v.version_number}
                          </span>
                          {kycStatusBadge(v.verification_status)}
                        </div>
                        <div className="text-[11px] text-[#758195] mt-0.5">
                          {v.file_name} · {v.upload_status} · {v.uploaded_at.slice(0, 16)}
                        </div>
                        {v.rejection_reason && (
                          <div className="text-[11px] text-[#B91C1C] mt-0.5">
                            Reason: {v.rejection_reason}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h5 className="font-semibold text-[#182230] mb-2">KYC Security & Verification Audit Log</h5>
                {auditLogs.length === 0 ? (
                  <p className="text-[#758195]">No KYC audit events yet.</p>
                ) : (
                  <div className="space-y-2 max-h-64 overflow-y-auto">
                    {auditLogs.map((log) => (
                      <div key={log.id} className="p-2.5 rounded border border-[#E2E8F0]">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-[#14243A]">
                            {log.action.replace(/_/g, ' ')}
                          </span>
                          <span className="text-[10px] text-[#758195]">{log.created_at.slice(0, 16)}</span>
                        </div>
                        <p className="text-[11px] text-[#475569] mt-0.5">{log.description}</p>
                        <div className="text-[10px] text-[#758195] mt-0.5">
                          Admin: {log.admin_name || log.admin_username || 'SYSTEM'}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Secure Document Preview Modal */}
      <Modal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        title={previewDoc ? `Secure Preview — ${previewDoc.documentLabel}` : ''}
        subtitle={
          previewDoc
            ? `Private signed URL active until ${new Date(previewDoc.expiresAt).toLocaleTimeString()}`
            : undefined
        }
        size="xl"
      >
        {previewDoc && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-[#F8FAFC] p-3 rounded-lg border border-[#E2E8F0]">
              <div className="flex items-center gap-2">
                <span className="font-semibold">{previewDoc.fileName}</span>
                {kycStatusBadge(previewDoc.verificationStatus)}
                {previewDoc.maskedIdNumber && (
                  <Badge tone="navy">Ref: {previewDoc.maskedIdNumber}</Badge>
                )}
              </div>
              {canVerify && (
                <div className="flex items-center gap-2">
                  {previewDoc.verificationStatus !== 'APPROVED' && (
                    <Button
                      size="sm"
                      loading={reviewing}
                      icon={<CheckCircle2 className="w-3.5 h-3.5" />}
                      onClick={() => handleReviewDecision(previewDoc.id, 'APPROVED')}
                    >
                      Approve Document
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="danger"
                    icon={<XCircle className="w-3.5 h-3.5" />}
                    onClick={() => {
                      setRejectDocId(previewDoc.id);
                      setRejectReason('');
                      setRequestReupload(true);
                    }}
                  >
                    Reject / Request Re-upload
                  </Button>
                </div>
              )}
            </div>

            <div className="border border-[#E2E8F0] rounded-lg bg-[#0F1B2C]/5 min-h-[420px] flex items-center justify-center overflow-hidden">
              {previewDoc.fileType === 'application/pdf' ? (
                <iframe
                  title={previewDoc.fileName}
                  src={previewDoc.signedUrl}
                  className="w-full h-[520px] bg-white"
                />
              ) : (
                <img
                  src={previewDoc.signedUrl}
                  alt={previewDoc.fileName}
                  className="max-h-[520px] max-w-full object-contain"
                />
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Reject & Request Re-upload Modal */}
      <Modal
        open={Boolean(rejectDocId)}
        onClose={() => setRejectDocId(null)}
        title="Reject Document & Request Re-upload"
        subtitle="Enter a clear rejection reason for the audit log and customer follow-up."
        size="sm"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (rejectDocId) {
              void handleReviewDecision(rejectDocId, 'REJECTED', rejectReason, requestReupload);
            }
          }}
          className="space-y-3.5"
        >
          <InputField
            label="Rejection Reason"
            required
            minLength={5}
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="e.g. Blurry image, address unreadable, or mismatched name"
          />
          <label className="flex items-center gap-2 text-xs text-[#182230] cursor-pointer">
            <input
              type="checkbox"
              checked={requestReupload}
              onChange={(e) => setRequestReupload(e.target.checked)}
            />
            <span>Flag and request customer document re-upload</span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setRejectDocId(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={reviewing}>
              Confirm Rejection
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteDocId)}
        onClose={() => setDeleteDocId(null)}
        onConfirm={handleDeleteDocument}
        title="Remove Unsubmitted / Unapproved Document"
        message="Are you sure you want to remove this pending document? Approved KYC documents cannot be removed."
        confirmLabel="Remove Document"
        tone="danger"
        loading={deleting}
      />
    </div>
  );
}
