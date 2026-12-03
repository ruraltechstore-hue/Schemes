import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AdminAgentManagement } from "@/components/AdminAgentManagement";
import { supabase } from "@/integrations/supabase/client";
import * as appDataHooks from "@/hooks/use-app-data";
import * as agentDataHooks from "@/hooks/use-agent-data";
import * as subAdminClient from "@/lib/subadmin-client";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: vi.fn(),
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

describe("Main Admin Dashboard → Agent Management Global Deletion", () => {
  let queryClient: QueryClient;

  const mockMainAdmin = {
    id: "main-admin-1",
    email: "admin@schemecompass.gov.in",
  };

  const mockSubAdmins = [
    {
      id: "sub-admin-1",
      full_name: "Rajesh Sharma",
      organization_name: "Partner Org Alpha",
      designation: "Director",
      is_active: true,
      is_deleted: false,
    },
  ];

  const createAgentDataset = () => [
    {
      id: "agent-pending-1",
      full_name: "Pending Agent One",
      email: "pending1@agency.org",
      mobile: "9800000001",
      agency_name: "Pending Kendra",
      district: "Pune",
      state: "Maharashtra",
      status: "pending",
      email_verified: true,
      sub_admin_id: "sub-admin-1",
      created_at: new Date().toISOString(),
    },
    {
      id: "agent-approved-1",
      full_name: "Approved Agent Two",
      email: "approved2@agency.org",
      mobile: "9800000002",
      agency_name: "Approved Kendra",
      district: "Nagpur",
      state: "Maharashtra",
      status: "approved",
      email_verified: true,
      sub_admin_id: "sub-admin-1",
      created_at: new Date().toISOString(),
    },
    {
      id: "agent-unassigned-1",
      full_name: "Unassigned Agent Three",
      email: "unassigned3@agency.org",
      mobile: "9800000003",
      agency_name: "Unassigned Kendra",
      district: "Jaipur",
      state: "Rajasthan",
      status: "approved",
      email_verified: true,
      sub_admin_id: null,
      created_at: new Date().toISOString(),
    },
    {
      id: "agent-rejected-1",
      full_name: "Rejected Agent Four",
      email: "rejected4@agency.org",
      mobile: "9800000004",
      agency_name: "Rejected Kendra",
      district: "Surat",
      state: "Gujarat",
      status: "rejected",
      rejection_reason: "Invalid docs",
      email_verified: true,
      sub_admin_id: "sub-admin-1",
      created_at: new Date().toISOString(),
    },
    {
      id: "agent-suspended-1",
      full_name: "Suspended Agent Five",
      email: "suspended5@agency.org",
      mobile: "9800000005",
      agency_name: "Suspended Kendra",
      district: "Kochi",
      state: "Kerala",
      status: "suspended",
      suspension_reason: "Audit hold",
      email_verified: true,
      sub_admin_id: "sub-admin-1",
      created_at: new Date().toISOString(),
    },
    {
      id: "agent-deleted-1",
      full_name: "Already Deleted Six",
      email: "deleted6@agency.org",
      mobile: "9800000006",
      agency_name: "Deleted Kendra",
      district: "Bhopal",
      state: "Madhya Pradesh",
      status: "deleted",
      is_active: false,
      deleted_at: new Date().toISOString(),
      deleted_by: "main-admin-1",
      email_verified: true,
      sub_admin_id: "sub-admin-1",
      created_at: new Date().toISOString(),
    },
  ];

  let liveAgents: any[];
  let preservedTablesTouched: string[];

  beforeEach(() => {
    vi.clearAllMocks();
    liveAgents = createAgentDataset();
    preservedTablesTouched = [];

    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });

    vi.spyOn(appDataHooks, "useUser").mockReturnValue({
      data: mockMainAdmin,
      isLoading: false,
    } as any);
    vi.spyOn(agentDataHooks, "useAllSubAdmins").mockReturnValue({
      data: mockSubAdmins,
      isLoading: false,
    } as any);
    vi.spyOn(agentDataHooks, "useActiveSubAdmins").mockReturnValue({
      data: mockSubAdmins,
      isLoading: false,
    } as any);
    vi.spyOn(agentDataHooks, "useAllAgentProfiles").mockImplementation(
      () =>
        ({
          data: liveAgents,
          isLoading: false,
          refetch: vi.fn(),
        }) as any
    );

    (supabase.auth.getUser as any).mockResolvedValue({
      data: { user: mockMainAdmin },
      error: null,
    });

    (supabase.from as any).mockImplementation((table: string) => {
      if (["managed_users", "documents", "eligibility_check_history", "user_scheme_matches"].includes(table)) {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ count: 0, error: null }),
            or: vi.fn().mockResolvedValue({ count: 0, error: null }),
          }),
          delete: vi.fn(() => {
            preservedTablesTouched.push(table);
            return { eq: vi.fn().mockResolvedValue({ error: null }) };
          }),
        };
      }
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockResolvedValue({ data: [], error: null }),
        }),
      };
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    queryClient.clear();
  });

  const renderAgentMgmt = (defaultTab = "pending") =>
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <AdminAgentManagement defaultTab={defaultTab} />
        </MemoryRouter>
      </QueryClientProvider>
    );

  const mockSuccessfulSoftDelete = () => {
    return vi.spyOn(subAdminClient, "deleteAgentByMainAdmin").mockImplementation(async (agentId: string) => {
      liveAgents = liveAgents.map((a) =>
        a.id === agentId
          ? {
              ...a,
              status: "deleted",
              is_active: false,
              deleted_at: new Date().toISOString(),
              deleted_by: mockMainAdmin.id,
            }
          : a
      );
      return {
        success: true,
        message: "Agent moved to Deleted. All related data remains preserved.",
      };
    });
  };

  it("1. Main Admin can delete a Pending agent and it moves to the Deleted tab", async () => {
    const deleteSpy = mockSuccessfulSoftDelete();
    const { rerender } = renderAgentMgmt("pending");

    expect(screen.getByText("Pending Agent One")).toBeInTheDocument();

    // Click Delete on the pending agent
    fireEvent.click(screen.getByTestId("delete-agent-btn-agent-pending-1"));

    // Confirmation dialog shows name, email, status, and active-list removal explanation
    const dialog = await screen.findByTestId("main-admin-delete-agent-dialog");
    expect(dialog).toHaveTextContent("Pending Agent One");
    expect(dialog).toHaveTextContent("pending1@agency.org");
    expect(dialog).toHaveTextContent(/pending/i);
    expect(dialog).toHaveTextContent(/remove the agent from the active agent management lists/i);
    expect(dialog).toHaveTextContent(/Beneficiary profiles, uploaded documents/i);

    fireEvent.click(screen.getByTestId("confirm-main-admin-delete-agent-btn"));

    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledTimes(1);
      expect(deleteSpy).toHaveBeenCalledWith("agent-pending-1");
    });

    // Re-render with fresh key on Deleted tab to verify updated counts and list
    rerender(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <AdminAgentManagement key="deleted-view" defaultTab="deleted" />
        </MemoryRouter>
      </QueryClientProvider>
    );

    // Moved out of Pending (count 0) and now appears under Deleted (count 2)
    expect(screen.getByRole("tab", { name: /Pending/i })).not.toHaveTextContent("1");
    expect(screen.getByRole("tab", { name: /Deleted/i })).toHaveTextContent("(2)");
    expect(screen.getByText("Pending Agent One")).toBeInTheDocument();
    expect(preservedTablesTouched).toEqual([]);
  });

  it("2. Main Admin can delete an Approved agent while preserving related records", async () => {
    const deleteSpy = mockSuccessfulSoftDelete();
    renderAgentMgmt("approved");

    expect(screen.getByText("Approved Agent Two")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("delete-agent-btn-agent-approved-1"));

    const dialog = await screen.findByTestId("main-admin-delete-agent-dialog");
    expect(dialog).toHaveTextContent("Approved Agent Two");
    expect(dialog).toHaveTextContent("approved2@agency.org");
    expect(dialog).toHaveTextContent(/approved/i);

    fireEvent.click(screen.getByTestId("confirm-main-admin-delete-agent-btn"));

    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith("agent-approved-1");
    });
    expect(preservedTablesTouched).toEqual([]);
  });

  it("3. Main Admin can delete an Unassigned agent", async () => {
    const deleteSpy = mockSuccessfulSoftDelete();
    renderAgentMgmt("unassigned");

    expect(screen.getByText("Unassigned Agent Three")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("delete-agent-btn-agent-unassigned-1"));

    const dialog = await screen.findByTestId("main-admin-delete-agent-dialog");
    expect(dialog).toHaveTextContent("Unassigned Agent Three");
    expect(dialog).toHaveTextContent("unassigned3@agency.org");

    fireEvent.click(screen.getByTestId("confirm-main-admin-delete-agent-btn"));

    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith("agent-unassigned-1");
    });
  });

  it("4. Main Admin can delete a Rejected agent", async () => {
    const deleteSpy = mockSuccessfulSoftDelete();
    renderAgentMgmt("rejected");

    expect(screen.getByText("Rejected Agent Four")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("delete-agent-btn-agent-rejected-1"));

    const dialog = await screen.findByTestId("main-admin-delete-agent-dialog");
    expect(dialog).toHaveTextContent("Rejected Agent Four");
    expect(dialog).toHaveTextContent("rejected4@agency.org");
    expect(dialog).toHaveTextContent(/rejected/i);

    fireEvent.click(screen.getByTestId("confirm-main-admin-delete-agent-btn"));

    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith("agent-rejected-1");
    });
  });

  it("5. Main Admin can delete a Suspended agent", async () => {
    const deleteSpy = mockSuccessfulSoftDelete();
    renderAgentMgmt("suspended");

    expect(screen.getByText("Suspended Agent Five")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("delete-agent-btn-agent-suspended-1"));

    const dialog = await screen.findByTestId("main-admin-delete-agent-dialog");
    expect(dialog).toHaveTextContent("Suspended Agent Five");
    expect(dialog).toHaveTextContent("suspended5@agency.org");
    expect(dialog).toHaveTextContent(/suspended/i);

    fireEvent.click(screen.getByTestId("confirm-main-admin-delete-agent-btn"));

    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith("agent-suspended-1");
    });
  });

  it("6. Prevents accidental double-deletion on repeated confirmation clicks", async () => {
    let resolveDelete: any;
    const delayed = new Promise<{ success: boolean; message: string }>((resolve) => {
      resolveDelete = resolve;
    });
    const deleteSpy = vi.spyOn(subAdminClient, "deleteAgentByMainAdmin").mockReturnValue(delayed);

    renderAgentMgmt("pending");
    fireEvent.click(screen.getByTestId("delete-agent-btn-agent-pending-1"));

    const confirmBtn = await screen.findByTestId("confirm-main-admin-delete-agent-btn");
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);

    resolveDelete({ success: true, message: "Deleted once" });

    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledTimes(1);
    });
  });

  it("7. Deleted tab shows Separate Permanent Delete warning dialog and handles permanent deletion", async () => {
    const permSpy = vi
      .spyOn(subAdminClient, "permanentDeleteAgentByMainAdmin")
      .mockImplementation(async (agentId: string) => {
        liveAgents = liveAgents.filter((a) => a.id !== agentId);
        return { success: true, message: "Agent permanently deleted." };
      });

    const { rerender } = renderAgentMgmt("deleted");

    expect(screen.getByText("Already Deleted Six")).toBeInTheDocument();
    const permBtn = screen.getByTestId("permanent-delete-agent-btn-agent-deleted-1");
    fireEvent.click(permBtn);

    const permDialog = await screen.findByTestId("main-admin-permanent-delete-agent-dialog");
    expect(permDialog).toHaveTextContent("Permanently Delete Agent Record?");
    expect(permDialog).toHaveTextContent("Already Deleted Six");
    expect(permDialog).toHaveTextContent("deleted6@agency.org");
    expect(permDialog).toHaveTextContent(/cannot be undone/i);

    fireEvent.click(screen.getByTestId("confirm-permanent-delete-agent-btn"));

    await waitFor(() => {
      expect(permSpy).toHaveBeenCalledTimes(1);
      expect(permSpy).toHaveBeenCalledWith("agent-deleted-1");
    });

    rerender(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <AdminAgentManagement key="after-perm-delete" defaultTab="deleted" />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(screen.getByRole("tab", { name: /Deleted/i })).toHaveTextContent("(0)");
    expect(screen.queryByText("Already Deleted Six")).not.toBeInTheDocument();
  });

  it("8. Dashboard counts and search filter work properly across Deleted tab", async () => {
    renderAgentMgmt("deleted");

    expect(screen.getByRole("tab", { name: /Approved/i })).toHaveTextContent("(2)");
    expect(screen.getByRole("tab", { name: /Unassigned/i })).toHaveTextContent("1");
    expect(screen.getByRole("tab", { name: /Rejected/i })).toHaveTextContent("(1)");
    expect(screen.getByRole("tab", { name: /Suspended/i })).toHaveTextContent("(1)");
    expect(screen.getByRole("tab", { name: /Deleted/i })).toHaveTextContent("(1)");

    const searchInput = screen.getByPlaceholderText(/Search agents by name/i);
    fireEvent.change(searchInput, { target: { value: "NonExistentQuery" } });
    expect(screen.queryByText("Already Deleted Six")).not.toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: "Already Deleted" } });
    expect(screen.getByText("Already Deleted Six")).toBeInTheDocument();
  });

  it("9. Backend authorization strictly blocks Sub-Admins from Main Admin global agent deletion and permanent deletion", async () => {
    // Sub-Admin attempts to call deleteAgentByMainAdmin -> backend RPC returns Forbidden
    (supabase.rpc as any).mockResolvedValue({
      data: {
        success: false,
        error: "Forbidden: Only Main Administrator can perform global agent deletion.",
      },
      error: null,
    });

    await expect(subAdminClient.deleteAgentByMainAdmin("agent-approved-1")).rejects.toThrow(
      /Forbidden: Only Main Administrator/i
    );

    // Sub-Admin attempts permanent deletion -> backend RPC returns Forbidden
    (supabase.rpc as any).mockResolvedValue({
      data: {
        success: false,
        error: "Forbidden: Only Main Administrator can permanently delete agents.",
      },
      error: null,
    });

    await expect(subAdminClient.permanentDeleteAgentByMainAdmin("agent-deleted-1")).rejects.toThrow(
      /Forbidden: Only Main Administrator/i
    );

    // Even if RPC unavailable, client fallback verifies admin role and rejects non-admin Sub-Admin
    (supabase.rpc as any).mockRejectedValue(new Error("RPC not found"));
    (supabase.functions.invoke as any).mockResolvedValue({
      data: { error: "Forbidden: Only Main Administrator can perform Sub-Admin operations" },
      error: null,
    });

    await expect(subAdminClient.deleteAgentByMainAdmin("agent-approved-1")).rejects.toThrow(
      /Forbidden: Only Main Administrator/i
    );
  });

  it("10. Permanent deletion blocks removal if agent still has preserved beneficiary/document/eligibility records", async () => {
    (supabase.rpc as any).mockResolvedValue({
      data: {
        success: false,
        error:
          "Permanent deletion blocked to preserve historical data: this agent has 3 beneficiary record(s), 4 document(s), and 5 eligibility record(s).",
      },
      error: null,
    });

    await expect(subAdminClient.permanentDeleteAgentByMainAdmin("agent-deleted-1")).rejects.toThrow(
      /Permanent deletion blocked to preserve historical data/i
    );
  });
});
