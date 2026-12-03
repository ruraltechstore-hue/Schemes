-- Migration: Agent Registration Sub-Admin Selection Validation & Approval Routing Security
-- Enforces:
-- 1. Only active, non-deleted accounts with 'sub_admin' role are exposed & valid for selection.
-- 2. handle_new_user() validates & saves sub_admin_id at registration time.
-- 3. enforce_agent_status_security() validates sub_admin_id on INSERT/UPDATE and forbids agents from changing assigned Sub-Admin after submission (only Main Admin can reassign).
-- 4. complete_agent_email_verification() validates assigned Sub-Admin, transitions status to 'pending', and notifies ONLY the selected Sub-Admin securely via SECURITY DEFINER.

-- 1. Backfill 'sub_admin' role in user_roles for all existing sub_admin_profiles rows
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT id FROM public.sub_admin_profiles WHERE is_active = true AND COALESCE(is_deleted, false) = false LOOP
    BEGIN
      INSERT INTO public.user_roles (user_id, role)
      VALUES (r.id, 'sub_admin'::public.app_role)
      ON CONFLICT (user_id, role) DO NOTHING;
    EXCEPTION WHEN OTHERS THEN
      BEGIN
        INSERT INTO public.user_roles (user_id, role)
        VALUES (r.id, 'sub_admin')
        ON CONFLICT DO NOTHING;
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END;
    END;
  END LOOP;
END $$;

-- 2. Strict helper to validate that a Sub-Admin ID exists, has the 'sub_admin' role, is not Main Admin, is active, and not deleted
CREATE OR REPLACE FUNCTION public.is_valid_active_sub_admin(_sub_admin_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN _sub_admin_id IS NULL THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.sub_admin_profiles sap
      WHERE sap.id = _sub_admin_id
        AND sap.is_active = true
        AND COALESCE(sap.is_deleted, false) = false
        AND EXISTS (
          SELECT 1 FROM public.user_roles ur
          WHERE ur.user_id = sap.id AND ur.role::text = 'sub_admin'
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.user_roles ur_admin
          WHERE ur_admin.user_id = sap.id AND ur_admin.role::text = 'admin'
        )
    )
  END;
$$;

GRANT EXECUTE ON FUNCTION public.is_valid_active_sub_admin(uuid) TO anon, authenticated, service_role;

