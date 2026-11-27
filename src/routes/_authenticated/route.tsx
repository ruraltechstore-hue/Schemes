import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, useCallback } from "react";
import { Link, Outlet, useNavigate, useLocation } from "react-router-dom";
import {
  LayoutDashboard,
  User,
  FileText,
  BadgeCheck,
  Library,
  ClipboardList,
  Settings,
  LogOut,
  ShieldCheck,
  Menu,
  UserPlus,
  Users,
  UploadCloud,
  CheckCircle2,
  FileBarChart,
  UserCheck,
  Clock,
  XCircle,
  AlertTriangle,
  RotateCw,
  Building2,
  TrendingUp,
  Bell,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Logo } from "@/components/Logo";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useUser, useProfile, useIsAdmin, useIsSubAdmin, useSubAdminProfile } from "@/hooks/use-app-data";
import { useAgentProfile, useSubAdminAgents } from "@/hooks/use-agent-data";
import { getInitials } from "@/lib/profile-helpers";
import { useInactivityTimeout } from "@/hooks/use-inactivity-timeout";
import { SessionTimeoutWarningDialog } from "@/components/SessionTimeoutWarningDialog";

export default Layout;

const agentNav = [
  { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { to: "/users/new", label: "Add New User", icon: UserPlus },
  { to: "/users", label: "All Users", icon: Users },
  { to: "/eligible", label: "Check Scheme Eligibility", icon: BadgeCheck },
  { to: "/reports", label: "Reports", icon: FileBarChart },
  { to: "/profile", label: "Agent Profile", icon: UserCheck },
  { to: "/settings", label: "Settings", icon: Settings },
];

const adminNav = [
  { to: "/admin", label: "Dashboard", icon: LayoutDashboard },
  { to: "/admin?tab=subadmins", label: "Sub-Admin Management", icon: ShieldCheck },
  { to: "/admin?tab=agents", label: "Agent Management", icon: Users },
  { to: "/schemes", label: "All Schemes", icon: Library },
  { to: "/admin/profile", label: "Profile", icon: User },
];

const subAdminNav = [
  { to: "/sub-admin", label: "Overview", icon: LayoutDashboard },
  { to: "/sub-admin/approvals", label: "Agent Approval Requests", icon: ShieldCheck },
  { to: "/sub-admin/agents", label: "My Agents", icon: Users },
  { to: "/sub-admin/beneficiaries", label: "Beneficiaries", icon: FileText },
  { to: "/sub-admin/performance", label: "Agent Performance", icon: TrendingUp },
  { to: "/sub-admin/reports", label: "Reports", icon: FileBarChart },
  { to: "/sub-admin/profile", label: "Profile & Settings", icon: User },
];

function SideNav({ onNavigate }: { onNavigate?: () => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const { data: isAdmin } = useIsAdmin();
  const { data: isSubAdmin } = useIsSubAdmin();
  const { data: user } = useUser();
  const { data: myAgents = [] } = useSubAdminAgents(user?.id);
  const pendingApprovalsCount = myAgents.filter((a) => a.status === "pending" && a.email_verified !== false).length;
  const [isLogoutDialogOpen, setIsLogoutDialogOpen] = useState(false);

  const confirmLogout = async () => {
    try {
      localStorage.setItem("scheme_compass_agent_logout_event", String(Date.now()));
      localStorage.removeItem("scheme_compass_agent_last_activity");
    } catch {
      // ignore
    }
    await qc.cancelQueries();
    qc.clear();
    await supabase.auth.signOut();
    navigate("/auth", { replace: true });
  };

  const isItemActive = (to: string) => {
    const currentPath = location.pathname;
    const currentSearch = location.search;
    const searchTab = new URLSearchParams(currentSearch).get("tab");

    if (to === "/sub-admin") {
      return (
        (currentPath === "/sub-admin" && (!searchTab || searchTab === "overview")) ||
        currentPath === "/sub-admin/overview"
      );
    }

    if (to.startsWith("/sub-admin/")) {
      const section = to.replace("/sub-admin/", "");
      if (currentPath === to) return true;
      if (currentPath === "/sub-admin" && searchTab === section) return true;
      if (section === "profile" && (currentPath === "/sub-admin/settings" || searchTab === "settings")) {
        return true;
      }
      return false;
    }

    if (to.includes("?")) {
      const [path, query] = to.split("?");
      return currentPath === path && currentSearch.includes(query);
    }

    return currentPath === to;
  };

  const navItems = isAdmin ? adminNav : isSubAdmin ? subAdminNav : agentNav;

  return (
    <div className="flex h-full flex-col bg-sidebar p-4">
      <div className="mb-6 px-2">
        <Logo light />
      </div>
      <nav className="flex-1 space-y-1">
        {navItems.map((n) => {
          const active = isItemActive(n.to);
          return (
            <Link
              key={n.to}
              to={n.to}
              className={`flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors ${
                active
                  ? "bg-sidebar-accent text-sidebar-accent-foreground font-semibold shadow-xs"
                  : "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
              }`}
              onClick={onNavigate}
            >
              <n.icon className={`h-4 w-4 shrink-0 ${active ? "text-sidebar-primary" : ""}`} />
              <span className="flex-1 truncate">{n.label}</span>
              {n.to === "/sub-admin/approvals" && pendingApprovalsCount > 0 && (
                <Badge className="ml-auto bg-amber-500 text-white font-bold text-[10px] px-1.5 py-0 h-4 min-w-4 flex items-center justify-center rounded-full">
                  {pendingApprovalsCount}
                </Badge>
              )}
            </Link>
          );
        })}
      </nav>
      <button
        onClick={() => setIsLogoutDialogOpen(true)}
        className="flex items-center gap-3 rounded-md px-3 py-2 text-sm text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground transition-colors"
        data-testid="logout-button"
      >
        <LogOut className="h-4 w-4" />
        Logout
      </button>

      {/* Logout Confirmation Dialog */}
      <AlertDialog open={isLogoutDialogOpen} onOpenChange={setIsLogoutDialogOpen}>
        <AlertDialogContent data-testid="logout-confirm-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <LogOut className="h-5 w-5 text-muted-foreground" />
              Log out from your account?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to log out? You will need to sign in again to access the portal.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmLogout}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              data-testid="confirm-logout-button"
            >
              Log Out
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function Layout() {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const { data: user, isLoading: userLoading } = useUser();
  const { data: profile } = useProfile();
  const { data: isAdmin, isLoading: adminLoading } = useIsAdmin();
  const { data: isSubAdmin, isLoading: subAdminLoading } = useIsSubAdmin();
  const { data: subAdminProfile } = useSubAdminProfile(user?.id);
  const {
    data: agentProfile,
    isLoading: agentLoading,
    refetch: refetchAgent,
  } = useAgentProfile(user?.id);
  const navigate = useNavigate();

  useEffect(() => {
    if (!userLoading && !user) {
      navigate("/auth", { replace: true });
    }
  }, [user, userLoading, navigate]);

  const logout = async () => {
    try {
      localStorage.setItem("scheme_compass_agent_logout_event", String(Date.now()));
      localStorage.removeItem("scheme_compass_agent_last_activity");
    } catch {
      // ignore
    }
    await qc.cancelQueries();
    qc.clear();
    await supabase.auth.signOut();
    navigate("/auth", { replace: true });
  };

  const isApprovedAgent = !!user && !isAdmin && !isSubAdmin && agentProfile?.status === "approved" && !!agentProfile?.sub_admin_id;

  const handleInactivityLogout = useCallback(async () => {
    try {
      sessionStorage.setItem(
        "inactivity_logout_message",
        "Your session has expired due to 10 minutes of inactivity. Please log in again.",
      );
    } catch {
      // ignore
    }

    await qc.cancelQueries();
    qc.clear();
    await supabase.auth.signOut();
    navigate("/auth", {
      replace: true,
      state: {
        sessionExpired: true,
        message: "Your session has expired due to 10 minutes of inactivity. Please log in again.",
      },
    });
  }, [qc, navigate]);

  const { showWarning, stayLoggedIn } = useInactivityTimeout({
    enabled: isApprovedAgent,
    onTimeout: handleInactivityLogout,
  });

  if (
    userLoading ||
    adminLoading ||
    subAdminLoading ||
    (!isAdmin && !isSubAdmin && agentLoading && typeof supabase?.from === "function")
  ) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
          <p className="text-sm text-muted-foreground">Checking authentication & permissions...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return null;
  }

  // Deactivated Sub-Admin access block
  if (isSubAdmin && subAdminProfile && (subAdminProfile.is_active === false || (subAdminProfile as any).is_deleted === true)) {
    return (
      <div className="min-h-screen bg-muted/20 flex flex-col items-center justify-center p-4">
        <div className="tricolor-bar h-1 w-full fixed top-0 left-0" />
        <div className="max-w-md w-full rounded-2xl border bg-card p-6 md:p-8 shadow-card text-center space-y-5">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-red-100 text-destructive">
            <AlertTriangle className="h-9 w-9" />
          </div>
          <div>
            <h2 className="text-2xl font-bold text-foreground">Sub-Admin Account Deactivated</h2>
            <p className="mt-2 text-sm text-destructive bg-destructive/10 rounded-lg p-3 border border-destructive/20 font-medium">
              Your Sub-Admin account for {subAdminProfile.organization_name} has been deactivated or deleted by the Main Administrator.
            </p>
          </div>
          <p className="text-xs text-muted-foreground">
            You cannot manage agents or view platform data while your account is deactivated. Please contact the Main Administrator for reactivation.
          </p>
          <Button variant="default" className="w-full" onClick={logout}>
            <LogOut className="h-4 w-4 mr-2" />
            Logout
          </Button>
        </div>
      </div>
    );
  }

  // Role-based Access Control Check:
  // Administrators and Sub-Admins bypass agent approval and proceed directly.
  // For non-admin agents: enforce pending, rejected, and suspended states.
  if (!isAdmin && !isSubAdmin && agentProfile) {
    const status = agentProfile.status;

    if (status === "unverified" || agentProfile.email_verified === false) {
      return (
        <div className="min-h-screen bg-muted/20 flex flex-col items-center justify-center p-4">
          <div className="tricolor-bar h-1 w-full fixed top-0 left-0" />
          <div className="max-w-md w-full rounded-2xl border bg-card p-6 md:p-8 shadow-card text-center space-y-5">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-blue-100 text-blue-600">
              <ShieldCheck className="h-9 w-9" />
            </div>
            <div>
              <h2 className="text-2xl font-bold text-foreground">Email Verification Required</h2>
              <p className="mt-2 text-sm text-blue-900 bg-blue-50 rounded-lg p-3 border border-blue-200 font-medium">
                Your email has not been verified. Please verify your email with the 6-digit OTP code
                to complete registration.
              </p>
            </div>
            <p className="text-xs text-muted-foreground">
              Admin approval requests are only generated after successful email OTP verification.
              Once verified, your application will be submitted to the platform administrator.
            </p>
            <div className="flex flex-col gap-2.5 pt-2">
              <Button className="w-full" asChild>
                <Link to="/register">Complete Email Verification</Link>
              </Button>
              <Button variant="ghost" className="w-full text-muted-foreground" onClick={logout}>
                Sign Out
              </Button>
            </div>
          </div>
        </div>
      );
    }

    if (status === "pending") {
      return (
        <div className="min-h-screen bg-muted/20 flex flex-col items-center justify-center p-4">
          <div className="tricolor-bar h-1 w-full fixed top-0 left-0" />
          <div className="max-w-md w-full rounded-2xl border bg-card p-6 md:p-8 shadow-card text-center space-y-5">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-amber-100 text-amber-600">
              <Clock className="h-9 w-9 animate-pulse" />
            </div>
            <div>
              <h2 className="text-2xl font-bold text-foreground">Registration Submitted</h2>
              <p className="mt-2 text-sm text-amber-900 bg-amber-50 rounded-lg p-3 border border-amber-200 font-medium">
                Your agent registration has been submitted. Please wait for admin approval.
              </p>
            </div>
            <div className="rounded-xl border bg-muted/30 p-4 text-left text-xs space-y-2">
              <div className="flex justify-between border-b pb-1.5">
                <span className="text-muted-foreground">Agent Name:</span>
                <span className="font-semibold">
                  {agentProfile?.full_name || profile?.full_name || user.email}
                </span>
              </div>
              <div className="flex justify-between border-b pb-1.5">
                <span className="text-muted-foreground">Agency:</span>
                <span className="font-semibold">
                  {agentProfile?.agency_name || "Agent Partner"}
                </span>
              </div>
              <div className="flex justify-between border-b pb-1.5">
                <span className="text-muted-foreground">Email:</span>
                <span className="font-semibold">{user.email}</span>
              </div>
              <div className="flex justify-between items-center pt-0.5">
                <span className="text-muted-foreground">Status:</span>
                <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-amber-100 text-amber-800 border border-amber-300">
                  Pending Admin Approval
                </span>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              Our administrative team is reviewing your agent profile. Once approved, you will have
              immediate access to the Agent Dashboard and beneficiary management.
            </p>
            <div className="flex flex-col gap-2.5 pt-2">
              <Button variant="outline" className="w-full gap-2" onClick={() => refetchAgent()}>
                <RotateCw className="h-4 w-4" />
                Refresh Approval Status
              </Button>
              <Button variant="ghost" className="w-full text-muted-foreground" onClick={logout}>
                <LogOut className="h-4 w-4 mr-2" />
                Logout
              </Button>
            </div>
          </div>
        </div>
      );
    }

    if (status === "rejected") {
      return (
        <div className="min-h-screen bg-muted/20 flex flex-col items-center justify-center p-4">
          <div className="tricolor-bar h-1 w-full fixed top-0 left-0" />
          <div className="max-w-md w-full rounded-2xl border bg-card p-6 md:p-8 shadow-card text-center space-y-5">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-red-100 text-destructive">
              <XCircle className="h-9 w-9" />
            </div>
            <div>
              <h2 className="text-2xl font-bold text-foreground">Application Rejected</h2>
              <p className="mt-2 text-sm text-destructive bg-destructive/10 rounded-lg p-3 border border-destructive/20 font-medium">
                Your agent registration has been rejected by the administrator.
              </p>
            </div>
            {agentProfile?.rejection_reason && (
              <div className="rounded-xl border border-destructive/20 bg-destructive/5 p-4 text-left text-xs space-y-1">
                <span className="font-semibold text-destructive">Reason for Rejection:</span>
                <p className="text-muted-foreground">{agentProfile.rejection_reason}</p>
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              Please contact platform administration if you believe this is in error or wish to
              re-apply.
            </p>
            <Button variant="default" className="w-full" onClick={logout}>
              <LogOut className="h-4 w-4 mr-2" />
              Logout
            </Button>
          </div>
        </div>
      );
    }

    if (status === "suspended") {
      return (
        <div className="min-h-screen bg-muted/20 flex flex-col items-center justify-center p-4">
          <div className="tricolor-bar h-1 w-full fixed top-0 left-0" />
          <div className="max-w-md w-full rounded-2xl border bg-card p-6 md:p-8 shadow-card text-center space-y-5">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-amber-100 text-amber-700">
              <AlertTriangle className="h-9 w-9" />
            </div>
            <div>
              <h2 className="text-2xl font-bold text-foreground">Account Suspended</h2>
              <p className="mt-2 text-sm text-amber-900 bg-amber-50 rounded-lg p-3 border border-amber-200 font-medium">
                Your agent account has been temporarily suspended by the administrator.
              </p>
            </div>
            {agentProfile?.suspension_reason && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-4 text-left text-xs space-y-1">
                <span className="font-semibold text-amber-900">Suspension Notice:</span>
                <p className="text-muted-foreground">{agentProfile.suspension_reason}</p>
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              Access to beneficiary records and scheme check services is suspended. Please contact
              the administrator to resolve account compliance.
            </p>
            <Button variant="default" className="w-full" onClick={logout}>
              <LogOut className="h-4 w-4 mr-2" />
              Logout
            </Button>
          </div>
        </div>
      );
    }

    if (status === "deleted") {
      return (
        <div className="min-h-screen bg-muted/20 flex flex-col items-center justify-center p-4">
          <div className="tricolor-bar h-1 w-full fixed top-0 left-0" />
          <div className="max-w-md w-full rounded-2xl border bg-card p-6 md:p-8 shadow-card text-center space-y-5">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-red-100 text-destructive">
              <XCircle className="h-9 w-9" />
            </div>
            <div>
              <h2 className="text-2xl font-bold text-foreground">Agent Account Deactivated</h2>
              <p className="mt-2 text-sm text-destructive bg-destructive/10 rounded-lg p-3 border border-destructive/20 font-medium">
                Your agent account has been deleted by your administrator.
              </p>
            </div>
            <p className="text-xs text-muted-foreground">
              Portal access has been revoked for this account. All citizen beneficiaries, uploaded scheme documents, and eligibility check records previously registered remain safely preserved with your organization.
            </p>
            <Button variant="default" className="w-full" onClick={logout}>
              <LogOut className="h-4 w-4 mr-2" />
              Logout
            </Button>
          </div>
        </div>
      );
    }

    if (!agentProfile.sub_admin_id) {
      return (
        <div className="min-h-screen bg-muted/20 flex flex-col items-center justify-center p-4">
          <div className="tricolor-bar h-1 w-full fixed top-0 left-0" />
          <div className="max-w-md w-full rounded-2xl border bg-card p-6 md:p-8 shadow-card text-center space-y-5">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-amber-100 text-amber-700">
              <Building2 className="h-9 w-9" />
            </div>
            <div>
              <h2 className="text-2xl font-bold text-foreground">Organization Assignment Required</h2>
              <p className="mt-2 text-sm text-amber-900 bg-amber-50 rounded-lg p-3 border border-amber-200 font-medium">
                Your agent account is currently unassigned. You must be assigned to an active partner organization to access the dashboard.
              </p>
            </div>
            <div className="rounded-xl border bg-muted/30 p-4 text-left text-xs space-y-2">
              <div className="flex justify-between border-b pb-1.5">
                <span className="text-muted-foreground">Agent Name:</span>
                <span className="font-semibold">{agentProfile?.full_name || profile?.full_name || user.email}</span>
              </div>
              <div className="flex justify-between border-b pb-1.5">
                <span className="text-muted-foreground">Agency:</span>
                <span className="font-semibold">{agentProfile?.agency_name || "Agent Partner"}</span>
              </div>
              <div className="flex justify-between border-b pb-1.5">
                <span className="text-muted-foreground">Email:</span>
                <span className="font-semibold">{user.email}</span>
              </div>
              <div className="flex justify-between items-center pt-0.5">
                <span className="text-muted-foreground">Status:</span>
                <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-amber-100 text-amber-800 border border-amber-300">
                  Unassigned Agent
                </span>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              Please contact the Main Administrator to assign your account to an active Sub-Admin organization. Once assigned, your access will be restored immediately.
            </p>
            <div className="flex flex-col gap-2.5 pt-2">
              <Button variant="outline" className="w-full gap-2" onClick={() => refetchAgent()}>
                <RotateCw className="h-4 w-4" />
                Refresh Assignment Status
              </Button>
              <Button variant="ghost" className="w-full text-muted-foreground" onClick={logout}>
                <LogOut className="h-4 w-4 mr-2" />
                Logout
              </Button>
            </div>
          </div>
        </div>
      );
    }
  }

  const displayName =
    (isSubAdmin ? subAdminProfile?.full_name : null) ||
    agentProfile?.full_name ||
    profile?.full_name ||
    user?.user_metadata?.["full_name"] ||
    profile?.email ||
    user?.email ||
    (isSubAdmin ? "Sub-Admin" : "Agent");

  const agencyName = isSubAdmin ? subAdminProfile?.organization_name : agentProfile?.agency_name;
  const avatarUrl =
    (isSubAdmin ? subAdminProfile?.avatar_url : null) ||
    user?.user_metadata?.["avatar_url"] ||
    (profile as { avatar_url?: string } | null)?.avatar_url ||
    null;
  const initials = getInitials(displayName, user?.email);

  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 md:block">
        <SideNav />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="tricolor-bar h-1" />
        <header className="flex items-center justify-between border-b bg-card px-4 py-3">
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="md:hidden">
                <Menu />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-64 border-0 p-0">
              <SideNav onNavigate={() => setOpen(false)} />
            </SheetContent>
          </Sheet>
          <div className="hidden md:flex items-center gap-2 text-sm text-muted-foreground">
            <span className="font-semibold text-foreground">Scheme Compass</span>
            <span>·</span>
            <span>
              {isAdmin
                ? "Admin Portal"
                : isSubAdmin
                  ? `Sub-Admin Portal ${agencyName ? `(${agencyName})` : ""}`
                  : `Agent Portal ${agencyName ? `(${agencyName})` : ""}`}
            </span>
          </div>
          <Link
            to={isAdmin ? "/admin/profile" : isSubAdmin ? "/sub-admin?tab=profile" : "/profile"}
            className="flex items-center gap-2.5 rounded-full px-2 py-1 hover:bg-muted/60 transition-colors group"
            title={isAdmin ? "View Admin Profile" : isSubAdmin ? "View Sub-Admin Profile" : "View Agent Profile"}
            data-testid="header-profile-link"
          >
            <Avatar className="h-8 w-8 border border-border group-hover:ring-2 group-hover:ring-primary/20 transition-all">
              {avatarUrl && (
                <AvatarImage src={avatarUrl} alt={displayName} className="object-cover" />
              )}
              <AvatarFallback className="bg-primary/10 text-primary text-xs font-semibold">
                {initials}
              </AvatarFallback>
            </Avatar>
            <div className="flex flex-col text-left">
              <span className="text-sm font-medium leading-tight group-hover:text-primary transition-colors">
                {displayName}
              </span>
              <span className="text-[10px] text-muted-foreground leading-tight">
                {isAdmin
                  ? "Administrator"
                  : isSubAdmin
                    ? `${subAdminProfile?.designation || "Sub-Admin"} · ${agencyName || "Organization"}`
                    : agencyName || "Certified Agent"}
              </span>
            </div>
          </Link>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 p-4 md:p-8">
          <Outlet />
        </main>
      </div>
      <SessionTimeoutWarningDialog open={showWarning} onStayLoggedIn={stayLoggedIn} />
    </div>
  );
}
