import { supabase } from "@/integrations/supabase/client";

/**
 * Client-side helper for calling server OTP endpoints (Supabase Edge Function `send-email-otp`).
 * All secrets (RESEND_API_KEY, SUPABASE_SERVICE_ROLE_KEY) remain strictly server-side.
 */

export interface SendOtpResponse {
  success: boolean;
  message: string;
  cooldownSeconds?: number;
  expiresInSeconds?: number;
  error?: string;
  resendId?: string;
  userId?: string;
  handledAuthCreation?: boolean;
  fallbackToLegacy?: boolean;
}

export interface VerifyOtpResponse {
  success: boolean;
  message: string;
  verificationToken?: string;
  session?: { access_token: string; refresh_token: string };
  attemptsRemaining?: number;
  error?: string;
  handledVerification?: boolean;
  notified?: boolean;
  userId?: string;
  subAdminId?: string;
  organizationName?: string | null;
}

export interface InitiateRegistrationOtpParams {
  email: string;
  name: string;
  password: string;
  mobile: string;
  subAdminId: string;
  agencyName?: string;
  address?: string;
  state: string;
  district: string;
}

const inFlightOtpRequests = new Map<string, Promise<SendOtpResponse>>();

async function extractEdgeFunctionError(error: any, data: any): Promise<{ message: string; payload?: any }> {
  if (data && typeof data === "object" && (data.message || data.error)) {
    return { message: data.message || data.error, payload: data };
  }
  let message = error?.message || "Request failed";
  let payload: any = null;
  try {
    const ctx = error?.context;
    if (ctx) {
      const cloned = typeof ctx.clone === "function" ? ctx.clone() : ctx;
      if (typeof cloned.json === "function") {
        payload = await cloned.json();
        if (payload?.message) message = payload.message;
        else if (payload?.error) message = payload.error;
      } else if (typeof cloned.text === "function") {
        const text = await cloned.text();
        try {
          payload = JSON.parse(text);
          if (payload?.message) message = payload.message;
          else if (payload?.error) message = payload.error;
        } catch {
          if (text && text.length < 200) message = text;
        }
      }
    }
  } catch {
    // ignore parse error
  }
  return { message, payload };
}

/**
 * Unified Agent Registration + Single OTP Delivery via Supabase Edge Function (`send-email-otp`).
 * Creates the unverified user with `email_confirm: false` (preventing Supabase GoTrue's duplicate
 * confirmation link email) and dispatches exactly ONE 6-digit OTP email via Resend.
 */
export async function initiateAgentRegistrationOtp(
  params: InitiateRegistrationOtpParams
): Promise<SendOtpResponse> {
  const normalized = params.email.trim().toLowerCase();
  const key = `register:${normalized}`;

  const existing = inFlightOtpRequests.get(key);
  if (existing) return existing;

  const p = (async (): Promise<SendOtpResponse> => {
    try {
      if (typeof supabase?.functions?.invoke !== "function") {
        return {
          success: false,
          message: "",
          fallbackToLegacy: true,
        };
      }

      const invokeResult = await supabase.functions.invoke("send-email-otp", {
        body: {
          action: "register",
          email: normalized,
          name: params.name.trim(),
          password: params.password,
          mobile: params.mobile.trim(),
          subAdminId: params.subAdminId,
          agencyName: params.agencyName?.trim() || `${params.name.trim()}'s Agency`,
          address: params.address?.trim() || `${params.district.trim()}, ${params.state}`,
          state: params.state,
          district: params.district.trim(),
        },
      });
      const data = invokeResult?.data;
      const error = invokeResult?.error;

      if (!error && data?.success) {
        return {
          success: true,
          handledAuthCreation: true,
          userId: data.userId,
          message: data.message || `Verification code sent to ${normalized}`,
          cooldownSeconds: data.cooldownSeconds ?? 60,
          expiresInSeconds: data.expiresInSeconds ?? 300,
          resendId: data.resendId,
        };
      }

      if (error || data?.success === false) {
        const parsed = await extractEdgeFunctionError(error, data);
        return {
          success: false,
          handledAuthCreation: true,
          message: parsed.message,
          error: parsed.message,
          cooldownSeconds: parsed.payload?.cooldownSeconds,
        };
      }

      return {
        success: false,
        message: "",
        fallbackToLegacy: true,
      };
    } catch (err: any) {
      return {
        success: false,
        handledAuthCreation: true,
        message: err?.message || "Failed to connect to verification service. Please try again.",
        error: err?.message || "Network error",
      };
    }
  })();

  const tracked = p.finally(() => {
    if (inFlightOtpRequests.get(key) === tracked) {
      inFlightOtpRequests.delete(key);
    }
  });
  inFlightOtpRequests.set(key, tracked);
  return tracked;
}

/**
 * Request server to generate and send a 6-digit OTP via Resend API.
 * Includes in-flight deduplication to ensure exactly one email per request.
 */
