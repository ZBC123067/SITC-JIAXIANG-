-- Schedules, rates and customer agreements in a new Supabase project. The home page and the admin console use them.
-- Run the whole file in the SQL editor of the project. After an update of this file, run it again. Data is kept.
-- Then create each administrator under Authentication > Users and allow them in:
--   INSERT INTO sitc_private.admins (user_id) SELECT id FROM auth.users WHERE email = 'name@example.com';
BEGIN;

CREATE SCHEMA IF NOT EXISTS sitc_private;
REVOKE ALL ON SCHEMA sitc_private FROM PUBLIC;

CREATE TABLE IF NOT EXISTS sitc_private.admins (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE
);
REVOKE ALL ON TABLE sitc_private.admins FROM PUBLIC;

-- Rates and schedules are saved as a whole. There is at most one draft and one published version. Every save gets a
-- new version number, and the version it replaces is archived.
CREATE TABLE IF NOT EXISTS public.dataset_snapshots (
  version bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  status text NOT NULL CHECK (status IN ('draft', 'published', 'archived')),
  data jsonb NOT NULL CHECK (jsonb_typeof(data -> 'schedules') IS NOT DISTINCT FROM 'object'),
  notes text NOT NULL DEFAULT '',
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS dataset_snapshots_current ON public.dataset_snapshots (status) WHERE status <> 'archived';

CREATE TABLE IF NOT EXISTS public.customer_agreements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  customer_name text NOT NULL,
  active boolean NOT NULL,
  valid_from date,
  valid_to date,
  draft_rates jsonb NOT NULL,
  version bigint NOT NULL DEFAULT 1,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- What customers get: the whole agreement as it was published last. Saving a draft does not change it.
  published jsonb,
  published_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS customer_agreements_published_code ON public.customer_agreements ((published ->> 'code'));

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  actor_email text,
  action text NOT NULL,
  entity_type text NOT NULL,
  notes text NOT NULL DEFAULT ''
);

CREATE OR REPLACE FUNCTION public.is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT FROM sitc_private.admins WHERE user_id = auth.uid());
$$;

CREATE OR REPLACE FUNCTION public.get_public_dataset() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('version', version, 'published_at', published_at, 'data', data)
  FROM public.dataset_snapshots WHERE status = 'published';
$$;

