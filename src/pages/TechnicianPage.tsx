import React, { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileText,
  Play,
  Upload,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../api/endpoints";
import { ApiError } from "../api/client";
import { CountdownText } from "../components/CountdownText";
import { AiAssistantDrawer } from "../components/AiAssistantDrawer";
import { FaultInjectorBar } from "../components/FaultInjectorBar";
import { MachineViewer } from "../components/MachineViewer";
import { TelemetryChart } from "../components/TelemetryChart";
import {
  Badge,
  EmptyState,
  ErrorState,
  IdChip,
  PageHeader,
  Pagination,
  RelativeTime,
  TableSkeleton,
} from "../components/ui";

const submitQaSchema = z.object({
  repair_notes: z.string().trim().min(5, "Enter repair notes (minimum 5 characters)."),
});

type SubmitQaForm = z.infer<typeof submitQaSchema>;

export const TechnicianPage: React.FC<{
  view: "workspace" | "history" | "assets";
}> = ({ view }) => {
  const { id } = useParams<{ id: string }>();
  const assetId = id ? Number(id) : null;
  const queryClient = useQueryClient();

  const [selectedWoId, setSelectedWoId] = useState<number | null>(null);
  const [partOverride, setPartOverride] = useState<string | null | undefined>(undefined);
  const [explodeOverride, setExplodeOverride] = useState<number | null>(null);
  const [evidenceFiles, setEvidenceFiles] = useState<File[]>([]);
  const [historyPage, setHistoryPage] = useState(1);
  const [assetsPage, setAssetsPage] = useState(1);

  const wsQuery = useQuery({
    queryKey: ["technician", "workspace"],
    queryFn: () => api.technicianWorkspace(),
    enabled: view === "workspace",
  });

  const activeWorkOrders = wsQuery.data?.work_orders ?? [];
  const effectiveWoId =
    selectedWoId && activeWorkOrders.some((w) => w.id === selectedWoId)
      ? selectedWoId
      : activeWorkOrders[0]?.id ?? null;

  const woDetailQuery = useQuery({
    queryKey: ["technician", "work-order", effectiveWoId],
    queryFn: () => api.technicianWorkOrderDetail(effectiveWoId!),
    enabled: view === "workspace" && effectiveWoId !== null,
  });

  const historyQuery = useQuery({
    queryKey: ["technician", "history", historyPage],
    queryFn: () => api.technicianHistory({ page: historyPage, page_size: 20 }),
    enabled: view === "history",
  });

  const assetsListQuery = useQuery({
    queryKey: ["technician", "assets", assetsPage],
    queryFn: () => api.technicianAssets({ page: assetsPage, page_size: 20 }),
    enabled: view === "assets" && assetId === null,
  });

  const assetDetailQuery = useQuery({
    queryKey: ["technician", "asset", assetId],
    queryFn: () => api.technicianAssetDetail(assetId!),
    enabled: view === "assets" && assetId !== null && Number.isFinite(assetId),
  });

  const loadedWo = woDetailQuery.data?.work_order;
  const effectiveExplode =
    explodeOverride ?? (view === "workspace" && loadedWo?.component_id ? 0.55 : 0);
  const effectiveSelectedPart =
    partOverride !== undefined
      ? partOverride
      : view === "workspace"
        ? (loadedWo?.component_id ?? null)
        : null;

  const invalidateAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["technician"] }),
      queryClient.invalidateQueries({ queryKey: ["approver"] }),
      queryClient.invalidateQueries({ queryKey: ["telemetry"] }),
      queryClient.invalidateQueries({ queryKey: ["alerts"] }),
    ]);
  };

  const raiseWoMut = useMutation({
    mutationFn: (alertId: number) => api.raiseWorkOrderFromAlert(alertId),
    onSuccess: async (res) => {
      await invalidateAll();
      setSelectedWoId(res.work_order_id);
      toast.success(`Raised work order #${res.work_order_id} from inspection alert.`);
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Could not raise work order."),
  });

  const dismissAlertMut = useMutation({
    mutationFn: (alertId: number) => api.dismissAlert(alertId),
    onSuccess: async () => {
      await invalidateAll();
      toast.info("Inspection alert dismissed.");
    },
  });

  const startMut = useMutation({
    mutationFn: (woId: number) => api.technicianStartWorkOrder(woId),
    onSuccess: async (saved) => {
      await invalidateAll();
      toast.success(`Started repair on work order #${saved.id}.`);
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Could not start work order."),
  });

  const submitForm = useForm<SubmitQaForm>({
    resolver: zodResolver(submitQaSchema),
    mode: "onBlur",
  });

  const submitQaMut = useMutation({
    mutationFn: ({ woId, notes, files }: { woId: number; notes: string; files: File[] }) =>
      api.technicianSubmitQa(woId, notes, files),
    onSuccess: async (saved) => {
      submitForm.reset();
      setEvidenceFiles([]);
      await invalidateAll();
      toast.success(`Submitted work order #${saved.id} for Approver QA sign-off.`);
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Could not submit QA."),
  });

  if (view === "history") {
    const items = historyQuery.data?.items ?? [];
    const total = historyQuery.data?.total ?? 0;
    return (
      <div className="section-stack">
        <PageHeader
          title="All Work Order History"
          subtitle="Completed and historical work orders across your assigned plant."
        />
        {historyQuery.isLoading ? (
          <TableSkeleton rows={5} cols={5} />
        ) : historyQuery.isError ? (
          <ErrorState
            message="Could not load technician history."
            onRetry={() => historyQuery.refetch()}
          />
        ) : items.length === 0 ? (
          <EmptyState
            title="No work order history yet"
            description="Completed repairs will appear here for future reference."
          />
        ) : (
          <div className="panel">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Work order</th>
                    <th>Machine / part</th>
                    <th>Tier</th>
                    <th>Status</th>
                    <th>Repair notes</th>
                    <th>Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((w) => (
                    <tr key={w.id}>
                      <td className="table__primary">#{w.id} · {w.title}</td>
                      <td>
                        <div>{w.asset_name}</div>
                        <div className="table__secondary">
                          {w.asset_tag} {w.part_label ? `· ${w.part_label}` : ""}
                        </div>
                      </td>
                      <td>
                        <Badge
                          tone={
                            w.tier === "EMERGENCY_4H"
                              ? "emergency"
                              : w.tier === "WARNING_24H_AUTO"
                                ? "workorder"
                                : "inspection"
                          }
                        >
                          {w.tier}
                        </Badge>
                      </td>
                      <td>
                        <Badge tone={w.status === "CLOSED" ? "success" : "neutral"}>{w.status}</Badge>
                      </td>
                      <td style={{ maxWidth: 280 }}>
                        <span style={{ fontSize: "var(--text-sm)" }}>
                          {w.repair_notes || w.hold_reason || "—"}
                        </span>
                      </td>
                      <td>
                        <RelativeTime iso={w.updated_at} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={historyPage} pageSize={20} total={total} onPageChange={setHistoryPage} />
          </div>
        )}
      </div>
    );
  }

  if (view === "assets" && assetId !== null) {
    const payload = assetDetailQuery.data;
    return (
      <div className="section-stack">
        <PageHeader
          title={payload?.asset.name ?? "Machine Workings"}
          subtitle="3D assembly explorer, live sensor replay, rules, manuals, and past repairs."
          actions={
            <Link to="/technician/assets" className="btn btn--secondary">
              Back to machines
            </Link>
          }
        />
        {assetDetailQuery.isLoading ? (
          <TableSkeleton rows={4} cols={4} />
        ) : assetDetailQuery.isError || !payload ? (
          <ErrorState
            message="Could not load asset workings."
            onRetry={() => assetDetailQuery.refetch()}
          />
        ) : (
          <>
            <FaultInjectorBar
              assetId={payload.asset.id}
              assetName={payload.asset.name}
              rules={payload.asset.rules}
            />
            <div className="split">
              <MachineViewer
                modelKey={payload.asset.model_key}
                parts={payload.asset.parts}
                explode={effectiveExplode}
                onExplodeChange={setExplodeOverride}
                selected={effectiveSelectedPart}
                onSelect={setPartOverride}
                faultParts={payload.fault_component_ids}
                visualMode={payload.fault_component_ids.length > 0 ? "fault" : "config"}
                onResetView={() => {
                  setExplodeOverride(0);
                  setPartOverride(null);
                }}
              />
              <div className="panel panel__body" style={{ display: "grid", gap: "var(--s-4)", alignSelf: "start" }}>
                <div>
                  <h3 style={{ marginBottom: "var(--s-2)" }}>Live Telemetry</h3>
                  <TelemetryChart points={payload.telemetry_points} height={210} />
                </div>
                <div>
                  <h3 style={{ marginBottom: "var(--s-2)" }}>
                    Active Threshold Rules ({payload.asset.rules.length})
                  </h3>
                  {payload.asset.rules.length === 0 ? (
                    <p className="muted" style={{ fontSize: "var(--text-sm)" }}>No rules configured.</p>
                  ) : (
                    <div style={{ display: "grid", gap: "var(--s-2)" }}>
                      {payload.asset.rules.map((r) => (
                        <div key={r.id} className="panel" style={{ padding: "var(--s-2) var(--s-3)" }}>
                          <div style={{ fontWeight: 500, fontSize: "var(--text-sm)" }}>{r.name}</div>
                          <div className="table__secondary">{r.summary_sentence}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div>
                  <h3 style={{ marginBottom: "var(--s-2)" }}>
                    Manuals &amp; Docs ({payload.asset.documents.length + payload.asset.machine_documents.length + payload.asset.plant_documents.length})
                  </h3>
                  {[...payload.asset.machine_documents, ...payload.asset.documents, ...payload.asset.plant_documents].length === 0 ? (
                    <p className="muted" style={{ fontSize: "var(--text-sm)" }}>No documents attached.</p>
                  ) : (
                    <div style={{ display: "grid", gap: "var(--s-1)" }}>
                      {[...payload.asset.machine_documents, ...payload.asset.documents, ...payload.asset.plant_documents].map((d) => (
                        <a
                          key={d.id}
                          href={api.documentDownloadUrl(d.id)}
                          className="btn btn--secondary"
                          style={{ justifyContent: "space-between" }}
                        >
                          <span>
                            <FileText size={14} style={{ marginRight: 6 }} />
                            {d.title} ({d.scope})
                          </span>
                          <Download size={14} />
                        </a>
                      ))}
                    </div>
                  )}
                </div>
                <AiAssistantDrawer
                  assetId={payload.asset.id}
                  assetName={payload.asset.name}
                  componentId={effectiveSelectedPart}
                  partLabel={
                    payload.asset.parts.find((p) => p.component_id === effectiveSelectedPart)
                      ?.label ?? null
                  }
                />
              </div>
            </div>
          </>
        )}
      </div>
    );
  }

  if (view === "assets") {
    const items = assetsListQuery.data?.items ?? [];
    const total = assetsListQuery.data?.total ?? 0;
    return (
      <div className="section-stack">
        <PageHeader
          title="Assets & Their Workings"
          subtitle="Explore machine 3D components, operating thresholds, live telemetry, and inherited manuals."
        />
        {assetsListQuery.isLoading ? (
          <TableSkeleton rows={4} cols={4} />
        ) : assetsListQuery.isError ? (
          <ErrorState message="Could not load plant assets." onRetry={() => assetsListQuery.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState
            title="No assets in this plant"
            description="Assets assigned to your plant will appear here once created."
          />
        ) : (
          <div className="panel">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Machine</th>
                    <th>Type</th>
                    <th>Plant</th>
                    <th>Rules</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((a) => (
                    <tr key={a.id}>
                      <td>
                        <div className="table__primary">{a.name}</div>
                        <IdChip value={a.tag} />
                      </td>
                      <td>{a.asset_type_name}</td>
                      <td>{a.plant_name}</td>
                      <td>{a.rules_count ?? 0}</td>
                      <td>
                        <Link to={`/technician/assets/${a.id}`} className="btn btn--secondary">
                          View Workings &amp; 3D
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={assetsPage} pageSize={20} total={total} onPageChange={setAssetsPage} />
          </div>
        )}
      </div>
    );
  }

  // Default Technician Workspace
  const wsData = wsQuery.data;
  const alerts = wsData?.inspection_alerts ?? [];
  const woDetail = woDetailQuery.data;

  return (
    <div className="section-stack">
      <PageHeader
        title="Technician Work Orders"
        subtitle="Sorted by 4h Emergency SLA first. Open a job to inspect the faulty 3D part, telemetry, and manuals."
      />

      {wsQuery.isLoading ? (
        <TableSkeleton rows={4} cols={4} />
      ) : wsQuery.isError ? (
        <ErrorState
          message={
            wsQuery.error instanceof ApiError
              ? wsQuery.error.message
              : "Could not load technician workspace."
          }
          onRetry={() => wsQuery.refetch()}
        />
      ) : (
        <>
          <div className="grid-cards" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
            <div className="panel panel__body">
              <div className="table__secondary">Emergency Jobs (4h SLA)</div>
              <div style={{ fontSize: "var(--text-2xl)", fontWeight: 700, color: "var(--danger)", marginTop: 4 }}>
                {wsData?.counts.emergency ?? 0}
              </div>
            </div>
            <div className="panel panel__body">
              <div className="table__secondary">Active Work Orders</div>
              <div style={{ fontSize: "var(--text-2xl)", fontWeight: 700, marginTop: 4 }}>
                {wsData?.counts.active_wos ?? 0}
              </div>
            </div>
            <div className="panel panel__body">
              <div className="table__secondary">Tier 3 Inspection Alerts</div>
              <div style={{ fontSize: "var(--text-2xl)", fontWeight: 700, marginTop: 4 }}>
                {wsData?.counts.inspection_alerts ?? 0}
              </div>
            </div>
          </div>

          {alerts.length > 0 && (
            <div className="panel panel__body" style={{ display: "grid", gap: "var(--s-2)", background: "#eef2ff", borderColor: "#c7d2fe" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "var(--s-2)", fontWeight: 600 }}>
                <AlertTriangle size={16} style={{ color: "#4338ca" }} />
                <span>Tier 3 Inspection Required Alerts ({alerts.length})</span>
              </div>
              {alerts.map((al) => (
                <div
                  key={al.id}
                  className="panel"
                  style={{
                    padding: "var(--s-2) var(--s-3)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "var(--s-3)",
                    flexWrap: "wrap",
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: "var(--text-sm)" }}>
                      {al.title} {al.part_label ? `(${al.part_label})` : ""}
                    </div>
                    <div className="table__secondary">{al.summary}</div>
                  </div>
                  <div style={{ display: "flex", gap: "var(--s-2)" }}>
                    <button
                      type="button"
                      className="btn btn--secondary"
                      disabled={dismissAlertMut.isPending}
                      onClick={() => dismissAlertMut.mutate(al.id)}
                    >
                      Dismiss
                    </button>
                    <button
                      type="button"
                      className="btn btn--primary"
                      disabled={raiseWoMut.isPending}
                      onClick={() => raiseWoMut.mutate(al.id)}
                    >
                      <Wrench size={14} />
                      Raise Work Order
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {activeWorkOrders.length === 0 ? (
            <EmptyState
              title="All caught up — no open work orders"
              description="Active emergency and approved work orders appear here with live SLA countdowns."
              action={
                <Link to="/technician/assets" className="btn btn--secondary">
                  Inspect machines &amp; simulate telemetry
                </Link>
              }
            />
          ) : (
            <div className="split" style={{ gridTemplateColumns: "0.9fr 1.35fr", alignItems: "start" }}>
              <div className="panel">
                <div className="panel__head">
                  <h3>SLA Queue ({activeWorkOrders.length})</h3>
                </div>
                <div className="part-list">
                  {activeWorkOrders.map((w) => {
                    const isSelected = w.id === effectiveWoId;
                    return (
                      <div
                        key={w.id}
                        className="part-row"
                        data-selected={isSelected ? "true" : "false"}
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          setSelectedWoId(w.id);
                          setExplodeOverride(null);
                          setPartOverride(undefined);
                          setEvidenceFiles([]);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setSelectedWoId(w.id);
                            setExplodeOverride(null);
                            setPartOverride(undefined);
                            setEvidenceFiles([]);
                          }
                        }}
                      >
                        <div className="part-row__meta" style={{ width: "100%" }}>
                          <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
                            <Badge
                              tone={
                                w.tier === "EMERGENCY_4H"
                                  ? "emergency"
                                  : w.tier === "WARNING_24H_AUTO"
                                    ? "workorder"
                                    : "inspection"
                              }
                            >
                              {w.tier === "EMERGENCY_4H" ? "EMERGENCY" : w.tier === "WARNING_24H_AUTO" ? "TIER 2" : "INSPECTION"}
                            </Badge>
                            <Badge tone={w.status === "ON_HOLD" ? "emergency" : w.status === "SUBMITTED_QA" ? "success" : "neutral"}>
                              {w.status}
                            </Badge>
                          </div>
                          <div className="part-row__title" style={{ marginTop: 4 }}>
                            #{w.id} · {w.title}
                          </div>
                          <div className="table__secondary" style={{ display: "flex", justifyContent: "space-between", marginTop: 4 }}>
                            <span>
                              {w.asset_name} {w.part_label ? `· ${w.part_label}` : ""}
                            </span>
                            <CountdownText targetIso={w.sla_deadline} prefix="SLA: " />
                          </div>
                          {w.hold_reason && (
                            <div style={{ marginTop: 6, fontSize: "var(--text-xs)", color: "var(--danger)" }}>
                              Hold reason: {w.hold_reason}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {woDetailQuery.isLoading ? (
                <TableSkeleton rows={4} cols={2} />
              ) : woDetail ? (
                <div className="panel panel__body" style={{ display: "grid", gap: "var(--s-4)" }}>
                  <div className="section-head">
                    <div>
                      <h3 style={{ margin: 0 }}>
                        #{woDetail.work_order.id} · {woDetail.work_order.title}
                      </h3>
                      <div className="table__secondary">
                        {woDetail.asset.name} ({woDetail.asset.tag})
                        {woDetail.work_order.part_label ? ` · Faulty Part: ${woDetail.work_order.part_label}` : ""}
                      </div>
                    </div>
                    {(woDetail.work_order.status === "OPEN" ||
                      woDetail.work_order.status === "AUTO_APPROVED" ||
                      woDetail.work_order.status === "ON_HOLD") && (
                      <button
                        type="button"
                        className="btn btn--primary"
                        disabled={startMut.isPending}
                        onClick={() => startMut.mutate(woDetail.work_order.id)}
                      >
                        <Play size={14} />
                        Start Repair
                      </button>
                    )}
                  </div>

                  {woDetail.work_order.hold_reason && (
                    <div
                      style={{
                        padding: "var(--s-2) var(--s-3)",
                        borderRadius: "var(--r-md)",
                        background: "#fef2f2",
                        border: "1px solid #fecaca",
                        color: "#991b1b",
                        fontSize: "var(--text-sm)",
                      }}
                    >
                      <strong>Returned by Approver (ON HOLD):</strong> {woDetail.work_order.hold_reason}
                    </div>
                  )}

                  <MachineViewer
                    modelKey={woDetail.asset.model_key}
                    parts={woDetail.asset.parts}
                    explode={effectiveExplode}
                    onExplodeChange={setExplodeOverride}
                    selected={effectiveSelectedPart}
                    onSelect={setPartOverride}
                    faultParts={
                      woDetail.fault_component_ids.length > 0
                        ? woDetail.fault_component_ids
                        : woDetail.work_order.component_id
                          ? [woDetail.work_order.component_id]
                          : []
                    }
                    visualMode="fault"
                    height={360}
                    onResetView={() => {
                      setExplodeOverride(woDetail.work_order.component_id ? 0.55 : 0);
                      setPartOverride(woDetail.work_order.component_id);
                    }}
                  />

                  <div>
                    <h4 style={{ marginBottom: "var(--s-2)" }}>Telemetry Trend</h4>
                    <TelemetryChart points={woDetail.telemetry_points} height={180} />
                  </div>

                  <div className="split" style={{ gridTemplateColumns: "1fr 1fr" }}>
                    <div className="panel" style={{ padding: "var(--s-3)", background: "var(--bg-subtle)" }}>
                      <div style={{ fontWeight: 600, fontSize: "var(--text-sm)", marginBottom: 4 }}>
                        Part Repair History Summary
                      </div>
                      <p style={{ margin: 0, fontSize: "var(--text-sm)", color: "var(--text-muted)" }}>
                        {woDetail.part_history_summary}
                      </p>
                    </div>
                    <div className="panel" style={{ padding: "var(--s-3)", background: "var(--bg-subtle)" }}>
                      <div style={{ fontWeight: 600, fontSize: "var(--text-sm)", marginBottom: 6 }}>
                        Inherited Manuals ({woDetail.inherited_documents.length})
                      </div>
                      {woDetail.inherited_documents.length === 0 ? (
                        <span className="table__secondary">No manuals linked yet.</span>
                      ) : (
                        <div style={{ display: "grid", gap: 4 }}>
                          {woDetail.inherited_documents.slice(0, 4).map((d) => (
                            <a
                              key={d.id}
                              href={api.documentDownloadUrl(d.id)}
                              style={{ fontSize: "var(--text-xs)", display: "inline-flex", alignItems: "center", gap: 4 }}
                            >
                              <Download size={12} /> {d.title} ({d.scope})
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {woDetail.work_order.status !== "SUBMITTED_QA" ? (
                    <form
                      onSubmit={submitForm.handleSubmit((values) =>
                        submitQaMut.mutate({
                          woId: woDetail.work_order.id,
                          notes: values.repair_notes,
                          files: evidenceFiles,
                        })
                      )}
                      style={{
                        borderTop: "1px solid var(--line)",
                        paddingTop: "var(--s-3)",
                        display: "grid",
                        gap: "var(--s-3)",
                      }}
                    >
                      <h4 style={{ margin: 0 }}>Complete &amp; Submit for Approver QA</h4>
                      <div className="field">
                        <label className="field__label" htmlFor="repair-notes">
                          Repair actions &amp; observations
                        </label>
                        <textarea
                          id="repair-notes"
                          rows={3}
                          className="textarea"
                          placeholder="Describe root cause, parts replaced/adjusted, and post-repair readings..."
                          {...submitForm.register("repair_notes")}
                        />
                        {submitForm.formState.errors.repair_notes && (
                          <span className="field__error">
                            {submitForm.formState.errors.repair_notes.message}
                          </span>
                        )}
                      </div>

                      <div className="field">
                        <label className="field__label" htmlFor="evidence-upload">
                          Photo / PDF Evidence (PNG, JPG, PDF)
                        </label>
                        <label
                          htmlFor="evidence-upload"
                          className="btn btn--secondary"
                          style={{ width: "fit-content", cursor: "pointer" }}
                        >
                          <Upload size={14} />
                          Attach photo evidence ({evidenceFiles.length} selected)
                        </label>
                        <input
                          id="evidence-upload"
                          type="file"
                          multiple
                          accept=".png,.jpg,.jpeg,.webp,.pdf"
                          style={{ display: "none" }}
                          onChange={(e) => setEvidenceFiles(Array.from(e.target.files ?? []))}
                        />
                      </div>

                      <div style={{ display: "flex", justifyContent: "flex-end" }}>
                        <button
                          type="submit"
                          className="btn btn--primary"
                          disabled={submitQaMut.isPending}
                        >
                          <CheckCircle2 size={15} />
                          Submit for QA Sign-off
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div
                      style={{
                        padding: "var(--s-3)",
                        borderRadius: "var(--r-md)",
                        background: "#ecfdf5",
                        border: "1px solid #a7f3d0",
                        fontSize: "var(--text-sm)",
                      }}
                    >
                      <strong>Submitted for Approver QA:</strong>{" "}
                      {woDetail.work_order.ai_compliance_summary || "Awaiting Approver review."}
                    </div>
                  )}

                  <AiAssistantDrawer
                    assetId={woDetail.asset.id}
                    assetName={woDetail.asset.name}
                    componentId={effectiveSelectedPart}
                    typePartId={
                      woDetail.asset.parts.find((p) => p.component_id === effectiveSelectedPart)
                        ?.id ?? woDetail.work_order.type_part_id
                    }
                    partLabel={
                      woDetail.asset.parts.find((p) => p.component_id === effectiveSelectedPart)
                        ?.label ?? woDetail.work_order.part_label
                    }
                  />
                </div>
              ) : null}
            </div>
          )}
        </>
      )}
    </div>
  );
};
