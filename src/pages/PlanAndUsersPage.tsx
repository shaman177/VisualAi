import React, { useMemo, useState } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import * as Dialog from "@radix-ui/react-dialog";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, MoreHorizontal, Plus, Search, AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { api } from "../api/endpoints";
import { ApiError } from "../api/client";
import type { Plan, User, UserRole } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import {
  Badge,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  PageHeader,
  Pagination,
  RelativeTime,
  TableSkeleton,
} from "../components/ui";

const ROLE_EXPLANATIONS: Record<UserRole, string> = {
  admin: "Full access to setup, plants, asset types, assets, rules, and team.",
  approver: "Reviews and approves Tier 2 work order requests and post-repair QA sign-off.",
  technician: "Receives live alerts, repairs equipment with photo evidence, and uses the AI copilot.",
};

function generateTempPassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  let out = "";
  const arr = new Uint32Array(12);
  crypto.getRandomValues(arr);
  for (let i = 0; i < 12; i++) {
    out += chars[arr[i] % chars.length];
  }
  return out;
}

function formatLimit(value: number | null, suffix = ""): string {
  if (value === null) return "Unlimited";
  return suffix ? `${value} ${suffix}` : String(value);
}

function meterLevel(used: number, limit: number | null): "normal" | "warn" | "full" {
  if (limit === null || limit <= 0) return "normal";
  const ratio = used / limit;
  if (ratio >= 1) return "full";
  if (ratio >= 0.8) return "warn";
  return "normal";
}

function meterPct(used: number, limit: number | null): number {
  if (limit === null || limit <= 0) return used > 0 ? 15 : 0;
  return Math.min(100, Math.round((used / limit) * 100));
}

