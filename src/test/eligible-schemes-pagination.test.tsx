import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import IndividualUserDetails from "../routes/_authenticated/users.$id";
import UserSchemeDetail from "../routes/_authenticated/users.$id.schemes.$schemeId";
import { SchemePagination } from "../components/SchemePagination";
import * as appDataHooks from "../hooks/use-app-data";

// Mock Supabase client
vi.mock("../integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: "agent-test-id" } } }),
    },
    from: vi.fn(() => ({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: null, error: null }),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      insert: vi.fn().mockResolvedValue({ error: null }),
      update: vi.fn().mockResolvedValue({ error: null }),
      upsert: vi.fn().mockResolvedValue({ error: null }),
    })),
    storage: {
      from: vi.fn(() => ({
        upload: vi.fn().mockResolvedValue({ error: null }),
        createSignedUrl: vi.fn().mockResolvedValue({ data: { signedUrl: "https://example.com/doc.pdf" }, error: null }),
        remove: vi.fn().mockResolvedValue({ error: null }),
      })),
    },
  },
}));

describe("Eligible Schemes Pagination & Filter Controls", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });
    vi.spyOn(appDataHooks, "useUser").mockReturnValue({
      data: { id: "agent-test-id", email: "agent@agency.org" } as any,
      isLoading: false,
    } as any);
  });

  const mockUser: any = {
    id: "user-pagination-test",
    full_name: "Anita Devi",
    age: 35,
    gender: "Female",
    state: "Bihar",
    district: "Patna",
    area: "Rural",
    annual_income: 60000,
    category: "General",
    is_farmer: true,
  };

  // Generate 25 distinct mock schemes with decreasing match percentages
  // Scheme 1 has 100%, Scheme 25 has 4%
  const generate25Schemes = () => {
    return Array.from({ length: 25 }, (_, idx) => {
      const num = idx + 1;
      const extraDocs = Array.from({ length: idx }, (__, dIdx) => `Document Type ${dIdx + 1}`);
      return {
        id: `scheme-${num}`,
        name: `Scheme Number ${num.toString().padStart(2, "0")}`,
        ministry: num % 2 === 0 ? "Ministry of Agriculture" : "Ministry of Rural Development",
        category: num % 3 === 0 ? "Agriculture" : num % 3 === 1 ? "Social Welfare" : "Financial Support",
        description: `Description for Scheme ${num}`,
        eligibility_criteria: { is_farmer: true, max_income: 100000 },
        required_documents: ["Aadhaar Card", ...extraDocs],
        is_active: true,
      };
    });
  };

  const mock25Schemes = generate25Schemes();

  it("1. SchemePagination component renders page numbers, current page count, page-size selector, and Prev/Next disabled states", () => {
    const onPageChange = vi.fn();
    const onPageSizeChange = vi.fn();

    const { rerender } = render(
      <SchemePagination
        currentPage={1}
        totalItems={25}
        pageSize={10}
        onPageChange={onPageChange}
        onPageSizeChange={onPageSizeChange}
        itemName="eligible schemes"
      />
    );

    // Shows count and page indicator
    expect(screen.getByTestId("pagination-count")).toHaveTextContent("Showing 1–10 of 25 eligible schemes");
    expect(screen.getByTestId("pagination-page-indicator")).toHaveTextContent("Page 1 of 3");

    // Previous is disabled on first page
    const prevBtn = screen.getByTestId("pagination-prev");
    expect(prevBtn).toBeDisabled();

    // Next is enabled
    const nextBtn = screen.getByTestId("pagination-next");
    expect(nextBtn).toBeEnabled();

    // Clicking Next calls onPageChange with 2
    fireEvent.click(nextBtn);
    expect(onPageChange).toHaveBeenCalledWith(2);

    // Re-render on page 3 (last page)
    rerender(
      <SchemePagination
        currentPage={3}
        totalItems={25}
        pageSize={10}
        onPageChange={onPageChange}
        onPageSizeChange={onPageSizeChange}
        itemName="eligible schemes"
      />
    );

    expect(screen.getByTestId("pagination-count")).toHaveTextContent("Showing 21–25 of 25 eligible schemes");
    expect(screen.getByTestId("pagination-page-indicator")).toHaveTextContent("Page 3 of 3");

    // On last page, Next is disabled and Prev is enabled
    expect(screen.getByTestId("pagination-next")).toBeDisabled();
    expect(screen.getByTestId("pagination-prev")).toBeEnabled();

    // Clicking Prev calls onPageChange with 2
    fireEvent.click(screen.getByTestId("pagination-prev"));
    expect(onPageChange).toHaveBeenCalledWith(2);
  });

  it("2. Displays 10 schemes per page by default in IndividualUserDetails when 25 eligible schemes exist", async () => {
    vi.spyOn(appDataHooks, "useManagedUser").mockReturnValue({
      data: mockUser,
      isLoading: false,
    } as any);

    vi.spyOn(appDataHooks, "useBeneficiaryDocuments").mockReturnValue({
      data: [{ id: "doc-1", doc_type: "Aadhaar Card", file_name: "aadhaar.pdf", status: "Verified" }],
      isLoading: false,
    } as any);

    vi.spyOn(appDataHooks, "useSchemes").mockReturnValue({
      data: mock25Schemes,
      isLoading: false,
    } as any);

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/agent/users/user-pagination-test"]}>
          <Routes>
            <Route path="/agent/users/:userId" element={<IndividualUserDetails />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    const cardsList = screen.getByTestId("eligible-schemes-list");
    const renderedCardHeadings = cardsList.querySelectorAll("h3");
    // Exactly 10 schemes should be rendered on page 1 by default
    expect(renderedCardHeadings.length).toBe(10);

    // Pagination controls are present
    expect(screen.getByTestId("scheme-pagination")).toBeInTheDocument();
    expect(screen.getByTestId("pagination-count")).toHaveTextContent("Showing 1–10 of 25 eligible schemes");
    expect(screen.getByTestId("pagination-page-indicator")).toHaveTextContent("Page 1 of 3");

    // Prev disabled on page 1
    expect(screen.getByTestId("pagination-prev")).toBeDisabled();
    expect(screen.getByTestId("pagination-next")).toBeEnabled();
  });

  it("3. Navigating to page 2 renders schemes 11 through 20 and enables Previous button", async () => {
    vi.spyOn(appDataHooks, "useManagedUser").mockReturnValue({
      data: mockUser,
      isLoading: false,
    } as any);

    vi.spyOn(appDataHooks, "useBeneficiaryDocuments").mockReturnValue({
      data: [{ id: "doc-1", doc_type: "Aadhaar Card", file_name: "aadhaar.pdf", status: "Verified" }],
      isLoading: false,
    } as any);

    vi.spyOn(appDataHooks, "useSchemes").mockReturnValue({
      data: mock25Schemes,
      isLoading: false,
    } as any);

    // Launch directly with ?page=2
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/agent/users/user-pagination-test?page=2"]}>
          <Routes>
            <Route path="/agent/users/:userId" element={<IndividualUserDetails />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    const cardsList = screen.getByTestId("eligible-schemes-list");
    const renderedCardHeadings = cardsList.querySelectorAll("h3");
    expect(renderedCardHeadings.length).toBe(10);

    expect(screen.getByTestId("pagination-count")).toHaveTextContent("Showing 11–20 of 25 eligible schemes");
    expect(screen.getByTestId("pagination-page-indicator")).toHaveTextContent("Page 2 of 3");

    // Both Prev and Next are enabled on page 2 of 3
    expect(screen.getByTestId("pagination-prev")).toBeEnabled();
    expect(screen.getByTestId("pagination-next")).toBeEnabled();
  });

  it("4. Page size selector changes page size (e.g. 20 per page) and updates displayed schemes count", async () => {
    vi.spyOn(appDataHooks, "useManagedUser").mockReturnValue({
      data: mockUser,
      isLoading: false,
    } as any);

    vi.spyOn(appDataHooks, "useBeneficiaryDocuments").mockReturnValue({
      data: [{ id: "doc-1", doc_type: "Aadhaar Card", file_name: "aadhaar.pdf", status: "Verified" }],
      isLoading: false,
    } as any);

    vi.spyOn(appDataHooks, "useSchemes").mockReturnValue({
      data: mock25Schemes,
      isLoading: false,
    } as any);

    // Launch with ?pageSize=20
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/agent/users/user-pagination-test?pageSize=20"]}>
          <Routes>
            <Route path="/agent/users/:userId" element={<IndividualUserDetails />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    const cardsList = screen.getByTestId("eligible-schemes-list");
    const renderedCardHeadings = cardsList.querySelectorAll("h3");
    // 20 schemes rendered on page 1
    expect(renderedCardHeadings.length).toBe(20);

    expect(screen.getByTestId("pagination-count")).toHaveTextContent("Showing 1–20 of 25 eligible schemes");
    expect(screen.getByTestId("pagination-page-indicator")).toHaveTextContent("Page 1 of 2");
  });

  it("5. Sorting applies across the complete dataset before slicing for pagination", async () => {
    vi.spyOn(appDataHooks, "useManagedUser").mockReturnValue({
      data: mockUser,
      isLoading: false,
    } as any);

    vi.spyOn(appDataHooks, "useBeneficiaryDocuments").mockReturnValue({
      data: [{ id: "doc-1", doc_type: "Aadhaar Card", file_name: "aadhaar.pdf", status: "Verified" }],
      isLoading: false,
    } as any);

    vi.spyOn(appDataHooks, "useSchemes").mockReturnValue({
      data: mock25Schemes,
      isLoading: false,
    } as any);

    // Default: highest to lowest
    const { unmount } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/agent/users/user-pagination-test"]}>
          <Routes>
            <Route path="/agent/users/:userId" element={<IndividualUserDetails />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    let cardsList = screen.getByTestId("eligible-schemes-list");
    let headings = Array.from(cardsList.querySelectorAll("h3")).map((h) => h.textContent?.trim());
    // Highest match % scheme is Scheme Number 01
    expect(headings[0]).toBe("Scheme Number 01");

    unmount();

    // Now test lowest to highest: sort=lowest
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/agent/users/user-pagination-test?sort=lowest"]}>
          <Routes>
            <Route path="/agent/users/:userId" element={<IndividualUserDetails />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    cardsList = screen.getByTestId("eligible-schemes-list");
    headings = Array.from(cardsList.querySelectorAll("h3")).map((h) => h.textContent?.trim());
    // Lowest match % scheme across all 25 schemes is Scheme Number 25, which should appear FIRST on page 1
    expect(headings[0]).toBe("Scheme Number 25");
  });

  it("6. Search and Category filters filter the complete dataset before pagination, updating total counts", async () => {
    vi.spyOn(appDataHooks, "useManagedUser").mockReturnValue({
      data: mockUser,
      isLoading: false,
    } as any);

    vi.spyOn(appDataHooks, "useBeneficiaryDocuments").mockReturnValue({
      data: [{ id: "doc-1", doc_type: "Aadhaar Card", file_name: "aadhaar.pdf", status: "Verified" }],
      isLoading: false,
    } as any);

    vi.spyOn(appDataHooks, "useSchemes").mockReturnValue({
      data: mock25Schemes,
      isLoading: false,
    } as any);

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/agent/users/user-pagination-test"]}>
          <Routes>
            <Route path="/agent/users/:userId" element={<IndividualUserDetails />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    const searchInput = screen.getByTestId("scheme-search-input");
    expect(searchInput).toBeInTheDocument();

    // Filter by specific scheme name
    fireEvent.change(searchInput, { target: { value: "Scheme Number 05" } });

    // Should only show 1 matching scheme
    const cardsList = screen.getByTestId("eligible-schemes-list");
    const headings = Array.from(cardsList.querySelectorAll("h3")).map((h) => h.textContent?.trim());
    expect(headings.length).toBe(1);
    expect(headings[0]).toBe("Scheme Number 05");
    expect(screen.getByTestId("pagination-count")).toHaveTextContent("Showing 1–1 of 1 eligible schemes");

    // Filter by non-existent query -> should show empty state with Clear Filters button
    fireEvent.change(searchInput, { target: { value: "NonExistentSchemeXYZ" } });
    expect(screen.getByTestId("empty-filter-state")).toBeInTheDocument();
    expect(screen.getByText("No Schemes Match Your Filters")).toBeInTheDocument();

    // Click Clear Filters
    const clearBtn = screen.getByRole("button", { name: /Clear Filters/i });
    fireEvent.click(clearBtn);

    // Full 10 items on page 1 restored
    expect(screen.getByTestId("eligible-schemes-list")).toBeInTheDocument();
    expect(screen.getByTestId("pagination-count")).toHaveTextContent("Showing 1–10 of 25 eligible schemes");
  });

  it("7. Scheme card preserves page and tab when navigating to Scheme Details and Back to Results restores them", () => {
    vi.spyOn(appDataHooks, "useManagedUser").mockReturnValue({
      data: mockUser,
      isLoading: false,
    } as any);

    vi.spyOn(appDataHooks, "useBeneficiaryDocuments").mockReturnValue({
      data: [{ id: "doc-1", doc_type: "Aadhaar Card", file_name: "aadhaar.pdf", status: "Verified" }],
      isLoading: false,
    } as any);

    vi.spyOn(appDataHooks, "useSchemes").mockReturnValue({
      data: mock25Schemes,
      isLoading: false,
    } as any);

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/agent/users/user-pagination-test/schemes/scheme-1?tab=needs_info&page=2&pageSize=20"]}>
          <Routes>
            <Route path="/agent/users/:userId/schemes/:schemeId" element={<UserSchemeDetail />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    const backButtons = screen.getAllByRole("link", { name: /Back to Results/i });
    expect(backButtons.length).toBeGreaterThan(0);
    // Back URL must restore tab=needs_info, page=2, and pageSize=20
    const href = backButtons[0].getAttribute("href");
    expect(href).toContain("tab=needs_info");
    expect(href).toContain("page=2");
    expect(href).toContain("pageSize=20");
  });
});
