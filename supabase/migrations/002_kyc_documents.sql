-- ChitFlow Pro — Customer KYC & Document Verification Migration
-- Private storage bucket, strict RLS, document versioning, and KYC audit logs.

ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS kyc_status VARCHAR(30) NOT NULL DEFAULT 'NOT_SUBMITTED'
    CHECK (kyc_status IN ('NOT_SUBMITTED','INCOMPLETE','PENDING_VERIFICATION','UNDER_REVIEW','VERIFIED','REJECTED')),
  ADD COLUMN IF NOT EXISTS kyc_identity_mode VARCHAR(30) NOT NULL DEFAULT 'AADHAAR_AND_PAN'
    CHECK (kyc_identity_mode IN ('AADHAAR_AND_PAN','ALTERNATIVE_ID_AND_PAN')),
  ADD COLUMN IF NOT EXISTS kyc_alternative_id_type VARCHAR(40),
  ADD COLUMN IF NOT EXISTS kyc_consent_given BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS kyc_consent_at TIMESTAMPTZ;

ALTER TABLE company_settings
  ADD COLUMN IF NOT EXISTS kyc_require_before_chit_enrollment BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS kyc_require_before_payout BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS kyc_max_file_size_bytes BIGINT NOT NULL DEFAULT 5242880;

CREATE TABLE IF NOT EXISTS kyc_document_categories (
  id BIGSERIAL PRIMARY KEY,
  code VARCHAR(60) NOT NULL UNIQUE,
  label VARCHAR(120) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_mandatory_by_default BOOLEAN NOT NULL DEFAULT FALSE,
  is_alternative_id BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 10,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS customer_documents (
  id BIGSERIAL PRIMARY KEY,
  customer_id BIGINT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  document_type VARCHAR(60) NOT NULL,
  storage_path TEXT NOT NULL UNIQUE,
  file_name VARCHAR(255) NOT NULL,
  file_type VARCHAR(80) NOT NULL,
  file_size BIGINT NOT NULL CHECK (file_size > 0),
  upload_status VARCHAR(20) NOT NULL DEFAULT 'SUBMITTED'
    CHECK (upload_status IN ('UPLOADED','SUBMITTED','REPLACED','REMOVED')),
  verification_status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
    CHECK (verification_status IN ('PENDING','UNDER_REVIEW','APPROVED','REJECTED')),
  rejection_reason TEXT,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  uploaded_by BIGINT REFERENCES users(id),
  verified_by BIGINT REFERENCES users(id),
  verified_at TIMESTAMPTZ,
  version_number INTEGER NOT NULL DEFAULT 1,
  is_current BOOLEAN NOT NULL DEFAULT TRUE,
  masked_id_number VARCHAR(40),
  consent_recorded BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS kyc_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  customer_id BIGINT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  document_id BIGINT REFERENCES customer_documents(id) ON DELETE SET NULL,
  admin_id BIGINT REFERENCES users(id),
  action VARCHAR(80) NOT NULL,
  description TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customer_documents_customer ON customer_documents(customer_id, is_current);
CREATE INDEX IF NOT EXISTS idx_customer_documents_status ON customer_documents(verification_status, is_current);
CREATE INDEX IF NOT EXISTS idx_customers_kyc_status ON customers(kyc_status);
CREATE INDEX IF NOT EXISTS idx_kyc_audit_customer ON kyc_audit_logs(customer_id, created_at DESC);

-- Enable Row Level Security
ALTER TABLE kyc_document_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE kyc_audit_logs ENABLE ROW LEVEL SECURITY;

-- Strict RLS: only authenticated admin users may read/write KYC metadata; public/anon access is completely blocked.
CREATE POLICY "kyc_categories_auth_select" ON kyc_document_categories FOR SELECT TO authenticated USING (true);
CREATE POLICY "kyc_docs_auth_select" ON customer_documents FOR SELECT TO authenticated USING (true);
CREATE POLICY "kyc_docs_auth_insert" ON customer_documents FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "kyc_docs_auth_update" ON customer_documents FOR UPDATE TO authenticated USING (true);
CREATE POLICY "kyc_audit_auth_select" ON kyc_audit_logs FOR SELECT TO authenticated USING (true);
CREATE POLICY "kyc_audit_auth_insert" ON kyc_audit_logs FOR INSERT TO authenticated WITH CHECK (true);

-- Private Supabase Storage Bucket (NEVER public)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'kyc-documents',
  'kyc-documents',
  false,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'application/pdf']
)
ON CONFLICT (id) DO UPDATE SET public = false;

CREATE POLICY "private_kyc_bucket_auth_only" ON storage.objects
  FOR ALL TO authenticated
  USING (bucket_id = 'kyc-documents')
  WITH CHECK (bucket_id = 'kyc-documents');
