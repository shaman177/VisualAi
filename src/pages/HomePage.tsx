import React, { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import * as Dialog from "@radix-ui/react-dialog";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as Switch from "@radix-ui/react-switch";
import * as Tabs from "@radix-ui/react-tabs";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileText,
  MoreHorizontal,
  Plus,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../api/endpoints";
import { ApiError } from "../api/client";
import type {
  CommandCenterMachine,
  CommandCenterRule,
  RuleResponse,
} from "../api/types";
import type { HighlightTone } from "../models/materials";
import { useAuth } from "../auth/AuthContext";
import { FaultInjectorBar } from "../components/FaultInjectorBar";
import { MachineViewer } from "../components/MachineViewer";
import { DocumentSection } from "../components/DocumentSection";
import {
  Badge,
  EmptyState,
  ErrorState,
  IdChip,
  PageHeader,
  RelativeTime,
  TableSkeleton,
} from "../components/ui";
import { PlantFormDialog } from "./PlantsPage";

const RESPONSE_META: Record<
  RuleResponse,
  { label: string; tone: "emergency" | "workorder" | "inspection" }
> = {
  emergency: { label: "Emergency", tone: "emergency" },
  workorder: { label: "Work order request", tone: "workorder" },
  inspection: { label: "Inspection alert", tone: "inspection" },
};

function routingHint(rule: CommandCenterRule): string {
  if (rule.response === "emergency") {
    return `${rule.sla_hours ?? 4}h SLA → Worker`;
  }
  if (rule.response === "workorder") {
    return `${rule.auto_approve_hours ?? 24}h auto → Approver`;
  }
  const roles = rule.notify_roles.map((r) => (r === "technician" ? "Worker" : "Approver"));
  return `Notify ${roles.join(", ") || "Team"}`;
}

export const HomePage: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [selectedPlantId, setSelectedPlantId] = useState<number | null>(null);
  const [tierFilter, setTierFilter] = useState<string>("");
  const [selectedMachineId, setSelectedMachineId] = useState<number | null>(null);
  const [selectedComponentId, setSelectedComponentId] = useState<string | null>(null);
  const [explode, setExplode] = useState(0);

  // Collapsible bottom panel (collapsed by default for max 3D height)
  const [bottomOpen, setBottomOpen] = useState(false);
  const [bottomTab, setBottomTab] = useState<"rules" | "logs">("rules");

  // Modals for quick in-place creation/docs
  const [addPlantOpen, setAddPlantOpen] = useState(false);
  const [plantDocsOpenId, setPlantDocsOpenId] = useState<number | null>(null);
  const [machineDocsOpenId, setMachineDocsOpenId] = useState<number | null>(null);
  const [uploadDocOpen, setUploadDocOpen] = useState(false);
  const [uploadScope, setUploadScope] = useState<"asset" | "part" | "asset_type" | "plant">("asset");
  const [uploadPartId, setUploadPartId] = useState<string>("");

  const ccQuery = useQuery({
    queryKey: ["command-center", selectedPlantId, tierFilter],
    queryFn: () =>
      api.commandCenter({
        plant_id: selectedPlantId,
        response: tierFilter || undefined,
      }),
  });

  const data = ccQuery.data;
  const plants = useMemo(() => data?.plants ?? [], [data]);
  const machines = useMemo(() => data?.machines ?? [], [data]);
  const rules = useMemo(() => data?.rules ?? [], [data]);

  const activeMachine: CommandCenterMachine | null = useMemo(() => {
    if (machines.length === 0) return null;
    return machines.find((m) => m.id === selectedMachineId) ?? machines[0];
  }, [machines, selectedMachineId]);

  const activeAssetDetailQuery = useQuery({
    queryKey: ["asset", activeMachine?.id],
    queryFn: () => api.getAsset(activeMachine!.id),
    enabled: activeMachine !== null,
  });

  const activeTelemetryQuery = useQuery({
    queryKey: ["telemetry", activeMachine?.id],
    queryFn: () => api.getAssetTelemetry(activeMachine!.id, 20),
    enabled: activeMachine !== null,
  });

  const activePlantDetailQuery = useQuery({
    queryKey: ["plant", plantDocsOpenId],
    queryFn: () => api.getPlant(plantDocsOpenId!),
    enabled: plantDocsOpenId !== null,
  });

  const activeAsset = activeAssetDetailQuery.data;

  const partLabelsMap = useMemo(() => {
    const map: Record<string, string> = {};
    activeAsset?.parts.forEach((p) => {
      map[p.component_id] = p.label;
    });
    return map;
  }, [activeAsset]);

  const ruleHighlights = useMemo(() => {
    const map: Record<string, HighlightTone> = {};
    if (!activeAsset) return map;
    const priority: Record<string, number> = {
      emergency: 3,
      workorder: 2,
      inspection: 1,
    };
    for (const r of activeAsset.rules) {
      if (!r.is_enabled || !r.component_id) continue;
      const cur = map[r.component_id];
      if (!cur || priority[r.response] > (priority[cur] ?? 0)) {
        map[r.component_id] = r.response as HighlightTone;
      }
    }
    return map;
  }, [activeAsset]);

  const selectedPart = useMemo(
    () => activeAsset?.parts.find((p) => p.component_id === selectedComponentId) ?? null,
    [activeAsset, selectedComponentId]
  );

  const visibleInspectorRules = useMemo(() => {
    if (!activeAsset) return [];
    if (selectedPart) {
      return activeAsset.rules.filter((r) => r.type_part_id === selectedPart.id);
    }
    return activeAsset.rules;
  }, [activeAsset, selectedPart]);

  const refreshAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["command-center"] }),
      queryClient.invalidateQueries({ queryKey: ["asset"] }),
      queryClient.invalidateQueries({ queryKey: ["plant"] }),
      queryClient.invalidateQueries({ queryKey: ["plants"] }),
      queryClient.invalidateQueries({ queryKey: ["rules"] }),
      queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
    ]);
  };

  const toggleRuleMut = useMutation({
    mutationFn: ({ id, enabled }: { id: number; enabled: boolean }) =>
      api.setRuleEnabled(id, enabled),
    onSuccess: refreshAll,
    onError: (err) => {
      toast.error(err instanceof ApiError ? err.message : "Could not update rule.");
    },
  });

  const dupRuleMut = useMutation({
    mutationFn: api.duplicateRule,
    onSuccess: async () => {
      await refreshAll();
      toast.success("Rule duplicated");
    },
  });

  const deleteRuleMut = useMutation({
    mutationFn: api.deleteRule,
    onSuccess: refreshAll,
  });

  const handleDeleteRuleWithUndo = (rule: CommandCenterRule) => {
    deleteRuleMut.mutate(rule.id, {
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
              await refreshAll();
              toast.success("Rule restored");
            },
          },
        });
      },
    });
  };

  const firstName = user?.full_name.split(/\s+/)[0] || "Admin";
  const selectedPlant = plants.find((p) => p.id === selectedPlantId) ?? null;

  const tierTotals = useMemo(() => {
    let emergency = 0;
    let workorder = 0;
    let inspection = 0;
    for (const m of machines) {
      emergency += m.emergency_count;
      workorder += m.workorder_count;
      inspection += m.inspection_count;
    }
    return { emergency, workorder, inspection };
  }, [machines]);

  const missingWorkerWarning =
    tierTotals.emergency > 0 && (data?.role_counts.technician ?? 0) === 0;
  const missingApproverWarning =
    tierTotals.workorder > 0 && (data?.role_counts.approver ?? 0) === 0;

  return (
    <div className="section-stack">
      <PageHeader
        title={`Command center · ${firstName}`}
        subtitle="Select a plant, inspect machines in 3D, assign Emergency SLA, Work order, and Inspection rules, and manage plant or machine documents."
        actions={
          <>
            <button
              type="button"
              className="btn btn--secondary"
              onClick={() => setAddPlantOpen(true)}
            >
              <Plus />
              Add plant
            </button>
            <Link
              to={selectedPlantId ? `/assets/new?plantId=${selectedPlantId}` : "/assets/new"}
              className="btn btn--primary"
            >
              <Plus />
              Create asset
            </Link>
            <Link
              to={activeMachine ? `/rules/new?assetId=${activeMachine.id}` : "/rules/new"}
              className="btn btn--secondary"
            >
              <Plus />
              Add rule
            </Link>
            <button
              type="button"
              className="btn btn--secondary"
              onClick={() => setUploadDocOpen(true)}
            >
              <Upload />
              Upload doc
            </button>
          </>
        }
      />

      {ccQuery.isLoading ? (
        <TableSkeleton rows={6} cols={4} />
      ) : ccQuery.isError || !data ? (
        <ErrorState
          message="We couldn't load the command center right now."
          onRetry={() => ccQuery.refetch()}
        />
      ) : (
        <>
          {/* Plant & Tier Filter Bar */}
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: "var(--s-3)" }}>
            <div className="pill-bar" role="group" aria-label="Filter by plant">
              <button
                type="button"
                className="pill"
                aria-pressed={selectedPlantId === null}
                onClick={() => {
                  setSelectedPlantId(null);
                  setSelectedComponentId(null);
                }}
              >
                All plants ({plants.length})
              </button>
              {plants.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="pill"
                  aria-pressed={selectedPlantId === p.id}
                  onClick={() => {
                    setSelectedPlantId(p.id);
                    setSelectedComponentId(null);
                  }}
                >
                  {p.name} ({p.asset_count})
                </button>
              ))}
            </div>

            <div className="pill-bar" role="group" aria-label="Filter by rule tier">
              <button
                type="button"
                className="pill"
                aria-pressed={tierFilter === ""}
                onClick={() => setTierFilter("")}
              >
                All tiers
              </button>
              <button
                type="button"
                className="pill"
                data-tone="emergency"
                aria-pressed={tierFilter === "emergency"}
                onClick={() => setTierFilter("emergency")}
              >
                Emergency SLA
              </button>
              <button
                type="button"
                className="pill"
                data-tone="workorder"
                aria-pressed={tierFilter === "workorder"}
                onClick={() => setTierFilter("workorder")}
              >
                Work order
              </button>
              <button
                type="button"
                className="pill"
                data-tone="inspection"
                aria-pressed={tierFilter === "inspection"}
                onClick={() => setTierFilter("inspection")}
              >
                Inspection alert
              </button>
            </div>
          </div>

          {/* Governance & Readiness Strip */}
          <div className="summary" aria-label="Fleet and team readiness">
            <div className="summary__item">
              <div className="summary__value">{machines.length}</div>
              <div className="summary__label">Machines in view</div>
            </div>
            <div className="summary__item">
              <div className="summary__value" style={{ color: "var(--emergency)" }}>
                {tierTotals.emergency}
              </div>
              <div className="summary__label">
                Emergency SLA · {data.role_counts.technician} worker
                {data.role_counts.technician === 1 ? "" : "s"}
              </div>
            </div>
            <div className="summary__item">
              <div className="summary__value" style={{ color: "var(--workorder)" }}>
                {tierTotals.workorder}
              </div>
              <div className="summary__label">
                Work orders · {data.role_counts.approver} approver
                {data.role_counts.approver === 1 ? "" : "s"}
              </div>
            </div>
            <div className="summary__item">
              <div className="summary__value" style={{ color: "var(--inspection)" }}>
                {tierTotals.inspection}
              </div>
              <div className="summary__label">Inspection alerts</div>
            </div>
            <div className="summary__item">
              <div className="summary__value">{data.total_documents}</div>
              <div className="summary__label">Total documents</div>
            </div>
          </div>

          {(missingWorkerWarning || missingApproverWarning) && (
            <div className="callout callout--warning" role="status">
              <AlertTriangle size={18} style={{ flex: "none", marginTop: 2 }} />
              <div>
                {missingWorkerWarning && (
                  <span>
                    Emergency SLA rules route to Workers (Technicians), but none are active yet.{" "}
                  </span>
                )}
                {missingApproverWarning && (
                  <span>
                    Work order requests route to Approvers, but none are active yet.{" "}
                  </span>
                )}
                <Link to="/plan-and-users">Add team members in Team &amp; plan</Link>.
              </div>
            </div>
          )}

          {/* 2-Pane Spatial Workspace */}
          <div className="command-split">
            {/* Left Pane: Plant Context + Machine Fleet Matrix */}
            <div className="section-stack" style={{ gap: "var(--s-4)" }}>
              {selectedPlant ? (
                <div className="panel panel__body" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "var(--s-3)" }}>
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: "var(--s-2)" }}>
                      <h2>{selectedPlant.name}</h2>
                      <IdChip value={selectedPlant.code} />
                    </div>
                    <div className="table__secondary" style={{ marginTop: 4 }}>
                      {selectedPlant.location || "Location not set"} · {selectedPlant.asset_count} machine
                      {selectedPlant.asset_count === 1 ? "" : "s"}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: "var(--s-2)", flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="btn btn--secondary"
                      onClick={() => setPlantDocsOpenId(selectedPlant.id)}
                    >
                      <FileText />
                      Plant docs ({selectedPlant.documents_count ?? 0})
                    </button>
                    <Link
                      to={`/plants/${selectedPlant.id}`}
                      className="btn btn--ghost"
                    >
                      Open plant
                    </Link>
                  </div>
                </div>
              ) : (
                <div className="panel panel__body" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "var(--s-3)" }}>
                  <div>
                    <h3>All plants ({plants.length})</h3>
                    <div className="table__secondary">
                      Pick a plant pill above to manage plant-level SOPs, or select any machine to inspect it in 3D.
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: "var(--s-2)", flexWrap: "wrap" }}>
                    {plants.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className="btn btn--secondary"
                        onClick={() => setPlantDocsOpenId(p.id)}
                      >
                        <FileText size={15} />
                        {p.name} docs ({p.documents_count ?? 0})
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {machines.length === 0 ? (
                <EmptyState
                  title={tierFilter ? "No machines match this tier filter" : "No machines registered yet"}
                  description={
                    tierFilter
                      ? "Clear the tier filter or assign a rule of this type to a machine."
                      : "Create your first machine asset to inspect its 3D parts, upload documents, and configure rules."
                  }
                  action={
                    tierFilter ? (
                      <button
                        type="button"
                        className="btn btn--secondary"
                        onClick={() => setTierFilter("")}
                      >
                        Show all tiers
                      </button>
                    ) : (
                      <Link
                        to={selectedPlantId ? `/assets/new?plantId=${selectedPlantId}` : "/assets/new"}
                        className="btn btn--primary"
                      >
                        <Plus />
                        Create asset
                      </Link>
                    )
                  }
                />
              ) : (
                <div className="panel">
                  <div className="panel__head">
                    <h3>Machines &amp; 3-tier coverage</h3>
                    <span className="muted" style={{ fontSize: "var(--text-sm)" }}>
                      Click a machine to inspect in 3D
                    </span>
                  </div>
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Machine</th>
                          <th>Emergency SLA</th>
                          <th>Work order</th>
                          <th>Inspection</th>
                          <th>Docs</th>
                        </tr>
                      </thead>
                      <tbody>
                        {machines.map((m) => {
                          const isSelected = activeMachine?.id === m.id;
                          return (
                            <tr
                              key={m.id}
                              data-clickable="true"
                              data-selected={isSelected ? "true" : "false"}
                              tabIndex={0}
                              onClick={() => {
                                setSelectedMachineId(m.id);
                                setSelectedComponentId(null);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  setSelectedMachineId(m.id);
                                  setSelectedComponentId(null);
                                }
                              }}
                            >
                              <td>
                                <div className="table__primary">{m.name}</div>
                                <div style={{ display: "flex", gap: "var(--s-1)", alignItems: "center", marginTop: 2, flexWrap: "wrap" }}>
                                  <IdChip value={m.tag} />
                                  <span className="table__secondary">
                                    {m.plant_name} · {m.asset_type_name}
                                  </span>
                                </div>
                              </td>
                              <td>
                                {m.emergency_count > 0 ? (
                                  <Badge tone="emergency">
                                    {m.emergency_count} · ≤{m.min_sla_hours}h
                                  </Badge>
                                ) : (
                                  <span className="muted">0</span>
                                )}
                              </td>
                              <td>
                                {m.workorder_count > 0 ? (
                                  <Badge tone="workorder">
                                    {m.workorder_count} · {m.min_auto_approve_hours}h
                                  </Badge>
                                ) : (
                                  <span className="muted">0</span>
                                )}
                              </td>
                              <td>
                                {m.inspection_count > 0 ? (
                                  <Badge tone="inspection">{m.inspection_count}</Badge>
                                ) : (
                                  <span className="muted">0</span>
                                )}
                              </td>
                              <td className="tabular">{m.docs_count}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            {/* Right Pane: Sticky 3D Machine Twin & Part Inspector */}
            <div className="inspector-sticky">
              {activeMachine && activeAsset ? (
                <>
                  <div className="panel">
                    <div className="panel__head">
                      <div>
                        <div style={{ display: "flex", alignItems: "center", gap: "var(--s-2)" }}>
                          <h3>{activeAsset.name}</h3>
                          <IdChip value={activeAsset.tag} copyable />
                        </div>
                        <div className="table__secondary">
                          {activeAsset.plant_name} · {activeAsset.asset_type_name}
                        </div>
                      </div>
                      <Link
                        to={`/assets/${activeAsset.id}`}
                        className="btn btn--secondary"
                      >
                        <ExternalLink size={15} />
                        Full page
                      </Link>
                    </div>

                    <div style={{ padding: "var(--s-3)" }}>
                      <div style={{ marginBottom: "var(--s-2)" }}>
                        <FaultInjectorBar
                          assetId={activeAsset.id}
                          assetName={activeAsset.name}
                          rules={activeAsset.rules}
                        />
                      </div>
                      <MachineViewer
                        modelKey={activeAsset.model_key}
                        parts={activeAsset.parts}
                        explode={explode}
                        onExplodeChange={setExplode}
                        selected={selectedComponentId}
                        highlights={ruleHighlights}
                        faultParts={activeTelemetryQuery.data?.fault_component_ids ?? []}
                        onSelect={setSelectedComponentId}
                        partLabels={partLabelsMap}
                        height={460}
                        onResetView={() => {
                          setExplode(0);
                          setSelectedComponentId(null);
                        }}
                      />
                    </div>

                    <div style={{ padding: "0 var(--s-4) var(--s-4)", display: "grid", gap: "var(--s-3)" }}>
                      <div className="part-chips" role="group" aria-label="Select 3D part">
                        <button
                          type="button"
                          className="part-chip"
                          aria-pressed={selectedComponentId === null}
                          onClick={() => setSelectedComponentId(null)}
                        >
                          Whole machine
                        </button>
                        {activeAsset.parts.map((part) => (
                          <button
                            key={part.id}
                            type="button"
                            className="part-chip"
                            aria-pressed={selectedComponentId === part.component_id}
                            onClick={() =>
                              setSelectedComponentId(
                                selectedComponentId === part.component_id ? null : part.component_id
                              )
                            }
                          >
                            {part.label}
                          </button>
                        ))}
                      </div>

                      <div style={{ borderTop: "1px solid var(--line)", paddingTop: "var(--s-3)", display: "grid", gap: "var(--s-3)" }}>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--s-2)", flexWrap: "wrap" }}>
                          <div>
                            <strong>
                              {selectedPart ? selectedPart.label : "All rules & docs"}
                            </strong>
                            {selectedPart && (
                              <span style={{ marginLeft: "var(--s-2)" }}>
                                <IdChip value={selectedPart.component_id} copyable />
                              </span>
                            )}
                          </div>
                          <div style={{ display: "flex", gap: "var(--s-2)" }}>
                            <button
                              type="button"
                              className="btn btn--secondary"
                              onClick={() => setMachineDocsOpenId(activeAsset.id)}
                            >
                              <Upload size={15} />
                              Machine docs ({activeAsset.machine_documents.length})
                            </button>
                            <Link
                              to={
                                selectedPart
                                  ? `/rules/new?assetId=${activeAsset.id}&partId=${selectedPart.id}`
                                  : `/rules/new?assetId=${activeAsset.id}`
                              }
                              className="btn btn--primary"
                            >
                              <Plus />
                              Add rule
                            </Link>
                          </div>
                        </div>

                        {visibleInspectorRules.length === 0 ? (
                          <p className="muted" style={{ fontSize: "var(--text-sm)" }}>
                            No rules assigned to{" "}
                            {selectedPart ? selectedPart.label : activeAsset.name} yet.
                          </p>
                        ) : (
                          <div style={{ display: "grid", gap: "var(--s-2)" }}>
                            {visibleInspectorRules.map((r) => {
                              const meta = RESPONSE_META[r.response as RuleResponse];
                              return (
                                <div
                                  key={r.id}
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "space-between",
                                    gap: "var(--s-2)",
                                    padding: "var(--s-2) var(--s-3)",
                                    background: "var(--canvas)",
                                    borderRadius: "var(--r-control)",
                                    border: "1px solid var(--line)",
                                  }}
                                >
                                  <div style={{ minWidth: 0 }}>
                                    <div style={{ display: "flex", alignItems: "center", gap: "var(--s-2)" }}>
                                      <Badge tone={meta?.tone ?? "neutral"}>
                                        {meta?.label ?? r.response}
                                      </Badge>
                                      <Link
                                        to={`/rules/${r.id}/edit`}
                                        style={{ fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                                      >
                                        {r.name}
                                      </Link>
                                    </div>
                                    <div className="table__secondary" style={{ marginTop: 2 }}>
                                      {r.summary_sentence}
                                    </div>
                                  </div>
                                  <Switch.Root
                                    className="switch"
                                    checked={r.is_enabled}
                                    aria-label={`Toggle ${r.name}`}
                                    onCheckedChange={(checked) =>
                                      toggleRuleMut.mutate({ id: r.id, enabled: checked })
                                    }
                                  >
                                    <Switch.Thumb className="switch__thumb" />
                                  </Switch.Root>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <div className="panel panel__body">
                  <h3>3D Machine Inspector</h3>
                  <p className="muted" style={{ marginTop: "var(--s-2)" }}>
                    Select or create a machine on the left to inspect its 3D model, part documents,
                    and 3-tier rules here.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Collapsible Bottom Panel: All 3 Rule Tiers + Activity Logs */}
          <section className="collapse-panel" data-open={bottomOpen ? "true" : "false"}>
            <div className="collapse-panel__head">
              <div style={{ display: "flex", alignItems: "center", gap: "var(--s-3)", flexWrap: "wrap" }}>
                <strong>Rules &amp; Activity Logs</strong>
                <span className="muted" style={{ fontSize: "var(--text-sm)" }}>
                  {rules.length} rule{rules.length === 1 ? "" : "s"} ·{" "}
                  {data.recent_activity.length} recent log entries
                </span>
              </div>
              <div style={{ display: "flex", gap: "var(--s-2)" }}>
                {!bottomOpen && (
                  <>
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => {
                        setBottomTab("rules");
                        setBottomOpen(true);
                      }}
                    >
                      View rules ({rules.length})
                    </button>
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => {
                        setBottomTab("logs");
                        setBottomOpen(true);
                      }}
                    >
                      View logs ({data.recent_activity.length})
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="btn btn--secondary"
                  aria-expanded={bottomOpen}
                  onClick={() => setBottomOpen((o) => !o)}
                >
                  {bottomOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                  {bottomOpen ? "Collapse" : "Expand"}
                </button>
              </div>
            </div>

            {bottomOpen && (
              <div style={{ padding: "var(--s-4)" }}>
                <Tabs.Root
                  value={bottomTab}
                  onValueChange={(v) => setBottomTab(v as "rules" | "logs")}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "var(--s-4)" }}>
                    <Tabs.List className="tabs" style={{ marginBottom: 0 }}>
                      <Tabs.Trigger value="rules" className="tabs__tab">
                        All 3 rule tiers ({rules.length})
                      </Tabs.Trigger>
                      <Tabs.Trigger value="logs" className="tabs__tab">
                        Activity logs ({data.recent_activity.length})
                      </Tabs.Trigger>
                    </Tabs.List>
                    {bottomTab === "logs" && (
                      <Link to="/activity">Open full activity log</Link>
                    )}
                  </div>

                  <Tabs.Content value="rules">
                    {rules.length === 0 ? (
                      <p className="muted">
                        No rules configured for this filter yet.
                      </p>
                    ) : (
                      <div className="table-wrap">
                        <table className="table">
                          <thead>
                            <tr>
                              <th>Rule</th>
                              <th>Plant &amp; Machine</th>
                              <th>Part</th>
                              <th>Tier &amp; routing</th>
                              <th>Enabled</th>
                              <th className="table__actions">Actions</th>
                            </tr>
                          </thead>
                          <tbody>
                            {rules.map((r) => {
                              const meta = RESPONSE_META[r.response as RuleResponse];
                              return (
                                <tr key={r.id}>
                                  <td style={{ maxWidth: 360 }}>
                                    <div className="table__primary">{r.name}</div>
                                    <div className="table__secondary">{r.summary_sentence}</div>
                                  </td>
                                  <td>
                                    <div>{r.asset_name}</div>
                                    <div className="table__secondary">{r.plant_name}</div>
                                  </td>
                                  <td>{r.part_label || "Whole machine"}</td>
                                  <td>
                                    <Badge tone={meta?.tone ?? "neutral"}>
                                      {meta?.label ?? r.response}
                                    </Badge>
                                    <div className="table__secondary" style={{ marginTop: 2 }}>
                                      {routingHint(r)}
                                    </div>
                                  </td>
                                  <td>
                                    <Switch.Root
                                      className="switch"
                                      checked={r.is_enabled}
                                      aria-label={`Enable ${r.name}`}
                                      onCheckedChange={(checked) =>
                                        toggleRuleMut.mutate({ id: r.id, enabled: checked })
                                      }
                                    >
                                      <Switch.Thumb className="switch__thumb" />
                                    </Switch.Root>
                                  </td>
                                  <td className="table__actions">
                                    <DropdownMenu.Root>
                                      <DropdownMenu.Trigger asChild>
                                        <button
                                          type="button"
                                          className="btn btn--ghost btn--icon"
                                          aria-label={`Actions for ${r.name}`}
                                        >
                                          <MoreHorizontal size={16} />
                                        </button>
                                      </DropdownMenu.Trigger>
                                      <DropdownMenu.Portal>
                                        <DropdownMenu.Content className="popover" align="end" style={{ zIndex: 60 }}>
                                          <DropdownMenu.Item
                                            className="menu-item"
                                            onSelect={() => navigate(`/rules/${r.id}/edit`)}
                                          >
                                            Edit
                                          </DropdownMenu.Item>
                                          <DropdownMenu.Item
                                            className="menu-item"
                                            onSelect={() => dupRuleMut.mutate(r.id)}
                                          >
                                            Duplicate
                                          </DropdownMenu.Item>
                                          <DropdownMenu.Item
                                            className="menu-item menu-item--danger"
                                            onSelect={() => handleDeleteRuleWithUndo(r)}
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
                    )}
                  </Tabs.Content>

                  <Tabs.Content value="logs">
                    {data.recent_activity.length === 0 ? (
                      <p className="muted">No activity recorded yet.</p>
                    ) : (
                      <div className="table-wrap">
                        <table className="table">
                          <thead>
                            <tr>
                              <th>Time</th>
                              <th>Person</th>
                              <th>Action</th>
                              <th>Item</th>
                            </tr>
                          </thead>
                          <tbody>
                            {data.recent_activity.map((entry) => (
                              <tr key={entry.id}>
                                <td>
                                  <RelativeTime iso={entry.created_at} />
                                </td>
                                <td>{entry.user_name || "System"}</td>
                                <td>{entry.summary}</td>
                                <td style={{ textTransform: "capitalize" }}>
                                  {entry.entity.replace("_", " ")}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </Tabs.Content>
                </Tabs.Root>
              </div>
            )}
          </section>
        </>
      )}

      {/* Inline Add Plant Dialog */}
      <PlantFormDialog
        open={addPlantOpen}
        onOpenChange={setAddPlantOpen}
        onSaved={(created) => {
          setSelectedPlantId(created.id);
          void refreshAll();
        }}
      />

      {/* Plant Documents Dialog */}
      <Dialog.Root
        open={plantDocsOpenId !== null}
        onOpenChange={(open) => {
          if (!open) setPlantDocsOpenId(null);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="overlay" />
          <Dialog.Content className="dialog dialog--wide">
            <div className="dialog__head">
              <Dialog.Title asChild>
                <h2>
                  {activePlantDetailQuery.data
                    ? `Plant documents · ${activePlantDetailQuery.data.name}`
                    : "Plant documents"}
                </h2>
              </Dialog.Title>
            </div>
            <div className="dialog__body">
              {activePlantDetailQuery.isLoading ? (
                <TableSkeleton rows={3} cols={3} />
              ) : activePlantDetailQuery.data ? (
                <DocumentSection
                  plantId={activePlantDetailQuery.data.id}
                  sectionTitle={`Site SOPs, schematics & safety docs (${activePlantDetailQuery.data.code})`}
                  documents={activePlantDetailQuery.data.documents}
                  onChanged={refreshAll}
                />
              ) : null}
            </div>
            <div className="dialog__foot">
              <Dialog.Close asChild>
                <button type="button" className="btn btn--secondary">
                  Close
                </button>
              </Dialog.Close>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Machine-specific Documents Dialog */}
      <Dialog.Root
        open={machineDocsOpenId !== null}
        onOpenChange={(open) => {
          if (!open) setMachineDocsOpenId(null);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="overlay" />
          <Dialog.Content className="dialog dialog--wide">
            <div className="dialog__head">
              <Dialog.Title asChild>
                <h2>
                  {activeAsset
                    ? `Machine documents · ${activeAsset.name}`
                    : "Machine documents"}
                </h2>
              </Dialog.Title>
            </div>
            <div className="dialog__body">
              {activeAsset && (
                <div className="section-stack">
                  <DocumentSection
                    assetId={activeAsset.id}
                    sectionTitle={`Machine-specific documents (${activeAsset.tag})`}
                    documents={activeAsset.machine_documents}
                    onChanged={refreshAll}
                  />
                  <DocumentSection
                    assetTypeId={activeAsset.asset_type_id}
                    typePartId={null}
                    sectionTitle={`Inherited from ${activeAsset.asset_type_name}`}
                    documents={activeAsset.documents}
                    onChanged={refreshAll}
                    readOnly
                  />
                </div>
              )}
            </div>
            <div className="dialog__foot">
              <Dialog.Close asChild>
                <button type="button" className="btn btn--secondary">
                  Close
                </button>
              </Dialog.Close>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* 4-Scope Quick Document Uploader Dialog */}
      <Dialog.Root open={uploadDocOpen} onOpenChange={setUploadDocOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="overlay" />
          <Dialog.Content className="dialog dialog--wide">
            <div className="dialog__head">
              <Dialog.Title asChild>
                <h2>Upload document across 4 scopes</h2>
              </Dialog.Title>
            </div>
            <div className="dialog__body section-stack">
              <div className="pill-bar" role="group" aria-label="Document scope">
                <button
                  type="button"
                  className="pill"
                  aria-pressed={uploadScope === "asset"}
                  onClick={() => setUploadScope("asset")}
                >
                  Machine instance
                </button>
                <button
                  type="button"
                  className="pill"
                  aria-pressed={uploadScope === "part"}
                  onClick={() => setUploadScope("part")}
                >
                  3D Sub-component
                </button>
                <button
                  type="button"
                  className="pill"
                  aria-pressed={uploadScope === "asset_type"}
                  onClick={() => setUploadScope("asset_type")}
                >
                  Asset type
                </button>
                <button
                  type="button"
                  className="pill"
                  aria-pressed={uploadScope === "plant"}
                  onClick={() => setUploadScope("plant")}
                >
                  Plant
                </button>
              </div>

              {uploadScope === "asset" && activeAsset && (
                <DocumentSection
                  assetId={activeAsset.id}
                  sectionTitle={`Machine: ${activeAsset.name} (${activeAsset.tag})`}
                  documents={activeAsset.machine_documents}
                  onChanged={refreshAll}
                />
              )}
              {uploadScope === "part" && activeAsset && (
                <div className="section-stack">
                  <div className="field">
                    <label className="field__label" htmlFor="quick-doc-part">
                      3D Sub-component
                    </label>
                    <select
                      id="quick-doc-part"
                      className="select"
                      value={uploadPartId || String(activeAsset.parts[0]?.id ?? "")}
                      onChange={(e) => setUploadPartId(e.target.value)}
                    >
                      {activeAsset.parts.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label} ({p.component_id})
                        </option>
                      ))}
                    </select>
                  </div>
                  {(() => {
                    const pid = Number(uploadPartId || activeAsset.parts[0]?.id);
                    const partObj = activeAsset.parts.find((p) => p.id === pid);
                    return partObj ? (
                      <DocumentSection
                        assetTypeId={activeAsset.asset_type_id}
                        typePartId={partObj.id}
                        sectionTitle={`Part: ${partObj.label}`}
                        documents={activeAsset.documents.filter((d) => d.type_part_id === partObj.id)}
                        onChanged={refreshAll}
                      />
                    ) : null;
                  })()}
                </div>
              )}
              {uploadScope === "asset_type" && activeAsset && (
                <DocumentSection
                  assetTypeId={activeAsset.asset_type_id}
                  typePartId={null}
                  sectionTitle={`Asset type: ${activeAsset.asset_type_name}`}
                  documents={activeAsset.documents.filter((d) => d.type_part_id === null)}
                  onChanged={refreshAll}
                />
              )}
              {uploadScope === "plant" && (selectedPlant ?? plants[0]) && (
                <DocumentSection
                  plantId={(selectedPlant ?? plants[0]).id}
                  sectionTitle={`Plant: ${(selectedPlant ?? plants[0]).name}`}
                  documents={activeAsset?.plant_documents ?? []}
                  onChanged={refreshAll}
                />
              )}
            </div>
            <div className="dialog__foot">
              <Dialog.Close asChild>
                <button type="button" className="btn btn--secondary">
                  Close
                </button>
              </Dialog.Close>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
};
