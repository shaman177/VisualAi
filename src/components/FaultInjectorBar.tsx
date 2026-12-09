import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FastForward, Play, Zap } from "lucide-react";
import { toast } from "sonner";
import { api } from "../api/endpoints";
import { ApiError } from "../api/client";
import type { Rule } from "../api/types";

interface FaultInjectorBarProps {
  assetId: number;
  assetName: string;
  rules: Rule[];
}

export const FaultInjectorBar: React.FC<FaultInjectorBarProps> = ({
  assetId,
  assetName,
  rules,
}) => {
  const queryClient = useQueryClient();
  const [selectedRuleId, setSelectedRuleId] = useState<string>("");

  const activeRules = rules.filter((r) => r.is_enabled);
  const chosenRule =
    activeRules.find((r) => String(r.id) === selectedRuleId) ?? activeRules[0] ?? null;

  const invalidateAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["telemetry", assetId] }),
      queryClient.invalidateQueries({ queryKey: ["telemetry"] }),
      queryClient.invalidateQueries({ queryKey: ["alerts"] }),
      queryClient.invalidateQueries({ queryKey: ["command-center"] }),
      queryClient.invalidateQueries({ queryKey: ["asset", assetId] }),
      queryClient.invalidateQueries({ queryKey: ["approver"] }),
      queryClient.invalidateQueries({ queryKey: ["technician"] }),
    ]);
  };

  const stepMut = useMutation({
    mutationFn: () => api.stepTelemetry(assetId),
    onSuccess: async (res) => {
      await invalidateAll();
      toast.success(
        `Replayed 1 telemetry sample for ${assetName} (${res.alerts_created.length} alert(s))`
      );
    },
    onError: (err) => {
      toast.error(err instanceof ApiError ? err.message : "Could not step telemetry.");
    },
  });

  const injectMut = useMutation({
    mutationFn: () => {
      if (!chosenRule) {
        return api.injectFault(assetId, {
          metrics: { pump_temperature: 112, vibration: 11.5, flow_rate: 25 },
        });
      }
      return api.injectFault(assetId, { rule_id: chosenRule.id });
    },
    onSuccess: async (res) => {
      await invalidateAll();
      if (res.work_orders_created.length > 0) {
        toast.warning(
          `Fault injected: created ${res.work_orders_created[0].title} (${res.work_orders_created[0].status})`
        );
      } else if (res.alerts_created.length > 0) {
        toast.warning(`Fault injected: raised ${res.alerts_created[0].title}`);
      } else {
        toast.info("Sample injected (open alert/work order already exists — deduplicated).");
      }
    },
    onError: (err) => {
      toast.error(err instanceof ApiError ? err.message : "Could not inject fault.");
    },
  });

  const ffMut = useMutation({
    mutationFn: (hours: number) => api.fastForwardTime(hours),
    onSuccess: async (res) => {
      await invalidateAll();
      toast.success(
        `Fast-forwarded +${res.fast_forwarded_hours}h (${res.auto_approved_ids.length} auto-approved)`
      );
    },
    onError: (err) => {
      toast.error(err instanceof ApiError ? err.message : "Could not fast-forward clock.");
    },
  });

  return (
    <div
      className="panel"
      style={{
        padding: "var(--s-2) var(--s-3)",
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "var(--s-2)",
        background: "var(--bg-subtle)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "var(--s-2)", flexWrap: "wrap" }}>
        <span style={{ fontSize: "var(--text-xs)", fontWeight: 600, color: "var(--text-muted)" }}>
          SIMULATION BAR · {assetName}
        </span>
        {activeRules.length > 0 && (
          <select
            className="select"
            aria-label="Select rule to breach"
            style={{ minWidth: 220, height: 30, fontSize: "var(--text-xs)" }}
            value={chosenRule ? String(chosenRule.id) : ""}
            onChange={(e) => setSelectedRuleId(e.target.value)}
          >
            {activeRules.map((r) => (
              <option key={r.id} value={r.id}>
                [{r.response.toUpperCase()}] {r.name}
              </option>
            ))}
          </select>
        )}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: "var(--s-2)", flexWrap: "wrap" }}>
        <button
          type="button"
          className="btn btn--secondary"
          style={{ height: 30, fontSize: "var(--text-xs)" }}
          disabled={stepMut.isPending}
          onClick={() => stepMut.mutate()}
        >
          <Play size={13} />
          Step Telemetry
        </button>
        <button
          type="button"
          className="btn btn--danger"
          style={{ height: 30, fontSize: "var(--text-xs)" }}
          disabled={injectMut.isPending}
          onClick={() => injectMut.mutate()}
        >
          <Zap size={13} />
          Inject Fault
        </button>
        <button
          type="button"
          className="btn btn--secondary"
          style={{ height: 30, fontSize: "var(--text-xs)" }}
          disabled={ffMut.isPending}
          onClick={() => ffMut.mutate(4)}
        >
          <FastForward size={13} />
          +4h
        </button>
        <button
          type="button"
          className="btn btn--secondary"
          style={{ height: 30, fontSize: "var(--text-xs)" }}
          disabled={ffMut.isPending}
          onClick={() => ffMut.mutate(24)}
        >
          <FastForward size={13} />
          +24h (Auto-approve)
        </button>
      </div>
    </div>
  );
};
