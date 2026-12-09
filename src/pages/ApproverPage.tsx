import React, { useState } from "react";
import { Link, useParams } from "react-router-dom";
import * as Dialog from "@radix-ui/react-dialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { CheckCircle2, Clock, PauseCircle, ShieldCheck, XCircle } from "lucide-react";
import { toast } from "sonner";
import { api } from "../api/endpoints";
import { ApiError } from "../api/client";
import type { WorkOrderItem } from "../api/types";
import { CountdownText } from "../components/CountdownText";
import { AiAssistantDrawer } from "../components/AiAssistantDrawer";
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

const holdSchema = z.object({
  hold_reason: z.string().trim().min(3, "Enter a clear hold reason (min 3 characters)."),
});

type HoldForm = z.infer<typeof holdSchema>;

export const ApproverPage: React.FC<{
  view: "queues" | "history" | "assets";
}> = ({ view }) => {
  const { id } = useParams<{ id: string }>();
  const assetId = id ? Number(id) : null;
  const queryClient = useQueryClient();
  const [historyPage, setHistoryPage] = useState(1);
  const [assetsPage, setAssetsPage] = useState(1);
  const [holdTarget, setHoldTarget] = useState<WorkOrderItem | null>(null);
  const [explode, setExplode] = useState(0);

  const queuesQuery = useQuery({
    queryKey: ["approver", "queues"],
    queryFn: () => api.approverQueues(),
    enabled: view === "queues",
  });

  const historyQuery = useQuery({
    queryKey: ["approver", "history", historyPage],
    queryFn: () => api.approverHistory({ page: historyPage, page_size: 20 }),
    enabled: view === "history",
  });

  const assetsListQuery = useQuery({
    queryKey: ["approver", "assets", assetsPage],
    queryFn: () => api.approverAssets({ page: assetsPage, page_size: 20 }),
    enabled: view === "assets" && assetId === null,
  });

  const assetDetailQuery = useQuery({
    queryKey: ["approver", "asset", assetId],
    queryFn: () => api.approverAssetDetail(assetId!),
    enabled: view === "assets" && assetId !== null && Number.isFinite(assetId),
  });

  const refreshQueues = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["approver"] }),
      queryClient.invalidateQueries({ queryKey: ["technician"] }),
    ]);
  };

  const approveMut = useMutation({
    mutationFn: (woId: number) => api.approverApproveWorkOrder(woId),
    onSuccess: async (saved) => {
      await refreshQueues();
      toast.success(`Approved work order #${saved.id} — dispatched to technician.`);
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Could not approve work order."),
  });

  const dismissMut = useMutation({
    mutationFn: (woId: number) => api.approverDismissWorkOrder(woId),
    onSuccess: async (saved) => {
      await refreshQueues();
      toast.info(`Dismissed work order #${saved.id}.`);
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Could not dismiss work order."),
  });

  const qaCloseMut = useMutation({
    mutationFn: (woId: number) => api.approverQaCloseWorkOrder(woId),
    onSuccess: async (saved) => {
      await refreshQueues();
      toast.success(`Closed work order #${saved.id} & indexed repair notes into KB.`);
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Could not close work order."),
  });

  const holdForm = useForm<HoldForm>({
    resolver: zodResolver(holdSchema),
    mode: "onBlur",
  });

  const holdMut = useMutation({
    mutationFn: ({ woId, reason }: { woId: number; reason: string }) =>
      api.approverHoldWorkOrder(woId, reason),
    onSuccess: async (saved) => {
      setHoldTarget(null);
      holdForm.reset();
      await refreshQueues();
      toast.warning(`Placed work order #${saved.id} ON HOLD.`);
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Could not hold work order."),
  });

  if (view === "history") {
    const items = historyQuery.data?.items ?? [];
    const total = historyQuery.data?.total ?? 0;
    return (
      <div className="section-stack">
        <PageHeader
          title="Work Order History"
          subtitle="Plant-scoped audit trail of Tier 1, Tier 2, and Tier 3 maintenance jobs."
        />
        {historyQuery.isLoading ? (
          <TableSkeleton rows={5} cols={6} />
        ) : historyQuery.isError ? (
          <ErrorState
            message={
              historyQuery.error instanceof ApiError
                ? historyQuery.error.message
                : "Could not load history."
            }
            onRetry={() => historyQuery.refetch()}
          />
        ) : items.length === 0 ? (
          <EmptyState
            title="No work orders yet"
            description="When sensor rules trigger or technicians raise inspection jobs, history appears here."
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
                      <td>
                        <div className="table__primary">#{w.id} · {w.title}</div>
                      </td>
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
                        <Badge tone={w.status === "CLOSED" ? "success" : w.status === "ON_HOLD" ? "emergency" : "neutral"}>
                          {w.status}
                        </Badge>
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
            <Pagination
              page={historyPage}
              pageSize={20}
              total={total}
              onPageChange={setHistoryPage}
            />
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
          title={payload?.asset.name ?? "Machine Inspection"}
          subtitle="Read-only 3D twin, live telemetry, and past repair history."
          actions={
            <Link to="/approver/assets" className="btn btn--secondary">
              Back to machines
            </Link>
          }
        />
        {assetDetailQuery.isLoading ? (
          <TableSkeleton rows={4} cols={4} />
        ) : assetDetailQuery.isError || !payload ? (
          <ErrorState
            message="Could not load machine details."
            onRetry={() => assetDetailQuery.refetch()}
          />
        ) : (
          <>
            <div className="split">
              <MachineViewer
                modelKey={payload.asset.model_key}
                parts={payload.asset.parts}
                explode={explode}
                onExplodeChange={setExplode}
                faultParts={payload.fault_component_ids}
                visualMode={payload.fault_component_ids.length > 0 ? "fault" : "config"}
                onResetView={() => setExplode(0)}
              />
              <div className="panel panel__body" style={{ display: "grid", gap: "var(--s-4)", alignSelf: "start" }}>
                <div>
                  <h3 style={{ marginBottom: "var(--s-2)" }}>Telemetry Stream</h3>
                  <TelemetryChart points={payload.telemetry_points} height={220} />
                </div>
                <div>
                  <h3 style={{ marginBottom: "var(--s-2)" }}>
                    Closed Repair History ({payload.repair_history.length})
                  </h3>
                  {payload.repair_history.length === 0 ? (
                    <p className="muted" style={{ fontSize: "var(--text-sm)" }}>
                      No completed repairs yet.
                    </p>
                  ) : (
                    <div style={{ display: "grid", gap: "var(--s-2)" }}>
                      {payload.repair_history.map((h) => (
                        <div key={h.id} className="panel" style={{ padding: "var(--s-2) var(--s-3)" }}>
                          <div style={{ fontWeight: 500, fontSize: "var(--text-sm)" }}>
                            #{h.id} · {h.title}
                          </div>
                          <div className="table__secondary">{h.repair_notes || "Closed without notes"}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <AiAssistantDrawer
                  assetId={payload.asset.id}
                  assetName={payload.asset.name}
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
          title="Plant Machines (Read-Only)"
          subtitle="Inspect plant equipment 3D twins, sensor telemetry, and past repairs."
        />
        {assetsListQuery.isLoading ? (
          <TableSkeleton rows={4} cols={4} />
        ) : assetsListQuery.isError ? (
          <ErrorState
            message="Could not load machines."
            onRetry={() => assetsListQuery.refetch()}
          />
        ) : items.length === 0 ? (
          <EmptyState
            title="No machines in this plant"
            description="Machines registered to this plant will appear here once assigned."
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
                    <th>Status</th>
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
                      <td>
                        <Badge tone={a.status === "active" ? "success" : "neutral"}>{a.status}</Badge>
                      </td>
                      <td>
                        <Link to={`/approver/assets/${a.id}`} className="btn btn--secondary">
                          Inspect 3D Twin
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

  // Default view: Approver Queues
  const data = queuesQuery.data;
  const pending = data?.pending_approval ?? [];
  const qaQueue = data?.qa_queue ?? [];

  return (
    <div className="section-stack">
      <PageHeader
        title="Approver Workspace"
        subtitle="Review Tier 2 approval requests before auto-dispatch and verify technician QA submissions."
      />

      {queuesQuery.isLoading ? (
        <TableSkeleton rows={4} cols={4} />
      ) : queuesQuery.isError ? (
        <ErrorState
          message={
            queuesQuery.error instanceof ApiError
              ? queuesQuery.error.message
              : "Could not load approver queues."
          }
          onRetry={() => queuesQuery.refetch()}
        />
      ) : (
        <>
          <div className="grid-cards" style={{ gridTemplateColumns: "repeat(4, minmax(0, 1fr))" }}>
            <div className="panel panel__body">
              <div className="table__secondary">Pending Tier 2 Approvals</div>
              <div style={{ fontSize: "var(--text-2xl)", fontWeight: 700, marginTop: 4 }}>
                {data?.counts.pending_approval ?? 0}
              </div>
            </div>
            <div className="panel panel__body">
              <div className="table__secondary">QA Sign-Off Queue</div>
              <div style={{ fontSize: "var(--text-2xl)", fontWeight: 700, marginTop: 4 }}>
                {data?.counts.qa_queue ?? 0}
              </div>
            </div>
            <div className="panel panel__body">
              <div className="table__secondary">Active Technician Repairs</div>
              <div style={{ fontSize: "var(--text-2xl)", fontWeight: 700, marginTop: 4 }}>
                {data?.counts.active_repairs ?? 0}
              </div>
            </div>
            <div className="panel panel__body">
              <div className="table__secondary">Closed Work Orders</div>
              <div style={{ fontSize: "var(--text-2xl)", fontWeight: 700, marginTop: 4 }}>
                {data?.counts.closed_total ?? 0}
              </div>
            </div>
          </div>

          <section className="section-stack">
            <div className="section-head">
              <h2>Pending Tier 2 Approval ({pending.length})</h2>
            </div>
            {pending.length === 0 ? (
              <EmptyState
                title="No pending Tier 2 requests"
                description="Tier 2 warning breaches appear here with 24h auto-approve countdowns."
              />
            ) : (
              <div style={{ display: "grid", gap: "var(--s-4)" }}>
                {pending.map((wo) => (
                  <div key={wo.id} className="panel panel__body" style={{ display: "grid", gap: "var(--s-3)" }}>
                    <div className="section-head">
                      <div>
                        <div style={{ display: "flex", alignItems: "center", gap: "var(--s-2)", flexWrap: "wrap" }}>
                          <Badge tone="workorder">Tier 2 · Approval Required</Badge>
                          <h3 style={{ margin: 0 }}>#{wo.id} · {wo.title}</h3>
                        </div>
                        <div className="table__secondary" style={{ marginTop: 4 }}>
                          {wo.asset_name} ({wo.asset_tag}) {wo.part_label ? `· Part: ${wo.part_label}` : ""}
                        </div>
                      </div>
                      <div style={{ textAlign: "right" }}>
                        <div style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "var(--text-sm)", fontWeight: 600 }}>
                          <Clock size={14} />
                          Auto-approves in: <CountdownText targetIso={wo.auto_approve_at} />
                        </div>
                      </div>
                    </div>

                    <div className="split" style={{ gridTemplateColumns: "1.4fr 1fr" }}>
                      <div>
                        <div className="table__secondary" style={{ marginBottom: 4 }}>
                          Sensor Telemetry Breach Trend
                        </div>
                        <TelemetryChart points={wo.telemetry_points ?? []} height={175} />
                      </div>
                      <div
                        className="panel"
                        style={{
                          padding: "var(--s-3)",
                          background: "var(--bg-subtle)",
                          display: "grid",
                          gap: "var(--s-2)",
                          alignContent: "start",
                        }}
                      >
                        <div style={{ fontWeight: 600, fontSize: "var(--text-sm)" }}>
                          Past Breakdown Summary
                        </div>
                        <p style={{ margin: 0, fontSize: "var(--text-sm)", color: "var(--text-muted)" }}>
                          {wo.ai_breakdown_summary || wo.description}
                        </p>
                      </div>
                    </div>

                    <div style={{ display: "flex", gap: "var(--s-2)", justifyContent: "flex-end" }}>
                      <button
                        type="button"
                        className="btn btn--secondary"
                        disabled={dismissMut.isPending}
                        onClick={() => dismissMut.mutate(wo.id)}
                      >
                        <XCircle size={15} />
                        Dismiss
                      </button>
                      <button
                        type="button"
                        className="btn btn--primary"
                        disabled={approveMut.isPending}
                        onClick={() => approveMut.mutate(wo.id)}
                      >
                        <CheckCircle2 size={15} />
                        Approve &amp; Dispatch
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="section-stack">
            <div className="section-head">
              <h2>Post-Repair QA Sign-Off Queue ({qaQueue.length})</h2>
            </div>
            {qaQueue.length === 0 ? (
              <EmptyState
                title="No jobs awaiting QA sign-off"
                description="When technicians submit repair photos and notes, they appear here for closure or hold."
              />
            ) : (
              <div style={{ display: "grid", gap: "var(--s-4)" }}>
                {qaQueue.map((wo) => (
                  <div key={wo.id} className="panel panel__body" style={{ display: "grid", gap: "var(--s-3)" }}>
                    <div className="section-head">
                      <div>
                        <div style={{ display: "flex", alignItems: "center", gap: "var(--s-2)", flexWrap: "wrap" }}>
                          <Badge tone={wo.tier === "EMERGENCY_4H" ? "emergency" : "workorder"}>
                            {wo.tier}
                          </Badge>
                          <Badge tone="neutral">SUBMITTED QA</Badge>
                          <h3 style={{ margin: 0 }}>#{wo.id} · {wo.title}</h3>
                        </div>
                        <div className="table__secondary" style={{ marginTop: 4 }}>
                          {wo.asset_name} ({wo.asset_tag}) · Technician: {wo.assigned_tech_name ?? "Assigned"}
                        </div>
                      </div>
                      <RelativeTime iso={wo.updated_at} />
                    </div>

                    <div style={{ display: "grid", gap: "var(--s-2)" }}>
                      <div style={{ fontWeight: 600, fontSize: "var(--text-sm)" }}>Technician Repair Notes</div>
                      <div className="panel" style={{ padding: "var(--s-3)", background: "var(--bg-subtle)" }}>
                        {wo.repair_notes || "No notes provided."}
                      </div>
                    </div>

                    {wo.ai_compliance_summary && (
                      <div
                        style={{
                          padding: "var(--s-2) var(--s-3)",
                          borderRadius: "var(--r-md)",
                          background: "#ecfdf5",
                          border: "1px solid #a7f3d0",
                          fontSize: "var(--text-sm)",
                          display: "flex",
                          alignItems: "center",
                          gap: "var(--s-2)",
                        }}
                      >
                        <ShieldCheck size={16} style={{ color: "#059669", flex: "none" }} />
                        <span>{wo.ai_compliance_summary}</span>
                      </div>
                    )}

                    {wo.evidence_urls.length > 0 && (
                      <div>
                        <div style={{ fontWeight: 600, fontSize: "var(--text-sm)", marginBottom: 6 }}>
                          Photo Evidence ({wo.evidence_urls.length})
                        </div>
                        <div style={{ display: "flex", gap: "var(--s-2)", flexWrap: "wrap" }}>
                          {wo.evidence_urls.map((url, idx) => (
                            <a
                              key={url}
                              href={url}
                              target="_blank"
                              rel="noreferrer"
                              style={{
                                display: "inline-flex",
                                flexDirection: "column",
                                alignItems: "center",
                                gap: 4,
                                padding: 6,
                                border: "1px solid var(--line)",
                                borderRadius: "var(--r-md)",
                                background: "var(--bg)",
                              }}
                            >
                              {url.toLowerCase().endsWith(".pdf") ? (
                                <span style={{ fontSize: "var(--text-xs)", padding: "var(--s-3)" }}>
                                  Evidence PDF #{idx + 1}
                                </span>
                              ) : (
                                <img
                                  src={url}
                                  alt={`Repair evidence ${idx + 1}`}
                                  style={{ width: 120, height: 84, objectFit: "cover", borderRadius: 4 }}
                                />
                              )}
                            </a>
                          ))}
                        </div>
                      </div>
                    )}

                    <div style={{ display: "flex", gap: "var(--s-2)", justifyContent: "flex-end" }}>
                      <button
                        type="button"
                        className="btn btn--secondary"
                        onClick={() => {
                          holdForm.reset({ hold_reason: "" });
                          setHoldTarget(wo);
                        }}
                      >
                        <PauseCircle size={15} />
                        Put On Hold
                      </button>
                      <button
                        type="button"
                        className="btn btn--primary"
                        disabled={qaCloseMut.isPending}
                        onClick={() => qaCloseMut.mutate(wo.id)}
                      >
                        <CheckCircle2 size={15} />
                        Approve &amp; Close
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <AiAssistantDrawer />
        </>
      )}

      <Dialog.Root open={holdTarget !== null} onOpenChange={(o) => !o && setHoldTarget(null)}>
        <Dialog.Portal>
          <Dialog.Overlay className="dialog-overlay" />
          <Dialog.Content className="dialog-content">
            <Dialog.Title className="dialog-title">
              Place Work Order #{holdTarget?.id} On Hold
            </Dialog.Title>
            <Dialog.Description className="dialog-desc">
              Specify what missing photo evidence or rework the technician must provide.
            </Dialog.Description>
            <form
              onSubmit={holdForm.handleSubmit((values) => {
                if (holdTarget) {
                  holdMut.mutate({ woId: holdTarget.id, reason: values.hold_reason });
                }
              })}
              style={{ display: "grid", gap: "var(--s-3)" }}
            >
              <div className="field">
                <label className="field__label" htmlFor="hold-reason">
                  Hold reason (required)
                </label>
                <textarea
                  id="hold-reason"
                  rows={3}
                  className="textarea"
                  placeholder="e.g., Attach thermal reading after torque tightening."
                  {...holdForm.register("hold_reason")}
                />
                {holdForm.formState.errors.hold_reason && (
                  <span className="field__error">
                    {holdForm.formState.errors.hold_reason.message}
                  </span>
                )}
              </div>
              <div className="dialog-footer">
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={() => setHoldTarget(null)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn--danger"
                  disabled={holdMut.isPending}
                >
                  Confirm Hold
                </button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
};
