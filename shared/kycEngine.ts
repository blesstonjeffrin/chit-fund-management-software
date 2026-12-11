import type {
  CustomerKycStatus,
  KycDocumentCategory,
  KycIdentityMode,
  KycVerificationStatus,
} from './types';

export const KYC_MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB default
export const KYC_ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'application/pdf'] as const;
export const KYC_ALLOWED_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.pdf'] as const;

export const DEFAULT_KYC_CATEGORIES: Array<Omit<KycDocumentCategory, 'id'>> = [
  {
    code: 'AADHAAR_FRONT',
    label: 'Aadhaar Card – Front',
    description: 'Clear front image or PDF of Aadhaar card (or use an accepted alternative ID below).',
    isMandatoryByDefault: true,
    isAlternativeId: false,
    isActive: true,
    sortOrder: 1,
  },
  {
    code: 'AADHAAR_BACK',
    label: 'Aadhaar Card – Back',
    description: 'Clear back image or PDF showing residential address.',
    isMandatoryByDefault: true,
    isAlternativeId: false,
    isActive: true,
    sortOrder: 2,
  },
  {
    code: 'PAN_CARD',
    label: 'PAN Card',
    description: 'Clear copy of Permanent Account Number (PAN) card.',
    isMandatoryByDefault: true,
    isAlternativeId: false,
    isActive: true,
    sortOrder: 3,
  },
  {
    code: 'PASSPORT',
    label: 'Passport (Alternative ID)',
    description: 'Accepted statutory identity & address document when Aadhaar is not provided.',
    isMandatoryByDefault: false,
    isAlternativeId: true,
    isActive: true,
    sortOrder: 4,
  },
  {
    code: 'VOTER_ID',
    label: 'Voter ID / EPIC (Alternative ID)',
    description: 'Accepted government identity document when Aadhaar is not provided.',
    isMandatoryByDefault: false,
    isAlternativeId: true,
    isActive: true,
    sortOrder: 5,
  },
  {
    code: 'DRIVING_LICENSE',
    label: 'Driving License (Alternative ID)',
    description: 'Accepted government photo ID when Aadhaar is not provided.',
    isMandatoryByDefault: false,
    isAlternativeId: true,
    isActive: true,
    sortOrder: 6,
  },
  {
    code: 'ADDRESS_PROOF',
    label: 'Utility Bill / Address Proof',
    description: 'Optional supplementary proof of current residence.',
    isMandatoryByDefault: false,
    isAlternativeId: false,
    isActive: true,
    sortOrder: 7,
  },
  {
    code: 'BANK_PASSBOOK',
    label: 'Bank Passbook / Cancelled Cheque',
    description: 'Optional bank account verification for payouts.',
    isMandatoryByDefault: false,
    isAlternativeId: false,
    isActive: true,
    sortOrder: 8,
  },
];

/**
 * Masks an Aadhaar number so only the last 4 digits are retained/shown (XXXX-XXXX-1234).
 */
export function maskAadhaarNumber(input: string): string {
  const digits = input.replace(/\D/g, '');
  if (digits.length !== 12) {
    throw new Error('Aadhaar number must contain exactly 12 digits.');
  }
  return `XXXX-XXXX-${digits.slice(-4)}`;
}

/**
 * Masks a PAN number (e.g., ABCDE1234F -> ABXXX1234F) after format validation.
 */
export function maskPanNumber(input: string): string {
  const normalized = input.trim().toUpperCase();
  if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(normalized)) {
    throw new Error('PAN must match standard 10-character format (e.g., ABCDE1234F).');
  }
  return `${normalized.slice(0, 2)}XXX${normalized.slice(5)}`;
}

/**
 * Masks generic government document reference numbers keeping only the last 4 characters.
 */
export function maskGenericIdNumber(input: string): string {
  const cleaned = input.trim().replace(/\s+/g, '');
  if (cleaned.length <= 4) return 'XXXX';
  return `${'X'.repeat(Math.min(8, cleaned.length - 4))}${cleaned.slice(-4)}`;
}

export interface KycStatusDocInput {
  documentType: string;
  verificationStatus: KycVerificationStatus;
  uploadStatus: 'UPLOADED' | 'SUBMITTED' | 'REPLACED' | 'REMOVED';
}

export interface KycEvaluationResult {
  overallStatus: CustomerKycStatus;
  requiredDocumentCodes: string[];
  approvedRequiredCount: number;
  uploadedRequiredCount: number;
  completionPercentage: number;
  pendingDocuments: string[];
  rejectedDocuments: string[];
}