export const PlanAndUsersPage: React.FC = () => {
  const { user: currentUser } = useAuth();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState("users");

  // Users filters
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);

  // Dialog states
  const [addUserOpen, setAddUserOpen] = useState(false);
  const [newFullName, setNewFullName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newRole, setNewRole] = useState<UserRole>("technician");
  const [newPlantId, setNewPlantId] = useState<string>("");
  const [tempPassword, setTempPassword] = useState("");
  const [createdPasswordView, setCreatedPasswordView] = useState<{
    title: string;
    email: string;
    password: string;
  } | null>(null);
  const [userFormError, setUserFormError] = useState<string | null>(null);

  const [editUserTarget, setEditUserTarget] = useState<User | null>(null);
  const [editName, setEditName] = useState("");
  const [editRole, setEditRole] = useState<UserRole>("technician");
  const [editPlantId, setEditPlantId] = useState<string>("");
  const [editUserError, setEditUserError] = useState<string | null>(null);

  const [deactivateTarget, setDeactivateTarget] = useState<User | null>(null);

  // Plan dialog states
  const [planDialogMode, setPlanDialogMode] = useState<"create" | "edit" | null>(null);
  const [editingPlan, setEditingPlan] = useState<Plan | null>(null);
  const [planName, setPlanName] = useState("");
  const [planMaxUsers, setPlanMaxUsers] = useState("");
  const [planMaxAssets, setPlanMaxAssets] = useState("");
  const [planMaxDocs, setPlanMaxDocs] = useState("");
  const [planMaxStorage, setPlanMaxStorage] = useState("");
  const [planActive, setPlanActive] = useState(true);
  const [planFormError, setPlanFormError] = useState<string | null>(null);

  const [switchPlanTarget, setSwitchPlanTarget] = useState<Plan | null>(null);

  const orgQuery = useQuery({
    queryKey: ["organization"],
    queryFn: api.getOrganization,
  });

  const usersQuery = useQuery({
    queryKey: ["users", search, roleFilter, statusFilter, page],
    queryFn: () =>
      api.listUsers({
        q: search.trim() || undefined,
        role: roleFilter || undefined,
        status: statusFilter || undefined,
        page,
        page_size: 20,
      }),
  });

  const plansQuery = useQuery({
    queryKey: ["plans"],
    queryFn: api.listPlans,
  });

  const plantsQuery = useQuery({
    queryKey: ["plants", "users-page"],
    queryFn: () => api.listPlants({ page_size: 100 }),
  });

  const aiStatusQuery = useQuery({
    queryKey: ["ai-status"],
    queryFn: api.aiStatus,
  });

  const plantsById = useMemo(() => {
    const map: Record<number, string> = {};
    plantsQuery.data?.items.forEach((p) => {
      map[p.id] = p.name;
    });
    return map;
  }, [plantsQuery.data]);

  const activeAdminCount = useMemo(() => {
    const items = usersQuery.data?.items ?? [];
    return items.filter((u) => u.role === "admin" && u.is_active).length;
  }, [usersQuery.data]);

  const atUserQuota = useMemo(() => {
    const org = orgQuery.data;
    if (!org || org.plan.max_users === null) return false;
    return org.usage.users >= org.plan.max_users;
  }, [orgQuery.data]);

  const invalidateTeamAndOrg = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["users"] }),
      queryClient.invalidateQueries({ queryKey: ["organization"] }),
      queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
    ]);
  };

  const createUserMut = useMutation({
    mutationFn: api.createUser,
    onSuccess: async (res) => {
      await invalidateTeamAndOrg();
      setAddUserOpen(false);
      setCreatedPasswordView({
        title: "User added",
        email: res.user.email,
        password: res.temporary_password,
      });
      toast.success("User added");
    },
    onError: (err) => {
      setUserFormError(err instanceof ApiError ? err.message : "Could not add user.");
    },
  });

  const updateUserMut = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: number;
      payload: { full_name: string; role: UserRole; plant_id: number | null };
    }) => api.updateUser(id, payload),
    onSuccess: async () => {
      await invalidateTeamAndOrg();
      setEditUserTarget(null);
      toast.success("User updated");
    },
    onError: (err) => {
      setEditUserError(err instanceof ApiError ? err.message : "Could not update user.");
    },
  });

  const resetPwMut = useMutation({
    mutationFn: api.resetUserPassword,
    onSuccess: async (res) => {
      await invalidateTeamAndOrg();
      setCreatedPasswordView({
        title: "Temporary password reset",
        email: res.user.email,
        password: res.temporary_password,
      });
      toast.success("Password reset");
    },
    onError: (err) => {
      toast.error(err instanceof ApiError ? err.message : "Could not reset password.");
    },
  });

  const toggleActiveMut = useMutation({
    mutationFn: ({ id, active }: { id: number; active: boolean }) =>
      active ? api.reactivateUser(id) : api.deactivateUser(id),
    onSuccess: async (u) => {
      await invalidateTeamAndOrg();
      setDeactivateTarget(null);
      toast.success(u.is_active ? "User reactivated" : "User deactivated");
    },
    onError: (err) => {
      toast.error(err instanceof ApiError ? err.message : "Could not update user status.");
    },
  });

  const savePlanMut = useMutation({
    mutationFn: async (payload: Omit<Plan, "id">) => {
      if (planDialogMode === "edit" && editingPlan) {
        return api.updatePlan(editingPlan.id, payload);
      }
      return api.createPlan(payload);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["plans"] }),
        queryClient.invalidateQueries({ queryKey: ["organization"] }),
      ]);
      setPlanDialogMode(null);
      toast.success(planDialogMode === "edit" ? "Plan updated" : "Plan created");
    },
    onError: (err) => {
      setPlanFormError(err instanceof ApiError ? err.message : "Could not save plan.");
    },
  });

  const switchPlanMut = useMutation({
    mutationFn: api.switchOrganizationPlan,
    onSuccess: async (org) => {
      await invalidateTeamAndOrg();
      setSwitchPlanTarget(null);
      toast.success(`Switched to ${org.plan.name}`);
    },
    onError: (err) => {
      toast.error(err instanceof ApiError ? err.message : "Could not switch plan.");
    },
  });

  const openAddUser = () => {
    setNewFullName("");
    setNewEmail("");
    setNewRole("technician");
    setNewPlantId("");
    setTempPassword(generateTempPassword());
    setUserFormError(null);
    setAddUserOpen(true);
  };

  const openEditUser = (u: User) => {
    setEditUserTarget(u);
    setEditName(u.full_name);
    setEditRole(u.role);
    setEditPlantId(u.plant_id != null ? String(u.plant_id) : "");
    setEditUserError(null);
  };

  const openAddPlan = () => {
    setPlanDialogMode("create");
    setEditingPlan(null);
    setPlanName("");
    setPlanMaxUsers("");
    setPlanMaxAssets("");
    setPlanMaxDocs("");
    setPlanMaxStorage("");
    setPlanActive(true);
    setPlanFormError(null);
  };

  const openEditPlan = (p: Plan) => {
    setPlanDialogMode("edit");
    setEditingPlan(p);
    setPlanName(p.name);
    setPlanMaxUsers(p.max_users === null ? "" : String(p.max_users));
    setPlanMaxAssets(p.max_assets === null ? "" : String(p.max_assets));
    setPlanMaxDocs(p.max_documents === null ? "" : String(p.max_documents));
    setPlanMaxStorage(p.max_storage_mb === null ? "" : String(p.max_storage_mb));
    setPlanActive(p.is_active);
    setPlanFormError(null);
  };

  const handleSavePlan = (e: React.FormEvent) => {
    e.preventDefault();
    setPlanFormError(null);
    if (!planName.trim()) {
      setPlanFormError("Enter a plan name.");
      return;
    }
    const parseOpt = (raw: string): number | null => {
      if (!raw.trim()) return null;
      const n = Number(raw);
      return Number.isFinite(n) && n >= 1 ? Math.floor(n) : NaN;
    };
    const mu = parseOpt(planMaxUsers);
    const ma = parseOpt(planMaxAssets);
    const md = parseOpt(planMaxDocs);
    const ms = parseOpt(planMaxStorage);
    if ([mu, ma, md, ms].some((v) => Number.isNaN(v))) {
      setPlanFormError("Limits must be whole numbers of 1 or more, or left blank for unlimited.");
      return;
    }
    savePlanMut.mutate({
      name: planName.trim(),
      max_users: mu,
      max_assets: ma,
      max_documents: md,
      max_storage_mb: ms,
      is_active: planActive,
    });
  };

  const getSwitchBlockReason = (target: Plan): string | null => {
    const usage = orgQuery.data?.usage;
    if (!usage) return null;
    const issues: string[] = [];
    if (target.max_users !== null && usage.users > target.max_users) {
      issues.push(`${usage.users} active users exceed the ${target.max_users} user limit`);
    }
    if (target.max_assets !== null && usage.assets > target.max_assets) {
      issues.push(`${usage.assets} active assets exceed the ${target.max_assets} asset limit`);
    }
    if (target.max_documents !== null && usage.documents > target.max_documents) {
      issues.push(`${usage.documents} documents exceed the ${target.max_documents} document limit`);
    }
    if (target.max_storage_mb !== null && usage.storage_mb > target.max_storage_mb) {
      issues.push(
        `${usage.storage_mb.toFixed(1)} MB used exceeds the ${target.max_storage_mb} MB limit`
      );
    }
    return issues.length > 0 ? issues.join("; ") : null;
  };

  const copyText = async (val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      toast.success("Temporary password copied");
    } catch {
      toast.error("Could not copy to clipboard.");
    }
  };

  return (
    <div className="section-stack">
      <PageHeader
        title="Plan and users"
        subtitle="Manage team accounts, roles, and your organization's plan limits."
        actions={
          activeTab === "users" ? (
            <button type="button" className="btn btn--primary" onClick={openAddUser}>
              <Plus />
              Add user
            </button>
          ) : (
            <button type="button" className="btn btn--primary" onClick={openAddPlan}>
              <Plus />
              Add plan
            </button>
          )
        }
      />

      <Tabs.Root value={activeTab} onValueChange={setActiveTab}>
        <Tabs.List className="tabs" aria-label="Plan and users sections">
          <Tabs.Trigger value="users" className="tabs__tab">
            Users
          </Tabs.Trigger>
          <Tabs.Trigger value="plans" className="tabs__tab">
            Plans
          </Tabs.Trigger>
          <Tabs.Trigger value="ai" className="tabs__tab">
            AI providers
          </Tabs.Trigger>
        </Tabs.List>

        <Tabs.Content value="users">
          <div className="section-stack">
            {atUserQuota && orgQuery.data && (
              <div className="callout callout--warning" role="status">
                <AlertTriangle size={18} style={{ flex: "none", marginTop: 2 }} />
                <div>
                  Your <strong>{orgQuery.data.plan.name}</strong> plan includes{" "}
                  {orgQuery.data.plan.max_users} users. Deactivate a user or{" "}
                  <button
                    type="button"
                    className="btn btn--ghost"
                    style={{ height: "auto", padding: "0 4px", textDecoration: "underline", color: "var(--coolant)" }}
                    onClick={() => setActiveTab("plans")}
                  >
                    switch plan
                  </button>{" "}
                  to add more.
                </div>
              </div>
            )}

            {usersQuery.isLoading ? (
              <TableSkeleton rows={5} cols={5} />
            ) : usersQuery.isError ? (
              <ErrorState
                message="We couldn't load users right now."
                onRetry={() => usersQuery.refetch()}
              />
            ) : (
              <div className="panel">
                <div className="toolbar">
                  <div className="toolbar__search" style={{ position: "relative" }}>
                    <Search
                      size={15}
                      style={{
                        position: "absolute",
                        left: 10,
                        top: "50%",
                        transform: "translateY(-50%)",
                        color: "var(--steel-500)",
                        pointerEvents: "none",
                      }}
                    />
                    <input
                      type="search"
                      className="input"
                      style={{ paddingLeft: 32 }}
                      placeholder="Search name or email..."
                      aria-label="Search users"
                      value={search}
                      onChange={(e) => {
                        setSearch(e.target.value);
                        setPage(1);
                      }}
                    />
                  </div>
                  <select
                    className="select"
                    style={{ width: 150 }}
                    aria-label="Filter by role"
                    value={roleFilter}
                    onChange={(e) => {
                      setRoleFilter(e.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="">All roles</option>
                    <option value="admin">Admin</option>
                    <option value="approver">Approver</option>
                    <option value="technician">Technician</option>
                  </select>
                  <select
                    className="select"
                    style={{ width: 150 }}
                    aria-label="Filter by status"
                    value={statusFilter}
                    onChange={(e) => {
                      setStatusFilter(e.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="">All statuses</option>
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                  <span className="toolbar__spacer muted" style={{ fontSize: "var(--text-sm)" }}>
                    {usersQuery.data?.total ?? 0} total
                  </span>
                </div>

                {usersQuery.data && usersQuery.data.items.length === 0 ? (
                  <EmptyState
                    title="No users match your filters"
                    description="Clear your search or filters, or add a new team member."
                  />
                ) : (
                  <>
                    <div className="table-wrap">
                      <table className="table">
                        <thead>
                          <tr>
                            <th>User</th>
                            <th>Role</th>
                            <th>Plant</th>
                            <th>Status</th>
                            <th>Last sign-in</th>
                            <th className="table__actions">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {usersQuery.data?.items.map((u) => {
                            const isSelf = currentUser?.id === u.id;
                            const isLastActiveAdmin =
                              u.role === "admin" && u.is_active && activeAdminCount <= 1;
                            const disableDeactivateReason = isSelf
                              ? "You cannot deactivate yourself"
                              : isLastActiveAdmin
                              ? "Cannot deactivate the last active admin"
                              : null;
                            const roleLabel =
                              u.role.charAt(0).toUpperCase() + u.role.slice(1);

                            return (
                              <tr key={u.id}>
                                <td>
                                  <div className="table__primary">
                                    {u.full_name} {isSelf && <span className="muted">(you)</span>}
                                  </div>
                                  <div className="table__secondary">{u.email}</div>
                                </td>
                                <td>
                                  <Badge tone={u.role === "admin" ? "inspection" : "neutral"}>
                                    {roleLabel}
                                  </Badge>
                                </td>
                                <td>
                                  {u.plant_id != null ? (
                                    <span>{plantsById[u.plant_id] ?? `Plant #${u.plant_id}`}</span>
                                  ) : (
                                    <span className="muted">All plants</span>
                                  )}
                                </td>
                                <td>
                                  <Badge tone={u.is_active ? "success" : "neutral"}>
                                    {u.is_active ? "Active" : "Inactive"}
                                  </Badge>
                                </td>
                                <td>
                                  <RelativeTime iso={u.last_login_at} />
                                </td>
                                <td className="table__actions">
                                  <DropdownMenu.Root>
                                    <DropdownMenu.Trigger asChild>
                                      <button
                                        type="button"
                                        className="btn btn--ghost btn--icon"
                                        aria-label={`Actions for ${u.full_name}`}
                                      >
                                        <MoreHorizontal size={16} />
                                      </button>
                                    </DropdownMenu.Trigger>
                                    <DropdownMenu.Portal>
                                      <DropdownMenu.Content className="popover" align="end" style={{ zIndex: 60 }}>
                                        <DropdownMenu.Item
                                          className="menu-item"
                                          onSelect={() => openEditUser(u)}
                                        >
                                          Edit details
                                        </DropdownMenu.Item>
                                        <DropdownMenu.Item
                                          className="menu-item"
                                          onSelect={() => resetPwMut.mutate(u.id)}
                                        >
                                          Reset password
                                        </DropdownMenu.Item>
                                        {u.is_active ? (
                                          <DropdownMenu.Item
                                            className="menu-item menu-item--danger"
                                            disabled={!!disableDeactivateReason}
                                            style={
                                              disableDeactivateReason
                                                ? { opacity: 0.55, cursor: "not-allowed" }
                                                : undefined
                                            }
                                            onSelect={() => {
                                              if (!disableDeactivateReason) setDeactivateTarget(u);
                                            }}
                                          >
                                            <div>
                                              <div>Deactivate</div>
                                              {disableDeactivateReason && (
                                                <div className="table__secondary">
                                                  {disableDeactivateReason}
                                                </div>
                                              )}
                                            </div>
                                          </DropdownMenu.Item>
                                        ) : (
                                          <DropdownMenu.Item
                                            className="menu-item"
                                            onSelect={() =>
                                              toggleActiveMut.mutate({ id: u.id, active: true })
                                            }
                                          >
                                            Reactivate
                                          </DropdownMenu.Item>
                                        )}
                                      </DropdownMenu.Content>
                                    </DropdownMenu.Portal>
                                  </DropdownMenu.Root>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    <Pagination
                      page={page}
                      pageSize={20}
                      total={usersQuery.data?.total ?? 0}
                      onPageChange={setPage}
                    />
                  </>
                )}
              </div>
            )}
          </div>
        </Tabs.Content>

        <Tabs.Content value="plans">
          <div className="section-stack">
            {orgQuery.isLoading ? (
              <TableSkeleton rows={3} cols={4} />
            ) : orgQuery.isError ? (
              <ErrorState
                message="We couldn't load your organization's plan."
                onRetry={() => orgQuery.refetch()}
              />
            ) : orgQuery.data && (
              <div className="panel">
                <div className="panel__head">
                  <div>
                    <h2>Your plan: {orgQuery.data.plan.name}</h2>
                    <p className="muted" style={{ fontSize: "var(--text-sm)" }}>
                      Usage across {orgQuery.data.name}. Meters turn amber at 80% and red at 100%.
                    </p>
                  </div>
                </div>
                <div className="panel__body">
                  <div className="meters-grid">
                    <div
                      className="meter"
                      data-level={meterLevel(
                        orgQuery.data.usage.users,
                        orgQuery.data.plan.max_users
                      )}
                    >
                      <div className="meter__head">
                        <span>Active users</span>
                        <span className="tabular">
                          {orgQuery.data.usage.users} /{" "}
                          {formatLimit(orgQuery.data.plan.max_users)}
                        </span>
                      </div>
                      <div className="meter__bar">
                        <div
                          className="meter__fill"
                          style={{
                            width: `${meterPct(
                              orgQuery.data.usage.users,
                              orgQuery.data.plan.max_users
                            )}%`,
                          }}
                        />
                      </div>
                    </div>

                    <div
                      className="meter"
                      data-level={meterLevel(
                        orgQuery.data.usage.assets,
                        orgQuery.data.plan.max_assets
                      )}
                    >
                      <div className="meter__head">
                        <span>Active assets</span>
                        <span className="tabular">
                          {orgQuery.data.usage.assets} /{" "}
                          {formatLimit(orgQuery.data.plan.max_assets)}
                        </span>
                      </div>
                      <div className="meter__bar">
                        <div
                          className="meter__fill"
                          style={{
                            width: `${meterPct(
                              orgQuery.data.usage.assets,
                              orgQuery.data.plan.max_assets
                            )}%`,
                          }}
                        />
                      </div>
                    </div>

                    <div
                      className="meter"
                      data-level={meterLevel(
                        orgQuery.data.usage.documents,
                        orgQuery.data.plan.max_documents
                      )}
                    >
                      <div className="meter__head">
                        <span>Documents</span>
                        <span className="tabular">
                          {orgQuery.data.usage.documents} /{" "}
                          {formatLimit(orgQuery.data.plan.max_documents)}
                        </span>
                      </div>
                      <div className="meter__bar">
                        <div
                          className="meter__fill"
                          style={{
                            width: `${meterPct(
                              orgQuery.data.usage.documents,
                              orgQuery.data.plan.max_documents
                            )}%`,
                          }}
                        />
                      </div>
                    </div>

                    <div
                      className="meter"
                      data-level={meterLevel(
                        orgQuery.data.usage.storage_mb,
                        orgQuery.data.plan.max_storage_mb
                      )}
                    >
                      <div className="meter__head">
                        <span>Storage</span>
                        <span className="tabular">
                          {orgQuery.data.usage.storage_mb.toFixed(1)} MB /{" "}
                          {formatLimit(orgQuery.data.plan.max_storage_mb, "MB")}
                        </span>
                      </div>
                      <div className="meter__bar">
                        <div
                          className="meter__fill"
                          style={{
                            width: `${meterPct(
                              orgQuery.data.usage.storage_mb,
                              orgQuery.data.plan.max_storage_mb
                            )}%`,
                          }}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {plansQuery.isLoading ? (
              <TableSkeleton rows={3} cols={6} />
            ) : plansQuery.isError ? (
              <ErrorState
                message="We couldn't load available plans."
                onRetry={() => plansQuery.refetch()}
              />
            ) : (
              <div className="panel">
                <div className="panel__head">
                  <h3>Available plans</h3>
                </div>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Plan</th>
                        <th>Users</th>
                        <th>Assets</th>
                        <th>Documents</th>
                        <th>Storage</th>
                        <th>Status</th>
                        <th className="table__actions">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {plansQuery.data?.map((p) => {
                        const isCurrent = orgQuery.data?.plan_id === p.id;
                        const blockReason = getSwitchBlockReason(p);
                        return (
                          <tr key={p.id}>
                            <td>
                              <div className="table__primary">
                                {p.name}{" "}
                                {isCurrent && <Badge tone="success">Current plan</Badge>}
                              </div>
                            </td>
                            <td className="tabular">{formatLimit(p.max_users)}</td>
                            <td className="tabular">{formatLimit(p.max_assets)}</td>
                            <td className="tabular">{formatLimit(p.max_documents)}</td>
                            <td className="tabular">{formatLimit(p.max_storage_mb, "MB")}</td>
                            <td>
                              <Badge tone={p.is_active ? "success" : "neutral"}>
                                {p.is_active ? "Active" : "Inactive"}
                              </Badge>
                            </td>
                            <td className="table__actions">
                              <div style={{ display: "inline-flex", gap: "var(--s-2)", alignItems: "center" }}>
                                <button
                                  type="button"
                                  className="btn btn--secondary"
                                  onClick={() => openEditPlan(p)}
                                >
                                  Edit
                                </button>
                                {!isCurrent && (
                                  <button
                                    type="button"
                                    className="btn btn--primary"
                                    disabled={!p.is_active || !!blockReason}
                                    title={blockReason ?? undefined}
                                    onClick={() => setSwitchPlanTarget(p)}
                                  >
                                    Switch to this plan
                                  </button>
                                )}
                              </div>
                              {!isCurrent && blockReason && (
                                <div className="table__secondary" style={{ marginTop: 4 }}>
                                  Blocked: {blockReason}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </Tabs.Content>

        <Tabs.Content value="ai">
          <div className="section-stack">
            {aiStatusQuery.isLoading ? (
              <TableSkeleton rows={4} cols={3} />
            ) : aiStatusQuery.isError || !aiStatusQuery.data ? (
              <ErrorState
                message="We couldn't load AI provider configuration."
                onRetry={() => aiStatusQuery.refetch()}
              />
            ) : (
              <>
                <div className="panel panel__body" style={{ display: "grid", gap: "var(--s-3)" }}>
                  <div className="section-head">
                    <div>
                      <h3>AI Provider Router &amp; Local Fallback</h3>
                      <p className="muted" style={{ fontSize: "var(--text-sm)" }}>
                        Order: {aiStatusQuery.data.provider_order.join(" → ")} · Active fallback:{" "}
                        <strong>{aiStatusQuery.data.fallback_mode}</strong>
                      </p>
                    </div>
                    <Badge tone={aiStatusQuery.data.ollama_reachable ? "success" : "workorder"}>
                      {aiStatusQuery.data.ollama_reachable ? "Ollama Online" : "Ollama Offline (Mock Ready)"}
                    </Badge>
                  </div>
                  <div className="table__secondary">{aiStatusQuery.data.ollama_message}</div>
                </div>

                <div className="panel">
                  <div className="panel__head">
                    <h3>Configured Providers</h3>
                    <span className="muted" style={{ fontSize: "var(--text-xs)" }}>
                      API keys live only in backend .env and are never sent to the browser.
                    </span>
                  </div>
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Provider</th>
                          <th>Status</th>
                          <th>Details</th>
                        </tr>
                      </thead>
                      <tbody>
                        {aiStatusQuery.data.providers.map((p) => (
                          <tr key={p.name}>
                            <td className="table__primary" style={{ textTransform: "capitalize" }}>
                              {p.name}
                            </td>
                            <td>
                              {p.name === "ollama" ? (
                                <Badge tone={p.reachable ? "success" : "workorder"}>
                                  {p.reachable ? "Reachable" : "Not running"}
                                </Badge>
                              ) : (
                                <Badge tone={p.configured ? "success" : "neutral"}>
                                  {p.configured ? "Configured" : "Not configured"}
                                </Badge>
                              )}
                            </td>
                            <td className="table__secondary">
                              {p.name === "ollama"
                                ? `Chat: ${p.chat_model} · Embed: ${p.embed_model}`
                                : p.configured
                                ? "API key loaded in backend environment"
                                : "Skipped automatically by router"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </div>
        </Tabs.Content>
      </Tabs.Root>

      {/* Add User Dialog */}
      <Dialog.Root open={addUserOpen} onOpenChange={setAddUserOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="overlay" />
          <Dialog.Content className="dialog">
            <div className="dialog__head">
              <Dialog.Title asChild>
                <h2>Add user</h2>
              </Dialog.Title>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setUserFormError(null);
                if (!newFullName.trim() || !newEmail.trim()) {
                  setUserFormError("Enter full name and email.");
                  return;
                }
                createUserMut.mutate({
                  full_name: newFullName.trim(),
                  email: newEmail.trim(),
                  role: newRole,
                  plant_id: newPlantId ? Number(newPlantId) : null,
                  temporary_password: tempPassword,
                });
              }}
            >
              <div className="dialog__body form">
                {userFormError && (
                  <div className="callout callout--danger" role="alert">
                    {userFormError}
                  </div>
                )}

                <div className="field">
                  <label className="field__label" htmlFor="add-user-name">
                    Full name
                  </label>
                  <input
                    id="add-user-name"
                    className="input"
                    value={newFullName}
                    onChange={(e) => setNewFullName(e.target.value)}
                    required
                  />
                </div>

                <div className="field">
                  <label className="field__label" htmlFor="add-user-email">
                    Email
                  </label>
                  <input
                    id="add-user-email"
                    type="email"
                    className="input"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    required
                  />
                </div>

                <div className="field">
                  <label className="field__label" htmlFor="add-user-role">
                    Role
                  </label>
                  <select
                    id="add-user-role"
                    className="select"
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value as UserRole)}
                  >
                    <option value="admin">Admin</option>
                    <option value="approver">Approver</option>
                    <option value="technician">Technician</option>
                  </select>
                  <span className="field__hint">{ROLE_EXPLANATIONS[newRole]}</span>
                </div>

                <div className="field">
                  <label className="field__label" htmlFor="add-user-plant">
                    Plant scope <span className="field__optional">optional</span>
                  </label>
                  <select
                    id="add-user-plant"
                    className="select"
                    value={newPlantId}
                    onChange={(e) => setNewPlantId(e.target.value)}
                  >
                    <option value="">All plants (org-wide)</option>
                    {plantsQuery.data?.items.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label className="field__label" htmlFor="add-user-temp">
                    Temporary password
                  </label>
                  <span className="field__hint">
                    Shown once. The user must change it at first sign-in.
                  </span>
                  <div style={{ display: "flex", gap: "var(--s-2)" }}>
                    <input
                      id="add-user-temp"
                      className="input mono"
                      value={tempPassword}
                      readOnly
                    />
                    <button
                      type="button"
                      className="btn btn--secondary"
                      onClick={() => copyText(tempPassword)}
                    >
                      <Copy />
                      Copy
                    </button>
                  </div>
                </div>
              </div>
              <div className="dialog__foot">
                <Dialog.Close asChild>
                  <button type="button" className="btn btn--secondary">
                    Cancel
                  </button>
                </Dialog.Close>
                <button
                  type="submit"
                  className="btn btn--primary"
                  disabled={createUserMut.isPending}
                  aria-busy={createUserMut.isPending}
                >
                  Add user
                </button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* One-time Temporary Password Display Dialog */}
      <Dialog.Root
        open={!!createdPasswordView}
        onOpenChange={(open) => {
          if (!open) setCreatedPasswordView(null);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="overlay" />
          <Dialog.Content className="dialog">
            <div className="dialog__head">
              <Dialog.Title asChild>
                <h2>{createdPasswordView?.title}</h2>
              </Dialog.Title>
            </div>
            <div className="dialog__body form">
              <p className="prose" style={{ color: "var(--steel-700)" }}>
                Share this temporary password with <strong>{createdPasswordView?.email}</strong>.
                It will not be shown again, and they must change it on their next sign-in.
              </p>
              <div style={{ display: "flex", gap: "var(--s-2)" }}>
                <input
                  className="input mono"
                  readOnly
                  value={createdPasswordView?.password ?? ""}
                  aria-label="Temporary password"
                />
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={() => copyText(createdPasswordView?.password ?? "")}
                >
                  <Copy />
                  Copy
                </button>
              </div>
            </div>
            <div className="dialog__foot">
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => setCreatedPasswordView(null)}
              >
                <Check />
                Done
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Edit User Dialog */}
      <Dialog.Root
        open={!!editUserTarget}
        onOpenChange={(open) => {
          if (!open) setEditUserTarget(null);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="overlay" />
          <Dialog.Content className="dialog">
            <div className="dialog__head">
              <Dialog.Title asChild>
                <h2>Edit user</h2>
              </Dialog.Title>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!editUserTarget) return;
                setEditUserError(null);
                updateUserMut.mutate({
                  id: editUserTarget.id,
                  payload: {
                    full_name: editName.trim(),
                    role: editRole,
                    plant_id: editPlantId ? Number(editPlantId) : null,
                  },
                });
              }}
            >
              <div className="dialog__body form">
                {editUserError && (
                  <div className="callout callout--danger" role="alert">
                    {editUserError}
                  </div>
                )}
                <div className="field">
                  <label className="field__label" htmlFor="edit-user-name">
                    Full name
                  </label>
                  <input
                    id="edit-user-name"
                    className="input"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    required
                  />
                </div>
                <div className="field">
                  <label className="field__label" htmlFor="edit-user-role">
                    Role
                  </label>
                  <select
                    id="edit-user-role"
                    className="select"
                    value={editRole}
                    onChange={(e) => setEditRole(e.target.value as UserRole)}
                  >
                    <option value="admin">Admin</option>
                    <option value="approver">Approver</option>
                    <option value="technician">Technician</option>
                  </select>
                  <span className="field__hint">{ROLE_EXPLANATIONS[editRole]}</span>
                </div>
                <div className="field">
                  <label className="field__label" htmlFor="edit-user-plant">
                    Plant scope <span className="field__optional">optional</span>
                  </label>
                  <select
                    id="edit-user-plant"
                    className="select"
                    value={editPlantId}
                    onChange={(e) => setEditPlantId(e.target.value)}
                  >
                    <option value="">All plants (org-wide)</option>
                    {plantsQuery.data?.items.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="dialog__foot">
                <Dialog.Close asChild>
                  <button type="button" className="btn btn--secondary">
                    Cancel
                  </button>
                </Dialog.Close>
                <button
                  type="submit"
                  className="btn btn--primary"
                  disabled={updateUserMut.isPending}
                  aria-busy={updateUserMut.isPending}
                >
                  Save changes
                </button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Deactivate User Confirm */}
      <ConfirmDialog
        open={!!deactivateTarget}
        onOpenChange={(open) => {
          if (!open) setDeactivateTarget(null);
        }}
        title={`Deactivate ${deactivateTarget?.full_name}?`}
        description="They will no longer be able to sign in, and their seat will be freed under your plan."
        confirmLabel="Deactivate user"
        confirmTone="danger"
        busy={toggleActiveMut.isPending}
        onConfirm={() => {
          if (deactivateTarget) {
            toggleActiveMut.mutate({ id: deactivateTarget.id, active: false });
          }
        }}
      />

      {/* Add / Edit Plan Dialog */}
      <Dialog.Root
        open={!!planDialogMode}
        onOpenChange={(open) => {
          if (!open) setPlanDialogMode(null);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="overlay" />
          <Dialog.Content className="dialog">
            <div className="dialog__head">
              <Dialog.Title asChild>
                <h2>{planDialogMode === "edit" ? "Edit plan" : "Add plan"}</h2>
              </Dialog.Title>
            </div>
            <form onSubmit={handleSavePlan}>
              <div className="dialog__body form form--two">
                {planFormError && (
                  <div className="callout callout--danger field--full" role="alert">
                    {planFormError}
                  </div>
                )}
                <div className="field field--full">
                  <label className="field__label" htmlFor="plan-name">
                    Plan name
                  </label>
                  <input
                    id="plan-name"
                    className="input"
                    value={planName}
                    onChange={(e) => setPlanName(e.target.value)}
                    required
                  />
                </div>
                <div className="field">
                  <label className="field__label" htmlFor="plan-users">
                    Max users
                  </label>
                  <span className="field__hint">Leave blank for unlimited.</span>
                  <input
                    id="plan-users"
                    type="number"
                    min={1}
                    className="input"
                    value={planMaxUsers}
                    onChange={(e) => setPlanMaxUsers(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label className="field__label" htmlFor="plan-assets">
                    Max assets
                  </label>
                  <span className="field__hint">Leave blank for unlimited.</span>
                  <input
                    id="plan-assets"
                    type="number"
                    min={1}
                    className="input"
                    value={planMaxAssets}
                    onChange={(e) => setPlanMaxAssets(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label className="field__label" htmlFor="plan-docs">
                    Max documents
                  </label>
                  <span className="field__hint">Leave blank for unlimited.</span>
                  <input
                    id="plan-docs"
                    type="number"
                    min={1}
                    className="input"
                    value={planMaxDocs}
                    onChange={(e) => setPlanMaxDocs(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label className="field__label" htmlFor="plan-storage">
                    Max storage (MB)
                  </label>
                  <span className="field__hint">Leave blank for unlimited.</span>
                  <input
                    id="plan-storage"
                    type="number"
                    min={1}
                    className="input"
                    value={planMaxStorage}
                    onChange={(e) => setPlanMaxStorage(e.target.value)}
                  />
                </div>
              </div>
              <div className="dialog__foot">
                <Dialog.Close asChild>
                  <button type="button" className="btn btn--secondary">
                    Cancel
                  </button>
                </Dialog.Close>
                <button
                  type="submit"
                  className="btn btn--primary"
                  disabled={savePlanMut.isPending}
                  aria-busy={savePlanMut.isPending}
                >
                  {planDialogMode === "edit" ? "Save plan" : "Add plan"}
                </button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Switch Plan Confirm */}
      <ConfirmDialog
        open={!!switchPlanTarget}
        onOpenChange={(open) => {
          if (!open) setSwitchPlanTarget(null);
        }}
        title={`Switch to ${switchPlanTarget?.name}?`}
        description={
          switchPlanTarget
            ? `Your new limits will be ${formatLimit(
                switchPlanTarget.max_users
              )} users, ${formatLimit(switchPlanTarget.max_assets)} assets, ${formatLimit(
                switchPlanTarget.max_documents
              )} documents, and ${formatLimit(switchPlanTarget.max_storage_mb, "MB")} storage.`
            : ""
        }
        confirmLabel="Switch plan"
        busy={switchPlanMut.isPending}
        onConfirm={() => {
          if (switchPlanTarget) switchPlanMut.mutate(switchPlanTarget.id);
        }}
      />
    </div>
  );
};
