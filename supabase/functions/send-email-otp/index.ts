// @ts-nocheck
// Unified Supabase Edge Function for Agent Registration, single-email Resend OTP delivery,
// OTP verification, and server-side email confirmation in Supabase Auth.
// Deploy with: supabase functions deploy send-email-otp --no-verify-jwt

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

const OTP_CONFIG = {
  EXPIRY_MS: 5 * 60 * 1000, // 5 minutes
  COOLDOWN_MS: 60 * 1000, // 60 seconds
  MAX_ATTEMPTS: 5,
  MAX_RESENDS: 4,
  RESEND_WINDOW_MS: 15 * 60 * 1000, // 15 minutes
};

function jsonResponse(body: Record<string, any>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function generateSecureOtp(): string {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(100000 + (arr[0] % 900000));
}

async function hashOtp(otp: string): Promise<string> {
  const data = new TextEncoder().encode(otp.trim());
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function sendResendEmail({
  apiKey,
  fromEmail,
  to,
  subject,
  text,
  html,
}: {
  apiKey: string;
  fromEmail: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
}): Promise<{ ok: boolean; id?: string; error?: string }> {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from: fromEmail, to, subject, text, html }),
  });

  const data = await res.json().catch(() => null);
  if (res.ok) {
    return { ok: true, id: data?.id };
  }

  // Fallback to Resend onboarding sender if custom domain isn't verified in Resend
  const fallbackFrom = "Scheme Finder <onboarding@resend.dev>";
  if (fromEmail !== fallbackFrom) {
    const fallbackRes = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from: fallbackFrom, to, subject, text, html }),
    });
    const fallbackData = await fallbackRes.json().catch(() => null);
    if (fallbackRes.ok) {
      return { ok: true, id: fallbackData?.id };
    }
    return {
      ok: false,
      error: fallbackData?.message || fallbackData?.error?.message || "Failed to send email via Resend",
    };
  }

  return {
    ok: false,
    error: data?.message || data?.error?.message || "Failed to send email via Resend",
  };
}

