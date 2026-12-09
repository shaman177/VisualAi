import React, { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import * as Tabs from "@radix-ui/react-tabs";
import * as Switch from "@radix-ui/react-switch";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, EyeOff, Focus, MoreHorizontal, Plus, Save } from "lucide-react";
import { toast } from "sonner";
import { api } from "../api/endpoints";
import { ApiError } from "../api/client";
import type { Rule, RuleResponse, TypePart } from "../api/types";
import type { HighlightTone } from "../models/materials";
import { AiAssistantDrawer } from "../components/AiAssistantDrawer";
import { FaultInjectorBar } from "../components/FaultInjectorBar";
import { MachineViewer } from "../components/MachineViewer";
import { DocumentSection } from "../components/DocumentSection";
import {
  Badge,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  IdChip,
  PageHeader,
  TableSkeleton,
} from "../components/ui";

const RESPONSE_META: Record<RuleResponse, { label: string; tone: "emergency" | "workorder" | "inspection" }> = {
  emergency: { label: "Emergency", tone: "emergency" },
  workorder: { label: "Work order request", tone: "workorder" },
  inspection: { label: "Inspection alert", tone: "inspection" },
};

export const AssetDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const assetId = Number(id);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [tab, setTab] = useState("overview");
  const [explode, setExplode] = useState(0);
  const [selectedComponentId, setSelectedComponentId] = useState<string | null>(null);
  const [hiddenMap, setHiddenMap] = useState<Record<string, boolean>>({});
  const [isolatedId, setIsolatedId] = useState<string | null>(null);
  const [deactivateOpen, setDeactivateOpen] = useState(false);

  // Details edit form state
  const [editName, setEditName] = useState<string | null>(null);
  const [editTag, setEditTag] = useState<string | null>(null);
  const [editPlantId, setEditPlantId] = useState<number | null>(null);
  const [editSerial, setEditSerial] = useState<string | null>(null);
  const [editInstalled, setEditInstalled] = useState<string | null>(null);
  const [editNotes, setEditNotes] = useState<string | null>(null);
  const [detailsError, setDetailsError] = useState<string | null>(null);

  const assetQuery = useQuery({
    queryKey: ["asset", assetId],
    queryFn: () => api.getAsset(assetId),
    enabled: Number.isFinite(assetId),
  });

  const telemetryQuery = useQuery({
    queryKey: ["telemetry", assetId],
    queryFn: () => api.getAssetTelemetry(assetId, 30),
    enabled: Number.isFinite(assetId),
  });

  const plantsQuery = useQuery({
    queryKey: ["plants", "active-detail"],
    queryFn: () => api.listPlants({ status: "active", page_size: 100 }),
  });

  const asset = assetQuery.data;

  const partLabelsMap = useMemo(() => {
    const map: Record<string, string> = {};
    asset?.parts.forEach((p) => {
      map[p.component_id] = p.label;
    });
    return map;
  }, [asset]);

  const ruleHighlights = useMemo(() => {
    const map: Record<string, HighlightTone> = {};
    if (!asset) return map;
    const priority: Record<string, number> = {
      emergency: 3,
      workorder: 2,
      inspection: 1,
    };
    for (const r of asset.rules) {
      if (!r.is_enabled || !r.component_id) continue;
      const cur = map[r.component_id];
      if (!cur || priority[r.response] > (priority[cur] ?? 0)) {
        map[r.component_id] = r.response as HighlightTone;
      }
    }
    return map;
  }, [asset]);

  const selectedPart: TypePart | null = useMemo(
    () => asset?.parts.find((p) => p.component_id === selectedComponentId) ?? null,
    [asset, selectedComponentId]
  );

  const refreshAsset = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["asset", assetId] }),
      queryClient.invalidateQueries({ queryKey: ["assets"] }),
      queryClient.invalidateQueries({ queryKey: ["rules"] }),
      queryClient.invalidateQueries({ queryKey: ["organization"] }),
      queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
    ]);
  };

  const updateMut = useMutation({
    mutationFn: (payload: {
      plant_id: number;
      name: string;
      tag: string;
      serial_no: string | null;
      installed_on: string | null;
      notes: string | null;
    }) => api.updateAsset(assetId, payload),
    onSuccess: async () => {
      setEditName(null);
      setEditTag(null);
      setEditPlantId(null);
      setEditSerial(null);
      setEditInstalled(null);
      setEditNotes(null);
      await refreshAsset();
      toast.success("Asset updated");
    },
    onError: (err) => {
      setDetailsError(err instanceof ApiError ? err.message : "Could not update asset.");
    },
  });

  const toggleActiveMut = useMutation({
    mutationFn: (active: boolean) =>
      active ? api.reactivateAsset(assetId) : api.deactivateAsset(assetId),
    onSuccess: async (saved) => {
      await refreshAsset();
      setDeactivateOpen(false);
      toast.success(saved.status === "active" ? "Asset reactivated" : "Asset deactivated");
    },
    onError: (err) => {
      toast.error(err instanceof ApiError ? err.message : "Could not update asset status.");
    },
  });

  const toggleRuleMut = useMutation({
    mutationFn: ({ ruleId, enabled }: { ruleId: number; enabled: boolean }) =>
      api.setRuleEnabled(ruleId, enabled),
    onSuccess: refreshAsset,
    onError: (err) => {
      toast.error(err instanceof ApiError ? err.message : "Could not update rule.");
    },
  });

  const dupRuleMut = useMutation({
    mutationFn: api.duplicateRule,
    onSuccess: async () => {
      await refreshAsset();
      toast.success("Rule duplicated");
    },
  });

  const deleteRuleMut = useMutation({
    mutationFn: api.deleteRule,
    onSuccess: refreshAsset,
  });

  const handleDeleteRuleWithUndo = (rule: Rule) => {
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
              await refreshAsset();
              toast.success("Rule restored");
            },
          },
        });
      },
    });
  };

  if (assetQuery.isLoading) {
    return (
      <div className="section-stack">
        <TableSkeleton rows={5} cols={4} />
      </div>
    );
  }

  if (assetQuery.isError || !asset) {
    return (
      <ErrorState
        message="We couldn't load this asset."
        onRetry={() => assetQuery.refetch()}
      />
    );
  }

  const partDocs = selectedPart
    ? asset.documents.filter((d) => d.type_part_id === selectedPart.id)
    : [];
  const partRules = selectedPart
    ? asset.rules.filter((r) => r.type_part_id === selectedPart.id)
    : [];

  return (
    <div className="section-stack">
      <PageHeader
        title={asset.name}
        subtitle={`${asset.asset_type_name} · ${asset.plant_name}`}
        breadcrumbs={[{ label: "Assets", to: "/assets" }, { label: asset.name }]}
        actions={
          <>
            <IdChip value={asset.tag} copyable />
            <Badge tone={asset.status === "active" ? "success" : "neutral"}>
              {asset.status === "active" ? "Active" : "Inactive"}
            </Badge>
            <Link
              to={`/rules/new?assetId=${asset.id}`}
              className="btn btn--primary"
            >
              <Plus />
              Add rules
            </Link>
          </>
        }
      />

      <Tabs.Root value={tab} onValueChange={setTab}>
        <Tabs.List className="tabs" aria-label="Asset sections">
          <Tabs.Trigger value="overview" className="tabs__tab">
            Overview
          </Tabs.Trigger>
          <Tabs.Trigger value="rules" className="tabs__tab">
            Rules ({asset.rules.length})
          </Tabs.Trigger>
          <Tabs.Trigger value="documents" className="tabs__tab">
            Documents ({asset.documents.length})
          </Tabs.Trigger>
          <Tabs.Trigger value="details" className="tabs__tab">
            Details
          </Tabs.Trigger>
        </Tabs.List>

        <Tabs.Content value="overview">
          <div className="section-stack">
            <FaultInjectorBar
              assetId={asset.id}
              assetName={asset.name}
              rules={asset.rules}
            />
            <div className="split">
              <MachineViewer
                modelKey={asset.model_key}
                parts={asset.parts}
                explode={explode}
                onExplodeChange={setExplode}
                hidden={hiddenMap}
                isolated={isolatedId}
                selected={selectedComponentId}
                highlights={ruleHighlights}
                faultParts={telemetryQuery.data?.fault_component_ids ?? []}
                onSelect={setSelectedComponentId}
                partLabels={partLabelsMap}
                onResetView={() => {
                  setExplode(0);
                  setHiddenMap({});
                  setIsolatedId(null);
                  setSelectedComponentId(null);
                }}
              />

              <div className="panel" style={{ alignSelf: "start" }}>
                <div className="panel__head">
                  <h3>Parts ({asset.parts.length})</h3>
                  {selectedComponentId && (
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => setSelectedComponentId(null)}
                    >
                      Clear
                    </button>
                  )}
                </div>
                <div className="part-list">
                  {asset.parts.map((part) => {
                    const isSelected = selectedComponentId === part.component_id;
                    const isHidden = !!hiddenMap[part.component_id];
                    const isIso = isolatedId === part.component_id;
                    const rCount = asset.rules.filter(
                      (r) => r.type_part_id === part.id
                    ).length;

                    return (
                      <div
                        key={part.id}
                        className="part-row"
                        data-selected={isSelected ? "true" : "false"}
                        role="button"
                        tabIndex={0}
                        onClick={() =>
                          setSelectedComponentId(isSelected ? null : part.component_id)
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setSelectedComponentId(isSelected ? null : part.component_id);
                          }
                        }}
                      >
                        <div className="part-row__meta">
                          <div className="part-row__title">{part.label}</div>
                          <div className="table__secondary">
                            {rCount} rule{rCount === 1 ? "" : "s"}
                          </div>
                        </div>
                        <div
                          className="part-row__actions"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            className="btn btn--ghost btn--icon"
                            aria-label={isHidden ? `Show ${part.label}` : `Hide ${part.label}`}
                            onClick={() =>
                              setHiddenMap((prev) => ({
                                ...prev,
                                [part.component_id]: !prev[part.component_id],
                              }))
                            }
                          >
                            {isHidden ? <EyeOff size={15} /> : <Eye size={15} />}
                          </button>
                          <button
                            type="button"
                            className={`btn ${isIso ? "btn--primary" : "btn--ghost"} btn--icon`}
                            aria-label={isIso ? "Show all parts" : `Isolate ${part.label}`}
                            onClick={() =>
                              setIsolatedId((prev) =>
                                prev === part.component_id ? null : part.component_id
                              )
                            }
                          >
                            <Focus size={15} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {selectedPart && (
              <div className="panel panel__body" style={{ display: "grid", gap: "var(--s-4)" }}>
                <div className="section-head">
                  <div>
                    <h3>{selectedPart.label}</h3>
                    <div style={{ marginTop: "var(--s-1)" }}>
                      <IdChip value={selectedPart.component_id} copyable />
                    </div>
                  </div>
                  <Link
                    to={`/rules/new?assetId=${asset.id}&partId=${selectedPart.id}`}
                    className="btn btn--primary"
                  >
                    <Plus />
                    Add rule for this part
                  </Link>
                </div>

                <div>
                  <h4 style={{ marginBottom: "var(--s-2)" }}>
                    Rules bound to this part ({partRules.length})
                  </h4>
                  {partRules.length === 0 ? (
                    <p className="muted" style={{ fontSize: "var(--text-sm)" }}>
                      No rules bound to {selectedPart.label} yet.
                    </p>
                  ) : (
                    <div className="table-wrap">
                      <table className="table">
                        <thead>
                          <tr>
                            <th>Rule</th>
                            <th>Response</th>
                            <th>Enabled</th>
                            <th className="table__actions">Edit</th>
                          </tr>
                        </thead>
                        <tbody>
                          {partRules.map((r) => {
                            const meta = RESPONSE_META[r.response as RuleResponse];
                            return (
                              <tr key={r.id}>
                                <td>
                                  <div className="table__primary">{r.name}</div>
                                  <div className="table__secondary">{r.summary_sentence}</div>
                                </td>
                                <td>
                                  <Badge tone={meta?.tone ?? "neutral"}>
                                    {meta?.label ?? r.response}
                                  </Badge>
                                </td>
                                <td>
                                  <Switch.Root
                                    className="switch"
                                    checked={r.is_enabled}
                                    aria-label={`Toggle ${r.name}`}
                                    onCheckedChange={(checked) =>
                                      toggleRuleMut.mutate({ ruleId: r.id, enabled: checked })
                                    }
                                  >
                                    <Switch.Thumb className="switch__thumb" />
                                  </Switch.Root>
                                </td>
                                <td className="table__actions">
                                  <Link to={`/rules/${r.id}/edit`} className="btn btn--secondary">
                                    Edit
                                  </Link>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <DocumentSection
                  assetTypeId={asset.asset_type_id}
                  typePartId={selectedPart.id}
                  sectionTitle={`Documents for ${selectedPart.label}`}
                  documents={partDocs}
                  onChanged={refreshAsset}
                  readOnly
                />
              </div>
            )}

            <AiAssistantDrawer
              assetId={asset.id}
              assetName={asset.name}
              componentId={selectedPart?.component_id ?? null}
              typePartId={selectedPart?.id ?? null}
              partLabel={selectedPart?.label ?? null}
            />
          </div>
        </Tabs.Content>

        <Tabs.Content value="rules">
          {asset.rules.length === 0 ? (
            <EmptyState
              title="No rules yet"
              description="Rules tell the system when this machine needs attention."
              action={
                <Link to={`/rules/new?assetId=${asset.id}`} className="btn btn--primary">
                  <Plus />
                  Add rule
                </Link>
              }
            />
          ) : (
            <div className="panel">
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Rule</th>
                      <th>Part</th>
                      <th>Response</th>
                      <th>Enabled</th>
                      <th className="table__actions">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {asset.rules.map((r) => {
                      const meta = RESPONSE_META[r.response as RuleResponse];
                      return (
                        <tr key={r.id}>
                          <td>
                            <div className="table__primary">{r.name}</div>
                            <div className="table__secondary">{r.summary_sentence}</div>
                          </td>
                          <td>{r.part_label || "Whole machine"}</td>
                          <td>
                            <Badge tone={meta?.tone ?? "neutral"}>
                              {meta?.label ?? r.response}
                            </Badge>
                          </td>
                          <td>
                            <Switch.Root
                              className="switch"
                              checked={r.is_enabled}
                              aria-label={`Toggle ${r.name}`}
                              onCheckedChange={(checked) =>
                                toggleRuleMut.mutate({ ruleId: r.id, enabled: checked })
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
            </div>
          )}
        </Tabs.Content>

        <Tabs.Content value="documents">
          <div className="section-stack">
            <DocumentSection
              assetId={asset.id}
              sectionTitle={`Machine-specific documents for ${asset.name}`}
              documents={asset.machine_documents}
              onChanged={refreshAsset}
            />
            <DocumentSection
              plantId={asset.plant_id}
              sectionTitle={`Plant documents (${asset.plant_name})`}
              documents={asset.plant_documents}
              onChanged={refreshAsset}
              readOnly
            />
            <DocumentSection
              assetTypeId={asset.asset_type_id}
              typePartId={null}
              sectionTitle={`Inherited from ${asset.asset_type_name}`}
              documents={asset.documents}
              onChanged={refreshAsset}
              readOnly
            />
          </div>
        </Tabs.Content>

        <Tabs.Content value="details">
          <div className="section-stack" style={{ maxWidth: 680 }}>
            <form
              className="panel panel__body form"
              onSubmit={(e) => {
                e.preventDefault();
                setDetailsError(null);
                updateMut.mutate({
                  plant_id: editPlantId ?? asset.plant_id,
                  name: (editName ?? asset.name).trim(),
                  tag: (editTag ?? asset.tag).trim().toUpperCase(),
                  serial_no: (editSerial ?? asset.serial_no ?? "").trim() || null,
                  installed_on: (editInstalled ?? asset.installed_on ?? "") || null,
                  notes: (editNotes ?? asset.notes ?? "").trim() || null,
                });
              }}
            >
              {detailsError && (
                <div className="callout callout--danger" role="alert">
                  {detailsError}
                </div>
              )}

              <div className="field">
                <label className="field__label" htmlFor="det-name">
                  Asset name
                </label>
                <input
                  id="det-name"
                  className="input"
                  value={editName ?? asset.name}
                  onChange={(e) => setEditName(e.target.value)}
                  required
                />
              </div>

              <div className="form form--two">
                <div className="field">
                  <label className="field__label" htmlFor="det-tag">
                    Tag
                  </label>
                  <input
                    id="det-tag"
                    className="input mono"
                    value={editTag ?? asset.tag}
                    onChange={(e) => setEditTag(e.target.value.toUpperCase())}
                    required
                  />
                </div>
                <div className="field">
                  <label className="field__label" htmlFor="det-plant">
                    Plant
                  </label>
                  <select
                    id="det-plant"
                    className="select"
                    value={editPlantId ?? asset.plant_id}
                    onChange={(e) => setEditPlantId(Number(e.target.value))}
                  >
                    {plantsQuery.data?.items.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="form form--two">
                <div className="field">
                  <label className="field__label" htmlFor="det-serial">
                    Serial number <span className="field__optional">optional</span>
                  </label>
                  <input
                    id="det-serial"
                    className="input mono"
                    value={editSerial ?? asset.serial_no ?? ""}
                    onChange={(e) => setEditSerial(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label className="field__label" htmlFor="det-installed">
                    Installed on <span className="field__optional">optional</span>
                  </label>
                  <input
                    id="det-installed"
                    type="date"
                    className="input"
                    value={editInstalled ?? asset.installed_on ?? ""}
                    onChange={(e) => setEditInstalled(e.target.value)}
                  />
                </div>
              </div>

              <div className="field">
                <label className="field__label" htmlFor="det-notes">
                  Notes <span className="field__optional">optional</span>
                </label>
                <textarea
                  id="det-notes"
                  className="textarea"
                  value={editNotes ?? asset.notes ?? ""}
                  onChange={(e) => setEditNotes(e.target.value)}
                />
              </div>

              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                {asset.status === "active" ? (
                  <button
                    type="button"
                    className="btn btn--secondary"
                    onClick={() => setDeactivateOpen(true)}
                  >
                    Deactivate asset
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn--secondary"
                    onClick={() => toggleActiveMut.mutate(true)}
                  >
                    Reactivate asset
                  </button>
                )}
                <button
                  type="submit"
                  className="btn btn--primary"
                  disabled={updateMut.isPending}
                  aria-busy={updateMut.isPending}
                >
                  <Save />
                  Save details
                </button>
              </div>
            </form>
          </div>
        </Tabs.Content>
      </Tabs.Root>

      <ConfirmDialog
        open={deactivateOpen}
        onOpenChange={setDeactivateOpen}
        title={`Deactivate ${asset.name}?`}
        description="Its rules and history stay intact, and you can reactivate it later."
        confirmLabel="Deactivate asset"
        confirmTone="danger"
        busy={toggleActiveMut.isPending}
        onConfirm={() => toggleActiveMut.mutate(false)}
      />
    </div>
  );
};
