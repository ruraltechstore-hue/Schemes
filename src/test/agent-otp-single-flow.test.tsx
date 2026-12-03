import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Register from "@/routes/register";
import { supabase } from "@/integrations/supabase/client";

vi.mock("@/components/ui/select", () => ({
  Select: ({ children, value, onValueChange, id, disabled }: any) => (
    <select
      data-testid={id}
      id={id}
      aria-label={id || "Select"}
      value={value}
      onChange={(e) => onValueChange?.(e.target.value)}
      disabled={disabled}
    >
      <option value="">Select option</option>
      {children}
    </select>
  ),
  SelectTrigger: ({ children }: any) => <>{children}</>,
  SelectValue: ({ placeholder }: any) => <span>{placeholder}</span>,
  SelectContent: ({ children }: any) => <>{children}</>,
  SelectItem: ({ value, children }: any) => <option value={value}>{children}</option>,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      signUp: vi.fn(),
      signInWithPassword: vi.fn(),
      verifyOtp: vi.fn(),
      resend: vi.fn(),
      getUser: vi.fn(),
      setSession: vi.fn(),
    },
    from: vi.fn(),
    rpc: vi.fn(),
    functions: {
      invoke: vi.fn(),
    },
  },
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

describe("Unified Single-OTP Agent Registration (No Duplicate Supabase Confirmation Email)", () => {
  let queryClient: QueryClient;

  const mockSubAdmin = {
    id: "subadmin-samrik-1",
    full_name: "Sameer",
    email: "sameer@samrik.org",
    organization_name: "Samrik",
    designation: "Director",
    is_active: true,
    is_deleted: false,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });

    (supabase.from as any).mockImplementation((table: string) => {
      if (table === "sub_admin_profiles") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockImplementation((col: string) => {
              if (col === "is_active") {
                return {
                  order: vi.fn().mockResolvedValue({ data: [mockSubAdmin], error: null }),
                };
              }
              return {
                maybeSingle: vi.fn().mockResolvedValue({ data: mockSubAdmin, error: null }),
              };
            }),
          }),
        };
      }
      if (table === "agent_profiles") {
        return {
          select: vi.fn().mockReturnValue({
            ilike: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
            }),
          }),
        };
      }
      return {
        upsert: vi.fn().mockResolvedValue({ error: null }),
        insert: vi.fn().mockResolvedValue({ error: null }),
      };
    });
  });

  afterEach(() => {
    queryClient.clear();
  });

  it("1. Uses unified send-email-otp Edge Function once without calling supabase.auth.signUp or triggering duplicate confirmation emails", async () => {
    (supabase.functions.invoke as any).mockImplementation(async (fnName: string, opts: any) => {
      expect(fnName).toBe("send-email-otp");
      if (opts.body.action === "register") {
        return {
          data: {
            success: true,
            handledAuthCreation: true,
            userId: "new-agent-uuid-1",
            message: "Verification code sent to agent.one@example.com",
            cooldownSeconds: 60,
            expiresInSeconds: 300,
            resendId: "resend_msg_1",
          },
          error: null,
        };
      }
      if (opts.body.action === "verify") {
        return {
          data: {
            success: true,
            verified: true,
            handledVerification: true,
            notified: true,
            userId: "new-agent-uuid-1",
            subAdminId: mockSubAdmin.id,
            organizationName: mockSubAdmin.organization_name,
            message: "Email verified successfully!",
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });

    (supabase.auth.signInWithPassword as any).mockResolvedValue({
      data: {
        user: { id: "new-agent-uuid-1", email: "agent.one@example.com", email_confirmed_at: new Date().toISOString() },
        session: { access_token: "tok", refresh_token: "ref" },
      },
      error: null,
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/register"]}>
          <Register />
        </MemoryRouter>
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByText(/Samrik — Sameer/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/Full name/i), { target: { value: "Ananya Deshmukh" } });
    fireEvent.change(screen.getByLabelText(/Email address/i), { target: { value: "agent.one@example.com" } });
    fireEvent.change(screen.getByLabelText(/Mobile number/i), { target: { value: "9876543210" } });
    fireEvent.change(screen.getByTestId("reg-sub-admin"), { target: { value: mockSubAdmin.id } });
    fireEvent.change(screen.getByTestId("reg-state"), { target: { value: "Maharashtra" } });
    fireEvent.change(screen.getByLabelText(/District/i), { target: { value: "Pune" } });
    fireEvent.change(screen.getByLabelText(/^Password/i), { target: { value: "StrongPass123" } });
    fireEvent.change(screen.getByLabelText(/Confirm Pass/i), { target: { value: "StrongPass123" } });

    fireEvent.click(screen.getByRole("button", { name: /Create Account/i }));

    // Transitions directly to OTP verification view
    await waitFor(() => {
      expect(screen.getByText("Verify Your Email")).toBeInTheDocument();
    });

    // CRITICAL: Must NOT call client supabase.auth.signUp() (which triggers duplicate GoTrue confirmation link email)
    expect(supabase.auth.signUp).not.toHaveBeenCalled();
    expect(supabase.auth.resend).not.toHaveBeenCalled();
    expect(supabase.functions.invoke).toHaveBeenCalledTimes(1);
    expect(supabase.functions.invoke).toHaveBeenCalledWith(
      "send-email-otp",
      expect.objectContaining({
        body: expect.objectContaining({
          action: "register",
          email: "agent.one@example.com",
          subAdminId: mockSubAdmin.id,
        }),
      })
    );

    // Ensure no confirmation-link instructions appear on OTP screen
    expect(screen.queryByText(/confirmation link/i)).not.toBeInTheDocument();

    // Enter 6-digit OTP and submit
    const otpInput = document.querySelector("input") as HTMLInputElement;
    fireEvent.change(otpInput, { target: { value: "482910" } });
    fireEvent.click(screen.getByRole("button", { name: /Verify OTP/i }));

    // Completes verification & routes to pending approval WITHOUT calling supabase.auth.verifyOtp()
    await waitFor(() => {
      expect(screen.getByText("Welcome to Scheme Finder")).toBeInTheDocument();
      expect(screen.getByText("Pending Admin Approval")).toBeInTheDocument();
    });

    expect(supabase.auth.verifyOtp).not.toHaveBeenCalled();
    expect(supabase.auth.signInWithPassword).toHaveBeenCalledWith({
      email: "agent.one@example.com",
      password: "StrongPass123",
    });
    expect(supabase.functions.invoke).toHaveBeenCalledWith(
      "send-email-otp",
      expect.objectContaining({
        body: expect.objectContaining({
          action: "verify",
          email: "agent.one@example.com",
          otp: "482910",
          subAdminId: mockSubAdmin.id,
        }),
      })
    );
  });

  it("2. Rejects invalid OTP from Edge Function without creating approval request or confirming user", async () => {
    (supabase.functions.invoke as any).mockImplementation(async (_fnName: string, opts: any) => {
      if (opts.body.action === "register") {
        return {
          data: {
            success: true,
            handledAuthCreation: true,
            userId: "new-agent-uuid-2",
            cooldownSeconds: 60,
            expiresInSeconds: 300,
          },
          error: null,
        };
      }
      if (opts.body.action === "verify") {
        return {
          data: {
            success: false,
            message: "Incorrect OTP. 4 attempts remaining.",
            attemptsRemaining: 4,
          },
          error: { message: "Edge Function returned a non-2xx status code" },
        };
      }
      return { data: null, error: null };
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/register"]}>
          <Register />
        </MemoryRouter>
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByText(/Samrik — Sameer/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/Full name/i), { target: { value: "Vikram Rao" } });
    fireEvent.change(screen.getByLabelText(/Email address/i), { target: { value: "vikram@example.com" } });
    fireEvent.change(screen.getByLabelText(/Mobile number/i), { target: { value: "9876543219" } });
    fireEvent.change(screen.getByTestId("reg-sub-admin"), { target: { value: mockSubAdmin.id } });
    fireEvent.change(screen.getByTestId("reg-state"), { target: { value: "Karnataka" } });
    fireEvent.change(screen.getByLabelText(/District/i), { target: { value: "Bengaluru" } });
    fireEvent.change(screen.getByLabelText(/^Password/i), { target: { value: "StrongPass123" } });
    fireEvent.change(screen.getByLabelText(/Confirm Pass/i), { target: { value: "StrongPass123" } });

    fireEvent.click(screen.getByRole("button", { name: /Create Account/i }));

    await waitFor(() => {
      expect(screen.getByText("Verify Your Email")).toBeInTheDocument();
    });

    const otpInput = document.querySelector("input") as HTMLInputElement;
    fireEvent.change(otpInput, { target: { value: "000000" } });
    fireEvent.click(screen.getByRole("button", { name: /Verify OTP/i }));

    await waitFor(() => {
      expect(screen.getByText(/Incorrect OTP\. 4 attempts remaining\./i)).toBeInTheDocument();
    });

    expect(screen.queryByText("Welcome to Scheme Finder")).not.toBeInTheDocument();
    expect(supabase.auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it("3. Resend OTP invokes send-email-otp with action 'resend' exactly once", async () => {
    (supabase.functions.invoke as any).mockImplementation(async (_fnName: string, opts: any) => {
      if (opts.body.action === "register") {
        return {
          data: {
            success: true,
            handledAuthCreation: true,
            userId: "new-agent-uuid-3",
            cooldownSeconds: 0,
            expiresInSeconds: 300,
          },
          error: null,
        };
      }
      if (opts.body.action === "resend") {
        return {
          data: {
            success: true,
            message: "A new verification code has been sent to your email!",
            cooldownSeconds: 60,
            expiresInSeconds: 300,
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/register"]}>
          <Register />
        </MemoryRouter>
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByText(/Samrik — Sameer/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/Full name/i), { target: { value: "Meera Joshi" } });
    fireEvent.change(screen.getByLabelText(/Email address/i), { target: { value: "meera@example.com" } });
    fireEvent.change(screen.getByLabelText(/Mobile number/i), { target: { value: "9876543218" } });
    fireEvent.change(screen.getByTestId("reg-sub-admin"), { target: { value: mockSubAdmin.id } });
    fireEvent.change(screen.getByTestId("reg-state"), { target: { value: "Delhi" } });
    fireEvent.change(screen.getByLabelText(/District/i), { target: { value: "South Delhi" } });
    fireEvent.change(screen.getByLabelText(/^Password/i), { target: { value: "StrongPass123" } });
    fireEvent.change(screen.getByLabelText(/Confirm Pass/i), { target: { value: "StrongPass123" } });

    fireEvent.click(screen.getByRole("button", { name: /Create Account/i }));

    await waitFor(() => {
      expect(screen.getByText("Verify Your Email")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Resend OTP/i }));

    await waitFor(() => {
      expect(supabase.functions.invoke).toHaveBeenCalledWith(
        "send-email-otp",
        expect.objectContaining({
          body: expect.objectContaining({
            action: "resend",
            email: "meera@example.com",
          }),
        })
      );
    });
    expect(supabase.functions.invoke).toHaveBeenCalledTimes(2);
    expect(supabase.auth.resend).not.toHaveBeenCalled();
  });
});