/**
 * Determines required documents for a customer based on their identity mode
 * (Aadhaar Front + Back + PAN, OR an accepted Alternative ID + PAN)
 * plus any additional active mandatory categories.
 */
export function getRequiredDocumentCodes(params: {
  identityMode: KycIdentityMode;
  alternativeIdType?: string | null;
  categories: Array<{ code: string; isMandatoryByDefault: boolean; isAlternativeId: boolean; isActive: boolean }>;
}): string[] {
  const active = params.categories.filter((c) => c.isActive);
  const required = new Set<string>();

  if (params.identityMode === 'ALTERNATIVE_ID_AND_PAN') {
    const altCode =
      params.alternativeIdType && active.some((c) => c.code === params.alternativeIdType && c.isAlternativeId)
        ? params.alternativeIdType
        : 'PASSPORT';
    required.add(altCode);
    if (active.some((c) => c.code === 'PAN_CARD')) {
      required.add('PAN_CARD');
    }
    // Include any non-Aadhaar mandatory custom categories
    for (const cat of active) {
      if (cat.isMandatoryByDefault && cat.code !== 'AADHAAR_FRONT' && cat.code !== 'AADHAAR_BACK') {
        required.add(cat.code);
      }
    }
  } else {
    for (const cat of active) {
      if (cat.isMandatoryByDefault) {
        required.add(cat.code);
      }
    }
  }

  return Array.from(required);
}

/**
 * Computes overall Customer KYC Status & completion percentage deterministically.
 * Only marks VERIFIED when ALL required and applicable documents are APPROVED.
 */
export function evaluateCustomerKycStatus(params: {
  identityMode: KycIdentityMode;
  alternativeIdType?: string | null;
  categories: Array<{ code: string; isMandatoryByDefault: boolean; isAlternativeId: boolean; isActive: boolean }>;
  currentDocuments: KycStatusDocInput[];
}): KycEvaluationResult {
  const requiredCodes = getRequiredDocumentCodes(params);
  const activeDocs = params.currentDocuments.filter((d) => d.uploadStatus !== 'REMOVED');
  const docByType = new Map<string, KycStatusDocInput>();
  for (const d of activeDocs) {
    docByType.set(d.documentType, d);
  }

  const requiredCount = requiredCodes.length || 1;
  let uploadedRequiredCount = 0;
  let approvedRequiredCount = 0;
  const pendingDocuments: string[] = [];
  const rejectedDocuments: string[] = [];

  for (const code of requiredCodes) {
    const doc = docByType.get(code);
    if (!doc) {
      pendingDocuments.push(code);
    } else {
      uploadedRequiredCount += 1;
      if (doc.verificationStatus === 'APPROVED') {
        approvedRequiredCount += 1;
      } else if (doc.verificationStatus === 'REJECTED') {
        rejectedDocuments.push(code);
        pendingDocuments.push(code);
      } else {
        pendingDocuments.push(code);
      }
    }
  }

  // Also check if any optional uploaded document was rejected
  for (const d of activeDocs) {
    if (!requiredCodes.includes(d.documentType) && d.verificationStatus === 'REJECTED') {
      rejectedDocuments.push(d.documentType);
    }
  }

  const completionPercentage = Math.round((approvedRequiredCount / requiredCount) * 100);

  let overallStatus: CustomerKycStatus;
  if (activeDocs.length === 0) {
    overallStatus = 'NOT_SUBMITTED';
  } else if (rejectedDocuments.length > 0) {
    overallStatus = 'REJECTED';
  } else if (approvedRequiredCount === requiredCodes.length && requiredCodes.length > 0) {
    overallStatus = 'VERIFIED';
  } else if (uploadedRequiredCount < requiredCodes.length) {
    overallStatus = 'INCOMPLETE';
  } else {
    // All required docs uploaded (none rejected, not all approved)
    const hasUnderReview = requiredCodes.some(
      (code) => docByType.get(code)?.verificationStatus === 'UNDER_REVIEW',
    );
    overallStatus = hasUnderReview ? 'UNDER_REVIEW' : 'PENDING_VERIFICATION';
  }

  return {
    overallStatus,
    requiredDocumentCodes: requiredCodes,
    approvedRequiredCount,
    uploadedRequiredCount,
    completionPercentage,
    pendingDocuments,
    rejectedDocuments,
  };
}
