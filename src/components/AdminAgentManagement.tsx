import { useState, useMemo, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Users,
  Search,
  CheckCircle,
  XCircle,
  PauseCircle,
  PlayCircle,
  Eye,
  Clock,
  Building2,
  MapPin,
  Phone,
  Mail,
  ShieldCheck,
  Calendar,
  AlertTriangle,
  RotateCw,
  ArrowRightLeft,
  Filter,
  Trash2,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useUser } from "@/hooks/use-app-data";
import { useAllAgentProfiles, useAllSubAdmins, useActiveSubAdmins } from "@/hooks/use-agent-data";
import { deleteAgentByMainAdmin, permanentDeleteAgentByMainAdmin } from "@/lib/subadmin-client";

export function AdminAgentManagement({ defaultTab = "pending" }: { defaultTab?: string } = {}) {

  const { data: agents = [], isLoading, refetch } = useAllAgentProfiles();
  const { data: subAdmins = [] } = useAllSubAdmins();
  const { data: activeSubAdmins = [] } = useActiveSubAdmins();
  const { data: currentUser } = useUser();
  const qc = useQueryClient();

  const [activeTab, setActiveTab] = useState<string>(defaultTab);
  const [searchTerm, setSearchTerm] = useState("");
  const [subAdminFilter, setSubAdminFilter] = useState<string>("all");
  const [selectedAgent, setSelectedAgent] = useState<any | null>(null);
  const [isViewOpen, setIsViewOpen] = useState(false);

  // Reassignment Dialog State
  const [isReassignOpen, setIsReassignOpen] = useState(false);
  const [reassignAgent, setReassignAgent] = useState<any | null>(null);
  const [reassignTargetSubAdminId, setReassignTargetSubAdminId] = useState<string>("unassigned");
  const [reassignBusy, setReassignBusy] = useState(false);

  // Quick lookup map for Sub-Admins
  const subAdminMap = useMemo(() => new Map<string, any>(subAdmins.map((s: any) => [s.id, s])), [subAdmins]);

  // Approval Dialog State
  const [isApproveOpen, setIsApproveOpen] = useState(false);
  const [approveTargetAgent, setApproveTargetAgent] = useState<any | null>(null);

  // Rejection Dialog State
  const [isRejectOpen, setIsRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [rejectTargetId, setRejectTargetId] = useState<string | null>(null);

  // Suspension Dialog State
  const [isSuspendOpen, setIsSuspendOpen] = useState(false);
  const [suspendReason, setSuspendReason] = useState("");
  const [suspendTargetId, setSuspendTargetId] = useState<string | null>(null);

  // Reactivation Dialog State
  const [isReactivateOpen, setIsReactivateOpen] = useState(false);
  const [reactivateTargetAgent, setReactivateTargetAgent] = useState<any | null>(null);

  // Soft-Delete Dialog State (Pending, Approved, Unassigned, Rejected, Suspended)
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [deleteTargetAgent, setDeleteTargetAgent] = useState<any | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const isDeletingRef = useRef(false);

  // Permanent Delete Dialog State (Deleted tab)
  const [isPermanentDeleteOpen, setIsPermanentDeleteOpen] = useState(false);
  const [permanentDeleteTargetAgent, setPermanentDeleteTargetAgent] = useState<any | null>(null);
  const [permanentDeleteBusy, setPermanentDeleteBusy] = useState(false);
  const isPermanentDeletingRef = useRef(false);

  const [busyId, setBusyId] = useState<string | null>(null);

  // Pending agents are only those whose registration is verified and awaiting admin approval
  const pendingAgents = agents.filter((a) => a.status === "pending" && a.email_verified !== false);
  const approvedAgents = agents.filter((a) => a.status === "approved");
  const rejectedAgents = agents.filter((a) => a.status === "rejected");
  const suspendedAgents = agents.filter((a) => a.status === "suspended");
  const deletedAgents = agents.filter((a) => a.status === "deleted");
  const unassignedAgents = agents.filter((a) => !a.sub_admin_id && a.status !== "deleted");

  const filterAgents = (list: typeof agents) => {
    let res = list;
    if (subAdminFilter === "unassigned") {
      res = res.filter((a) => !a.sub_admin_id);
    } else if (subAdminFilter !== "all") {
      res = res.filter((a) => a.sub_admin_id === subAdminFilter);
    }

    if (!searchTerm.trim()) return res;
    const q = searchTerm.toLowerCase();
    return res.filter(
      (a) =>
        a.full_name?.toLowerCase().includes(q) ||
        a.email?.toLowerCase().includes(q) ||
        a.mobile?.toLowerCase().includes(q) ||
        a.agency_name?.toLowerCase().includes(q) ||
        a.state?.toLowerCase().includes(q) ||
        a.district?.toLowerCase().includes(q)
    );
  };

  const openApproveDialog = (agentId: string) => {
    const target = agents.find((a) => a.id === agentId) || (selectedAgent?.id === agentId ? selectedAgent : null);
    setApproveTargetAgent(target || { id: agentId });
    setIsApproveOpen(true);
  };

  const handleConfirmApprove = async () => {
    if (!approveTargetAgent?.id) return;
    const agentId = approveTargetAgent.id;
    setBusyId(agentId);
    try {
      const { error } = await supabase
        .from("agent_profiles")
        .update({
          status: "approved",
          reviewed_at: new Date().toISOString(),
          reviewed_by: currentUser?.id || null,
          rejection_reason: null,
          suspension_reason: null,
        })
        .eq("id", agentId);

      if (error) throw error;

      try {
        await supabase.from("agent_approval_history").insert({
          agent_id: agentId,
          sub_admin_id: approveTargetAgent.sub_admin_id || null,
          action: "approved",
          previous_status: approveTargetAgent.status || "pending",
          new_status: "approved",
          actioned_by: currentUser?.id || agentId,
        });
      } catch {
        // ignore
      }

      toast.success("Agent approved successfully! Access granted to Agent Dashboard.");
      setIsApproveOpen(false);
      qc.invalidateQueries({ queryKey: ["allAgentProfiles"] });
      if (selectedAgent?.id === agentId) {
        setSelectedAgent((prev: any) => ({ ...prev, status: "approved" }));
      }
    } catch (err: any) {
      toast.error("Failed to approve agent: " + (err?.message || "Unknown error"));
    } finally {
      setBusyId(null);
    }
  };

  const openRejectDialog = (agentId: string) => {
    setRejectTargetId(agentId);
    setRejectReason("");
    setIsRejectOpen(true);
  };

  const handleConfirmReject = async () => {
    if (!rejectTargetId) return;
    setBusyId(rejectTargetId);
    try {
      const { error } = await supabase
        .from("agent_profiles")
        .update({
          status: "rejected",
          rejection_reason: rejectReason.trim() || "Application does not meet platform requirements.",
          reviewed_at: new Date().toISOString(),
          reviewed_by: currentUser?.id || null,
        })
        .eq("id", rejectTargetId);

      if (error) throw error;

      try {
        const target = agents.find((a) => a.id === rejectTargetId) || selectedAgent;
        await supabase.from("agent_approval_history").insert({
          agent_id: rejectTargetId,
          sub_admin_id: target?.sub_admin_id || null,
          action: "rejected",
          previous_status: target?.status || "pending",
          new_status: "rejected",
          reason: rejectReason.trim(),
          actioned_by: currentUser?.id || rejectTargetId,
        });
      } catch {
        // ignore
      }

      toast.success("Agent registration rejected.");
      setIsRejectOpen(false);
      qc.invalidateQueries({ queryKey: ["allAgentProfiles"] });
      if (selectedAgent?.id === rejectTargetId) {
        setSelectedAgent((prev: any) => ({
          ...prev,
          status: "rejected",
          rejection_reason: rejectReason.trim(),
        }));
      }
    } catch (err: any) {
      toast.error("Failed to reject agent: " + (err?.message || "Unknown error"));
    } finally {
      setBusyId(null);
    }
  };

  const openSuspendDialog = (agentId: string) => {
    setSuspendTargetId(agentId);
    setSuspendReason("");
    setIsSuspendOpen(true);
  };

  const handleConfirmSuspend = async () => {
    if (!suspendTargetId) return;
    setBusyId(suspendTargetId);
    try {
      const { error } = await supabase
        .from("agent_profiles")
        .update({
          status: "suspended",
          suspension_reason: suspendReason.trim() || "Account temporarily suspended for compliance review.",
          reviewed_at: new Date().toISOString(),
          reviewed_by: currentUser?.id || null,
        })
        .eq("id", suspendTargetId);

      if (error) throw error;

      try {
        const target = agents.find((a) => a.id === suspendTargetId) || selectedAgent;
        await supabase.from("agent_approval_history").insert({
          agent_id: suspendTargetId,
          sub_admin_id: target?.sub_admin_id || null,
          action: "suspended",
          previous_status: target?.status || "approved",
          new_status: "suspended",
          reason: suspendReason.trim(),
          actioned_by: currentUser?.id || suspendTargetId,
        });
      } catch {
        // ignore
      }

      toast.success("Agent suspended. Access to dashboard blocked.");
      setIsSuspendOpen(false);
      qc.invalidateQueries({ queryKey: ["allAgentProfiles"] });
      if (selectedAgent?.id === suspendTargetId) {
        setSelectedAgent((prev: any) => ({
          ...prev,
          status: "suspended",
          suspension_reason: suspendReason.trim(),
        }));
      }
    } catch (err: any) {
      toast.error("Failed to suspend agent: " + (err?.message || "Unknown error"));
    } finally {
      setBusyId(null);
    }
  };

  const openReactivateDialog = (agentId: string) => {
    const target = agents.find((a) => a.id === agentId) || (selectedAgent?.id === agentId ? selectedAgent : null);
    setReactivateTargetAgent(target || { id: agentId });
    setIsReactivateOpen(true);
  };

  const handleConfirmReactivate = async () => {
    if (!reactivateTargetAgent?.id) return;
    const agentId = reactivateTargetAgent.id;
    setBusyId(agentId);
    try {
      const { error } = await supabase
        .from("agent_profiles")
        .update({
          status: "approved",
          suspension_reason: null,
          reviewed_at: new Date().toISOString(),
          reviewed_by: currentUser?.id || null,
        })
        .eq("id", agentId);

      if (error) throw error;

      try {
        await supabase.from("agent_approval_history").insert({
          agent_id: agentId,
          sub_admin_id: reactivateTargetAgent.sub_admin_id || null,
          action: "reactivated",
          previous_status: reactivateTargetAgent.status || "suspended",
          new_status: "approved",
          actioned_by: currentUser?.id || agentId,
        });
      } catch {
        // ignore
      }

      toast.success("Agent reactivated successfully!");
      setIsReactivateOpen(false);
      qc.invalidateQueries({ queryKey: ["allAgentProfiles"] });
      if (selectedAgent?.id === agentId) {
        setSelectedAgent((prev: any) => ({ ...prev, status: "approved" }));
      }
    } catch (err: any) {
      toast.error("Failed to reactivate agent: " + (err?.message || "Unknown error"));
    } finally {
      setBusyId(null);
    }
  };

  const openReassignDialog = (agent: any) => {
    setReassignAgent(agent);
    setReassignTargetSubAdminId(agent.sub_admin_id || "unassigned");
    setIsReassignOpen(true);
  };

  const handleConfirmReassign = async () => {
    if (!reassignAgent) return;
    const newSubAdminId = reassignTargetSubAdminId === "unassigned" ? null : reassignTargetSubAdminId;
    setReassignBusy(true);
    try {
      const { error } = await supabase
        .from("agent_profiles")
        .update({
          sub_admin_id: newSubAdminId,
          updated_at: new Date().toISOString(),
        })
        .eq("id", reassignAgent.id);

      if (error) throw error;

      try {
        await supabase.from("agent_approval_history").insert({
          agent_id: reassignAgent.id,
          sub_admin_id: newSubAdminId,
          action: "reassigned",
          previous_status: reassignAgent.status,
          new_status: reassignAgent.status,
          reason: "Reassigned by Main Administrator",
          actioned_by: currentUser?.id || reassignAgent.id,
        });
      } catch {
        // ignore
      }

      if (newSubAdminId) {
        try {
          await supabase.from("notifications").insert({
            user_id: newSubAdminId,
            title: "Agent Reassigned to Your Organization",
            message: `Agent ${reassignAgent.full_name} (${reassignAgent.agency_name}) has been reassigned to your organization by Main Admin.`,
            type: "agent_reassigned",
            data: { agent_id: reassignAgent.id },
          });
        } catch {
          // ignore
        }
      }

      toast.success(
        newSubAdminId
          ? `Agent reassigned to ${subAdminMap.get(newSubAdminId)?.organization_name || "Sub-Admin"} successfully!`
          : "Agent has been unassigned successfully."
      );
      setIsReassignOpen(false);
      qc.invalidateQueries({ queryKey: ["allAgentProfiles"] });
      if (selectedAgent?.id === reassignAgent.id) {
        setSelectedAgent((prev: any) => ({ ...prev, sub_admin_id: newSubAdminId }));
      }
    } catch (err: any) {
      toast.error("Failed to reassign agent: " + (err?.message || "Unknown error"));
    } finally {
      setReassignBusy(false);
    }
  };

  const openViewModal = (agent: any) => {
    setSelectedAgent(agent);
    setIsViewOpen(true);
  };

  const openDeleteDialog = (agent: any) => {
    setDeleteTargetAgent(agent);
    setIsDeleteOpen(true);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTargetAgent?.id || isDeletingRef.current || deleteBusy) return;
    isDeletingRef.current = true;
    const agentId = deleteTargetAgent.id;
    setDeleteBusy(true);
    setBusyId(agentId);
    try {
      const res = await deleteAgentByMainAdmin(agentId);
      toast.success(res.message);
      setIsDeleteOpen(false);
      setDeleteTargetAgent(null);
      if (selectedAgent?.id === agentId) {
        setSelectedAgent((prev: any) =>
          prev
            ? {
                ...prev,
                status: "deleted",
                is_active: false,
                deleted_at: new Date().toISOString(),
                deleted_by: currentUser?.id || null,
              }
            : null
        );
      }
      qc.invalidateQueries({ queryKey: ["allAgentProfiles"] });
      qc.invalidateQueries({ queryKey: ["subAdminAgents"] });
      qc.invalidateQueries({ queryKey: ["subAdminApprovalHistory"] });
      refetch?.();
    } catch (err: any) {
      toast.error("Failed to delete agent: " + (err?.message || "Unknown error"));
    } finally {
      setDeleteBusy(false);
      setBusyId(null);
      isDeletingRef.current = false;
    }
  };

  const openPermanentDeleteDialog = (agent: any) => {
    setPermanentDeleteTargetAgent(agent);
    setIsPermanentDeleteOpen(true);
  };

  const handleConfirmPermanentDelete = async () => {
    if (!permanentDeleteTargetAgent?.id || isPermanentDeletingRef.current || permanentDeleteBusy) return;
    isPermanentDeletingRef.current = true;
    const agentId = permanentDeleteTargetAgent.id;
    setPermanentDeleteBusy(true);
    setBusyId(agentId);
    try {
      const res = await permanentDeleteAgentByMainAdmin(agentId);
      toast.success(res.message);
      setIsPermanentDeleteOpen(false);
      setPermanentDeleteTargetAgent(null);
      if (selectedAgent?.id === agentId) {
        setSelectedAgent(null);
        setIsViewOpen(false);
      }
      qc.invalidateQueries({ queryKey: ["allAgentProfiles"] });
      qc.invalidateQueries({ queryKey: ["subAdminAgents"] });
      qc.invalidateQueries({ queryKey: ["subAdminApprovalHistory"] });
      refetch?.();
    } catch (err: any) {
      toast.error(err?.message || "Failed to permanently delete agent");
    } finally {
      setPermanentDeleteBusy(false);
      setBusyId(null);
      isPermanentDeletingRef.current = false;
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "pending":
        return <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100 border-amber-300">Pending Review</Badge>;
      case "approved":
        return <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100 border-emerald-300">Approved</Badge>;
      case "rejected":
        return <Badge variant="destructive">Rejected</Badge>;
      case "suspended":
        return <Badge className="bg-orange-100 text-orange-900 hover:bg-orange-100 border-orange-300">Suspended</Badge>;
      case "deleted":
        return <Badge variant="outline" className="bg-red-50 text-red-700 border-red-200">Deleted</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  return (
    <div className="space-y-6">
      {/* Search, Sub-Admin Filter, and Refresh Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-1 flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[240px] max-w-md">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search agents by name, email, agency, district..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-9"
            />
          </div>

          <div className="w-56">
            <Select value={subAdminFilter} onValueChange={setSubAdminFilter}>
              <SelectTrigger className="text-xs">
                <SelectValue placeholder="Filter by Sub-Admin" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Sub-Admins / Orgs</SelectItem>
                <SelectItem value="unassigned">Unassigned Agents</SelectItem>
                {subAdmins.map((s: any) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.organization_name} ({s.full_name})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <Button variant="outline" size="sm" onClick={() => refetch()} className="gap-1.5">
          <RotateCw className="h-3.5 w-3.5" />
          Refresh Agents
        </Button>
      </div>

      {/* Unassigned Agents Attention Banner */}
      {unassignedAgents.length > 0 && (
        <div className="rounded-xl border border-blue-200 bg-blue-50/90 p-4 text-blue-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
          <div className="flex items-start gap-3">
            <Building2 className="h-5 w-5 text-blue-600 shrink-0 mt-0.5" />
            <div>
              <h4 className="font-semibold text-sm text-blue-900">
                {unassignedAgents.length} Unassigned Agent{unassignedAgents.length === 1 ? "" : "s"}
              </h4>
              <p className="text-xs text-blue-800/90 mt-0.5">
                These agents are not currently linked to any active Sub-Admin partner organization and cannot access the dashboard until assigned.
              </p>
            </div>
          </div>
          <Button
            size="sm"
            variant="outline"
            className="border-blue-300 bg-white text-blue-700 hover:bg-blue-100 shrink-0 text-xs font-semibold gap-1.5"
            onClick={() => setActiveTab("unassigned")}
          >
            Manage Unassigned Agents ({unassignedAgents.length})
          </Button>
        </div>
      )}

      {/* Tabs for Agent Categories */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <TabsList className="grid grid-cols-6 w-full max-w-4xl">
          <TabsTrigger value="pending" className="flex items-center gap-2">
            <span>Pending</span>
            {pendingAgents.length > 0 && (
              <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-amber-500 px-1.5 text-[11px] font-bold text-white">
                {pendingAgents.length}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="approved" className="flex items-center gap-2">
            <span>Approved</span>
            <span className="text-xs text-muted-foreground">({approvedAgents.length})</span>
          </TabsTrigger>
          <TabsTrigger value="unassigned" className="flex items-center gap-2">
            <span>Unassigned</span>
            {unassignedAgents.length > 0 && (
              <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-blue-600 px-1.5 text-[11px] font-bold text-white">
                {unassignedAgents.length}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="rejected" className="flex items-center gap-2">
            <span>Rejected</span>
            <span className="text-xs text-muted-foreground">({rejectedAgents.length})</span>
          </TabsTrigger>
          <TabsTrigger value="suspended" className="flex items-center gap-2">
            <span>Suspended</span>
            <span className="text-xs text-muted-foreground">({suspendedAgents.length})</span>
          </TabsTrigger>
          <TabsTrigger value="deleted" className="flex items-center gap-2">
            <span>Deleted</span>
            <span className="text-xs text-muted-foreground">({deletedAgents.length})</span>
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Pending Requests */}
        <TabsContent value="pending" className="mt-4">
          <AgentTable
            agents={filterAgents(pendingAgents)}
            status="pending"
            isLoading={isLoading}
            onView={openViewModal}
            onApprove={openApproveDialog}
            onReject={openRejectDialog}
            onReassign={openReassignDialog}
            onDelete={openDeleteDialog}
            subAdminMap={subAdminMap}
            busyId={busyId}
            getStatusBadge={getStatusBadge}
          />
        </TabsContent>

        {/* Tab 2: Approved Agents */}
        <TabsContent value="approved" className="mt-4">
          <AgentTable
            agents={filterAgents(approvedAgents)}
            status="approved"
            isLoading={isLoading}
            onView={openViewModal}
            onSuspend={openSuspendDialog}
            onReassign={openReassignDialog}
            onDelete={openDeleteDialog}
            subAdminMap={subAdminMap}
            busyId={busyId}
            getStatusBadge={getStatusBadge}
          />
        </TabsContent>

        {/* Tab: Unassigned Agents */}
        <TabsContent value="unassigned" className="mt-4">
          <div className="mb-3.5 p-3 rounded-lg bg-blue-50/70 border border-blue-200 text-xs text-blue-950 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <span className="font-semibold text-blue-900">Unassigned Agents Directory:</span>{" "}
              These agents are currently unassigned (e.g. their previous Sub-Admin was directly deleted). Click <b>Assign Sub-Admin</b> to link them to an active partner organization and grant dashboard access.
            </div>
            <Badge variant="outline" className="border-blue-300 bg-white text-blue-800 text-xs shrink-0">
              {unassignedAgents.length} Unassigned
            </Badge>
          </div>
          <AgentTable
            agents={filterAgents(unassignedAgents)}
            status="unassigned"
            isLoading={isLoading}
            onView={openViewModal}
            onReassign={openReassignDialog}
            onDelete={openDeleteDialog}
            subAdminMap={subAdminMap}
            busyId={busyId}
            getStatusBadge={getStatusBadge}
          />
        </TabsContent>

        {/* Tab 3: Rejected Agents */}
        <TabsContent value="rejected" className="mt-4">
          <AgentTable
            agents={filterAgents(rejectedAgents)}
            status="rejected"
            isLoading={isLoading}
            onView={openViewModal}
            onApprove={openApproveDialog}
            onReassign={openReassignDialog}
            onDelete={openDeleteDialog}
            subAdminMap={subAdminMap}
            busyId={busyId}
            getStatusBadge={getStatusBadge}
          />
        </TabsContent>

        {/* Tab 4: Suspended Agents */}
        <TabsContent value="suspended" className="mt-4">
          <AgentTable
            agents={filterAgents(suspendedAgents)}
            status="suspended"
            isLoading={isLoading}
            onView={openViewModal}
            onReactivate={openReactivateDialog}
            onReassign={openReassignDialog}
            onDelete={openDeleteDialog}
            subAdminMap={subAdminMap}
            busyId={busyId}
            getStatusBadge={getStatusBadge}
          />
        </TabsContent>

        {/* Tab 5: Deleted Agents (Full visibility for Main Admin) */}
        <TabsContent value="deleted" className="mt-4">
          <div className="mb-3.5 p-3 rounded-lg bg-muted/50 border text-xs text-muted-foreground flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <span className="font-semibold text-foreground">Deleted Agents Archive:</span>{" "}
              Deleted agents cannot log in, while all their beneficiaries, uploaded documents, eligibility history, and approval audit logs remain preserved. Permanent deletion is only permitted when no linked records exist.
            </div>
            <Badge variant="outline" className="bg-background text-xs shrink-0">
              {deletedAgents.length} Deleted
            </Badge>
          </div>
          <AgentTable
            agents={filterAgents(deletedAgents)}
            status="deleted"
            isLoading={isLoading}
            onView={openViewModal}
            onReassign={openReassignDialog}
            onPermanentDelete={openPermanentDeleteDialog}
            subAdminMap={subAdminMap}
            busyId={busyId}
            getStatusBadge={getStatusBadge}
          />
        </TabsContent>
      </Tabs>

      {/* View Agent Profile Modal */}
      <Dialog open={isViewOpen} onOpenChange={setIsViewOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center justify-between">
              <span>Agent Profile Details</span>
              {selectedAgent && getStatusBadge(selectedAgent.status)}
            </DialogTitle>
          </DialogHeader>

          {selectedAgent && (
            <div className="space-y-4 py-2 text-sm">
              <div className="flex items-center gap-3 p-3 rounded-lg bg-muted/40 border">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary font-bold text-lg">
                  {selectedAgent.full_name?.charAt(0) || "A"}
                </div>
                <div>
                  <h4 className="font-bold text-base text-foreground">{selectedAgent.full_name}</h4>
                  <p className="text-xs text-muted-foreground flex items-center gap-1.5 mt-0.5">
                    <Building2 className="h-3.5 w-3.5" />
                    {selectedAgent.agency_name}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-md border p-2.5 space-y-1">
                  <span className="text-muted-foreground flex items-center gap-1">
                    <Mail className="h-3 w-3" /> Email
                  </span>
                  <span className="font-medium text-foreground block truncate">{selectedAgent.email}</span>
                </div>
                <div className="rounded-md border p-2.5 space-y-1">
                  <span className="text-muted-foreground flex items-center gap-1">
                    <Phone className="h-3 w-3" /> Mobile
                  </span>
                  <span className="font-medium text-foreground block">{selectedAgent.mobile}</span>
                </div>
              </div>

              <div className="rounded-md border p-3 text-xs space-y-2">
                <div className="flex items-start gap-1.5 text-muted-foreground">
                  <MapPin className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-medium text-foreground block">{selectedAgent.address}</span>
                    <span className="text-muted-foreground">
                      {selectedAgent.district}, {selectedAgent.state}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 text-muted-foreground pt-1 border-t">
                  <Calendar className="h-3 w-3" />
                  <span>
                    Applied on: {new Date(selectedAgent.created_at).toLocaleDateString("en-IN", {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    })}
                  </span>
                </div>
              </div>

              {selectedAgent.rejection_reason && (
                <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs space-y-1">
                  <span className="font-semibold text-destructive flex items-center gap-1">
                    <XCircle className="h-3.5 w-3.5" /> Rejection Reason:
                  </span>
                  <p className="text-muted-foreground">{selectedAgent.rejection_reason}</p>
                </div>
              )}

              {selectedAgent.suspension_reason && (
                <div className="rounded-md border border-amber-300 bg-amber-50/60 p-3 text-xs space-y-1">
                  <span className="font-semibold text-amber-900 flex items-center gap-1">
                    <AlertTriangle className="h-3.5 w-3.5" /> Suspension Reason:
                  </span>
                  <p className="text-muted-foreground">{selectedAgent.suspension_reason}</p>
                </div>
              )}

              {selectedAgent.status === "deleted" && (
                <div className="rounded-md border border-red-200 bg-red-50/60 p-3 text-xs space-y-1">
                  <span className="font-semibold text-red-800 flex items-center gap-1">
                    <Trash2 className="h-3.5 w-3.5" /> Deletion Audit Record:
                  </span>
                  <p className="text-muted-foreground">
                    Deleted on:{" "}
                    {selectedAgent.deleted_at
                      ? new Date(selectedAgent.deleted_at).toLocaleString("en-IN")
                      : "Recorded"}
                  </p>
                  {selectedAgent.deleted_by && (
                    <p className="text-muted-foreground font-mono text-[11px]">
                      Deleted by ID: {selectedAgent.deleted_by}
                    </p>
                  )}
                </div>
              )}

              {/* Direct Actions Inside Modal */}
              <div className="pt-2 flex flex-wrap gap-2 justify-end border-t">
                {selectedAgent.status !== "deleted" ? (
                  <Button
                    variant="outline"
                    className="text-destructive hover:bg-destructive/10 border-destructive/30 mr-auto"
                    disabled={busyId === selectedAgent.id}
                    onClick={() => openDeleteDialog(selectedAgent)}
                  >
                    <Trash2 className="h-4 w-4 mr-1.5" />
                    Delete Agent
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    className="text-destructive hover:bg-destructive/10 border-destructive/30 mr-auto"
                    disabled={busyId === selectedAgent.id}
                    onClick={() => openPermanentDeleteDialog(selectedAgent)}
                  >
                    <Trash2 className="h-4 w-4 mr-1.5" />
                    Permanent Delete
                  </Button>
                )}
                {selectedAgent.status === "pending" && (
                  <>
                    <Button
                      variant="outline"
                      className="text-destructive hover:bg-destructive/10"
                      onClick={() => {
                        setIsViewOpen(false);
                        openRejectDialog(selectedAgent.id);
                      }}
                    >
                      <XCircle className="h-4 w-4 mr-1.5" />
                      Reject Agent
                    </Button>
                    <Button
                      className="bg-emerald-600 hover:bg-emerald-700 text-white"
                      disabled={busyId === selectedAgent.id}
                      onClick={() => openApproveDialog(selectedAgent.id)}
                    >
                      <CheckCircle className="h-4 w-4 mr-1.5" />
                      Approve Agent
                    </Button>
                  </>
                )}

                {selectedAgent.status === "approved" && (
                  <Button
                    variant="outline"
                    className="text-amber-700 hover:bg-amber-50 border-amber-300"
                    onClick={() => {
                      setIsViewOpen(false);
                      openSuspendDialog(selectedAgent.id);
                    }}
                  >
                    <PauseCircle className="h-4 w-4 mr-1.5" />
                    Suspend Agent
                  </Button>
                )}

                {selectedAgent.status === "suspended" && (
                  <Button
                    className="bg-emerald-600 hover:bg-emerald-700 text-white"
                    disabled={busyId === selectedAgent.id}
                    onClick={() => openReactivateDialog(selectedAgent.id)}
                  >
                    <PlayCircle className="h-4 w-4 mr-1.5" />
                    Reactivate Agent
                  </Button>
                )}

                {selectedAgent.status === "rejected" && (
                  <Button
                    className="bg-emerald-600 hover:bg-emerald-700 text-white"
                    disabled={busyId === selectedAgent.id}
                    onClick={() => openApproveDialog(selectedAgent.id)}
                  >
                    <CheckCircle className="h-4 w-4 mr-1.5" />
                    Re-evaluate & Approve
                  </Button>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Approve Agent Confirmation Modal */}
      <AlertDialog open={isApproveOpen} onOpenChange={setIsApproveOpen}>
        <AlertDialogContent data-testid="approve-agent-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-emerald-600">
              <CheckCircle className="h-5 w-5" />
              Approve Agent Application?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to approve{" "}
              <strong className="text-foreground">
                {approveTargetAgent?.full_name || "this agent"}
              </strong>
              {approveTargetAgent?.agency_name ? ` (${approveTargetAgent.agency_name})` : ""}?
              {" "}This action will grant them immediate access to the Agent Portal and citizen beneficiary management.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busyId === approveTargetAgent?.id}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
              onClick={(e) => {
                e.preventDefault();
                handleConfirmApprove();
              }}
              disabled={busyId === approveTargetAgent?.id}
              data-testid="confirm-approve-agent-btn"
            >
              Confirm Approval
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Reactivate Agent Confirmation Modal */}
      <AlertDialog open={isReactivateOpen} onOpenChange={setIsReactivateOpen}>
        <AlertDialogContent data-testid="reactivate-agent-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-emerald-600">
              <PlayCircle className="h-5 w-5" />
              Reactivate Agent Account?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to reactivate{" "}
              <strong className="text-foreground">
                {reactivateTargetAgent?.full_name || "this agent"}
              </strong>
              {reactivateTargetAgent?.agency_name ? ` (${reactivateTargetAgent.agency_name})` : ""}?
              {" "}This action will lift their suspension and restore their full access to the Agent Portal.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busyId === reactivateTargetAgent?.id}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
              onClick={(e) => {
                e.preventDefault();
                handleConfirmReactivate();
              }}
              disabled={busyId === reactivateTargetAgent?.id}
              data-testid="confirm-reactivate-agent-btn"
            >
              Confirm Reactivation
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Reject Agent Modal */}
      <Dialog open={isRejectOpen} onOpenChange={setIsRejectOpen}>
        <DialogContent data-testid="reject-agent-dialog">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <XCircle className="h-5 w-5" />
              Reject Agent Registration
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <p className="text-sm text-muted-foreground">
              Are you sure you want to reject this agent registration request? Please state the reason for rejecting this agent application. This reason will be recorded and displayed to the agent upon login.
            </p>
            <div>
              <Label htmlFor="reject-reason">Reason for Rejection</Label>
              <Textarea
                id="reject-reason"
                rows={3}
                placeholder="e.g. Incomplete verification details or unauthorized agency credentials..."
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setIsRejectOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleConfirmReject}
              disabled={busyId === rejectTargetId}
              data-testid="confirm-reject-agent-btn"
            >
              Confirm Rejection
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Suspend Agent Modal */}
      <Dialog open={isSuspendOpen} onOpenChange={setIsSuspendOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Suspend Approved Agent</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <p className="text-sm text-muted-foreground">
              Suspending an agent will immediately block their access to the Agent Dashboard and beneficiary records.
            </p>
            <div>
              <Label htmlFor="suspend-reason">Reason for Suspension</Label>
              <Textarea
                id="suspend-reason"
                rows={3}
                placeholder="e.g. Account under compliance review or policy breach..."
                value={suspendReason}
                onChange={(e) => setSuspendReason(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setIsSuspendOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleConfirmSuspend}
              disabled={busyId === suspendTargetId}
            >
              Suspend Agent Access
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reassign Agent to Sub-Admin Modal */}
      <Dialog open={isReassignOpen} onOpenChange={setIsReassignOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ArrowRightLeft className="h-5 w-5 text-primary" />
              Reassign Agent to Sub-Admin
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="rounded-lg border bg-muted/40 p-3 text-xs space-y-1">
              <p><span className="text-muted-foreground">Agent:</span> <b>{reassignAgent?.full_name}</b></p>
              <p><span className="text-muted-foreground">Agency:</span> <b>{reassignAgent?.agency_name}</b></p>
              <p>
                <span className="text-muted-foreground">Current Organization:</span>{" "}
                <b>
                  {reassignAgent?.sub_admin_id
                    ? subAdminMap.get(reassignAgent.sub_admin_id)?.organization_name || "Assigned"
                    : "Unassigned"}
                </b>
              </p>
            </div>

            <div>
              <Label htmlFor="target-sub-admin">Assign to Partner Organization / Sub-Admin</Label>
              <Select value={reassignTargetSubAdminId} onValueChange={setReassignTargetSubAdminId}>
                <SelectTrigger id="target-sub-admin" className="mt-1.5">
                  <SelectValue placeholder="Select Sub-Admin" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="unassigned">-- Unassign (No Sub-Admin) --</SelectItem>
                  {activeSubAdmins.map((s: any) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.organization_name} — {s.full_name} ({s.designation || "Sub-Admin"})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground mt-1">
                Reassigning an agent will move their approval request and beneficiary statistics to the chosen organization.
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsReassignOpen(false)} disabled={reassignBusy}>
              Cancel
            </Button>
            <Button onClick={handleConfirmReassign} disabled={reassignBusy} className="gap-2">
              {reassignBusy && <RotateCw className="h-4 w-4 animate-spin" />}
              Confirm Reassignment
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Main Admin Global Soft-Delete Confirmation Modal */}
      <AlertDialog open={isDeleteOpen} onOpenChange={(open) => { if (!deleteBusy) setIsDeleteOpen(open); }}>
        <AlertDialogContent data-testid="main-admin-delete-agent-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-destructive">
              <Trash2 className="h-5 w-5" />
              Delete Agent Account?
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3 text-sm text-muted-foreground">
                <div className="rounded-lg border bg-muted/40 p-3 text-xs space-y-1">
                  <p>
                    <span className="text-muted-foreground">Full Name:</span>{" "}
                    <strong className="text-foreground">{deleteTargetAgent?.full_name}</strong>
                  </p>
                  <p>
                    <span className="text-muted-foreground">Email:</span>{" "}
                    <strong className="text-foreground">{deleteTargetAgent?.email}</strong>
                  </p>
                  <p>
                    <span className="text-muted-foreground">Current Status:</span>{" "}
                    <strong className="text-foreground capitalize">{deleteTargetAgent?.status}</strong>
                  </p>
                </div>
                <p>
                  This action will remove the agent from the active agent management lists, revoke their portal access, and move their record to the <b>Deleted</b> tab.
                </p>
                <div className="rounded-lg border bg-emerald-50/70 border-emerald-200 p-3 text-xs text-emerald-950 space-y-1">
                  <p className="font-semibold text-emerald-900">Historical Data Preservation:</p>
                  <p>• Beneficiary profiles, uploaded documents, and scheme eligibility results remain preserved.</p>
                  <p>• Eligibility history, approval/rejection history, and audit logs remain intact with deletion metadata.</p>
                </div>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteBusy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={deleteBusy}
              onClick={(e) => {
                e.preventDefault();
                handleConfirmDelete();
              }}
              data-testid="confirm-main-admin-delete-agent-btn"
            >
              {deleteBusy ? "Deleting Agent..." : "Confirm Delete Agent"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Main Admin Permanent Delete Confirmation Modal (Deleted Tab Only) */}
      <AlertDialog
        open={isPermanentDeleteOpen}
        onOpenChange={(open) => {
          if (!permanentDeleteBusy) setIsPermanentDeleteOpen(open);
        }}
      >
        <AlertDialogContent data-testid="main-admin-permanent-delete-agent-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-destructive">
              <AlertTriangle className="h-5 w-5" />
              Permanently Delete Agent Record?
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3 text-sm text-muted-foreground">
                <div className="rounded-lg border bg-muted/40 p-3 text-xs space-y-1">
                  <p>
                    <span className="text-muted-foreground">Full Name:</span>{" "}
                    <strong className="text-foreground">{permanentDeleteTargetAgent?.full_name}</strong>
                  </p>
                  <p>
                    <span className="text-muted-foreground">Email:</span>{" "}
                    <strong className="text-foreground">{permanentDeleteTargetAgent?.email}</strong>
                  </p>
                  <p>
                    <span className="text-muted-foreground">Current Status:</span>{" "}
                    <strong className="text-destructive capitalize">{permanentDeleteTargetAgent?.status}</strong>
                  </p>
                </div>
                <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive space-y-1.5">
                  <p className="font-semibold">Permanent Deletion Warning:</p>
                  <p>
                    This action cannot be undone and permanently removes the agent profile and authentication record.
                  </p>
                  <p>
                    To safeguard historical records, permanent deletion is only permitted when no beneficiary profiles, uploaded documents, or eligibility records are associated with this agent.
                  </p>
                </div>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={permanentDeleteBusy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={permanentDeleteBusy}
              onClick={(e) => {
                e.preventDefault();
                handleConfirmPermanentDelete();
              }}
              data-testid="confirm-permanent-delete-agent-btn"
            >
              {permanentDeleteBusy ? "Deleting Permanently..." : "Confirm Permanent Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function AgentTable({
  agents,
  status,
  isLoading,
  onView,
  onApprove,
  onReject,
  onSuspend,
  onReactivate,
  onReassign,
  onDelete,
  onPermanentDelete,
  subAdminMap,
  busyId,
  getStatusBadge,
}: {
  agents: any[];
  status: string;
  isLoading: boolean;
  onView: (a: any) => void;
  onApprove?: (id: string) => void;
  onReject?: (id: string) => void;
  onSuspend?: (id: string) => void;
  onReactivate?: (id: string) => void;
  onReassign?: (agent: any) => void;
  onDelete?: (agent: any) => void;
  onPermanentDelete?: (agent: any) => void;
  subAdminMap?: Map<string, any>;
  busyId: string | null;
  getStatusBadge: (status: string) => React.ReactNode;
}) {
  if (isLoading) {
    return (
      <div className="py-12 text-center text-sm text-muted-foreground">
        <RotateCw className="h-6 w-6 animate-spin mx-auto mb-2 text-primary" />
        Loading agent records...
      </div>
    );
  }

  if (agents.length === 0) {
    return (
      <div className="rounded-xl border bg-card p-12 text-center">
        <Users className="mx-auto h-10 w-10 text-muted-foreground/60" />
        <h3 className="mt-3 font-semibold text-foreground">No {status} agents</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          {status === "pending"
            ? "No pending agent registration requests awaiting approval."
            : `There are currently no agents with '${status}' status.`}
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-xl border bg-card overflow-hidden shadow-card">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-muted/50 text-xs font-semibold uppercase tracking-wider text-muted-foreground border-b">
            <tr>
              <th className="px-4 py-3">Agent & Agency</th>
              <th className="px-4 py-3">Assigned Sub-Admin</th>
              <th className="px-4 py-3">Contact</th>
              <th className="px-4 py-3">Location</th>
              <th className="px-4 py-3">Date Applied</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {agents.map((agent) => {
              const assignedSubAdmin = agent.sub_admin_id && subAdminMap ? subAdminMap.get(agent.sub_admin_id) : null;
              return (
                <tr key={agent.id} className="hover:bg-muted/30 transition-colors">
                  <td className="px-4 py-3">
                    <div className="font-semibold text-foreground">{agent.full_name}</div>
                    <div className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
                      <Building2 className="h-3 w-3" />
                      {agent.agency_name}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs">
                    {assignedSubAdmin ? (
                      <div>
                        <div className="font-medium text-primary flex items-center gap-1">
                          <ShieldCheck className="h-3.5 w-3.5 text-primary" />
                          <span>{assignedSubAdmin.organization_name}</span>
                        </div>
                        <div className="text-[11px] text-muted-foreground">{assignedSubAdmin.full_name}</div>
                      </div>
                    ) : (
                      <Badge variant="outline" className="text-[10px] text-amber-700 border-amber-300 bg-amber-50">
                        Unassigned
                      </Badge>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <div className="text-foreground">{agent.email}</div>
                    <div className="text-muted-foreground">{agent.mobile}</div>
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <div className="text-foreground">{agent.district}</div>
                    <div className="text-muted-foreground">{agent.state}</div>
                  </td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">
                    {new Date(agent.created_at).toLocaleDateString("en-IN", {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    })}
                  </td>
                  <td className="px-4 py-3">{getStatusBadge(agent.status)}</td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 px-2 gap-1"
                        onClick={() => onView(agent)}
                      >
                        <Eye className="h-3.5 w-3.5" />
                        View
                      </Button>

                      {onReassign && (
                        <Button
                          variant={!agent.sub_admin_id ? "outline" : "ghost"}
                          size="sm"
                          className={`h-8 px-2 gap-1 ${
                            !agent.sub_admin_id
                              ? "text-blue-700 border-blue-300 bg-blue-50 hover:bg-blue-100 font-medium"
                              : "text-primary hover:bg-primary/10"
                          }`}
                          onClick={() => onReassign(agent)}
                          title={!agent.sub_admin_id ? "Assign to Sub-Admin" : "Reassign to another Sub-Admin"}
                        >
                          <ArrowRightLeft className="h-3.5 w-3.5" />
                          {!agent.sub_admin_id ? "Assign Sub-Admin" : "Reassign"}
                        </Button>
                      )}

                      {status === "pending" && (
                        <>
                          <Button
                            size="sm"
                            className="h-8 px-2.5 bg-emerald-600 hover:bg-emerald-700 text-white gap-1"
                            disabled={busyId === agent.id}
                            onClick={() => onApprove?.(agent.id)}
                          >
                            <CheckCircle className="h-3.5 w-3.5" />
                            Approve
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8 px-2 text-destructive hover:bg-destructive/10"
                            disabled={busyId === agent.id}
                            onClick={() => onReject?.(agent.id)}
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            Reject
                          </Button>
                        </>
                      )}

                      {status === "approved" && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-8 px-2.5 text-amber-700 hover:bg-amber-50 border-amber-300 gap-1"
                          disabled={busyId === agent.id}
                          onClick={() => onSuspend?.(agent.id)}
                        >
                          <PauseCircle className="h-3.5 w-3.5" />
                          Suspend
                        </Button>
                      )}

                      {status === "suspended" && (
                        <Button
                          size="sm"
                          className="h-8 px-2.5 bg-emerald-600 hover:bg-emerald-700 text-white gap-1"
                          disabled={busyId === agent.id}
                          onClick={() => onReactivate?.(agent.id)}
                        >
                          <PlayCircle className="h-3.5 w-3.5" />
                          Reactivate
                        </Button>
                      )}

                      {status === "rejected" && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 px-2 text-emerald-700 hover:bg-emerald-50 border-emerald-300 gap-1"
                          disabled={busyId === agent.id}
                          onClick={() => onApprove?.(agent.id)}
                        >
                          <CheckCircle className="h-3.5 w-3.5" />
                          Approve
                        </Button>
                      )}

                      {onDelete && agent.status !== "deleted" && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 px-2 text-destructive hover:bg-destructive/10 border-destructive/30 gap-1"
                          disabled={busyId === agent.id}
                          onClick={() => onDelete(agent)}
                          data-testid={`delete-agent-btn-${agent.id}`}
                          title="Delete Agent"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Delete
                        </Button>
                      )}

                      {onPermanentDelete && agent.status === "deleted" && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 px-2 text-destructive hover:bg-destructive/10 border-destructive/30 gap-1"
                          disabled={busyId === agent.id}
                          onClick={() => onPermanentDelete(agent)}
                          data-testid={`permanent-delete-agent-btn-${agent.id}`}
                          title="Permanently Delete Agent"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Permanent Delete
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default AdminAgentManagement;