-- Whoever knows the agreement number gets its prices, so choose numbers that cannot be guessed.
CREATE OR REPLACE FUNCTION public.lookup_agreement(p_code text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE((
    SELECT published || '{"valid": true}' FROM public.customer_agreements
    WHERE published ->> 'code' = upper(btrim(p_code)) AND (published ->> 'active')::boolean
      AND COALESCE((published ->> 'valid_to')::date >= (now() AT TIME ZONE 'Asia/Shanghai')::date, true)
  ), '{"valid": false}');
$$;

CREATE OR REPLACE FUNCTION sitc_private.require_admin() RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION '该账号没有管理员权限。' USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;

-- Refuses a save that builds on an older version. The page then says who saved in between and asks what to do.
CREATE OR REPLACE FUNCTION sitc_private.require_version(expected bigint, version bigint, saved_by text, saved_at timestamptz)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF version IS DISTINCT FROM expected THEN
    RAISE SQLSTATE 'PT409' USING MESSAGE = '其他人已保存新版本。',
      DETAIL = jsonb_build_object('version', version, 'by', saved_by, 'at', saved_at)::text;
  END IF;
END $$;

-- p_version is the version the page has loaded, or null when there was none.
CREATE OR REPLACE FUNCTION public.save_dataset(p_data jsonb, p_notes text, p_version bigint, p_publish boolean) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  latest public.dataset_snapshots;
  saved bigint;
BEGIN
  PERFORM sitc_private.require_admin();
  -- Of two saves at the same time, the second waits here and then finds the version of the first.
  LOCK TABLE public.dataset_snapshots IN SHARE ROW EXCLUSIVE MODE;
  SELECT * INTO latest FROM public.dataset_snapshots WHERE status <> 'archived' ORDER BY version DESC LIMIT 1;
  PERFORM sitc_private.require_version(p_version, latest.version, latest.created_by, latest.created_at);
  UPDATE public.dataset_snapshots SET status = 'archived' WHERE status = 'draft' OR (p_publish AND status = 'published');
  INSERT INTO public.dataset_snapshots (status, data, notes, created_by, published_at)
  VALUES (CASE WHEN p_publish THEN 'published' ELSE 'draft' END, p_data, COALESCE(p_notes, ''),
    auth.jwt() ->> 'email', CASE WHEN p_publish THEN now() END)
  RETURNING version INTO saved;
  -- Copies of the last 100 saves are enough to go back to.
  DELETE FROM public.dataset_snapshots WHERE status = 'archived' AND version <= saved - 100;
  INSERT INTO public.audit_logs (actor_email, action, entity_type, notes)
  VALUES (auth.jwt() ->> 'email', CASE WHEN p_publish THEN 'publish_dataset' ELSE 'save_dataset_draft' END, 'dataset', COALESCE(p_notes, ''));
  RETURN saved;
END $$;

-- Returns the saved row. p_id and p_version are null for a new agreement.
CREATE OR REPLACE FUNCTION public.save_agreement(p_id uuid, p_code text, p_customer_name text, p_active boolean,
  p_valid_from date, p_valid_to date, p_rates jsonb, p_version bigint, p_publish boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  item public.customer_agreements;
BEGIN
  PERFORM sitc_private.require_admin();
  IF p_code !~ '^[A-Z0-9_-]{1,64}$' THEN
    RAISE EXCEPTION '协议号只能使用字母、数字、短横线和下划线。';
  ELSIF btrim(p_customer_name) = '' THEN
    RAISE EXCEPTION '请填写客户名称。';
  ELSIF p_valid_to < p_valid_from THEN
    RAISE EXCEPTION '失效日期须等于或晚于生效日期。';
  END IF;
  SELECT * INTO item FROM public.customer_agreements WHERE id = p_id FOR UPDATE;
  PERFORM sitc_private.require_version(p_version, item.version, item.updated_by, item.updated_at);
  INSERT INTO public.customer_agreements AS kept (id, code, customer_name, active, valid_from, valid_to, draft_rates, updated_by)
  VALUES (COALESCE(p_id, gen_random_uuid()), p_code, p_customer_name, p_active, p_valid_from, p_valid_to, p_rates, auth.jwt() ->> 'email')
  ON CONFLICT (id) DO UPDATE SET code = excluded.code, customer_name = excluded.customer_name, active = excluded.active,
    valid_from = excluded.valid_from, valid_to = excluded.valid_to, draft_rates = excluded.draft_rates,
    version = kept.version + 1, updated_by = excluded.updated_by, updated_at = now()
  RETURNING * INTO item;
  IF p_publish THEN
    UPDATE public.customer_agreements SET published_at = now(), published = jsonb_build_object('code', code, 'customer', customer_name,
      'active', active, 'valid_from', valid_from, 'valid_to', valid_to, 'rates', draft_rates)
    WHERE id = item.id RETURNING * INTO item;
  END IF;
  INSERT INTO public.audit_logs (actor_email, action, entity_type, notes)
  VALUES (auth.jwt() ->> 'email', CASE WHEN p_publish THEN 'publish_agreement' ELSE 'save_agreement_draft' END, 'agreement', p_code);
  RETURN to_jsonb(item);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION '协议号 % 已用于其他客户。', p_code;
END $$;

-- Administrators read the tables. All changes go through the functions above.
ALTER TABLE public.dataset_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_agreements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS admins_read ON public.dataset_snapshots;
DROP POLICY IF EXISTS admins_read ON public.customer_agreements;
DROP POLICY IF EXISTS admins_read ON public.audit_logs;
CREATE POLICY admins_read ON public.dataset_snapshots FOR SELECT TO authenticated USING ((SELECT public.is_admin()));
CREATE POLICY admins_read ON public.customer_agreements FOR SELECT TO authenticated USING ((SELECT public.is_admin()));
CREATE POLICY admins_read ON public.audit_logs FOR SELECT TO authenticated USING ((SELECT public.is_admin()));
REVOKE ALL ON public.dataset_snapshots, public.customer_agreements, public.audit_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.dataset_snapshots, public.customer_agreements, public.audit_logs TO authenticated;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA sitc_private FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_admin(), public.get_public_dataset(), public.lookup_agreement(text),
  public.save_dataset(jsonb, text, bigint, boolean),
  public.save_agreement(uuid, text, text, boolean, date, date, jsonb, bigint, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_dataset(), public.lookup_agreement(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin(), public.save_dataset(jsonb, text, bigint, boolean),
  public.save_agreement(uuid, text, text, boolean, date, date, jsonb, bigint, boolean) TO authenticated;

COMMIT;
