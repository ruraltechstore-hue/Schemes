-- Fix: Use SECURITY DEFINER helper is_valid_active_sub_admin(id) in sub_admin_profiles RLS SELECT policies
-- so anon/authenticated registration dropdown queries do not fail invoker RLS on user_roles.

DROP POLICY IF EXISTS "anyone can view active sub-admins" ON public.sub_admin_profiles;
CREATE POLICY "anyone can view active sub-admins" ON public.sub_admin_profiles
FOR SELECT TO authenticated
USING (
  public.is_valid_active_sub_admin(id)
  OR public.has_role(auth.uid(), 'admin')
  OR id = auth.uid()
);

DROP POLICY IF EXISTS "public can view active sub-admins" ON public.sub_admin_profiles;
CREATE POLICY "public can view active sub-admins" ON public.sub_admin_profiles
FOR SELECT TO anon
USING (
  public.is_valid_active_sub_admin(id)
);

NOTIFY pgrst, 'reload schema';
