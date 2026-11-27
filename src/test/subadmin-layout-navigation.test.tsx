import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Layout from "../routes/_authenticated/route";
import SubAdminDashboard from "../routes/_authenticated/subadmin";
import { supabase } from "../integrations/supabase/client";
import * as appDataHooks from "../hooks/use-app-data";
import * as agentDataHooks from "../hooks/use-agent-data";

// Mock Supabase
vi.mock("../integrations/supabase/client", () => ({
  supabase: {
    auth: {
      signOut: vi.fn().mockResolvedValue({ error: null }),
      getUser: vi.fn(),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    },
    from: vi.fn(),
    rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
  },
}));

describe("Sub-Admin Dashboard Layout and Page-Based Navigation", () => {
  let queryClient: QueryClient;

  const mockUser = {
    id: "subadmin-user-1",
    email: "subadmin@organization.org",
  };

  const mockSubAdminProfile = {
    id: "subadmin-user-1",
    full_name: "Anita Deshmukh",
    email: "subadmin@organization.org",
    mobile: "9876543210",
    organization_name: "Apex Rural Foundation",
    designation: "Zonal Director",
    avatar_url: null,
    is_active: true,
  };

  const mockAgents = [
    {
      id: "agent-1",
      full_name: "Ramesh Pawar",
      email: "ramesh@agency.org",
      agency_name: "Pawar Seva Kendra",
      mobile: "9811111111",
      district: "Pune",
      state: "Maharashtra",
      status: "approved",
      sub_admin_id: "subadmin-user-1",
      created_at: new Date(Date.now() - 3600000).toISOString(),
    },
    {
      id: "agent-2",
      full_name: "Sunita Kadam",
      email: "sunita@agency.org",
      agency_name: "Kadam Welfare",
      mobile: "9822222222",
      district: "Satara",
      state: "Maharashtra",
      status: "pending",
      sub_admin_id: "subadmin-user-1",
      email_verified: true,
      created_at: new Date().toISOString(),
    },
  ];

  const mockBeneficiaries = [
    {
      id: "ben-1",
      full_name: "Kisan Bapu",
      mobile: "9833333333",
      category: "OBC",
      gender: "Male",
      age: 45,
      area: "Rural",
      district: "Pune",
      state: "Maharashtra",
      agent_id: "agent-1",
      created_at: new Date().toISOString(),
    },
    {
      id: "ben-2",
      full_name: "Lata Patil",
      mobile: "9844444444",
      category: "General",
      gender: "Female",
      age: 38,
      area: "Urban",
      district: "Satara",
      state: "Maharashtra",
      agent_id: "agent-1",
      created_at: new Date().toISOString(),
    },
  ];

  const mockNotifications = [
    {
      id: "notif-1",
      user_id: "subadmin-user-1",
      title: "New Agent Application",
      message: "Sunita Kadam applied to join Apex Rural Foundation.",
      is_read: false,
      type: "agent_application",
      created_at: new Date().toISOString(),
    },
    {
      id: "notif-2",
      user_id: "subadmin-user-1",
      title: "System Update",
      message: "Portal guidelines updated.",
      is_read: true,
      type: "system",
      created_at: new Date().toISOString(),
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });

    vi.spyOn(appDataHooks, "useUser").mockReturnValue({ data: mockUser, isLoading: false } as any);
    vi.spyOn(appDataHooks, "useIsAdmin").mockReturnValue({ data: false, isLoading: false } as any);
    vi.spyOn(appDataHooks, "useIsSubAdmin").mockReturnValue({ data: true, isLoading: false } as any);
    vi.spyOn(appDataHooks, "useSubAdminProfile").mockReturnValue({
      data: mockSubAdminProfile,
      isLoading: false,
    } as any);

    vi.spyOn(agentDataHooks, "useSubAdminAgents").mockReturnValue({
      data: mockAgents,
      isLoading: false,
      refetch: vi.fn(),
    } as any);

    vi.spyOn(agentDataHooks, "useNotifications").mockReturnValue({
      data: mockNotifications,
      isLoading: false,
      refetch: vi.fn(),
    } as any);

    vi.spyOn(agentDataHooks, "useSubAdminApprovalHistory").mockReturnValue({
      data: [],
      isLoading: false,
    } as any);

    (supabase.from as any).mockImplementation((table: string) => {
      if (table === "managed_users") {
        return {
          select: vi.fn().mockReturnValue({
            in: vi.fn().mockReturnValue({
              order: vi.fn().mockResolvedValue({ data: mockBeneficiaries, error: null }),
            }),
          }),
        };
      }
      if (table === "user_scheme_matches") {
        return {
          select: vi.fn().mockReturnValue({
            in: vi.fn().mockResolvedValue({ count: 5, error: null }),
          }),
        };
      }
      if (table === "notifications") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              order: vi.fn().mockResolvedValue({ data: mockNotifications, error: null }),
            }),
          }),
          update: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ error: null }),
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

  const renderWithRouter = (initialPath = "/sub-admin") => {
    const rendered = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[initialPath]}>
          <Routes>
            <Route element={<Layout />}>
              <Route path="/sub-admin" element={<SubAdminDashboard defaultTab="overview" />} />
              <Route path="/sub-admin/overview" element={<SubAdminDashboard defaultTab="overview" />} />
              <Route path="/sub-admin/approvals" element={<SubAdminDashboard defaultTab="approvals" />} />
              <Route path="/sub-admin/agents" element={<SubAdminDashboard defaultTab="agents" />} />
              <Route path="/sub-admin/beneficiaries" element={<SubAdminDashboard defaultTab="beneficiaries" />} />
              <Route path="/sub-admin/performance" element={<SubAdminDashboard defaultTab="performance" />} />
              <Route path="/sub-admin/reports" element={<SubAdminDashboard defaultTab="reports" />} />
              <Route path="/sub-admin/profile" element={<SubAdminDashboard defaultTab="profile" />} />
              <Route path="/sub-admin/settings" element={<SubAdminDashboard defaultTab="profile" />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    const sidebar = document.querySelector("aside nav") as HTMLElement;
    const main = document.querySelector("main") as HTMLElement;

    return { ...rendered, sidebar, main };
  };

  it("1. Sidebar displays all 7 Sub-Admin navigation items, excludes Notifications, and highlights active item", async () => {
    const { sidebar } = renderWithRouter("/sub-admin");

    // Check all 7 active sidebar items are present in desktop sidebar
    expect(within(sidebar).getByRole("link", { name: /^Overview/i })).toBeInTheDocument();
    expect(within(sidebar).getByRole("link", { name: /Agent Approval Requests/i })).toBeInTheDocument();
    expect(within(sidebar).getByRole("link", { name: /My Agents/i })).toBeInTheDocument();
    expect(within(sidebar).getByRole("link", { name: /Beneficiaries/i })).toBeInTheDocument();
    expect(within(sidebar).getByRole("link", { name: /Agent Performance/i })).toBeInTheDocument();
    expect(within(sidebar).getByRole("link", { name: /^Reports/i })).toBeInTheDocument();
    expect(within(sidebar).getByRole("link", { name: /Profile & Settings/i })).toBeInTheDocument();

    // Verify Notifications is NOT present in the Sub-Admin navigation
    expect(within(sidebar).queryByRole("link", { name: /Notifications/i })).not.toBeInTheDocument();

    // The Overview item should have the active highlighting class
    const overviewLink = within(sidebar).getByRole("link", { name: /^Overview/i });
    expect(overviewLink.className).toContain("bg-sidebar-accent");
    expect(overviewLink.className).toContain("font-semibold");
  });

  it("2. Does NOT render a duplicate navigation tab list in the main dashboard content area", async () => {
    const { main } = renderWithRouter("/sub-admin");

    // Breadcrumb displays Sub-Admin Portal > Overview
    const breadcrumb = screen.getByTestId("subadmin-breadcrumb");
    expect(breadcrumb).toHaveTextContent("Sub-Admin Portal");
    expect(breadcrumb).toHaveTextContent("Overview");

    // Verify there are no duplicate horizontal navigation tab buttons in the content area
    const buttons = within(main).queryAllByRole("button");
    const tabNavButtons = buttons.filter(
      (btn) =>
        btn.textContent?.includes("Overview") ||
        btn.textContent?.includes("Approvals") ||
        btn.textContent?.includes("Beneficiary Directory")
    );
    expect(tabNavButtons.length).toBe(0);
  });

  it("3. Navigating to Overview shows summary KPI cards and activity without repeating full tables", async () => {
    const { main } = renderWithRouter("/sub-admin");

    // Overview KPIs
    expect(within(main).getByText("Assigned Agents")).toBeInTheDocument();
    expect(within(main).getByText("Active Agents")).toBeInTheDocument();
    expect(within(main).getByText("Pending Approvals")).toBeInTheDocument();
    expect(within(main).getByText("Eligibility Checks")).toBeInTheDocument();

    // Summary sections
    expect(within(main).getByText("Recent Agent Activity")).toBeInTheDocument();
    expect(within(main).getByText("Recent Citizen Enrollments")).toBeInTheDocument();

    // Quick shortcuts
    expect(within(main).getByRole("link", { name: /Review Approvals/i })).toBeInTheDocument();
    expect(within(main).getByRole("link", { name: /Manage Agents/i })).toBeInTheDocument();
  });

  it("4. Navigating to /sub-admin/approvals displays the dedicated Agent Approval Requests page", async () => {
    const { sidebar, main } = renderWithRouter("/sub-admin/approvals");

    // Heading & Breadcrumb
    const breadcrumb = screen.getByTestId("subadmin-breadcrumb");
    expect(breadcrumb).toHaveTextContent("Agent Approval Requests");
    expect(within(main).getByText("Pending Agent Approvals")).toBeInTheDocument();

    // Shows pending agent Sunita Kadam with Approve, Reject, Delete actions
    expect(within(main).getByText("Sunita Kadam")).toBeInTheDocument();
    expect(within(main).getByRole("button", { name: /Approve/i })).toBeInTheDocument();
    expect(within(main).getByRole("button", { name: /Reject/i })).toBeInTheDocument();

    // Highlight in sidebar
    const approvalsLink = within(sidebar).getByRole("link", { name: /Agent Approval Requests/i });
    expect(approvalsLink.className).toContain("bg-sidebar-accent");
  });

  it("5. Navigating to /sub-admin/agents displays the dedicated My Agents page", async () => {
    const { sidebar, main } = renderWithRouter("/sub-admin/agents");

    // Heading & Breadcrumb
    const breadcrumb = screen.getByTestId("subadmin-breadcrumb");
    expect(breadcrumb).toHaveTextContent("My Agents");

    // Shows approved agent Ramesh Pawar with Suspend and Delete actions
    expect(within(main).getByText("Ramesh Pawar")).toBeInTheDocument();
    expect(within(main).getByRole("button", { name: /Suspend/i })).toBeInTheDocument();
    expect(within(main).getByRole("button", { name: /Delete/i })).toBeInTheDocument();

    // Highlight in sidebar
    const agentsLink = within(sidebar).getByRole("link", { name: /My Agents/i });
    expect(agentsLink.className).toContain("bg-sidebar-accent");
  });

  it("6. Navigating to /sub-admin/beneficiaries displays the dedicated Beneficiary Directory page", async () => {
    const { sidebar, main } = renderWithRouter("/sub-admin/beneficiaries");

    // Heading & Breadcrumb
    const breadcrumb = screen.getByTestId("subadmin-breadcrumb");
    expect(breadcrumb).toHaveTextContent("Beneficiaries");

    // Shows registered citizen records
    await waitFor(() => {
      expect(within(main).getByText("Kisan Bapu")).toBeInTheDocument();
      expect(within(main).getByText("Lata Patil")).toBeInTheDocument();
    });

    // Highlight in sidebar
    const benLink = within(sidebar).getByRole("link", { name: /Beneficiaries/i });
    expect(benLink.className).toContain("bg-sidebar-accent");
  });

  it("7. Navigating to /sub-admin/performance displays the dedicated Agent Performance page", async () => {
    const { sidebar, main } = renderWithRouter("/sub-admin/performance");

    // Heading & Breadcrumb
    const breadcrumb = screen.getByTestId("subadmin-breadcrumb");
    expect(breadcrumb).toHaveTextContent("Agent Performance");

    expect(within(main).getByText("Agent Performance Leaderboard")).toBeInTheDocument();
    expect(within(main).getByText("Active Field Agents")).toBeInTheDocument();

    // Highlight in sidebar
    const perfLink = within(sidebar).getByRole("link", { name: /Agent Performance/i });
    expect(perfLink.className).toContain("bg-sidebar-accent");
  });

  it("8. Navigating to /sub-admin/reports displays demographic breakdowns and district coverage", async () => {
    const { sidebar, main } = renderWithRouter("/sub-admin/reports");

    // Heading & Breadcrumb
    const breadcrumb = screen.getByTestId("subadmin-breadcrumb");
    expect(breadcrumb).toHaveTextContent("Reports");

    expect(within(main).getByText("Category Distribution")).toBeInTheDocument();
    expect(within(main).getByText("Gender Representation")).toBeInTheDocument();
    expect(within(main).getByText("Area Demographics")).toBeInTheDocument();
    expect(within(main).getByText("District Coverage & Beneficiaries")).toBeInTheDocument();

    // Highlight in sidebar
    const reportsLink = within(sidebar).getByRole("link", { name: /^Reports/i });
    expect(reportsLink.className).toContain("bg-sidebar-accent");
  });

  it("9. Notifications is completely removed from the Sub-Admin sidebar navigation and dashboard", async () => {
    const { sidebar, main } = renderWithRouter("/sub-admin");

    // Notifications must not exist in sidebar
    expect(within(sidebar).queryByRole("link", { name: /Notifications/i })).not.toBeInTheDocument();
    expect(within(sidebar).queryByText(/Notifications/i)).not.toBeInTheDocument();

    // Notifications must not exist in dashboard main content
    expect(within(main).queryByText(/Notifications/i)).not.toBeInTheDocument();
  });

  it("10. Navigating to /sub-admin/profile displays the Profile & Settings form", async () => {
    const { sidebar, main } = renderWithRouter("/sub-admin/profile");

    // Heading & Breadcrumb
    const breadcrumb = screen.getByTestId("subadmin-breadcrumb");
    expect(breadcrumb).toHaveTextContent("Profile & Settings");

    expect(within(main).getByText("Sub-Admin Profile Settings")).toBeInTheDocument();
    expect(within(main).getByDisplayValue("Anita Deshmukh")).toBeInTheDocument();
    expect(within(main).getByDisplayValue("Apex Rural Foundation")).toBeInTheDocument();
    expect(within(main).getByRole("button", { name: /Save Profile Changes/i })).toBeInTheDocument();

    // Highlight in sidebar
    const profileLink = within(sidebar).getByRole("link", { name: /Profile & Settings/i });
    expect(profileLink.className).toContain("bg-sidebar-accent");
  });

  it("11. Clicking a sidebar link navigates to that dedicated page directly", async () => {
    const { sidebar, main } = renderWithRouter("/sub-admin");

    // Initially on Overview
    expect(within(main).getByText("Recent Agent Activity")).toBeInTheDocument();

    // Click on "Agent Approval Requests" sidebar link
    const approvalsLink = within(sidebar).getByRole("link", { name: /Agent Approval Requests/i });
    fireEvent.click(approvalsLink);

    // Now should be on approvals page
    expect(within(main).getByText("Pending Agent Approvals")).toBeInTheDocument();
    expect(within(main).queryByText("Recent Agent Activity")).not.toBeInTheDocument();
  });
});
