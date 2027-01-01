ALTER TABLE public.guest_waiver_requests
  ADD COLUMN IF NOT EXISTS attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS signature_path text,
  ADD COLUMN IF NOT EXISTS signed_at timestamptz,
  ADD COLUMN IF NOT EXISTS consent_authorization boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS consent_terms boolean NOT NULL DEFAULT false;