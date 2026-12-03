-- Migration: Main Admin Global Agent Deletion & Data Preservation Enforcement
-- Enforces:
-- 1. Only Main Admin can hard-delete from agent_profiles via RLS (Sub-Admins only soft-delete their own assigned agents via RPC).
-- 2. Dedicated Main Admin-only RPCs: delete_agent_by_main_admin & permanent_delete_agent_by_main_admin.
-- 3. Strict preservation of beneficiaries (managed_users), documents, eligibility_check_history, user_scheme_matches, and agent_approval_history.

-- 1. Restrict direct DELETE RLS policy on agent_profiles strictly to Main Admin
DROP POLICY IF EXISTS "admin and sub_admin agent_profiles delete" ON public.agent_profiles;
CREATE POLICY "admin agent_profiles delete"
ON public.agent_profiles
FOR DELETE TO authenticated
USING (public.has_role(auth.uid(), 'admin'));

-- 2. Main Admin-only Global Soft-Delete RPC (works across Pending, Approved, Unassigned, Rejected, Suspended)
CREATE OR REPLACE FUNCTION public.delete_agent_by_main_admin(_agent_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_caller_id uuid := auth.uid();
  v_agent record;
BEGIN
  -- 1. Verify caller is authenticated Main Admin
  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized: You must be logged in.');
  END IF;

  IF NOT public.has_role(v_caller_id, 'admin') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Forbidden: Only Main Administrator can perform global agent deletion.');
  END IF;

  -- 2. Lookup target agent
  SELECT id, sub_admin_id, full_name, email, status INTO v_agent
  FROM public.agent_profiles
  WHERE id = _agent_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Agent record not found.');
  END IF;

  IF v_agent.status = 'deleted' THEN
    RETURN jsonb_build_object(
      'success', true,
      'already_deleted', true,
      'message', format('Agent %s (%s) is already marked as deleted.', v_agent.full_name, v_agent.email)
    );
  END IF;

  -- 3. Soft-delete agent in agent_profiles (preserves all beneficiaries, documents, eligibility & approval history)
  UPDATE public.agent_profiles
  SET status = 'deleted',
      is_active = false,
      deleted_at = now(),
      deleted_by = v_caller_id,
      updated_at = now()
  WHERE id = _agent_id;

  -- 4. Permanently ban auth user so login is blocked
  BEGIN
    UPDATE auth.users
    SET banned_until = '2999-12-31 23:59:59+00'::timestamptz
    WHERE id = _agent_id;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  -- 5. Revoke agent role from user_roles
  DELETE FROM public.user_roles
  WHERE user_id = _agent_id AND role::text = 'agent';

  -- 6. Record deletion in audit log (agent_approval_history)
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
    'Agent account deleted by Main Administrator',
    v_caller_id
  );

  RETURN jsonb_build_object(
    'success', true,
    'message', format('Agent %s (%s) has been moved to Deleted. All beneficiary, document, and eligibility history remain preserved.', v_agent.full_name, v_agent.email)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.delete_agent_by_main_admin(uuid) TO authenticated;

-- 3. Main Admin-only Permanent Delete RPC (only for agents already in 'deleted' status with zero linked historical beneficiary/document/eligibility data)
CREATE OR REPLACE FUNCTION public.permanent_delete_agent_by_main_admin(_agent_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_caller_id uuid := auth.uid();
  v_agent record;
  v_beneficiary_count integer := 0;
  v_document_count integer := 0;
  v_history_count integer := 0;
  v_matches_count integer := 0;
BEGIN
  -- 1. Verify caller is authenticated Main Admin
  IF v_caller_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized: You must be logged in.');
  END IF;

  IF NOT public.has_role(v_caller_id, 'admin') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Forbidden: Only Main Administrator can permanently delete agents.');
  END IF;

  -- 2. Lookup agent and ensure they are already in 'deleted' status
  SELECT id, full_name, email, status INTO v_agent
  FROM public.agent_profiles
  WHERE id = _agent_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Agent record not found.');
  END IF;

  IF v_agent.status <> 'deleted' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Agent must be marked as Deleted before permanent deletion.');
  END IF;

  -- 3. Verify no beneficiary, document, or eligibility records would be cascade-deleted
  SELECT count(*) INTO v_beneficiary_count FROM public.managed_users WHERE agent_id = _agent_id;
  SELECT count(*) INTO v_document_count FROM public.documents WHERE agent_id = _agent_id OR user_id = _agent_id;
  SELECT count(*) INTO v_history_count FROM public.eligibility_check_history WHERE agent_id = _agent_id;
  SELECT count(*) INTO v_matches_count FROM public.user_scheme_matches WHERE agent_id = _agent_id;

  IF (v_beneficiary_count + v_document_count + v_history_count + v_matches_count) > 0 THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', format(
        'Permanent deletion blocked to preserve historical data: this agent has %s beneficiary record(s), %s document(s), and %s eligibility record(s).',
        v_beneficiary_count,
        v_document_count,
        v_history_count + v_matches_count
      )
    );
  END IF;

  -- 4. Safe permanent removal (no beneficiary/document/eligibility data linked)
  DELETE FROM public.agent_profiles WHERE id = _agent_id;
  DELETE FROM public.profiles WHERE id = _agent_id;
  DELETE FROM public.user_roles WHERE user_id = _agent_id;

  BEGIN
    DELETE FROM auth.users WHERE id = _agent_id;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object(
    'success', true,
    'message', format('Agent %s (%s) permanently deleted.', v_agent.full_name, v_agent.email)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.permanent_delete_agent_by_main_admin(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
