import React, { useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import * as Tabs from "@radix-ui/react-tabs";
import * as Dialog from "@radix-ui/react-dialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, EyeOff, Focus, Pencil, Plus, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api } from "../api/endpoints";
import { ApiError } from "../api/client";
import type { TypeMetric, TypePart } from "../api/types";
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

export const AssetTypeDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const typeId = Number(id);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [tab, setTab] = useState("parts");
  const [explode, setExplode] = useState(0);
  const [selectedComponentId, setSelectedComponentId] = useState<string | null>(null);
  const [hiddenMap, setHiddenMap] = useState<Record<string, boolean>>({});
  const [isolatedId, setIsolatedId] = useState<string | null>(null);

  const [partLabelDraft, setPartLabelDraft] = useState("");
  const [explodeDraft, setExplodeDraft] = useState<[string, string, string]>(["0", "0", "0"]);
  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState("");
  const [editCode, setEditCode] = useState("");
  const [editCategory, setEditCategory] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [deactivateOpen, setDeactivateOpen] = useState(false);

  const [metricsDraft, setMetricsDraft] = useState<TypeMetric[] | null>(null);
  const [metricsError, setMetricsError] = useState<string | null>(null);

  const typeQuery = useQuery({
    queryKey: ["asset-type", typeId],
    queryFn: () => api.getAssetType(typeId),
    enabled: Number.isFinite(typeId),
  });

  const assetsQuery = useQuery({
    queryKey: ["assets", "by-type", typeId],
    queryFn: () => api.listAssets({ asset_type_id: typeId, page_size: 50 }),
    enabled: Number.isFinite(typeId),
  });

  const assetType = typeQuery.data;

  const partLabelsMap = useMemo(() => {
    const map: Record<string, string> = {};
    assetType?.parts.forEach((p) => {
      map[p.component_id] = p.label;
    });
    return map;
  }, [assetType]);

  const selectedPart: TypePart | null = useMemo(
    () =>
      assetType?.parts.find((p) => p.component_id === selectedComponentId) ?? null,
    [assetType, selectedComponentId]
  );

  const selectPart = (componentId: string | null) => {
    setSelectedComponentId(componentId);
    const found = assetType?.parts.find((p) => p.component_id === componentId);
    setPartLabelDraft(found?.label ?? "");
    const ev = found?.explode_vector ?? [0, 0, 0];
    setExplodeDraft([String(ev[0] ?? 0), String(ev[1] ?? 0), String(ev[2] ?? 0)]);
  };

  const refreshType = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["asset-type", typeId] }),
      queryClient.invalidateQueries({ queryKey: ["asset-types"] }),
      queryClient.invalidateQueries({ queryKey: ["organization"] }),
      queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
    ]);
  };

  const savePartLabelMut = useMutation({
    mutationFn: ({
      partId,
      label,
      explode_vector,
    }: {
      partId: number;
      label: string;
      explode_vector: [number, number, number];
    }) => api.updateTypePart(typeId, partId, { label, explode_vector }),
    onSuccess: async () => {
      await refreshType();
      toast.success("Part settings saved");
    },
    onError: (err) => {
      toast.error(err instanceof ApiError ? err.message : "Could not update part.");
    },
  });

  const updateTypeMut = useMutation({
    mutationFn: (payload: {
      name: string;
      code: string;
      category: string;
      description: string | null;
    }) => api.updateAssetType(typeId, payload),
    onSuccess: async () => {
      await refreshType();
      setEditOpen(false);
      toast.success("Asset type updated");
    },
    onError: (err) => {
      setEditError(err instanceof ApiError ? err.message : "Could not save changes.");
    },
  });

  const toggleActiveMut = useMutation({
    mutationFn: (active: boolean) =>
      active ? api.reactivateAssetType(typeId) : api.deactivateAssetType(typeId),
    onSuccess: async (saved) => {
      await refreshType();
      setDeactivateOpen(false);
      toast.success(
        saved.is_active ? "Asset type reactivated" : "Asset type deactivated"
      );
    },
    onError: (err) => {
      toast.error(err instanceof ApiError ? err.message : "Could not update status.");
    },
  });

  const saveMetricsMut = useMutation({
    mutationFn: (rows: TypeMetric[]) =>
      api.updateTypeMetrics(
        typeId,
        rows.map((m) => ({
          key: m.key,
          label: m.label,
          unit: m.unit,
          min_value: m.min_value,
          max_value: m.max_value,
        }))
      ),
    onSuccess: async () => {
      setMetricsDraft(null);
      await refreshType();
      toast.success("Metrics saved");
    },
    onError: (err) => {
      setMetricsError(err instanceof ApiError ? err.message : "Could not save metrics.");
    },
  });

  if (typeQuery.isLoading) {
    return (
      <div className="section-stack">
        <TableSkeleton rows={5} cols={4} />
      </div>
    );
  }

  if (typeQuery.isError || !assetType) {
    return (
      <ErrorState
        message="We couldn't load this asset type."
        onRetry={() => typeQuery.refetch()}
      />
    );
  }

  const wholeMachineDocs = assetType.documents.filter((d) => d.type_part_id === null);
  const selectedPartDocs = selectedPart
    ? assetType.documents.filter((d) => d.type_part_id === selectedPart.id)
    : [];
  const activeAssetsCount = assetType.active_assets_count ?? 0;
  const activeMetrics = metricsDraft ?? assetType.metrics;

  return (
    <div className="section-stack">
      <PageHeader
        title={assetType.name}
        subtitle={`${assetType.category} · ${assetType.description || "3D machine template"}`}
        breadcrumbs={[
          { label: "Asset types", to: "/asset-types" },
          { label: assetType.name },
        ]}
        actions={
          <>
            <Badge tone={assetType.is_active ? "success" : "neutral"}>
              {assetType.is_active ? "Active" : "Inactive"}
            </Badge>
            <button
              type="button"
              className="btn btn--secondary"
              onClick={() => {
                setEditName(assetType.name);
                setEditCode(assetType.code);
                setEditCategory(assetType.category);
                setEditDesc(assetType.description ?? "");
                setEditError(null);
                setEditOpen(true);
              }}
            >
              <Pencil />
              Edit details
            </button>
            {assetType.is_active ? (
              <button
                type="button"
                className="btn btn--secondary"
                disabled={activeAssetsCount > 0}
                title={
                  activeAssetsCount > 0
                    ? `Cannot deactivate while ${activeAssetsCount} active asset(s) use this type`
                    : undefined
                }
                onClick={() => setDeactivateOpen(true)}
              >
                Deactivate
              </button>
            ) : (
              <button
                type="button"
                className="btn btn--secondary"
                disabled={toggleActiveMut.isPending}
                onClick={() => toggleActiveMut.mutate(true)}
              >
                Reactivate
              </button>
            )}
          </>
        }
      />

      {assetType.is_active && activeAssetsCount > 0 && (
        <div className="muted" style={{ fontSize: "var(--text-xs)", marginTop: "-16px" }}>
          Deactivate is disabled while {activeAssetsCount} active asset
          {activeAssetsCount === 1 ? " uses" : "s use"} this type.
        </div>
      )}

      <Tabs.Root value={tab} onValueChange={setTab}>
        <Tabs.List className="tabs" aria-label="Asset type sections">
          <Tabs.Trigger value="parts" className="tabs__tab">
            Parts and documents
          </Tabs.Trigger>
          <Tabs.Trigger value="metrics" className="tabs__tab">
            Metrics ({assetType.metrics.length})
          </Tabs.Trigger>
          <Tabs.Trigger value="assets" className="tabs__tab">
            Assets ({assetType.assets_count})
          </Tabs.Trigger>
        </Tabs.List>

        <Tabs.Content value="parts">
          <div className="section-stack">
            <div className="split">
              <MachineViewer
                modelKey={assetType.model_key}
                parts={assetType.parts}
                explode={explode}
                onExplodeChange={setExplode}
                hidden={hiddenMap}
                isolated={isolatedId}
                selected={selectedComponentId}
                onSelect={selectPart}
                partLabels={partLabelsMap}
                onResetView={() => {
                  setExplode(0);
                  setHiddenMap({});
                  setIsolatedId(null);
                  selectPart(null);
                }}
              />

              <div className="panel" style={{ alignSelf: "start" }}>
                <div className="panel__head">
                  <h3>Parts ({assetType.parts.length})</h3>
                  {selectedComponentId && (
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => selectPart(null)}
                    >
                      Clear
                    </button>
                  )}
                </div>
                <div className="part-list">
                  {assetType.parts.map((part) => {
                    const isSelected = selectedComponentId === part.component_id;
                    const isHidden = !!hiddenMap[part.component_id];
                    const isIso = isolatedId === part.component_id;
                    const docCount = assetType.documents.filter(
                      (d) => d.type_part_id === part.id
                    ).length;

                    return (
                      <div
                        key={part.id}
                        className="part-row"
                        data-selected={isSelected ? "true" : "false"}
                        role="button"
                        tabIndex={0}
                        onClick={() => selectPart(isSelected ? null : part.component_id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            selectPart(isSelected ? null : part.component_id);
                          }
                        }}
                      >
                        <div className="part-row__meta">
                          <div className="part-row__title">{part.label}</div>
                          <div className="table__secondary">
                            {docCount} doc{docCount === 1 ? "" : "s"}
                          </div>
                        </div>
                        <div
                          className="part-row__actions"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            className={`btn btn--ghost btn--icon`}
                            aria-label={isHidden ? `Show ${part.label}` : `Hide ${part.label}`}
                            title={isHidden ? "Show part" : "Hide part"}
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
                            aria-label={isIso ? `Show all parts` : `Isolate ${part.label}`}
                            title={isIso ? "Exit isolate" : "Isolate part"}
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
              <div className="section-stack">
                <div className="panel panel__body">
                  <div className="section-head">
                    <div>
                      <h3>Selected part: {selectedPart.label}</h3>
                      <div style={{ marginTop: "var(--s-1)" }}>
                        <IdChip
                          value={selectedPart.component_id}
                          copyable
                          lockedTooltip="The ID is fixed so manuals and rules stay linked."
                        />
                      </div>
                    </div>
                  </div>
                  <form
                    style={{ display: "grid", gap: "var(--s-3)", maxWidth: 640 }}
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!partLabelDraft.trim()) return;
                      const vec: [number, number, number] = [
                        Number(explodeDraft[0]) || 0,
                        Number(explodeDraft[1]) || 0,
                        Number(explodeDraft[2]) || 0,
                      ];
                      savePartLabelMut.mutate({
                        partId: selectedPart.id,
                        label: partLabelDraft.trim(),
                        explode_vector: vec,
                      });
                    }}
                  >
                    <div className="form form--two">
                      <div className="field">
                        <label className="field__label" htmlFor="part-label-input">
                          Part label
                        </label>
                        <input
                          id="part-label-input"
                          className="input"
                          value={partLabelDraft}
                          onChange={(e) => setPartLabelDraft(e.target.value)}
                        />
                      </div>
                      <div className="field">
                        <label className="field__label">Explode vector (X, Y, Z)</label>
                        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "var(--s-2)" }}>
                          {(["X", "Y", "Z"] as const).map((axis, idx) => (
                            <input
                              key={axis}
                              type="number"
                              step="0.01"
                              className="input mono"
                              aria-label={`Explode ${axis}`}
                              value={explodeDraft[idx]}
                              onChange={(e) => {
                                const val = e.target.value;
                                setExplodeDraft((prev) => {
                                  const next: [string, string, string] = [...prev];
                                  next[idx] = val;
                                  return next;
                                });
                              }}
                            />
                          ))}
                        </div>
                      </div>
                    </div>
                    <div>
                      <button
                        type="submit"
                        className="btn btn--primary"
                        disabled={savePartLabelMut.isPending}
                        aria-busy={savePartLabelMut.isPending}
                      >
                        <Save />
                        Save part
                      </button>
                    </div>
                  </form>
                </div>

                <DocumentSection
                  assetTypeId={assetType.id}
                  typePartId={selectedPart.id}
                  sectionTitle={`Documents for ${selectedPart.label}`}
                  documents={selectedPartDocs}
                  onChanged={refreshType}
                />
              </div>
            )}

            <DocumentSection
              assetTypeId={assetType.id}
              typePartId={null}
              sectionTitle="Whole machine documents"
              documents={wholeMachineDocs}
              onChanged={refreshType}
            />
          </div>
        </Tabs.Content>

        <Tabs.Content value="metrics">
          <div className="panel">
            <div className="panel__head">
              <div>
                <h3>Metric catalog</h3>
                <p className="muted" style={{ fontSize: "var(--text-sm)" }}>
                  Used to validate rule thresholds on assets of this type.
                </p>
              </div>
              <div style={{ display: "flex", gap: "var(--s-2)" }}>
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={() =>
                    setMetricsDraft([
                      ...activeMetrics,
                      {
                        id: -Date.now(),
                        asset_type_id: assetType.id,
                        key: `metric_${activeMetrics.length + 1}`,
                        label: "New metric",
                        unit: "°C",
                        min_value: 0,
                        max_value: 100,
                      },
                    ])
                  }
                >
                  <Plus />
                  Add metric
                </button>
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={saveMetricsMut.isPending}
                  aria-busy={saveMetricsMut.isPending}
                  onClick={() => {
                    setMetricsError(null);
                    for (const m of activeMetrics) {
                      if (!m.label.trim() || !m.key.trim() || !m.unit.trim()) {
                        setMetricsError("Every metric requires label, key, and unit.");
                        return;
                      }
                      if (m.min_value >= m.max_value) {
                        setMetricsError(`Metric "${m.label}" minimum must be less than maximum.`);
                        return;
                      }
                    }
                    saveMetricsMut.mutate(activeMetrics);
                  }}
                >
                  <Save />
                  Save metrics
                </button>
              </div>
            </div>

            {metricsError && (
              <div style={{ padding: "var(--s-4)" }}>
                <div className="callout callout--danger" role="alert">
                  {metricsError}
                </div>
              </div>
            )}

            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Label</th>
                    <th>Key</th>
                    <th>Unit</th>
                    <th>Min</th>
                    <th>Max</th>
                    <th className="table__actions">Remove</th>
                  </tr>
                </thead>
                <tbody>
                  {activeMetrics.map((m, idx) => (
                    <tr key={m.id}>
                      <td>
                        <input
                          className="input"
                          value={m.label}
                          onChange={(e) => {
                            const val = e.target.value;
                            setMetricsDraft(
                              activeMetrics.map((row, i) =>
                                i === idx ? { ...row, label: val } : row
                              )
                            );
                          }}
                        />
                      </td>
                      <td>
                        <input
                          className="input mono"
                          value={m.key}
                          onChange={(e) => {
                            const val = e.target.value;
                            setMetricsDraft(
                              activeMetrics.map((row, i) =>
                                i === idx ? { ...row, key: val } : row
                              )
                            );
                          }}
                        />
                      </td>
                      <td style={{ width: 96 }}>
                        <input
                          className="input"
                          value={m.unit}
                          onChange={(e) => {
                            const val = e.target.value;
                            setMetricsDraft(
                              activeMetrics.map((row, i) =>
                                i === idx ? { ...row, unit: val } : row
                              )
                            );
                          }}
                        />
                      </td>
                      <td style={{ width: 100 }}>
                        <input
                          type="number"
                          step="any"
                          className="input"
                          value={m.min_value}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            setMetricsDraft(
                              activeMetrics.map((row, i) =>
                                i === idx ? { ...row, min_value: val } : row
                              )
                            );
                          }}
                        />
                      </td>
                      <td style={{ width: 100 }}>
                        <input
                          type="number"
                          step="any"
                          className="input"
                          value={m.max_value}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            setMetricsDraft(
                              activeMetrics.map((row, i) =>
                                i === idx ? { ...row, max_value: val } : row
                              )
                            );
                          }}
                        />
                      </td>
                      <td className="table__actions">
                        <button
                          type="button"
                          className="btn btn--ghost btn--icon"
                          aria-label={`Remove ${m.label}`}
                          onClick={() =>
                            setMetricsDraft(activeMetrics.filter((_, i) => i !== idx))
                          }
                        >
                          <Trash2 size={15} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </Tabs.Content>

        <Tabs.Content value="assets">
          {assetsQuery.isLoading ? (
            <TableSkeleton rows={3} cols={4} />
          ) : assetsQuery.data && assetsQuery.data.items.length === 0 ? (
            <EmptyState
              title="No assets use this type yet"
              description="Create a machine asset using this asset type to place it in a plant."
              action={
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => navigate("/assets/new")}
                >
                  <Plus />
                  Create asset
                </button>
              }
            />
          ) : (
            <div className="panel">
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Asset</th>
                      <th>Plant</th>
                      <th>Rules</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {assetsQuery.data?.items.map((a) => (
                      <tr
                        key={a.id}
                        data-clickable="true"
                        onClick={() => navigate(`/assets/${a.id}`)}
                      >
                        <td>
                          <div className="table__primary">{a.name}</div>
                          <div style={{ marginTop: 2 }}>
                            <IdChip value={a.tag} />
                          </div>
                        </td>
                        <td>{a.plant_name}</td>
                        <td className="tabular">{a.rules_count}</td>
                        <td>
                          <Badge tone={a.status === "active" ? "success" : "neutral"}>
                            {a.status === "active" ? "Active" : "Inactive"}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </Tabs.Content>
      </Tabs.Root>

      {/* Edit Asset Type Dialog */}
      <Dialog.Root open={editOpen} onOpenChange={setEditOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="overlay" />
          <Dialog.Content className="dialog">
            <div className="dialog__head">
              <Dialog.Title asChild>
                <h2>Edit asset type</h2>
              </Dialog.Title>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setEditError(null);
                updateTypeMut.mutate({
                  name: editName.trim(),
                  code: editCode.trim().toUpperCase(),
                  category: editCategory.trim(),
                  description: editDesc.trim() || null,
                });
              }}
            >
              <div className="dialog__body form">
                {editError && (
                  <div className="callout callout--danger" role="alert">
                    {editError}
                  </div>
                )}
                <div className="field">
                  <label className="field__label" htmlFor="edit-at-name">
                    Name
                  </label>
                  <input
                    id="edit-at-name"
                    className="input"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    required
                  />
                </div>
                <div className="field">
                  <label className="field__label" htmlFor="edit-at-code">
                    Code
                  </label>
                  <input
                    id="edit-at-code"
                    className="input mono"
                    value={editCode}
                    onChange={(e) => setEditCode(e.target.value.toUpperCase())}
                    required
                  />
                </div>
                <div className="field">
                  <label className="field__label" htmlFor="edit-at-cat">
                    Category
                  </label>
                  <input
                    id="edit-at-cat"
                    className="input"
                    value={editCategory}
                    onChange={(e) => setEditCategory(e.target.value)}
                    required
                  />
                </div>
                <div className="field">
                  <label className="field__label" htmlFor="edit-at-desc">
                    Description <span className="field__optional">optional</span>
                  </label>
                  <textarea
                    id="edit-at-desc"
                    className="textarea"
                    value={editDesc}
                    onChange={(e) => setEditDesc(e.target.value)}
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
                  disabled={updateTypeMut.isPending}
                  aria-busy={updateTypeMut.isPending}
                >
                  Save changes
                </button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <ConfirmDialog
        open={deactivateOpen}
        onOpenChange={setDeactivateOpen}
        title={`Deactivate ${assetType.name}?`}
        description="You cannot create new assets from an inactive asset type until it is reactivated."
        confirmLabel="Deactivate asset type"
        confirmTone="danger"
        busy={toggleActiveMut.isPending}
        onConfirm={() => toggleActiveMut.mutate(false)}
      />
    </div>
  );
};
