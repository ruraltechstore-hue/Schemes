// @ts-nocheck
// Supabase Edge Function for managing Sub-Admin accounts securely by Main Admin
// Deploy with: supabase functions deploy manage-subadmin

// @ts-ignore: Deno URL import
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
// @ts-ignore: Deno URL import
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

declare const Deno: {
  env: {
    get(key: string): string | undefined;
  };
};

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!supabaseUrl || !supabaseServiceKey) {
      return new Response(
        JSON.stringify({ error: "Server configuration error: missing Supabase environment variables" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: "Missing Authorization header" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const token = authHeader.replace(/^Bearer\s+/i, "");
    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // Verify caller identity from JWT
    const { data: { user: caller }, error: callerError } = await supabaseAdmin.auth.getUser(token);
    if (callerError || !caller) {
      return new Response(
        JSON.stringify({ error: "Invalid or expired session. Please log in again." }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const body = await req.json();
    const { action } = body;

    // Check caller roles
    const { data: adminRole } = await supabaseAdmin
      .from("user_roles")
      .select("role")
      .eq("user_id", caller.id)
      .eq("role", "admin")
      .maybeSingle();

    const isMainAdmin = !!adminRole || caller.user_metadata?.role === "admin" || caller.app_metadata?.role === "admin";

    // Check if caller is active Sub-Admin
    const { data: subAdminProfile } = await supabaseAdmin
      .from("sub_admin_profiles")
      .select("id, is_active, organization_name")
      .eq("id", caller.id)
      .eq("is_active", true)
      .maybeSingle();

    const isSubAdmin = !!subAdminProfile;

    if (action === "delete_agent") {
      const { agentId } = body;
      if (!agentId) {
        return new Response(
          JSON.stringify({ error: "Missing agentId" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (!isMainAdmin && !isSubAdmin) {
        return new Response(
          JSON.stringify({ error: "Forbidden: Unauthorized access" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // Check agent profile & assignment
      const { data: agent, error: agentFetchError } = await supabaseAdmin
        .from("agent_profiles")
        .select("id, sub_admin_id, full_name, email, status")
        .eq("id", agentId)
        .maybeSingle();

      if (agentFetchError || !agent) {
        return new Response(
          JSON.stringify({ error: "Agent not found" }),
          { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (!isMainAdmin && agent.sub_admin_id !== caller.id) {
        return new Response(
          JSON.stringify({ error: "Unauthorized: You can only delete agents assigned to your organization" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // Soft-delete agent record (STRICTLY PRESERVES beneficiaries, documents & check history!)
      await supabaseAdmin
        .from("agent_profiles")
        .update({
          status: "deleted",
          is_active: false,
          deleted_at: new Date().toISOString(),
          deleted_by: caller.id,
          updated_at: new Date().toISOString(),
        })
        .eq("id", agentId);

      // Ban auth user so login is permanently blocked
      try {
        await supabaseAdmin.auth.admin.updateUserById(agentId, {
          ban_duration: "876000h",
        });
      } catch {
        // ignore if already banned
      }

      // Revoke agent role
      await supabaseAdmin.from("user_roles").delete().eq("user_id", agentId).eq("role", "agent");

      // Record audit history
      await supabaseAdmin.from("agent_approval_history").insert({
        agent_id: agentId,
        sub_admin_id: agent.sub_admin_id,
        action: "deleted",
        previous_status: agent.status || "approved",
        new_status: "deleted",
        reason: "Agent deleted by organization administrator",
        actioned_by: caller.id,
      });

      return new Response(
        JSON.stringify({
          success: true,
          message: `Agent ${agent.full_name} (${agent.email}) deleted successfully.`,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // All other operations require Main Admin
    if (!isMainAdmin) {
      return new Response(
        JSON.stringify({ error: "Forbidden: Only Main Administrator can perform Sub-Admin operations" }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (action === "main_admin_delete_agent") {
      const { agentId } = body;
      if (!agentId) {
        return new Response(
          JSON.stringify({ error: "Missing agentId" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { data: agent, error: agentFetchError } = await supabaseAdmin
        .from("agent_profiles")
        .select("id, sub_admin_id, full_name, email, status")
        .eq("id", agentId)
        .maybeSingle();

      if (agentFetchError || !agent) {
        return new Response(
          JSON.stringify({ error: "Agent not found" }),
          { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // Soft-delete agent (strictly preserves beneficiaries, documents & eligibility history)
      await supabaseAdmin
        .from("agent_profiles")
        .update({
          status: "deleted",
          is_active: false,
          deleted_at: new Date().toISOString(),
          deleted_by: caller.id,
          updated_at: new Date().toISOString(),
        })
        .eq("id", agentId);

      try {
        await supabaseAdmin.auth.admin.updateUserById(agentId, {
          ban_duration: "876000h",
        });
      } catch {
        // ignore if already banned
      }

      await supabaseAdmin.from("user_roles").delete().eq("user_id", agentId).eq("role", "agent");

      await supabaseAdmin.from("agent_approval_history").insert({
        agent_id: agentId,
        sub_admin_id: agent.sub_admin_id,
        action: "deleted",
        previous_status: agent.status || "pending",
        new_status: "deleted",
        reason: "Agent account deleted by Main Administrator",
        actioned_by: caller.id,
      });

      return new Response(
        JSON.stringify({
          success: true,
          message: `Agent ${agent.full_name} (${agent.email}) has been moved to Deleted. All related data remains preserved.`,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (action === "permanent_delete_agent") {
      const { agentId } = body;
      if (!agentId) {
        return new Response(
          JSON.stringify({ error: "Missing agentId" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { data: agent, error: agentFetchError } = await supabaseAdmin
        .from("agent_profiles")
        .select("id, full_name, email, status")
        .eq("id", agentId)
        .maybeSingle();

      if (agentFetchError || !agent) {
        return new Response(
          JSON.stringify({ error: "Agent not found" }),
          { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (agent.status !== "deleted") {
        return new Response(
          JSON.stringify({ error: "Agent must be in Deleted status before permanent deletion." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const [{ count: benCount }, { count: docCount }, { count: histCount }, { count: matchCount }] = await Promise.all([
        supabaseAdmin.from("managed_users").select("*", { count: "exact", head: true }).eq("agent_id", agentId),
        supabaseAdmin.from("documents").select("*", { count: "exact", head: true }).or(`agent_id.eq.${agentId},user_id.eq.${agentId}`),
        supabaseAdmin.from("eligibility_check_history").select("*", { count: "exact", head: true }).eq("agent_id", agentId),
        supabaseAdmin.from("user_scheme_matches").select("*", { count: "exact", head: true }).eq("agent_id", agentId),
      ]);

      if ((benCount || 0) + (docCount || 0) + (histCount || 0) + (matchCount || 0) > 0) {
        return new Response(
          JSON.stringify({
            error: `Permanent deletion blocked to preserve historical data: this agent has ${benCount || 0} beneficiary record(s), ${docCount || 0} document(s), and ${(histCount || 0) + (matchCount || 0)} eligibility record(s).`,
          }),
          { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      await supabaseAdmin.from("agent_profiles").delete().eq("id", agentId);
      await supabaseAdmin.from("profiles").delete().eq("id", agentId);
      await supabaseAdmin.from("user_roles").delete().eq("user_id", agentId);
      try {
        await supabaseAdmin.auth.admin.deleteUser(agentId);
      } catch {
        // ignore
      }

      return new Response(
        JSON.stringify({
          success: true,
          message: `Agent ${agent.full_name} (${agent.email}) permanently deleted.`,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (action === "delete_subadmin") {
      const { subAdminId, reassignToSubAdminId } = body;
      if (!subAdminId) {
        return new Response(
          JSON.stringify({ error: "Missing subAdminId" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // Check target Sub-Admin
      const { data: targetSubAdmin, error: fetchErr } = await supabaseAdmin
        .from("sub_admin_profiles")
        .select("id, full_name, organization_name")
        .eq("id", subAdminId)
        .maybeSingle();

      if (fetchErr || !targetSubAdmin) {
        return new Response(
          JSON.stringify({ error: "Sub-Admin not found" }),
          { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // Check assigned agents
      const { data: assignedAgents } = await supabaseAdmin
        .from("agent_profiles")
        .select("id, status")
        .eq("sub_admin_id", subAdminId)
        .neq("status", "deleted");

      const assignedCount = assignedAgents?.length || 0;

      if (assignedCount > 0) {
        if (reassignToSubAdminId) {
          if (reassignToSubAdminId === subAdminId) {
            return new Response(
              JSON.stringify({ error: "Cannot reassign agents to the same Sub-Admin being deleted." }),
              { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
          }

          // Verify destination Sub-Admin
          const { data: destSubAdmin } = await supabaseAdmin
            .from("sub_admin_profiles")
            .select("id, full_name, organization_name, is_active")
            .eq("id", reassignToSubAdminId)
            .eq("is_active", true)
            .maybeSingle();

          if (!destSubAdmin) {
            return new Response(
              JSON.stringify({ error: "The destination Sub-Admin is invalid or inactive." }),
              { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
          }

          // Reassign agents
          await supabaseAdmin
            .from("agent_profiles")
            .update({ sub_admin_id: reassignToSubAdminId, updated_at: new Date().toISOString() })
            .eq("sub_admin_id", subAdminId);

          // Audit log reassignment
          for (const ag of (assignedAgents || [])) {
            await supabaseAdmin.from("agent_approval_history").insert({
              agent_id: ag.id,
              sub_admin_id: reassignToSubAdminId,
              action: "reassigned",
              previous_status: ag.status || "approved",
              new_status: ag.status || "approved",
              reason: `Automatically reassigned to ${destSubAdmin.organization_name} upon deletion of previous Sub-Admin (${targetSubAdmin.organization_name})`,
              actioned_by: caller.id,
            });
          }
        } else {
          // Direct deletion: unassign agents (sub_admin_id = null)
          await supabaseAdmin
            .from("agent_profiles")
            .update({ sub_admin_id: null, updated_at: new Date().toISOString() })
            .eq("sub_admin_id", subAdminId);

          // Audit log unassignment
          for (const ag of (assignedAgents || [])) {
            await supabaseAdmin.from("agent_approval_history").insert({
              agent_id: ag.id,
              sub_admin_id: null,
              action: "unassigned",
              previous_status: ag.status || "approved",
              new_status: ag.status || "approved",
              reason: `Automatically marked as unassigned upon direct deletion of previous Sub-Admin (${targetSubAdmin.organization_name}) by Main Admin`,
              actioned_by: caller.id,
            });
          }
        }
      }

      // Soft-delete Sub-Admin profile
      await supabaseAdmin
        .from("sub_admin_profiles")
        .update({
          is_active: false,
          is_deleted: true,
          deleted_at: new Date().toISOString(),
          deleted_by: caller.id,
          updated_at: new Date().toISOString(),
        })
        .eq("id", subAdminId);

      // Ban auth user so login is permanently blocked
      try {
        await supabaseAdmin.auth.admin.updateUserById(subAdminId, {
          ban_duration: "876000h",
        });
      } catch {}

      // Revoke sub_admin role
      await supabaseAdmin.from("user_roles").delete().eq("user_id", subAdminId).eq("role", "sub_admin");

      return new Response(
        JSON.stringify({
          success: true,
          message: `Sub-Admin ${targetSubAdmin.full_name} (${targetSubAdmin.organization_name}) deleted successfully.${
            assignedCount > 0 ? ` ${assignedCount} agent(s) were reassigned.` : ""
          }`,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (action === "create") {
      const { fullName, email, password, mobile, organizationName, designation, avatarUrl } = body;

      if (!fullName || !email || !password || !mobile || !organizationName || !designation) {
        return new Response(
          JSON.stringify({ error: "Missing required fields for Sub-Admin creation" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (password.length < 6) {
        return new Response(
          JSON.stringify({ error: "Password must be at least 6 characters" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const normalizedEmail = email.trim().toLowerCase();

      // Check if email already exists in sub_admin_profiles
      const { data: existingProfile, error: checkError } = await supabaseAdmin
        .from("sub_admin_profiles")
        .select("id")
        .eq("email", normalizedEmail)
        .maybeSingle();

      if (checkError) {
        const checkMsg = checkError.message || "";
        if (checkMsg.includes("sub_admin_profiles") || checkMsg.includes("schema cache") || (checkError as any).code === "PGRST205") {
          return new Response(
            JSON.stringify({ error: "Database table 'sub_admin_profiles' does not exist in your Supabase project yet. Please run the SQL migration in the Supabase SQL Editor." }),
            { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
      }

      if (existingProfile) {
        return new Response(
          JSON.stringify({ error: "A Sub-Admin with this email already exists." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // Create user via Supabase Admin API
      const { data: createdUserData, error: createError } = await supabaseAdmin.auth.admin.createUser({
        email: normalizedEmail,
        password: password,
        email_confirm: true,
        user_metadata: {
          full_name: fullName.trim(),
          organization_name: organizationName.trim(),
          role: "sub_admin",
        },
      });

      let newUserId: string;

      if (createError) {
        if (
          createError.message?.toLowerCase().includes("already") ||
          createError.message?.toLowerCase().includes("registered")
        ) {
          // User already exists in auth.users — find their ID and update them
          const { data: usersData } = await supabaseAdmin.auth.admin.listUsers();
          const matched = (usersData?.users || []).find(
            (u: any) => u.email?.toLowerCase() === normalizedEmail
          );
          if (matched) {
            newUserId = matched.id;
            await supabaseAdmin.auth.admin.updateUserById(newUserId, {
              password: password,
              email_confirm: true,
              user_metadata: {
                full_name: fullName.trim(),
                organization_name: organizationName.trim(),
                role: "sub_admin",
              },
            });
          } else {
            return new Response(
              JSON.stringify({ error: createError.message }),
              { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
          }
        } else {
          return new Response(
            JSON.stringify({ error: createError.message || "Failed to create user account" }),
            { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
      } else {
        newUserId = createdUserData.user.id;
      }

      // Assign 'sub_admin' role in user_roles
      const { error: insertRoleError } = await supabaseAdmin
        .from("user_roles")
        .upsert({ user_id: newUserId, role: "sub_admin" }, { onConflict: "user_id,role" });

      if (insertRoleError) {
        console.error("Error setting sub_admin role:", insertRoleError);
      }

      // Insert sub_admin_profiles
      const { error: profileError } = await supabaseAdmin
        .from("sub_admin_profiles")
        .upsert({
          id: newUserId,
          full_name: fullName.trim(),
          email: normalizedEmail,
          mobile: mobile.trim(),
          organization_name: organizationName.trim(),
          designation: designation.trim(),
          avatar_url: avatarUrl?.trim() || null,
          is_active: true,
          created_by: caller.id,
          updated_at: new Date().toISOString(),
        });

      if (profileError) {
        let msg = profileError.message || "Failed to create Sub-Admin profile";
        if (
          msg.includes("sub_admin_profiles") ||
          msg.includes("schema cache") ||
          (profileError as any).code === "PGRST205"
        ) {
          msg = "Database table 'sub_admin_profiles' does not exist in your Supabase project yet. Please run the SQL migration in the Supabase SQL Editor.";
        }
        return new Response(
          JSON.stringify({ error: msg }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      return new Response(
        JSON.stringify({
          success: true,
          message: `Sub-Admin account for ${fullName.trim()} (${organizationName.trim()}) created successfully!`,
          subAdmin: {
            id: newUserId,
            full_name: fullName.trim(),
            email: normalizedEmail,
            organization_name: organizationName.trim(),
          },
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (action === "reset_password") {
      const { subAdminId, newPassword } = body;
      if (!subAdminId || !newPassword) {
        return new Response(
          JSON.stringify({ error: "Missing subAdminId or newPassword" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (newPassword.length < 6) {
        return new Response(
          JSON.stringify({ error: "Password must be at least 6 characters" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { error: updateAuthError } = await supabaseAdmin.auth.admin.updateUserById(subAdminId, {
        password: newPassword,
      });

      if (updateAuthError) {
        return new Response(
          JSON.stringify({ error: updateAuthError.message || "Failed to reset password" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      return new Response(
        JSON.stringify({ success: true, message: "Sub-Admin password reset successfully!" }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (action === "toggle_active") {
      const { subAdminId, isActive } = body;
      if (!subAdminId || typeof isActive !== "boolean") {
        return new Response(
          JSON.stringify({ error: "Missing subAdminId or isActive flag" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { error: updateProfileError } = await supabaseAdmin
        .from("sub_admin_profiles")
        .update({ is_active: isActive, updated_at: new Date().toISOString() })
        .eq("id", subAdminId);

      if (updateProfileError) {
        return new Response(
          JSON.stringify({ error: updateProfileError.message || "Failed to update Sub-Admin status" }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      return new Response(
        JSON.stringify({
          success: true,
          message: `Sub-Admin account ${isActive ? "activated" : "deactivated"} successfully.`,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (action === "edit") {
      const { subAdminId, fullName, mobile, organizationName, designation, avatarUrl } = body;
      if (!subAdminId) {
        return new Response(
          JSON.stringify({ error: "Missing subAdminId" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { error: updateError } = await supabaseAdmin
        .from("sub_admin_profiles")
        .update({
          full_name: fullName?.trim(),
          mobile: mobile?.trim(),
          organization_name: organizationName?.trim(),
          designation: designation?.trim(),
          avatar_url: avatarUrl?.trim() || null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", subAdminId);

      if (updateError) {
        return new Response(
          JSON.stringify({ error: updateError.message || "Failed to update Sub-Admin profile" }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      return new Response(
        JSON.stringify({ success: true, message: "Sub-Admin details updated successfully!" }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({ error: `Unknown action: ${action}` }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err: any) {
    return new Response(
      JSON.stringify({ error: err.message || "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