export async function sendOtpRequest(email: string, name: string): Promise<SendOtpResponse> {
  const normalized = email.trim().toLowerCase();

  // Deduplicate concurrent in-flight requests for the exact same email
  const existing = inFlightOtpRequests.get(normalized);
  if (existing) {
    return existing;
  }

  const p = (async (): Promise<SendOtpResponse> => {
    try {
      // 1. Primary path: Unified Supabase Edge Function (`send-email-otp`)
      if (typeof supabase?.functions?.invoke === "function") {
        const invokeResult = await supabase.functions.invoke("send-email-otp", {
          body: { action: "resend", email: normalized, name: name.trim() },
        });
        const data = invokeResult?.data;
        const error = invokeResult?.error;

        if (!error && data?.success) {
          return {
            success: true,
            message: data.message || "Verification code sent to your email",
            cooldownSeconds: data.cooldownSeconds ?? 60,
            expiresInSeconds: data.expiresInSeconds ?? 300,
            resendId: data.resendId,
          };
        }

        if (error || data?.success === false) {
          const parsed = await extractEdgeFunctionError(error, data);
          return {
            success: false,
            message: parsed.message,
            error: parsed.message,
            cooldownSeconds: parsed.payload?.cooldownSeconds,
          };
        }
      }

      // 2. Fallback for local Vite dev middleware / test runners without supabase.functions
      const res = await fetch("/api/send-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: normalized, name: name.trim() }),
      });

      const data = await res.json().catch(() => null);

      if (!res.ok || !data?.success) {
        return {
          success: false,
          message: data?.message || data?.error || "Failed to send OTP",
          error: data?.error || data?.message || "Failed to send OTP",
          cooldownSeconds: data?.cooldownSeconds,
        };
      }

      return {
        success: true,
        message: data.message || "Verification code sent to your email",
        cooldownSeconds: data.cooldownSeconds ?? 60,
        expiresInSeconds: data.expiresInSeconds ?? 300,
        resendId: data.resendId,
      };
    } catch (err: any) {
      return {
        success: false,
        message: err?.message || "Failed to send OTP. Please try again.",
        error: err?.message || "Network error",
      };
    }
  })();

  const tracked = p.finally(() => {
    if (inFlightOtpRequests.get(normalized) === tracked) {
      inFlightOtpRequests.delete(normalized);
    }
  });
  inFlightOtpRequests.set(normalized, tracked);
  return tracked;
}

/**
 * Request server to verify the 6-digit OTP and mark the email verified in Supabase Auth.
 */
export async function verifyOtpRequest(
  email: string,
  otp: string,
  options?: { subAdminId?: string }
): Promise<VerifyOtpResponse> {
  try {
    // 1. Primary path: Unified Supabase Edge Function (`send-email-otp`)
    if (typeof supabase?.functions?.invoke === "function") {
      const invokeResult = await supabase.functions.invoke("send-email-otp", {
        body: {
          action: "verify",
          email: email.trim().toLowerCase(),
          otp: otp.trim(),
          ...(options?.subAdminId ? { subAdminId: options.subAdminId } : {}),
        },
      });
      const data = invokeResult?.data;
      const error = invokeResult?.error;

      if (!error && data?.success) {
        return {
          success: true,
          handledVerification: data.handledVerification !== false,
          notified: data.notified === true,
          userId: data.userId,
          subAdminId: data.subAdminId,
          organizationName: data.organizationName,
          message: data.message || "Email verified successfully!",
        };
      }

      if (error || data?.success === false) {
        const parsed = await extractEdgeFunctionError(error, data);
        return {
          success: false,
          message: parsed.message,
          error: parsed.message,
          attemptsRemaining: parsed.payload?.attemptsRemaining,
        };
      }
    }

    // 2. Fallback for local Vite dev middleware / test runners without supabase.functions
    const res = await fetch("/api/verify-otp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: email.trim().toLowerCase(), otp: otp.trim() }),
    });

    const data = await res.json().catch(() => null);

    if (!res.ok || !data?.success) {
      return {
        success: false,
        message: data?.message || data?.error || "Invalid verification code",
        error: data?.error || data?.message || "Invalid OTP",
        attemptsRemaining: data?.attemptsRemaining,
      };
    }

    return {
      success: true,
      message: data.message || "Email verified successfully!",
      verificationToken: data.verificationToken,
      ...(data?.session ? { session: data.session } : {}),
    };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Network error during OTP verification",
      error: "Network error",
    };
  }
}

/**
 * Notify Administrator and assigned Sub-Admin of newly verified agent awaiting approval
 */
export async function notifyAdminApprovalRequest(agentDetails: {
  id?: string;
  fullName: string;
  email: string;
  mobile: string;
  agencyName?: string;
  address?: string;
  state?: string;
  district?: string;
  subAdminId?: string;
  subAdminName?: string;
  subAdminEmail?: string;
  organizationName?: string;
}): Promise<{ success: boolean; message?: string }> {
  try {
    const res = await fetch("/api/notify-admin-registration", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(agentDetails),
    });
    const data = await res.json().catch(() => null);
    return { success: res.ok, message: data?.message };
  } catch {
    return { success: true };
  }
}
