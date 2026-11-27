export const SUBADMIN_MIGRATION_SQL = `-- Migration: Dynamic Sub-Admin Management and Agent Approval Routing System

-- 1. Ensure 'sub_admin' exists in public.app_role enum
DO $$
BEGIN
  ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'sub_admin';
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

-- 2. Define equality operators between text and app_role so comparisons never fail
CREATE OR REPLACE FUNCTION public.app_role_eq_text(public.app_role, text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT $1::text = $2; $$;

CREATE OR REPLACE FUNCTION public.text_eq_app_role(text, public.app_role)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT $1 = $2::text; $$;

DO $$
BEGIN
  CREATE OPERATOR public.= (
    LEFTARG = public.app_role,
    RIGHTARG = text,
    PROCEDURE = public.app_role_eq_text,
    COMMUTATOR = =
  );
EXCEPTION WHEN duplicate_function OR duplicate_object THEN
  NULL;
END $$;

DO $$
BEGIN
  CREATE OPERATOR public.= (
    LEFTARG = text,
    RIGHTARG = public.app_role,
    PROCEDURE = public.text_eq_app_role,
    COMMUTATOR = =
  );
EXCEPTION WHEN duplicate_function OR duplicate_object THEN
  NULL;
END $$;

-- 3. Safely restore user_roles.role type to app_role (now that sub_admin is committed in the enum)
DO $$
BEGIN
  ALTER TABLE public.user_roles ALTER COLUMN role TYPE public.app_role USING role::public.app_role;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

-- 4. Replace has_role with safe implementations for both app_role and text
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role::text = _role::text
  );
$$;

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role::text = _role::text
  );
$$;

-- 5. Helper Function: is_approved_agent (Safe against operator type mismatch)
CREATE OR REPLACE FUNCTION public.is_approved_agent(_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.agent_profiles
    WHERE id = _user_id AND status = 'approved'
  ) OR EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = _user_id AND role::text = 'admin'
  );
$$;

-- 6. Create sub_admin_profiles table
CREATE TABLE IF NOT EXISTS public.sub_admin_profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text NOT NULL,
  email text NOT NULL UNIQUE,
  mobile text NOT NULL,
  organization_name text NOT NULL,
  designation text NOT NULL,
  avatar_url text,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sub_admin_profiles_org ON public.sub_admin_profiles(organization_name);
CREATE INDEX IF NOT EXISTS idx_sub_admin_profiles_active ON public.sub_admin_profiles(is_active);
CREATE INDEX IF NOT EXISTS idx_sub_admin_profiles_email ON public.sub_admin_profiles(email);

ALTER TABLE public.sub_admin_profiles ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sub_admin_profiles TO authenticated;
GRANT SELECT ON public.sub_admin_profiles TO anon;
GRANT ALL ON public.sub_admin_profiles TO service_role;

-- 7. Add sub_admin_id to agent_profiles if not present
ALTER TABLE public.agent_profiles ADD COLUMN IF NOT EXISTS sub_admin_id uuid REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_agent_profiles_sub_admin ON public.agent_profiles(sub_admin_id);

-- 8. Create agent_approval_history table
CREATE TABLE IF NOT EXISTS public.agent_approval_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id uuid NOT NULL REFERENCES public.agent_profiles(id) ON DELETE CASCADE,
  sub_admin_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (action IN ('approved', 'rejected', 'suspended', 'reactivated', 'reassigned')),
  previous_status text,
  new_status text,
  reason text,
  actioned_by uuid NOT NULL REFERENCES auth.users(id),
  created_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_agent_approval_history_agent ON public.agent_approval_history(agent_id);
CREATE INDEX IF NOT EXISTS idx_agent_approval_history_sub_admin ON public.agent_approval_history(sub_admin_id);

ALTER TABLE public.agent_approval_history ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON public.agent_approval_history TO authenticated;
GRANT ALL ON public.agent_approval_history TO service_role;

-- 9. Create notifications table
CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL,
  message text NOT NULL,
  type text NOT NULL DEFAULT 'agent_approval',
  data jsonb DEFAULT '{}'::jsonb,
  is_read boolean NOT NULL DEFAULT false,
  created_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON public.notifications(user_id, is_read);

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.notifications TO authenticated;
GRANT ALL ON public.notifications TO service_role;

-- 10. Helper function: is_sub_admin (Safe against 55P04 enum transaction issues)
CREATE OR REPLACE FUNCTION public.is_sub_admin(_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.sub_admin_profiles sap
    WHERE sap.id = _user_id AND sap.is_active = true
  );
$$;

-- 11. RLS Policies for sub_admin_profiles
DROP POLICY IF EXISTS "anyone can view active sub-admins" ON public.sub_admin_profiles;
CREATE POLICY "anyone can view active sub-admins" ON public.sub_admin_profiles
FOR SELECT TO authenticated
USING (is_active = true OR public.has_role(auth.uid(), 'admin') OR id = auth.uid());

DROP POLICY IF EXISTS "public can view active sub-admins" ON public.sub_admin_profiles;
CREATE POLICY "public can view active sub-admins" ON public.sub_admin_profiles
FOR SELECT TO anon
USING (is_active = true);

DROP POLICY IF EXISTS "main admin sub_admin_profiles all" ON public.sub_admin_profiles;
CREATE POLICY "main admin sub_admin_profiles all" ON public.sub_admin_profiles
FOR ALL TO authenticated
USING (public.has_role(auth.uid(), 'admin'))
WITH CHECK (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "sub_admin update own profile" ON public.sub_admin_profiles;
CREATE POLICY "sub_admin update own profile" ON public.sub_admin_profiles
FOR UPDATE TO authenticated
USING (id = auth.uid())
WITH CHECK (id = auth.uid());

-- 12. Update RLS policies for agent_profiles
DROP POLICY IF EXISTS "admin agent_profiles select" ON public.agent_profiles;
CREATE POLICY "admin agent_profiles select" ON public.agent_profiles
FOR SELECT TO authenticated
USING (
  public.has_role(auth.uid(), 'admin')
  OR (public.is_sub_admin(auth.uid()) AND sub_admin_id = auth.uid())
  OR id = auth.uid()
);

DROP POLICY IF EXISTS "admin agent_profiles update" ON public.agent_profiles;
CREATE POLICY "admin agent_profiles update" ON public.agent_profiles
FOR UPDATE TO authenticated
USING (
  public.has_role(auth.uid(), 'admin')
  OR (public.is_sub_admin(auth.uid()) AND sub_admin_id = auth.uid())
  OR id = auth.uid()
);

-- Update trigger enforce_agent_status_security
CREATE OR REPLACE FUNCTION public.enforce_agent_status_security()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_is_admin boolean := public.has_role(auth.uid(), 'admin');
  v_is_sub_admin boolean := public.is_sub_admin(auth.uid());
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status THEN
    -- Allow transition from 'unverified' to 'pending' if the user is transitioning their own record upon OTP verification
    IF OLD.status = 'unverified' AND NEW.status = 'pending' AND (auth.uid() = NEW.id OR v_is_admin) THEN
      NEW.email_verified = true;
      NEW.otp_verified_at = COALESCE(NEW.otp_verified_at, now());
    ELSIF v_is_admin THEN
      -- Main Admin can change any status
      NULL;
    ELSIF v_is_sub_admin AND OLD.sub_admin_id = auth.uid() THEN
      -- Assigned Sub-Admin can approve/reject/suspend/reactivate their assigned agent
      NEW.reviewed_by = auth.uid();
      NEW.reviewed_at = now();
    ELSE
      RAISE EXCEPTION 'Only authorized administrators or assigned sub-admins can modify agent approval status.';
    END IF;
  END IF;

  -- Ensure only Main Admin can reassign an agent
  IF OLD.sub_admin_id IS DISTINCT FROM NEW.sub_admin_id AND OLD.sub_admin_id IS NOT NULL THEN
    IF NOT v_is_admin THEN
      RAISE EXCEPTION 'Only Main Admin can reassign an agent to another Sub-Admin.';
    END IF;
  END IF;

  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_enforce_agent_status_security ON public.agent_profiles;
CREATE TRIGGER trigger_enforce_agent_status_security
BEFORE UPDATE ON public.agent_profiles
FOR EACH ROW EXECUTE FUNCTION public.enforce_agent_status_security();

-- 13. Update managed_users RLS so Sub-Admin can view beneficiaries of their assigned agents
DROP POLICY IF EXISTS "approved agent managed_users select" ON public.managed_users;
CREATE POLICY "approved agent managed_users select" ON public.managed_users 
FOR SELECT TO authenticated
USING (
  public.has_role(auth.uid(), 'admin')
  OR (agent_id = auth.uid() AND public.is_approved_agent(auth.uid()))
  OR (
    public.is_sub_admin(auth.uid()) 
    AND EXISTS (
      SELECT 1 FROM public.agent_profiles ap 
      WHERE ap.id = managed_users.agent_id AND ap.sub_admin_id = auth.uid()
    )
  )
);

-- Ensure approved agent managed_users insert policy uses updated helper
DROP POLICY IF EXISTS "approved agent managed_users insert" ON public.managed_users;
CREATE POLICY "approved agent managed_users insert" ON public.managed_users 
FOR INSERT TO authenticated
WITH CHECK (
  public.has_role(auth.uid(), 'admin') 
  OR (agent_id = auth.uid() AND public.is_approved_agent(auth.uid()))
);

DROP POLICY IF EXISTS "approved agent managed_users update" ON public.managed_users;
CREATE POLICY "approved agent managed_users update" ON public.managed_users 
FOR UPDATE TO authenticated
USING (
  public.has_role(auth.uid(), 'admin') 
  OR (agent_id = auth.uid() AND public.is_approved_agent(auth.uid()))
)
WITH CHECK (
  public.has_role(auth.uid(), 'admin') 
  OR (agent_id = auth.uid() AND public.is_approved_agent(auth.uid()))
);

DROP POLICY IF EXISTS "approved agent managed_users delete" ON public.managed_users;
CREATE POLICY "approved agent managed_users delete" ON public.managed_users 
FOR DELETE TO authenticated
USING (
  public.has_role(auth.uid(), 'admin') 
  OR (agent_id = auth.uid() AND public.is_approved_agent(auth.uid()))
);

-- 14. Notifications RLS
DROP POLICY IF EXISTS "users manage own notifications" ON public.notifications;
CREATE POLICY "users manage own notifications" ON public.notifications
FOR ALL TO authenticated
USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'))
WITH CHECK (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'));

-- 15. Approval history RLS
DROP POLICY IF EXISTS "approval history select" ON public.agent_approval_history;
CREATE POLICY "approval history select" ON public.agent_approval_history
FOR SELECT TO authenticated
USING (
  public.has_role(auth.uid(), 'admin')
  OR (public.is_sub_admin(auth.uid()) AND (sub_admin_id = auth.uid() OR actioned_by = auth.uid()))
  OR agent_id = auth.uid()
);

DROP POLICY IF EXISTS "approval history insert" ON public.agent_approval_history;
CREATE POLICY "approval history insert" ON public.agent_approval_history
FOR INSERT TO authenticated
WITH CHECK (
  public.has_role(auth.uid(), 'admin')
  OR (public.is_sub_admin(auth.uid()) AND actioned_by = auth.uid())
);

-- 16. Immediate Sub-Admin Activation & Email Confirmation (No OTP required for Sub-Admins)
CREATE OR REPLACE FUNCTION public.handle_sub_admin_created()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth AS $$
BEGIN
  -- Auto-confirm the user's email in auth.users immediately
  UPDATE auth.users
  SET email_confirmed_at = COALESCE(email_confirmed_at, now())
  WHERE id = NEW.id;

  -- Ensure role 'sub_admin' is assigned in user_roles
  BEGIN
    INSERT INTO public.user_roles (user_id, role)
    VALUES (NEW.id, 'sub_admin'::public.app_role)
    ON CONFLICT (user_id, role) DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    BEGIN
      INSERT INTO public.user_roles (user_id, role)
      VALUES (NEW.id, 'sub_admin')
      ON CONFLICT DO NOTHING;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_on_sub_admin_profile_created ON public.sub_admin_profiles;
CREATE TRIGGER trigger_on_sub_admin_profile_created
AFTER INSERT OR UPDATE ON public.sub_admin_profiles
FOR EACH ROW EXECUTE FUNCTION public.handle_sub_admin_created();

-- Backfill: Activate and confirm any existing Sub-Admin accounts in auth.users
UPDATE auth.users
SET email_confirmed_at = COALESCE(email_confirmed_at, now())
WHERE id IN (SELECT id FROM public.sub_admin_profiles)
   OR raw_user_meta_data->>'role' = 'sub_admin';

-- Rescue any sub-admin users created in auth.users whose profile insert failed previously
INSERT INTO public.sub_admin_profiles (
  id,
  full_name,
  email,
  mobile,
  organization_name,
  designation,
  is_active
)
SELECT 
  id,
  COALESCE(raw_user_meta_data->>'full_name', 'Sub Admin'),
  email,
  COALESCE(raw_user_meta_data->>'mobile', ''),
  COALESCE(raw_user_meta_data->>'organization_name', 'Organization'),
  COALESCE(raw_user_meta_data->>'designation', 'Sub-Admin'),
  true
FROM auth.users
WHERE (raw_user_meta_data->>'role' = 'sub_admin')
  AND id NOT IN (SELECT id FROM public.sub_admin_profiles)
  AND email NOT IN (SELECT email FROM public.sub_admin_profiles WHERE email IS NOT NULL)
ON CONFLICT (id) DO NOTHING;

-- RPC helper for client to confirm active sub-admin without exposing admin keys
CREATE OR REPLACE FUNCTION public.confirm_sub_admin_email(_email text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth AS $$
DECLARE
  v_sub_admin_id uuid;
BEGIN
  SELECT id INTO v_sub_admin_id
  FROM public.sub_admin_profiles
  WHERE lower(trim(email)) = lower(trim(_email)) AND is_active = true;

  IF v_sub_admin_id IS NOT NULL THEN
    UPDATE auth.users
    SET email_confirmed_at = COALESCE(email_confirmed_at, now())
    WHERE id = v_sub_admin_id;

    BEGIN
      INSERT INTO public.user_roles (user_id, role)
      VALUES (v_sub_admin_id, 'sub_admin'::public.app_role)
      ON CONFLICT (user_id, role) DO NOTHING;
    EXCEPTION WHEN OTHERS THEN
      BEGIN
        INSERT INTO public.user_roles (user_id, role)
        VALUES (v_sub_admin_id, 'sub_admin')
        ON CONFLICT DO NOTHING;
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END;
    END;

    RETURN true;
  END IF;

  RETURN false;
END;
$$;

GRANT EXECUTE ON FUNCTION public.confirm_sub_admin_email(text) TO anon, authenticated;

-- 17. Direct Sub-Admin Account Creation RPC (Bypasses Edge Functions and Auth Hooks)
CREATE OR REPLACE FUNCTION public.create_sub_admin_account_direct(
  _full_name text,
  _email text,
  _password text,
  _mobile text,
  _organization_name text,
  _designation text,
  _avatar_url text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_caller_id uuid;
  v_user_id uuid;
  v_normalized_email text := lower(trim(_email));
  v_existing_user_id uuid;
  v_encrypted_password text;
BEGIN
  -- 1. Verify caller is authenticated
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized: You must be logged in as an administrator.');
  END IF;

  -- 2. Verify caller is Main Admin
  IF NOT public.has_role(v_caller_id, 'admin') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Forbidden: Only Main Administrator can create Sub-Admin accounts.');
  END IF;

  -- 3. Validate input parameters
  IF trim(_full_name) = '' OR v_normalized_email = '' OR length(_password) < 6 OR trim(_organization_name) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Please provide valid full name, email, organization name, and a password of at least 6 characters.');
  END IF;

  -- 4. Check if a sub-admin with this email already exists in sub_admin_profiles
  IF EXISTS (SELECT 1 FROM public.sub_admin_profiles WHERE lower(trim(email)) = v_normalized_email) THEN
    RETURN jsonb_build_object('success', false, 'error', 'A Sub-Admin with this email already exists.');
  END IF;

  -- 5. Compute bcrypt hash of password using pgcrypto
  BEGIN
    v_encrypted_password := crypt(_password, gen_salt('bf'));
  EXCEPTION WHEN OTHERS THEN
    v_encrypted_password := extensions.crypt(_password, extensions.gen_salt('bf'));
  END;

  -- 6. Check if email already exists in auth.users
  SELECT id INTO v_existing_user_id FROM auth.users WHERE lower(email) = v_normalized_email LIMIT 1;

  IF v_existing_user_id IS NOT NULL THEN
    -- Reuse existing auth user and update their password, metadata, and confirmed status
    v_user_id := v_existing_user_id;
    UPDATE auth.users
    SET
      encrypted_password = v_encrypted_password,
      email_confirmed_at = COALESCE(email_confirmed_at, now()),
      raw_user_meta_data = jsonb_build_object(
        'full_name', trim(_full_name),
        'organization_name', trim(_organization_name),
        'role', 'sub_admin'
      ),
      updated_at = now()
    WHERE id = v_user_id;
  ELSE
    -- Generate new UUID for user
    v_user_id := gen_random_uuid();

    -- Insert new user into auth.users (immediately confirmed)
    INSERT INTO auth.users (
      instance_id,
      id,
      aud,
      role,
      email,
      encrypted_password,
      email_confirmed_at,
      raw_app_meta_data,
      raw_user_meta_data,
      created_at,
      updated_at,
      confirmation_token,
      email_change,
      email_change_token_new,
      recovery_token
    ) VALUES (
      '00000000-0000-0000-0000-000000000000',
      v_user_id,
      'authenticated',
      'authenticated',
      v_normalized_email,
      v_encrypted_password,
      now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object(
        'full_name', trim(_full_name),
        'organization_name', trim(_organization_name),
        'role', 'sub_admin'
      ),
      now(),
      now(),
      '',
      '',
      '',
      ''
    );

    -- Insert into auth.identities
    INSERT INTO auth.identities (
      id,
      user_id,
      identity_data,
      provider,
      provider_id,
      last_sign_in_at,
      created_at,
      updated_at
    ) VALUES (
      gen_random_uuid(),
      v_user_id,
      jsonb_build_object('sub', v_user_id::text, 'email', v_normalized_email),
      'email',
      v_user_id::text,
      now(),
      now(),
      now()
    );
  END IF;

  -- 7. Insert / Upsert into public.sub_admin_profiles
  INSERT INTO public.sub_admin_profiles (
    id,
    full_name,
    email,
    mobile,
    organization_name,
    designation,
    avatar_url,
    is_active,
    created_by,
    updated_at
  ) VALUES (
    v_user_id,
    trim(_full_name),
    v_normalized_email,
    trim(_mobile),
    trim(_organization_name),
    trim(_designation),
    _avatar_url,
    true,
    v_caller_id,
    now()
  )
  ON CONFLICT (id) DO UPDATE SET
    full_name = EXCLUDED.full_name,
    email = EXCLUDED.email,
    mobile = EXCLUDED.mobile,
    organization_name = EXCLUDED.organization_name,
    designation = EXCLUDED.designation,
    avatar_url = EXCLUDED.avatar_url,
    is_active = true,
    updated_at = now();

  -- 8. Assign 'sub_admin' role in public.user_roles
  BEGIN
    INSERT INTO public.user_roles (user_id, role)
    VALUES (v_user_id, 'sub_admin'::public.app_role)
    ON CONFLICT (user_id, role) DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    BEGIN
      INSERT INTO public.user_roles (user_id, role)
      VALUES (v_user_id, 'sub_admin')
      ON CONFLICT DO NOTHING;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END;

  RETURN jsonb_build_object(
    'success', true,
    'message', format('Sub-Admin account for %s (%s) created and activated successfully!', trim(_full_name), trim(_organization_name)),
    'sub_admin', jsonb_build_object(
      'id', v_user_id,
      'full_name', trim(_full_name),
      'email', v_normalized_email,
      'organization_name', trim(_organization_name)
    )
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_sub_admin_account_direct TO authenticated;

-- 18. Ensure columns and constraints exist for soft-deletion and auditing
ALTER TABLE public.sub_admin_profiles ADD COLUMN IF NOT EXISTS is_deleted boolean DEFAULT false;
ALTER TABLE public.sub_admin_profiles ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE public.sub_admin_profiles ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES auth.users(id);

ALTER TABLE public.agent_profiles ADD COLUMN IF NOT EXISTS is_active boolean DEFAULT true;
ALTER TABLE public.agent_profiles ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE public.agent_profiles ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES auth.users(id);

DO $$
BEGIN
  ALTER TABLE public.agent_profiles DROP CONSTRAINT IF EXISTS agent_profiles_status_check;
  ALTER TABLE public.agent_profiles ADD CONSTRAINT agent_profiles_status_check 
    CHECK (status IN ('unverified', 'pending', 'approved', 'rejected', 'suspended', 'deleted'));
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

-- 19. Safe Agent Soft-Deletion RPC by Sub-Admin / Main Admin
-- PRESERVES all beneficiaries (managed_users), uploaded documents, and eligibility check history!
CREATE OR REPLACE FUNCTION public.delete_agent_by_sub_admin(_agent_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_caller_id uuid;
  v_agent record;
BEGIN
  -- 1. Verify caller is authenticated
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized');
  END IF;

  -- 2. Lookup agent
  SELECT id, sub_admin_id, full_name, email, status INTO v_agent
  FROM public.agent_profiles
  WHERE id = _agent_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Agent not found');
  END IF;

  -- 3. Enforce permissions: caller must be Main Admin OR assigned Sub-Admin
  IF NOT public.has_role(v_caller_id, 'admin') AND v_agent.sub_admin_id != v_caller_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized: You can only delete agents assigned to your organization');
  END IF;

  -- 4. Soft-delete agent in agent_profiles (STRICTLY PRESERVES managed_users, documents, and history!)
  UPDATE public.agent_profiles
  SET status = 'deleted',
      is_active = false,
      deleted_at = now(),
      deleted_by = v_caller_id,
      updated_at = now()
  WHERE id = _agent_id;

  -- 5. Ban auth user so login is permanently blocked
  BEGIN
    UPDATE auth.users
    SET banned_until = '2999-12-31 23:59:59+00'::timestamptz
    WHERE id = _agent_id;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  -- 6. Revoke agent role from user_roles
  DELETE FROM public.user_roles
  WHERE user_id = _agent_id AND role = 'agent';

  -- 7. Record deletion in approval history audit log
  INSERT INTO public.agent_approval_history (
    agent_id,
    sub_admin_id,
    action,
    previous_status,
    new_status,
    reason,
    actioned_by
  ) VALUES (
    _agent_id,
    v_agent.sub_admin_id,
    'deleted',
    v_agent.status,
    'deleted',
    'Agent account deactivated and deleted by organization administrator',
    v_caller_id
  );

  RETURN jsonb_build_object(
    'success', true,
    'message', format('Agent %s (%s) has been deleted successfully.', v_agent.full_name, v_agent.email)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.delete_agent_by_sub_admin(uuid) TO authenticated;

-- 20. Main Admin Delete Sub-Admin RPC with Agent Reassignment / Unassignment and Audit Logging
ALTER TABLE public.agent_approval_history DROP CONSTRAINT IF EXISTS agent_approval_history_action_check;
ALTER TABLE public.agent_approval_history ADD CONSTRAINT agent_approval_history_action_check
  CHECK (action IN ('approved', 'rejected', 'suspended', 'reactivated', 'reassigned', 'unassigned', 'deleted'));

CREATE OR REPLACE FUNCTION public.delete_sub_admin_by_main_admin(
  _sub_admin_id uuid,
  _reassign_to_sub_admin_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_caller_id uuid;
  v_target_sub_admin record;
  v_new_sub_admin record;
  v_assigned_agent_count integer := 0;
BEGIN
  -- 1. Verify caller is authenticated
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized: You must be logged in.');
  END IF;

  -- 2. Verify caller is Main Admin
  IF NOT public.has_role(v_caller_id, 'admin') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Forbidden: Only Main Administrator can delete Sub-Admin accounts.');
  END IF;

  -- 3. Check target Sub-Admin exists
  SELECT id, full_name, email, organization_name INTO v_target_sub_admin
  FROM public.sub_admin_profiles
  WHERE id = _sub_admin_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sub-Admin account not found.');
  END IF;

  -- 4. Count active/non-deleted agents assigned to this Sub-Admin
  SELECT count(*) INTO v_assigned_agent_count
  FROM public.agent_profiles
  WHERE sub_admin_id = _sub_admin_id AND status != 'deleted';

  -- 5. Handle assigned agents if any
  IF v_assigned_agent_count > 0 THEN
    IF _reassign_to_sub_admin_id IS NOT NULL THEN
      IF _reassign_to_sub_admin_id = _sub_admin_id THEN
        RETURN jsonb_build_object('success', false, 'error', 'Cannot reassign agents to the same Sub-Admin being deleted.');
      END IF;

      -- Verify destination Sub-Admin exists, is active, and not deleted
      SELECT id, full_name, organization_name INTO v_new_sub_admin
      FROM public.sub_admin_profiles
      WHERE id = _reassign_to_sub_admin_id
        AND is_active = true
        AND COALESCE(is_deleted, false) = false;

      IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'The destination Sub-Admin is invalid or inactive. Please choose an active Sub-Admin.');
      END IF;

      -- Reassign all agents to the destination Sub-Admin
      UPDATE public.agent_profiles
      SET sub_admin_id = _reassign_to_sub_admin_id,
          updated_at = now()
      WHERE sub_admin_id = _sub_admin_id;

      -- Log reassignment in agent_approval_history for each reassigned agent
      INSERT INTO public.agent_approval_history (
        agent_id,
        sub_admin_id,
        action,
        previous_status,
        new_status,
        reason,
        actioned_by
      )
      SELECT
        id,
        _reassign_to_sub_admin_id,
        'reassigned',
        status,
        status,
        format('Automatically reassigned to %s (%s) upon deletion of previous Sub-Admin %s (%s)', v_new_sub_admin.full_name, v_new_sub_admin.organization_name, v_target_sub_admin.full_name, v_target_sub_admin.organization_name),
        v_caller_id
      FROM public.agent_profiles
      WHERE sub_admin_id = _reassign_to_sub_admin_id AND updated_at = now();
    ELSE
      -- Option 2: Delete directly without reassignment
      -- Mark all assigned agents as Unassigned (sub_admin_id = NULL)
      UPDATE public.agent_profiles
      SET sub_admin_id = NULL,
          updated_at = now()
      WHERE sub_admin_id = _sub_admin_id;

      -- Log unassignment in agent_approval_history for each unassigned agent
      INSERT INTO public.agent_approval_history (
        agent_id,
        sub_admin_id,
        action,
        previous_status,
        new_status,
        reason,
        actioned_by
      )
      SELECT
        id,
        NULL,
        'unassigned',
        status,
        status,
        format('Automatically marked as unassigned upon direct deletion of previous Sub-Admin %s (%s) by Main Admin', v_target_sub_admin.full_name, v_target_sub_admin.organization_name),
        v_caller_id
      FROM public.agent_profiles
      WHERE sub_admin_id IS NULL AND updated_at = now();
    END IF;
  END IF;

  -- 6. Mark Sub-Admin as deleted and inactive (soft-delete preserving history)
  UPDATE public.sub_admin_profiles
  SET is_active = false,
      is_deleted = true,
      deleted_at = now(),
      deleted_by = v_caller_id,
      updated_at = now()
  WHERE id = _sub_admin_id;

  -- 7. Ban auth user so login is permanently blocked
  BEGIN
    UPDATE auth.users
    SET banned_until = '2999-12-31 23:59:59+00'::timestamptz
    WHERE id = _sub_admin_id;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  -- 8. Revoke sub_admin role
  DELETE FROM public.user_roles
  WHERE user_id = _sub_admin_id AND role = 'sub_admin';

  RETURN jsonb_build_object(
    'success', true,
    'message', format(
      'Sub-Admin %s (%s) deleted successfully.%s',
      v_target_sub_admin.full_name,
      v_target_sub_admin.organization_name,
      CASE
        WHEN v_assigned_agent_count > 0 AND _reassign_to_sub_admin_id IS NOT NULL THEN
          format(' %s agent(s) were reassigned to %s.', v_assigned_agent_count, v_new_sub_admin.organization_name)
        WHEN v_assigned_agent_count > 0 AND _reassign_to_sub_admin_id IS NULL THEN
          format(' %s agent(s) were marked as Unassigned.', v_assigned_agent_count)
        ELSE ''
      END
    )
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.delete_sub_admin_by_main_admin(uuid, uuid) TO authenticated;

-- 21. Ensure update/delete grants and RLS on sub_admin_profiles and agent_profiles
GRANT UPDATE, DELETE ON public.sub_admin_profiles TO authenticated;
GRANT UPDATE, DELETE ON public.agent_profiles TO authenticated;
GRANT INSERT, SELECT, DELETE ON public.agent_approval_history TO authenticated;

DROP POLICY IF EXISTS "admin and sub_admin agent_profiles delete" ON public.agent_profiles;
CREATE POLICY "admin and sub_admin agent_profiles delete"
ON public.agent_profiles
FOR DELETE TO authenticated
USING (
  public.has_role(auth.uid(), 'admin')
  OR sub_admin_id = auth.uid()
);

DROP POLICY IF EXISTS "admin sub_admin_profiles delete" ON public.sub_admin_profiles;
CREATE POLICY "admin sub_admin_profiles delete"
ON public.sub_admin_profiles
FOR DELETE TO authenticated
USING (
  public.has_role(auth.uid(), 'admin')
);

-- Notify PostgREST to reload schema cache immediately
NOTIFY pgrst, 'reload schema';
`;
