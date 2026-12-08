import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as Switch from "@radix-ui/react-switch";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Info, MoreHorizontal, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { api } from "../api/endpoints";
import { ApiError } from "../api/client";
import type { Rule, RuleResponse } from "../api/types";
import {
  Badge,
  EmptyState,
  ErrorState,
  PageHeader,
  Pagination,
  RelativeTime,
  TableSkeleton,
} from "../components/ui";

const RESPONSE_META: Record<
  RuleResponse,
  { label: string; tone: "emergency" | "workorder" | "inspection" }
> = {
  emergency: { label: "Emergency", tone: "emergency" },
  workorder: { label: "Work order request", tone: "workorder" },
  inspection: { label: "Inspection alert", tone: "inspection" },
};

export const RulesPage: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [search, setSearch] = useState("");
  const [assetFilter, setAssetFilter] = useState("");
  const [responseFilter, setResponseFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);

  const assetsQuery = useQuery({
    queryKey: ["assets", "rule-filter"],
    queryFn: () => api.listAssets({ page_size: 100 }),
  });

  const rulesQuery = useQuery({
    queryKey: ["rules", search, assetFilter, responseFilter, statusFilter, page],
    queryFn: () =>
      api.listRules({
        q: search.trim() || undefined,
        asset_id: assetFilter || undefined,
        response: responseFilter || undefined,
        status: statusFilter || undefined,
        page,
        page_size: 20,
      }),
  });

  const refreshRules = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["rules"] }),
      queryClient.invalidateQueries({ queryKey: ["assets"] }),
      queryClient.invalidateQueries({ queryKey: ["asset"] }),
      queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
    ]);
  };

  const toggleMut = useMutation({
    mutationFn: ({ id, enabled }: { id: number; enabled: boolean }) =>
      api.setRuleEnabled(id, enabled),
    onSuccess: refreshRules,
    onError: (err) => {
      toast.error(err instanceof ApiError ? err.message : "Could not update rule.");
    },
  });

  const dupMut = useMutation({
    mutationFn: api.duplicateRule,
    onSuccess: async () => {
      await refreshRules();
      toast.success("Rule duplicated");
    },
    onError: (err) => {
      toast.error(err instanceof ApiError ? err.message : "Could not duplicate rule.");
    },
  });

  const deleteMut = useMutation({
    mutationFn: api.deleteRule,
    onSuccess: refreshRules,
    onError: (err) => {
      toast.error(err instanceof ApiError ? err.message : "Could not delete rule.");
    },
  });

  const handleDeleteWithUndo = (rule: Rule) => {
    deleteMut.mutate(rule.id, {
      onSuccess: () => {
        toast(`Deleted "${rule.name}"`, {
          action: {
            label: "Undo",
            onClick: async () => {
              await api.createRule({
                asset_id: rule.asset_id,
                type_part_id: rule.type_part_id,
                name: rule.name,
                response: rule.response as RuleResponse,
                match: rule.match as "all" | "any",
                sla_hours: rule.sla_hours,
                auto_approve_hours: rule.auto_approve_hours,
                notify_roles: rule.notify_roles as Array<"admin" | "approver" | "technician">,
                is_enabled: rule.is_enabled,
                conditions: rule.conditions.map((c) => ({
                  metric_key: c.metric_key,
                  operator: c.operator as "gt" | "gte" | "lt" | "lte" | "eq" | "between",
                  value: c.value,
                  value_to: c.value_to,
                  duration_seconds: c.duration_seconds,
                })),
              });
              await refreshRules();
              toast.success("Rule restored");
            },
          },
        });
      },
    });
  };

  const hasFilters = !!(search || assetFilter || responseFilter || statusFilter);

  return (
    <div className="section-stack">
      <PageHeader
        title="Rules"
        subtitle="Define when machine metrics trigger an emergency work order, request, or inspection alert."
        actions={
          <Link to="/rules/new" className="btn btn--primary">
            <Plus />
            Add rule
          </Link>
        }
      />

      <div className="callout" role="note">
        <Info size={18} style={{ flex: "none", marginTop: 2, color: "var(--coolant)" }} />
        <div>Rules start working when live data is connected.</div>
      </div>

      {rulesQuery.isLoading ? (
        <TableSkeleton rows={5} cols={6} />
      ) : rulesQuery.isError ? (
        <ErrorState
          message="We couldn't load rules right now."
          onRetry={() => rulesQuery.refetch()}
        />
      ) : rulesQuery.data && rulesQuery.data.total === 0 && !hasFilters ? (
        <EmptyState
          title="No rules yet"
          description="No rules yet. Rules tell the system when a machine needs attention."
          action={
            <Link to="/rules/new" className="btn btn--primary">
              <Plus />
              Add rule
            </Link>
          }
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
                placeholder="Search rule name..."
                aria-label="Search rules"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
              />
            </div>
            <select
              className="select"
              style={{ width: 190 }}
              aria-label="Filter by asset"
              value={assetFilter}
              onChange={(e) => {
                setAssetFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All assets</option>
              {assetsQuery.data?.items.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            <select
              className="select"
              style={{ width: 180 }}
              aria-label="Filter by response"
              value={responseFilter}
              onChange={(e) => {
                setResponseFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All responses</option>
              <option value="emergency">Emergency</option>
              <option value="workorder">Work order request</option>
              <option value="inspection">Inspection alert</option>
            </select>
            <select
              className="select"
              style={{ width: 140 }}
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All statuses</option>
              <option value="enabled">On</option>
              <option value="disabled">Off</option>
            </select>
            <span className="toolbar__spacer muted" style={{ fontSize: "var(--text-sm)" }}>
              {rulesQuery.data?.total ?? 0} total
            </span>
          </div>

          {rulesQuery.data && rulesQuery.data.items.length === 0 ? (
            <EmptyState
              title="No rules match your filters"
              description="Try clearing your search or filter selections."
            />
          ) : (
            <>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Rule</th>
                      <th>Asset</th>
                      <th>Part</th>
                      <th>Response</th>
                      <th>Enabled</th>
                      <th>Updated</th>
                      <th className="table__actions">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rulesQuery.data?.items.map((rule) => {
                      const meta = RESPONSE_META[rule.response as RuleResponse];
                      return (
                        <tr key={rule.id}>
                          <td style={{ maxWidth: 380 }}>
                            <div className="table__primary">{rule.name}</div>
                            <div className="table__secondary">{rule.summary_sentence}</div>
                          </td>
                          <td>
                            <Link to={`/assets/${rule.asset_id}`}>{rule.asset_name}</Link>
                          </td>
                          <td>{rule.part_label || "Whole machine"}</td>
                          <td>
                            <Badge tone={meta?.tone ?? "neutral"}>
                              {meta?.label ?? rule.response}
                            </Badge>
                          </td>
                          <td>
                            <Switch.Root
                              className="switch"
                              checked={rule.is_enabled}
                              aria-label={`Enable ${rule.name}`}
                              onCheckedChange={(checked) =>
                                toggleMut.mutate({ id: rule.id, enabled: checked })
                              }
                            >
                              <Switch.Thumb className="switch__thumb" />
                            </Switch.Root>
                          </td>
                          <td>
                            <RelativeTime iso={rule.updated_at} />
                          </td>
                          <td className="table__actions">
                            <DropdownMenu.Root>
                              <DropdownMenu.Trigger asChild>
                                <button
                                  type="button"
                                  className="btn btn--ghost btn--icon"
                                  aria-label={`Actions for ${rule.name}`}
                                >
                                  <MoreHorizontal size={16} />
                                </button>
                              </DropdownMenu.Trigger>
                              <DropdownMenu.Portal>
                                <DropdownMenu.Content className="popover" align="end" style={{ zIndex: 60 }}>
                                  <DropdownMenu.Item
                                    className="menu-item"
                                    onSelect={() => navigate(`/rules/${rule.id}/edit`)}
                                  >
                                    Edit
                                  </DropdownMenu.Item>
                                  <DropdownMenu.Item
                                    className="menu-item"
                                    onSelect={() => dupMut.mutate(rule.id)}
                                  >
                                    Duplicate
                                  </DropdownMenu.Item>
                                  <DropdownMenu.Item
                                    className="menu-item menu-item--danger"
                                    onSelect={() => handleDeleteWithUndo(rule)}
                                  >
                                    Delete
                                  </DropdownMenu.Item>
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
                total={rulesQuery.data?.total ?? 0}
                onPageChange={setPage}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
};