function buildOtpEmailContent(userName: string, otp: string) {
  const text = `Hello ${userName},

Thank you for registering with Scheme Finder. Your email verification code is:

${otp}

This code expires in 5 minutes. Please do not share it with anyone.

If you did not request this code, you can ignore this email.

Regards,
Scheme Finder Team`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Verify Your Email — Scheme Finder</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 32px 16px; color: #1e293b;">
  <div style="max-width: 520px; margin: 0 auto; background: #ffffff; border-radius: 12px; border: 1px solid #e2e8f0; padding: 36px 28px; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
    <div style="margin-bottom: 24px; text-align: center;">
      <div style="display: inline-block; padding: 6px 14px; background: #eff6ff; color: #2563eb; border-radius: 9999px; font-size: 13px; font-weight: 600; margin-bottom: 12px;">
        Government Scheme Finder
      </div>
      <h1 style="color: #0f172a; font-size: 22px; font-weight: 700; margin: 0 0 6px 0;">Verify Your Email Address</h1>
      <p style="color: #64748b; font-size: 14px; margin: 0;">Complete your Agent account registration</p>
    </div>
    <p style="font-size: 15px; line-height: 1.6; margin: 0 0 16px 0;">Hello <strong>${userName}</strong>,</p>
    <p style="font-size: 15px; line-height: 1.6; margin: 0 0 20px 0;">
      Thank you for registering with Scheme Finder. Your 6-digit email verification code is:
    </p>
    <div style="background-color: #f1f5f9; border: 2px dashed #cbd5e1; border-radius: 10px; padding: 20px; text-align: center; margin: 24px 0;">
      <span style="font-size: 34px; font-weight: 800; letter-spacing: 10px; color: #0284c7; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; display: inline-block; padding-left: 10px;">
        ${otp}
      </span>
    </div>
    <p style="font-size: 14px; line-height: 1.6; color: #475569; margin: 0 0 16px 0;">
      This code expires in <strong>5 minutes</strong>. Please do not share it with anyone.
    </p>
    <p style="font-size: 13px; line-height: 1.6; color: #94a3b8; margin: 0 0 24px 0;">
      If you did not request this code, you can ignore this email.
    </p>
    <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 24px 0;" />
    <p style="font-size: 14px; line-height: 1.6; color: #334155; margin: 0;">
      Regards,<br>
      <strong>Scheme Finder Team</strong>
    </p>
  </div>
</body>
</html>`;

  return { subject: "Verify Your Email — Scheme Finder", text, html };
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const action = body?.action || "resend";
    const email = String(body?.email || "").trim().toLowerCase();
    const name = String(body?.name || body?.fullName || "Agent").trim();

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return jsonResponse({ success: false, message: "Valid email address is required." }, 400);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const resendApiKey = Deno.env.get("RESEND_API_KEY");
    const fromEmail = Deno.env.get("RESEND_FROM_EMAIL") || "Scheme Finder <onboarding@resend.dev>";

    if (!supabaseUrl || !supabaseServiceKey) {
      return jsonResponse({ success: false, message: "Server configuration error: missing Supabase credentials." }, 500);
    }
    if (!resendApiKey) {
      return jsonResponse({ success: false, message: "RESEND_API_KEY is not configured in Supabase secrets." }, 500);
    }

    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // =========================================================================
    // ACTION: register (Create unverified user without Supabase mailer + send 1 OTP)
    // =========================================================================
    if (action === "register") {
      const password = String(body?.password || "");
      const mobile = String(body?.mobile || "").trim();
      const subAdminId = String(body?.subAdminId || "").trim();
      const agencyName = String(body?.agencyName || `${name}'s Agency`).trim();
      const state = String(body?.state || "").trim();
      const district = String(body?.district || "").trim();
      const address = String(body?.address || `${district}, ${state}`).trim();

      if (!name || password.length < 6 || !mobile || !subAdminId || !state || !district) {
        return jsonResponse({ success: false, message: "Please fill in all required registration fields." }, 400);
      }

      // 1. Validate selected Sub-Admin exists, is active, not deleted, and holds sub_admin role
      const { data: isValidSubAdmin, error: subAdminCheckErr } = await supabaseAdmin.rpc(
        "is_valid_active_sub_admin",
        { _sub_admin_id: subAdminId }
      );
      if (subAdminCheckErr || !isValidSubAdmin) {
        return jsonResponse(
          { success: false, message: "The selected Sub-Admin is not active or valid. Please choose an active Sub-Admin." },
          400
        );
      }

      // 2. Check existing agent_profiles for restrictions or already-registered verified accounts
      const { data: existingAgent } = await supabaseAdmin
        .from("agent_profiles")
        .select("id, status, email_verified")
        .ilike("email", email)
        .maybeSingle();

      if (existingAgent) {
        if (existingAgent.status === "deleted" || existingAgent.status === "suspended") {
          return jsonResponse(
            {
              success: false,
              message:
                "This email address is associated with a deactivated or deleted agent account. Re-registration is restricted. Please contact the administrator.",
            },
            400
          );
        }
        if (existingAgent.status !== "unverified" || existingAgent.email_verified === true) {
          return jsonResponse(
            { success: false, message: "An account with this email is already registered. Please log in." },
            400
          );
        }
      }

      // 3. Enforce cooldown / rate limits before touching auth user or sending OTP
      const nowMs = Date.now();
      const { data: existingOtp } = await supabaseAdmin
        .from("agent_otp_verifications")
        .select("*")
        .eq("email", email)
        .maybeSingle();

      if (existingOtp?.last_sent_at) {
        const elapsedMs = nowMs - new Date(existingOtp.last_sent_at).getTime();
        if (elapsedMs < OTP_CONFIG.COOLDOWN_MS) {
          const waitSec = Math.ceil((OTP_CONFIG.COOLDOWN_MS - elapsedMs) / 1000);
          return jsonResponse(
            {
              success: false,
              message: `Please wait ${waitSec} second(s) before requesting another OTP.`,
              cooldownSeconds: waitSec,
            },
            429
          );
        }
      }

      // 4. Create unverified Auth user WITHOUT triggering Supabase's built-in confirmation email!
      let userId: string | null = existingAgent?.id || null;
      const userMetadata = {
        full_name: name,
        mobile,
        agency_name: agencyName,
        address,
        state,
        district,
        role: "agent",
        is_agent: true,
        sub_admin_id: subAdminId,
      };

      if (!userId) {
        const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
          email,
          password,
          email_confirm: false, // IMPORTANT: stays unverified until OTP succeeds, and sends ZERO GoTrue emails
          user_metadata: userMetadata,
        });

        if (createErr) {
          const errLower = (createErr.message || "").toLowerCase();
          if (errLower.includes("already") || errLower.includes("registered") || errLower.includes("exists")) {
            // Check whether existing auth user is verified or still unverified
            const { data: usersList } = await supabaseAdmin.auth.admin.listUsers();
            const matched = (usersList?.users || []).find(
              (u: any) => u.email?.toLowerCase() === email
            );
            if (!matched) {
              return jsonResponse(
                { success: false, message: "An account with this email already exists. Please log in." },
                400
              );
            }
            if (matched.email_confirmed_at) {
              return jsonResponse(
                { success: false, message: "An account with this email already exists. Please log in." },
                400
              );
            }
            userId = matched.id;
            await supabaseAdmin.auth.admin.updateUserById(userId, {
              password,
              email_confirm: false,
              user_metadata: userMetadata,
            });
          } else {
            return jsonResponse(
              { success: false, message: createErr.message || "Failed to create agent account." },
              400
            );
          }
        } else {
          userId = created.user?.id || null;
        }
      } else {
        // Re-attempting registration while still unverified: update credentials & metadata
        await supabaseAdmin.auth.admin.updateUserById(userId, {
          password,
          email_confirm: false,
          user_metadata: userMetadata,
        });
      }

      if (!userId) {
        return jsonResponse({ success: false, message: "Unable to provision agent account." }, 500);
      }

      // Ensure agent_profiles is strictly 'unverified' and email_verified = false (NO approval request yet)
      await supabaseAdmin.from("agent_profiles").upsert({
        id: userId,
        full_name: name,
        email,
        mobile,
        agency_name: agencyName,
        address,
        state,
        district,
        status: "unverified",
        email_verified: false,
        sub_admin_id: subAdminId,
        updated_at: new Date().toISOString(),
      });

      // 5. Generate & store hashed 6-digit OTP, then send EXACTLY ONE email via Resend
      const otp = generateSecureOtp();
      const otpHash = await hashOtp(otp);
      const expiresAtIso = new Date(nowMs + OTP_CONFIG.EXPIRY_MS).toISOString();
      const windowExpired =
        !existingOtp?.window_started_at ||
        nowMs - new Date(existingOtp.window_started_at).getTime() >= OTP_CONFIG.RESEND_WINDOW_MS;

      const emailPayload = buildOtpEmailContent(name, otp);
      const sendRes = await sendResendEmail({
        apiKey: resendApiKey,
        fromEmail,
        to: [email],
        ...emailPayload,
      });

      if (!sendRes.ok) {
        return jsonResponse(
          { success: false, message: `Failed to deliver verification email: ${sendRes.error}` },
          500
        );
      }

      await supabaseAdmin.from("agent_otp_verifications").upsert({
        email,
        user_id: userId,
        full_name: name,
        otp_hash: otpHash,
        expires_at: expiresAtIso,
        attempts: 0,
        resend_count: windowExpired ? 0 : (existingOtp?.resend_count || 0) + 1,
        window_started_at: windowExpired ? new Date(nowMs).toISOString() : existingOtp.window_started_at,
        last_sent_at: new Date(nowMs).toISOString(),
        verified_at: null,
        updated_at: new Date(nowMs).toISOString(),
      });

      return jsonResponse({
        success: true,
        handledAuthCreation: true,
        userId,
        message: `Verification code sent to ${email}`,
        cooldownSeconds: 60,
        expiresInSeconds: 300,
        resendId: sendRes.id,
      });
    }

    // =========================================================================
    // ACTION: resend (Send exactly ONE fresh OTP email via Resend)
    // =========================================================================
    if (action === "resend") {
      const nowMs = Date.now();
      const { data: existingOtp } = await supabaseAdmin
        .from("agent_otp_verifications")
        .select("*")
        .eq("email", email)
        .maybeSingle();

      if (existingOtp?.last_sent_at) {
        const elapsedMs = nowMs - new Date(existingOtp.last_sent_at).getTime();
        if (elapsedMs < OTP_CONFIG.COOLDOWN_MS) {
          const waitSec = Math.ceil((OTP_CONFIG.COOLDOWN_MS - elapsedMs) / 1000);
          return jsonResponse(
            {
              success: false,
              message: `Please wait ${waitSec} second(s) before requesting another OTP.`,
              cooldownSeconds: waitSec,
            },
            429
          );
        }
      }

      const windowActive =
        existingOtp?.window_started_at &&
        nowMs - new Date(existingOtp.window_started_at).getTime() < OTP_CONFIG.RESEND_WINDOW_MS;

      if (windowActive && (existingOtp?.resend_count || 0) >= OTP_CONFIG.MAX_RESENDS) {
        return jsonResponse(
          {
            success: false,
            message: "Too many OTP requests. Please wait a few minutes before trying again.",
          },
          429
        );
      }

      const otp = generateSecureOtp();
      const otpHash = await hashOtp(otp);
      const expiresAtIso = new Date(nowMs + OTP_CONFIG.EXPIRY_MS).toISOString();
      const recipientName = name || existingOtp?.full_name || "Agent";

      const emailPayload = buildOtpEmailContent(recipientName, otp);
      const sendRes = await sendResendEmail({
        apiKey: resendApiKey,
        fromEmail,
        to: [email],
        ...emailPayload,
      });

      if (!sendRes.ok) {
        return jsonResponse(
          { success: false, message: `Failed to deliver verification email: ${sendRes.error}` },
          500
        );
      }

      await supabaseAdmin.from("agent_otp_verifications").upsert({
        email,
        user_id: existingOtp?.user_id || null,
        full_name: recipientName,
        otp_hash: otpHash,
        expires_at: expiresAtIso,
        attempts: 0,
        resend_count: windowActive ? (existingOtp?.resend_count || 0) + 1 : 0,
        window_started_at: windowActive ? existingOtp.window_started_at : new Date(nowMs).toISOString(),
        last_sent_at: new Date(nowMs).toISOString(),
        verified_at: null,
        updated_at: new Date(nowMs).toISOString(),
      });

      return jsonResponse({
        success: true,
        message: "A new verification code has been sent to your email!",
        cooldownSeconds: 60,
        expiresInSeconds: 300,
        resendId: sendRes.id,
      });
    }

    // =========================================================================
    // ACTION: verify (Verify OTP, confirm Supabase email, activate pending approval)
    // =========================================================================
    if (action === "verify") {
      const otp = String(body?.otp || "").trim();
      const requestedSubAdminId = body?.subAdminId ? String(body.subAdminId).trim() : null;

      if (!/^\d{6}$/.test(otp)) {
        return jsonResponse({ success: false, message: "Please enter the complete 6-digit OTP." }, 400);
      }

      const { data: otpRecord } = await supabaseAdmin
        .from("agent_otp_verifications")
        .select("*")
        .eq("email", email)
        .maybeSingle();

      if (!otpRecord) {
        return jsonResponse(
          {
            success: false,
            message: "No active verification request found for this email. Please request a new code.",
          },
          400
        );
      }

      // Idempotent handling if already verified
      if (otpRecord.verified_at) {
        return jsonResponse({
          success: true,
          verified: true,
          userId: otpRecord.user_id,
          message: "Email already verified successfully!",
        });
      }

      if (Date.now() > new Date(otpRecord.expires_at).getTime()) {
        return jsonResponse(
          {
            success: false,
            message: "OTP has expired. Please request a new verification code.",
          },
          400
        );
      }

      if (otpRecord.attempts >= OTP_CONFIG.MAX_ATTEMPTS) {
        return jsonResponse(
          {
            success: false,
            message: "Too many failed attempts. This OTP has been invalidated. Please request a new code.",
            attemptsRemaining: 0,
          },
          400
        );
      }

      const inputHash = await hashOtp(otp);
      if (inputHash !== otpRecord.otp_hash) {
        const nextAttempts = (otpRecord.attempts || 0) + 1;
        const remaining = Math.max(0, OTP_CONFIG.MAX_ATTEMPTS - nextAttempts);
        await supabaseAdmin
          .from("agent_otp_verifications")
          .update({
            attempts: nextAttempts,
            ...(remaining === 0 ? { otp_hash: null } : {}),
            updated_at: new Date().toISOString(),
          })
          .eq("email", email);

        return jsonResponse(
          {
            success: false,
            message:
              remaining === 0
                ? "Incorrect OTP. Maximum attempts reached. This code is now invalid. Please request a new one."
                : `Incorrect OTP. ${remaining} attempt${remaining === 1 ? "" : "s"} remaining.`,
            attemptsRemaining: remaining,
          },
          400
        );
      }

      // Resolve user ID from OTP record or agent_profiles / auth.users
      let userId: string | null = otpRecord.user_id || null;
      if (!userId) {
        const { data: ap } = await supabaseAdmin
          .from("agent_profiles")
          .select("id")
          .ilike("email", email)
          .maybeSingle();
        userId = ap?.id || null;
      }

      if (!userId) {
        return jsonResponse({ success: false, message: "Agent account not found for verification." }, 404);
      }

      // Validate assigned Sub-Admin is active before marking verified & creating pending request
      const { data: agentProfile } = await supabaseAdmin
        .from("agent_profiles")
        .select("*")
        .eq("id", userId)
        .maybeSingle();

      const targetSubAdminId = agentProfile?.sub_admin_id || requestedSubAdminId;
      if (!targetSubAdminId) {
        return jsonResponse(
          { success: false, message: "No Sub-Admin was selected for routing. Please select an active Sub-Admin." },
          400
        );
      }

      const { data: isValidSubAdmin } = await supabaseAdmin.rpc("is_valid_active_sub_admin", {
        _sub_admin_id: targetSubAdminId,
      });

      if (!isValidSubAdmin) {
        return jsonResponse(
          {
            success: false,
            message:
              "The selected Sub-Admin is no longer active. Please return to the registration form and select another active Sub-Admin.",
          },
          400
        );
      }

      // 1. Mark OTP record verified and invalidate hash
      await supabaseAdmin
        .from("agent_otp_verifications")
        .update({
          verified_at: new Date().toISOString(),
          otp_hash: null,
          updated_at: new Date().toISOString(),
        })
        .eq("email", email);

      // 2. Securely confirm the user's email in Supabase Auth (sets email_confirmed_at, zero confirmation links!)
      const { error: confirmErr } = await supabaseAdmin.auth.admin.updateUserById(userId, {
        email_confirm: true,
      });

      if (confirmErr) {
        return jsonResponse(
          { success: false, message: `Could not confirm email in authentication service: ${confirmErr.message}` },
          500
        );
      }

      // 3. Complete verification in agent_profiles -> transitions unverified -> pending & notifies ONLY selected Sub-Admin
      const { data: rpcData, error: rpcErr } = await supabaseAdmin.rpc(
        "complete_agent_email_verification",
        {
          _user_id: userId,
          _sub_admin_id: targetSubAdminId,
        }
      );

      if (rpcErr) {
        return jsonResponse(
          { success: false, message: rpcErr.message || "Failed to activate agent approval request." },
          400
        );
      }

      // 4. Send email notification to the selected active Sub-Admin (and optional Main Admin)
      const { data: subAdminInfo } = await supabaseAdmin
        .from("sub_admin_profiles")
        .select("full_name, email, organization_name")
        .eq("id", targetSubAdminId)
        .maybeSingle();

      if (subAdminInfo?.email) {
        const subject = `Action Required: New Agent Approval Request - ${agentProfile?.full_name || name} (${subAdminInfo.organization_name})`;
        const text = `Hello ${subAdminInfo.full_name},

A new agent has verified their email via OTP and requested approval under ${subAdminInfo.organization_name}:

Full Name: ${agentProfile?.full_name || name}
Email: ${email}
Mobile: ${agentProfile?.mobile || "N/A"}
Agency: ${agentProfile?.agency_name || "Independent"}
Location: ${agentProfile?.district || ""}, ${agentProfile?.state || ""}

Please review this request in your Sub-Admin Dashboard under Agent Approval Requests.

Regards,
Scheme Compass`;

        await sendResendEmail({
          apiKey: resendApiKey,
          fromEmail,
          to: [subAdminInfo.email],
          subject,
          text,
          html: text.replace(/\n/g, "<br>"),
        }).catch(() => null);
      }

      return jsonResponse({
        success: true,
        verified: true,
        handledVerification: true,
        notified: rpcData?.notified === true,
        userId,
        subAdminId: targetSubAdminId,
        organizationName: subAdminInfo?.organization_name || null,
        message: "Email verified successfully!",
      });
    }

    return jsonResponse({ success: false, message: `Unsupported action: ${action}` }, 400);
  } catch (err: any) {
    return jsonResponse({ success: false, message: err?.message || "Internal server error" }, 500);
  }
});