-- 3. Update is_sub_admin() to verify active, non-deleted status and sub_admin role
CREATE OR REPLACE FUNCTION public.is_sub_admin(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_valid_active_sub_admin(_user_id);
$$;

-- 4. Tighten RLS SELECT policies on sub_admin_profiles so anon/authenticated dropdowns ONLY see active, non-deleted Sub-Admins
DROP POLICY IF EXISTS "anyone can view active sub-admins" ON public.sub_admin_profiles;
CREATE POLICY "anyone can view active sub-admins" ON public.sub_admin_profiles
FOR SELECT TO authenticated
USING (
  (
    is_active = true
    AND COALESCE(is_deleted, false) = false
    AND EXISTS (
      SELECT 1 FROM public.user_roles ur
      WHERE ur.user_id = sub_admin_profiles.id AND ur.role::text = 'sub_admin'
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.user_roles ur_admin
      WHERE ur_admin.user_id = sub_admin_profiles.id AND ur_admin.role::text = 'admin'
    )
  )
  OR public.has_role(auth.uid(), 'admin')
  OR id = auth.uid()
);

DROP POLICY IF EXISTS "public can view active sub-admins" ON public.sub_admin_profiles;
CREATE POLICY "public can view active sub-admins" ON public.sub_admin_profiles
FOR SELECT TO anon
USING (
  is_active = true
  AND COALESCE(is_deleted, false) = false
  AND EXISTS (
    SELECT 1 FROM public.user_roles ur
    WHERE ur.user_id = sub_admin_profiles.id AND ur.role::text = 'sub_admin'
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.user_roles ur_admin
    WHERE ur_admin.user_id = sub_admin_profiles.id AND ur_admin.role::text = 'admin'
  )
);

-- 5. Update handle_new_user() trigger so agent signup validates & persists sub_admin_id immediately
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  is_agent boolean := (new.raw_user_meta_data->>'role' = 'agent' OR (new.raw_user_meta_data->>'is_agent')::boolean IS TRUE);
  v_sub_admin_text text := NULLIF(trim(COALESCE(new.raw_user_meta_data->>'sub_admin_id', '')), '');
  v_sub_admin_id uuid := NULL;
BEGIN
  -- Insert or update profile for basic user record
  INSERT INTO public.profiles(id, full_name, email, mobile, state, district)
  VALUES (
    new.id,
    COALESCE(new.raw_user_meta_data->>'full_name', ''),
    new.email,
    COALESCE(new.raw_user_meta_data->>'mobile', ''),
    COALESCE(new.raw_user_meta_data->>'state', ''),
    COALESCE(new.raw_user_meta_data->>'district', '')
  )
  ON CONFLICT (id) DO UPDATE SET
    full_name = EXCLUDED.full_name,
    mobile = EXCLUDED.mobile,
    state = EXCLUDED.state,
    district = EXCLUDED.district;

  IF is_agent THEN
    -- Validate sub_admin_id when provided during signup
    IF v_sub_admin_text IS NOT NULL THEN
      BEGIN
        v_sub_admin_id := v_sub_admin_text::uuid;
      EXCEPTION WHEN invalid_text_representation THEN
        RAISE EXCEPTION 'Invalid Sub-Admin identifier provided during registration.';
      END;

      IF NOT public.is_valid_active_sub_admin(v_sub_admin_id) THEN
        RAISE EXCEPTION 'Selected Sub-Admin does not exist, lacks the sub_admin role, or is currently inactive.';
      END IF;
    END IF;

    -- Always assign 'user' role
    INSERT INTO public.user_roles(user_id, role) VALUES (new.id, 'user') ON CONFLICT DO NOTHING;

    -- Insert agent profile as UNVERIFIED with validated sub_admin_id
    INSERT INTO public.agent_profiles (
      id, full_name, email, mobile, agency_name, address, state, district, status, email_verified, sub_admin_id
    ) VALUES (
      new.id,
      COALESCE(new.raw_user_meta_data->>'full_name', 'Agent'),
      new.email,
      COALESCE(new.raw_user_meta_data->>'mobile', ''),
      COALESCE(new.raw_user_meta_data->>'agency_name', new.raw_user_meta_data->>'organization_name', 'Independent Agency'),
      COALESCE(new.raw_user_meta_data->>'address', ''),
      COALESCE(new.raw_user_meta_data->>'state', ''),
      COALESCE(new.raw_user_meta_data->>'district', ''),
      'unverified',
      false,
      v_sub_admin_id
    ) ON CONFLICT (id) DO UPDATE SET
      full_name = EXCLUDED.full_name,
      mobile = EXCLUDED.mobile,
      agency_name = EXCLUDED.agency_name,
      address = EXCLUDED.address,
      state = EXCLUDED.state,
      district = EXCLUDED.district,
      sub_admin_id = COALESCE(public.agent_profiles.sub_admin_id, EXCLUDED.sub_admin_id)
      WHERE public.agent_profiles.status = 'unverified';
  ELSE
    -- Standard user
    INSERT INTO public.user_roles(user_id, role) VALUES (new.id, 'user') ON CONFLICT DO NOTHING;
    IF NOT EXISTS (SELECT 1 FROM public.user_roles WHERE role::text = 'admin') THEN
      INSERT INTO public.user_roles(user_id, role) VALUES (new.id, 'admin') ON CONFLICT DO NOTHING;
    END IF;
  END IF;

  RETURN new;
END;
$$;

-- 6. Enforce Sub-Admin validation and immutability on agent_profiles INSERT and UPDATE
CREATE OR REPLACE FUNCTION public.enforce_agent_status_security()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id uuid := auth.uid();
  v_is_admin boolean := (v_caller_id IS NOT NULL AND public.has_role(v_caller_id, 'admin'));
  v_is_sub_admin boolean := (v_caller_id IS NOT NULL AND public.is_sub_admin(v_caller_id));
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- If sub_admin_id is supplied on insert, validate that it is an active Sub-Admin with sub_admin role
    IF NEW.sub_admin_id IS NOT NULL AND NOT public.is_valid_active_sub_admin(NEW.sub_admin_id) THEN
      RAISE EXCEPTION 'Selected Sub-Admin does not exist, lacks the sub_admin role, or is currently inactive.';
    END IF;
    NEW.updated_at = COALESCE(NEW.updated_at, now());
    RETURN NEW;
  END IF;

  -- TG_OP = 'UPDATE'
  -- Ensure agents cannot modify their assigned Sub-Admin after registration submission; only Main Admin can reassign
  IF OLD.sub_admin_id IS DISTINCT FROM NEW.sub_admin_id THEN
    IF v_is_admin OR v_caller_id IS NULL THEN
      -- Main Admin (or SECURITY DEFINER / service_role RPC) may assign/reassign/unassign
      IF NEW.sub_admin_id IS NOT NULL AND NOT public.is_valid_active_sub_admin(NEW.sub_admin_id) THEN
        RAISE EXCEPTION 'Target Sub-Admin does not exist, lacks the sub_admin role, or is currently inactive.';
      END IF;
    ELSIF OLD.status = 'unverified' AND OLD.sub_admin_id IS NULL AND v_caller_id = NEW.id THEN
      -- Initial assignment before OTP submission completes
      IF NEW.sub_admin_id IS NOT NULL AND NOT public.is_valid_active_sub_admin(NEW.sub_admin_id) THEN
        RAISE EXCEPTION 'Selected Sub-Admin does not exist, lacks the sub_admin role, or is currently inactive.';
      END IF;
    ELSE
      RAISE EXCEPTION 'Only Main Admin can modify or reassign an agent''s assigned Sub-Admin.';
    END IF;
  END IF;

  IF OLD.status IS DISTINCT FROM NEW.status THEN
    -- Allow transition from 'unverified' to 'pending' upon OTP verification, provided an active Sub-Admin is assigned
    IF OLD.status = 'unverified' AND NEW.status = 'pending' AND (v_caller_id = NEW.id OR v_is_admin OR v_caller_id IS NULL) THEN
      IF NOT v_is_admin AND (NEW.sub_admin_id IS NULL OR NOT public.is_valid_active_sub_admin(NEW.sub_admin_id)) THEN
        RAISE EXCEPTION 'Cannot submit approval request: an active Sub-Admin must be assigned.';
      END IF;
      NEW.email_verified = true;
      NEW.otp_verified_at = COALESCE(NEW.otp_verified_at, now());
    ELSIF v_is_admin OR v_caller_id IS NULL THEN
      NULL;
    ELSIF v_is_sub_admin AND OLD.sub_admin_id = v_caller_id THEN
      -- Assigned Sub-Admin can approve/reject/suspend/reactivate/delete their assigned agent
      NEW.reviewed_by = v_caller_id;
      NEW.reviewed_at = now();
    ELSE
      RAISE EXCEPTION 'Only authorized administrators or assigned sub-admins can modify agent approval status.';
    END IF;
  END IF;

  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_agent_status ON public.agent_profiles;
DROP TRIGGER IF EXISTS trigger_enforce_agent_status_security ON public.agent_profiles;
CREATE TRIGGER trigger_enforce_agent_status_security
BEFORE INSERT OR UPDATE ON public.agent_profiles
FOR EACH ROW EXECUTE FUNCTION public.enforce_agent_status_security();

-- 7. Update complete_agent_email_verification() to validate assigned Sub-Admin,
--    create pending approval request, and notify ONLY the selected Sub-Admin
DROP FUNCTION IF EXISTS public.complete_agent_email_verification(uuid);
DROP FUNCTION IF EXISTS public.complete_agent_email_verification(uuid, uuid);

CREATE OR REPLACE FUNCTION public.complete_agent_email_verification(
  _user_id uuid,
  _sub_admin_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id uuid := auth.uid();
  v_agent public.agent_profiles;
  v_target_sub_admin_id uuid;
  v_sub_admin_org text;
  v_notif_exists boolean := false;
BEGIN
  -- Verify caller is the agent themselves or Main Admin (or service role)
  IF v_caller_id IS NOT NULL AND v_caller_id <> _user_id AND NOT public.has_role(v_caller_id, 'admin') THEN
    RAISE EXCEPTION 'Unauthorized to complete verification for another user.';
  END IF;

  SELECT * INTO v_agent FROM public.agent_profiles WHERE id = _user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Agent profile not found for user ID: %', _user_id;
  END IF;

  -- Prevent agent from modifying already-assigned Sub-Admin after submission
  IF v_agent.sub_admin_id IS NOT NULL AND _sub_admin_id IS NOT NULL AND v_agent.sub_admin_id <> _sub_admin_id THEN
    IF v_caller_id IS NOT NULL AND NOT public.has_role(v_caller_id, 'admin') THEN
      RAISE EXCEPTION 'Agents cannot modify their assigned Sub-Admin after registration submission.';
    END IF;
  END IF;

  v_target_sub_admin_id := COALESCE(v_agent.sub_admin_id, _sub_admin_id);

  -- Validate selected Sub-Admin exists, has 'sub_admin' role, and is active
  IF v_target_sub_admin_id IS NULL OR NOT public.is_valid_active_sub_admin(v_target_sub_admin_id) THEN
    RAISE EXCEPTION 'The selected Sub-Admin is missing, invalid, or no longer active.';
  END IF;

  SELECT organization_name INTO v_sub_admin_org
  FROM public.sub_admin_profiles
  WHERE id = v_target_sub_admin_id;

  -- Transition agent profile from unverified -> pending with email_verified = true
  UPDATE public.agent_profiles
  SET
    sub_admin_id = v_target_sub_admin_id,
    status = CASE WHEN status = 'unverified' THEN 'pending' ELSE status END,
    email_verified = true,
    otp_verified_at = COALESCE(otp_verified_at, now()),
    updated_at = now()
  WHERE id = _user_id
  RETURNING * INTO v_agent;

  -- Create in-app notification ONLY for the selected Sub-Admin (deduplicated per agent)
  SELECT EXISTS (
    SELECT 1 FROM public.notifications
    WHERE user_id = v_target_sub_admin_id
      AND type = 'agent_approval'
      AND (data->>'agent_id') = _user_id::text
  ) INTO v_notif_exists;

  IF NOT v_notif_exists THEN
    INSERT INTO public.notifications (
      user_id,
      title,
      message,
      type,
      data
    ) VALUES (
      v_target_sub_admin_id,
      'New Agent Approval Request',
      format('%s (%s) has registered under %s and requested approval.', COALESCE(v_agent.full_name, 'Agent'), COALESCE(v_agent.agency_name, 'Agent Partner'), COALESCE(v_sub_admin_org, 'your organization')),
      'agent_approval',
      jsonb_build_object(
        'agent_id', v_agent.id,
        'agent_name', v_agent.full_name,
        'email', v_agent.email,
        'mobile', v_agent.mobile,
        'sub_admin_id', v_target_sub_admin_id,
        'organization_name', v_sub_admin_org
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'notified', true,
    'sub_admin_id', v_target_sub_admin_id,
    'status', v_agent.status
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.complete_agent_email_verification(uuid, uuid) TO authenticated, service_role, anon;

NOTIFY pgrst, 'reload schema';
