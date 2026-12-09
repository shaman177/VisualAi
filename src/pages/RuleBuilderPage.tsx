import React, { useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import * as Switch from "@radix-ui/react-switch";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { api } from "../api/endpoints";
import { ApiError } from "../api/client";
import type {
  ConditionOperator,
  RuleMatch,
  RuleResponse,
  TypeMetric,
  UserRole,
} from "../api/types";
import { ErrorState, PageHeader, TableSkeleton } from "../components/ui";

interface ConditionDraft {
  metric_key: string;
  operator: ConditionOperator;
  value: string;
  value_to: string;
  duration_amount: string;
  duration_unit: "seconds" | "minutes";
}

const OPERATOR_LABELS: Record<ConditionOperator, string> = {
  gt: "is above",
  gte: "is at least",
  lt: "is below",
  lte: "is at most",
  eq: "equals",
  between: "is between",
};

function formatDurationPhrase(amountStr: string, unit: "seconds" | "minutes"): string {
  const n = Number(amountStr);
  if (!Number.isFinite(n) || n <= 0) return "";
  const label = unit === "minutes" ? (n === 1 ? "minute" : "minutes") : n === 1 ? "second" : "seconds";
  return ` for at least ${n} ${label}`;
}

const rulePayloadSchema = z
  .object({
    asset_id: z.number().int().positive("Select an asset."),
    type_part_id: z.number().int().positive().nullable(),
    name: z.string().trim().min(2, "Rule name must be at least 2 characters.").max(200),
    response: z.enum(["emergency", "workorder", "inspection"]),
    match: z.enum(["all", "any"]),
    sla_hours: z.number().int().min(1).max(4).nullable(),
    auto_approve_hours: z.number().int().min(1).max(72).nullable(),
    notify_roles: z.array(z.enum(["admin", "approver", "technician"])),
    is_enabled: z.boolean(),
    conditions: z
      .array(
        z.object({
          metric_key: z.string().min(1),
          operator: z.enum(["gt", "gte", "lt", "lte", "eq", "between"]),
          value: z.number().finite(),
          value_to: z.number().finite().nullable(),
          duration_seconds: z.number().int().min(0),
        })
      )
      .min(1, "Add at least one condition."),
  })
  .superRefine((val, ctx) => {
    if (val.response === "inspection" && val.notify_roles.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Select at least one role to notify for an inspection alert.",
      });
    }
  });

export const RuleBuilderPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const isEditing = !!id;
  const ruleId = id ? Number(id) : null;
  const [searchParams] = useSearchParams();
  const preselectedAssetId = searchParams.get("assetId")
    ? Number(searchParams.get("assetId"))
    : null;
  const preselectedPartId = searchParams.get("partId")
    ? Number(searchParams.get("partId"))
    : null;

  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const assetsQuery = useQuery({
    queryKey: ["assets", "rule-builder"],
    queryFn: () => api.listAssets({ page_size: 100 }),
  });

  const existingRuleQuery = useQuery({
    queryKey: ["rule", ruleId],
    queryFn: () => api.getRule(ruleId!),
    enabled: isEditing && ruleId !== null && Number.isFinite(ruleId),
  });

  const existingRule = existingRuleQuery.data;

  const [initializedRuleId, setInitializedRuleId] = useState<number | null>(null);
  const [assetId, setAssetId] = useState<number | null>(preselectedAssetId);
  const [typePartId, setTypePartId] = useState<number | null>(preselectedPartId);
  const [match, setMatch] = useState<RuleMatch>("all");
  const [response, setResponse] = useState<RuleResponse>("emergency");
  const [slaHours, setSlaHours] = useState("4");
  const [autoApproveHours, setAutoApproveHours] = useState("24");
  const [notifyRoles, setNotifyRoles] = useState<UserRole[]>(["approver", "technician"]);
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [isEnabled, setIsEnabled] = useState(true);
  const [conditions, setConditions] = useState<ConditionDraft[]>([
    {
      metric_key: "",
      operator: "gt",
      value: "",
      value_to: "",
      duration_amount: "2",
      duration_unit: "minutes",
    },
  ]);
  const [formError, setFormError] = useState<string | null>(null);
  const [condErrors, setCondErrors] = useState<Record<number, string>>({});

  // Sync existing rule into state once loaded
  if (isEditing && existingRule && initializedRuleId !== existingRule.id) {
    setInitializedRuleId(existingRule.id);
    setAssetId(existingRule.asset_id);
    setTypePartId(existingRule.type_part_id);
    setMatch(existingRule.match as RuleMatch);
    setResponse(existingRule.response as RuleResponse);
    setSlaHours(String(existingRule.sla_hours ?? 4));
    setAutoApproveHours(String(existingRule.auto_approve_hours ?? 24));
    setNotifyRoles(
      existingRule.notify_roles.length
        ? (existingRule.notify_roles as UserRole[])
        : ["approver"]
    );
    setName(existingRule.name);
    setNameTouched(true);
    setIsEnabled(existingRule.is_enabled);
    setConditions(
      existingRule.conditions.map((c) => {
        const useMinutes = c.duration_seconds >= 60 && c.duration_seconds % 60 === 0;
        return {
          metric_key: c.metric_key,
          operator: c.operator as ConditionOperator,
          value: String(c.value),
          value_to: c.value_to != null ? String(c.value_to) : "",
          duration_amount: String(
            useMinutes ? c.duration_seconds / 60 : c.duration_seconds
          ),
          duration_unit: useMinutes ? "minutes" : "seconds",
        };
      })
    );
  }

  const availableAssets = assetsQuery.data?.items ?? [];
  const effectiveAssetId = assetId ?? availableAssets[0]?.id ?? null;

  const assetDetailQuery = useQuery({
    queryKey: ["asset", effectiveAssetId],
    queryFn: () => api.getAsset(effectiveAssetId!),
    enabled: effectiveAssetId !== null,
  });

  const existingRulesForAssetQuery = useQuery({
    queryKey: ["rules", "dup-check", effectiveAssetId],
    queryFn: () => api.listRules({ asset_id: effectiveAssetId!, page_size: 100 }),
    enabled: effectiveAssetId !== null,
  });

  const assetDetail = assetDetailQuery.data;
  const metrics: TypeMetric[] = useMemo(() => assetDetail?.metrics ?? [], [assetDetail]);
  const parts = useMemo(() => assetDetail?.parts ?? [], [assetDetail]);

  const metricsByKey = useMemo(() => {
    const map: Record<string, TypeMetric> = {};
    metrics.forEach((m) => {
      map[m.key] = m;
    });
    return map;
  }, [metrics]);

  // Resolve metric keys cleanly when asset type metrics load
  const resolvedConditions = useMemo(
    () =>
      conditions.map((c) => ({
        ...c,
        metric_key: c.metric_key && metricsByKey[c.metric_key] ? c.metric_key : metrics[0]?.key ?? "",
      })),
    [conditions, metrics, metricsByKey]
  );

  const selectedPart = parts.find((p) => p.id === typePartId) ?? null;

  const suggestedName = useMemo(() => {
    const first = resolvedConditions[0];
    const m = first ? metricsByKey[first.metric_key] : undefined;
    if (!m) return "New monitoring rule";
    const respLabel =
      response === "emergency"
        ? "emergency"
        : response === "workorder"
        ? "work order"
        : "inspection";
    return `${m.label} ${respLabel}`;
  }, [resolvedConditions, metricsByKey, response]);

  const displayName = nameTouched ? name : suggestedName;

  const nearDuplicate = useMemo(() => {
    const list = existingRulesForAssetQuery.data?.items ?? [];
    const draftKeys = new Set(resolvedConditions.map((c) => c.metric_key).filter(Boolean));
    return list.find((r) => {
      if (isEditing && r.id === ruleId) return false;
      if (r.type_part_id !== (typePartId ?? null)) return false;
      if (r.response !== response) return false;
      return r.conditions.some((c) => draftKeys.has(c.metric_key));
    });
  }, [existingRulesForAssetQuery.data, resolvedConditions, typePartId, response, isEditing, ruleId]);

  const liveSentence = useMemo(() => {
    const partsText = resolvedConditions.map((c) => {
      const m = metricsByKey[c.metric_key];
      const mLabel = m?.label ?? "Metric";
      const unit = m?.unit ? ` ${m.unit}` : "";
      const valText = c.value.trim() || "?";
      const condCore =
        c.operator === "between"
          ? `${mLabel} is between ${valText} and ${c.value_to.trim() || "?"}${unit}`
          : `${mLabel} ${OPERATOR_LABELS[c.operator]} ${valText}${unit}`;
      return condCore + formatDurationPhrase(c.duration_amount, c.duration_unit);
    });
    const joiner = match === "all" ? " and " : " or ";
    const targetText = selectedPart
      ? `on ${selectedPart.label} of ${assetDetail?.name ?? "this machine"}`
      : `on ${assetDetail?.name ?? "this machine"} (whole machine)`;

    let thenText: string;
    if (response === "emergency") {
      const hrs = Number(slaHours) || 4;
      thenText = `raise an Emergency work order. The technician must respond within ${hrs} hour${hrs === 1 ? "" : "s"}.`;
    } else if (response === "workorder") {
      const hrs = Number(autoApproveHours) || 24;
      thenText = `send a Work order request to the approver. If nobody responds, it is approved automatically after ${hrs} hour${hrs === 1 ? "" : "s"}.`;
    } else {
      const rolesText = notifyRoles.map((r) => r.charAt(0).toUpperCase() + r.slice(1)).join(" and ") || "the team";
      thenText = `send an Inspection alert to ${rolesText}. No work order is created automatically.`;
    }

    return {
      when: partsText.join(joiner),
      target: targetText,
      then: thenText,
    };
  }, [
    resolvedConditions,
    metricsByKey,
    match,
    selectedPart,
    assetDetail?.name,
    response,
    slaHours,
    autoApproveHours,
    notifyRoles,
  ]);

  const validateCondition = (c: ConditionDraft): string | null => {
    const m = metricsByKey[c.metric_key];
    if (!m) return "Choose a metric.";
    const v = Number(c.value);
    if (!c.value.trim() || !Number.isFinite(v)) {
      return `Enter a numeric threshold for ${m.label}.`;
    }
    if (v < m.min_value || v > m.max_value) {
      return `${m.label} must be between ${m.min_value} and ${m.max_value} ${m.unit}.`;
    }
    if (c.operator === "between") {
      const v2 = Number(c.value_to);
      if (!c.value_to.trim() || !Number.isFinite(v2)) {
        return "Enter the upper bound value.";
      }
      if (v2 < m.min_value || v2 > m.max_value) {
        return `${m.label} must be between ${m.min_value} and ${m.max_value} ${m.unit}.`;
      }
      if (v >= v2) {
        return "Start value must be less than end value.";
      }
    }
    return null;
  };

  const saveMut = useMutation({
    mutationFn: async () => {
      const payload = {
        asset_id: effectiveAssetId!,
        type_part_id: typePartId ?? null,
        name: displayName.trim(),
        response,
        match,
        sla_hours: response === "emergency" ? Number(slaHours) : null,
        auto_approve_hours: response === "workorder" ? Number(autoApproveHours) : null,
        notify_roles: response === "inspection" ? notifyRoles : [],
        is_enabled: isEnabled,
        conditions: resolvedConditions.map((c) => {
          const amt = Math.max(0, Math.round(Number(c.duration_amount) || 0));
          const duration_seconds = c.duration_unit === "minutes" ? amt * 60 : amt;
          return {
            metric_key: c.metric_key,
            operator: c.operator,
            value: Number(c.value),
            value_to: c.operator === "between" ? Number(c.value_to) : null,
            duration_seconds,
          };
        }),
      };
      if (isEditing && ruleId) {
        return api.updateRule(ruleId, payload);
      }
      return api.createRule(payload);
    },
    onSuccess: async (saved) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["rules"] }),
        queryClient.invalidateQueries({ queryKey: ["asset", saved.asset_id] }),
        queryClient.invalidateQueries({ queryKey: ["assets"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
      toast.success("Rule saved");
      navigate(preselectedAssetId ? `/assets/${saved.asset_id}` : "/rules");
    },
    onError: (err) => {
      setFormError(err instanceof ApiError ? err.message : "We couldn't save this rule.");
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const nextCondErrors: Record<number, string> = {};
    resolvedConditions.forEach((c, idx) => {
      const err = validateCondition(c);
      if (err) nextCondErrors[idx] = err;
    });
    setCondErrors(nextCondErrors);
    if (Object.keys(nextCondErrors).length > 0) {
      setFormError(Object.values(nextCondErrors)[0]);
      return;
    }
    if (response === "emergency") {
      const h = Number(slaHours);
      if (!Number.isFinite(h) || h < 1 || h > 4) {
        setFormError("Emergency response time must be between 1 and 4 hours.");
        return;
      }
    }
    if (response === "workorder") {
      const h = Number(autoApproveHours);
      if (!Number.isFinite(h) || h < 1 || h > 72) {
        setFormError("Auto-approve time must be between 1 and 72 hours.");
        return;
      }
    }
    if (response === "inspection" && notifyRoles.length === 0) {
      setFormError("Select at least one role to notify for an inspection alert.");
      return;
    }
    const parsed = rulePayloadSchema.safeParse({
      asset_id: effectiveAssetId,
      type_part_id: typePartId ?? null,
      name: displayName.trim(),
      response,
      match,
      sla_hours: response === "emergency" ? Number(slaHours) : null,
      auto_approve_hours: response === "workorder" ? Number(autoApproveHours) : null,
      notify_roles: response === "inspection" ? notifyRoles : [],
      is_enabled: isEnabled,
      conditions: resolvedConditions.map((c) => {
        const amt = Math.max(0, Math.round(Number(c.duration_amount) || 0));
        return {
          metric_key: c.metric_key,
          operator: c.operator,
          value: Number(c.value),
          value_to: c.operator === "between" ? Number(c.value_to) : null,
          duration_seconds: c.duration_unit === "minutes" ? amt * 60 : amt,
        };
      }),
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? "Check rule fields.");
      return;
    }
    saveMut.mutate();
  };

  if (assetsQuery.isLoading || (isEditing && existingRuleQuery.isLoading)) {
    return (
      <div className="section-stack">
        <TableSkeleton rows={5} cols={2} />
      </div>
    );
  }

  if (assetsQuery.isError || (isEditing && existingRuleQuery.isError)) {
    return (
      <ErrorState
        message="We couldn't load data for the rule builder."
        onRetry={() => {
          assetsQuery.refetch();
          if (isEditing) existingRuleQuery.refetch();
        }}
      />
    );
  }

  if (availableAssets.length === 0) {
    return (
      <div className="section-stack">
        <PageHeader
          title="Add rule"
          subtitle="Create an asset first so you have a machine to monitor."
          breadcrumbs={[{ label: "Rules", to: "/rules" }, { label: "Add rule" }]}
        />
        <div className="callout callout--warning">
          No assets exist yet. Create an asset before adding rules.
        </div>
      </div>
    );
  }

  return (
    <div className="section-stack">
      <PageHeader
        title={isEditing ? "Edit rule" : "Add rule"}
        subtitle="Build a plain-English rule for when a machine or part needs attention."
        breadcrumbs={[
          { label: "Rules", to: "/rules" },
          { label: isEditing ? existingRule?.name ?? "Edit rule" : "Add rule" },
        ]}
      />

      <form className="rule-builder" onSubmit={handleSubmit} noValidate>
        {formError && (
          <div className="callout callout--danger" role="alert">
            {formError}
          </div>
        )}

        {nearDuplicate && (
          <div className="callout callout--warning" role="status">
            <AlertTriangle size={18} style={{ flex: "none", marginTop: 2 }} />
            <div>
              A similar rule (<strong>{nearDuplicate.name}</strong>) already exists for this
              machine, part, metric, and response. You can still save this rule if needed.
            </div>
          </div>
        )}

        {/* Section 1 */}
        <section className="rule-section">
          <div className="rule-section__head">
            <span className="rule-section__num">1</span>
            <h2>Machine and part</h2>
          </div>
          <div className="form form--two">
            <div className="field">
              <label className="field__label" htmlFor="rb-asset">
                Asset
              </label>
              <select
                id="rb-asset"
                className="select"
                value={effectiveAssetId ?? ""}
                onChange={(e) => {
                  setAssetId(Number(e.target.value));
                  setTypePartId(null);
                  setCondErrors({});
                }}
              >
                {availableAssets.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.tag})
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field__label" htmlFor="rb-part">
                Part
              </label>
              <select
                id="rb-part"
                className="select"
                value={typePartId ?? ""}
                onChange={(e) =>
                  setTypePartId(e.target.value ? Number(e.target.value) : null)
                }
              >
                <option value="">Whole machine</option>
                {parts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </section>

        {/* Section 2 */}
        <section className="rule-section">
          <div className="rule-section__head">
            <span className="rule-section__num">2</span>
            <h2>When</h2>
          </div>

          {resolvedConditions.length >= 2 && (
            <div style={{ display: "flex", alignItems: "center", gap: "var(--s-3)" }}>
              <span style={{ fontWeight: 500 }}>Trigger when</span>
              <select
                className="select"
                style={{ width: 110 }}
                aria-label="Condition match logic"
                value={match}
                onChange={(e) => setMatch(e.target.value as RuleMatch)}
              >
                <option value="all">all</option>
                <option value="any">any</option>
              </select>
              <span>conditions are true</span>
            </div>
          )}

          <div style={{ display: "grid", gap: "var(--s-3)" }}>
            {resolvedConditions.map((cond, idx) => {
              const metric = metricsByKey[cond.metric_key];
              const rowErr = condErrors[idx];
              return (
                <div key={idx} style={{ display: "grid", gap: "var(--s-1)" }}>
                  <div className="condition-row">
                    <div className="field">
                      <label className="field__label" htmlFor={`cond-metric-${idx}`}>
                        Metric
                      </label>
                      <select
                        id={`cond-metric-${idx}`}
                        className="select"
                        value={cond.metric_key}
                        onChange={(e) => {
                          const val = e.target.value;
                          setConditions((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, metric_key: val } : row
                            )
                          );
                        }}
                      >
                        {metrics.map((m) => (
                          <option key={m.key} value={m.key}>
                            {m.label} ({m.unit})
                          </option>
                        ))}
                      </select>
                      {metric && (
                        <span className="field__hint">
                          Range: {metric.min_value} to {metric.max_value} {metric.unit}
                        </span>
                      )}
                    </div>

                    <div className="field">
                      <label className="field__label" htmlFor={`cond-op-${idx}`}>
                        Operator
                      </label>
                      <select
                        id={`cond-op-${idx}`}
                        className="select"
                        value={cond.operator}
                        onChange={(e) => {
                          const op = e.target.value as ConditionOperator;
                          setConditions((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, operator: op } : row
                            )
                          );
                        }}
                      >
                        {Object.entries(OPERATOR_LABELS).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="field">
                      <label className="field__label" htmlFor={`cond-val-${idx}`}>
                        Value {metric ? `(${metric.unit})` : ""}
                      </label>
                      <div style={{ display: "flex", gap: "var(--s-2)", alignItems: "center" }}>
                        <input
                          id={`cond-val-${idx}`}
                          type="number"
                          step="any"
                          className="input"
                          aria-invalid={!!rowErr}
                          value={cond.value}
                          onBlur={() => {
                            const err = validateCondition(cond);
                            setCondErrors((prev) => {
                              const next = { ...prev };
                              if (err) next[idx] = err;
                              else delete next[idx];
                              return next;
                            });
                          }}
                          onChange={(e) => {
                            const val = e.target.value;
                            setConditions((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, value: val } : row
                              )
                            );
                          }}
                        />
                        {cond.operator === "between" && (
                          <>
                            <span>to</span>
                            <input
                              type="number"
                              step="any"
                              className="input"
                              aria-label="Upper value"
                              value={cond.value_to}
                              onChange={(e) => {
                                const val = e.target.value;
                                setConditions((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, value_to: val } : row
                                  )
                                );
                              }}
                            />
                          </>
                        )}
                      </div>
                    </div>

                    <div className="field">
                      <label className="field__label" htmlFor={`cond-dur-${idx}`}>
                        For at least
                      </label>
                      <div style={{ display: "flex", gap: "var(--s-1)" }}>
                        <input
                          id={`cond-dur-${idx}`}
                          type="number"
                          min={0}
                          className="input"
                          style={{ width: 76 }}
                          value={cond.duration_amount}
                          onChange={(e) => {
                            const val = e.target.value;
                            setConditions((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, duration_amount: val } : row
                              )
                            );
                          }}
                        />
                        <select
                          className="select"
                          style={{ width: 105 }}
                          aria-label="Duration unit"
                          value={cond.duration_unit}
                          onChange={(e) => {
                            const u = e.target.value as "seconds" | "minutes";
                            setConditions((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, duration_unit: u } : row
                              )
                            );
                          }}
                        >
                          <option value="seconds">seconds</option>
                          <option value="minutes">minutes</option>
                        </select>
                        <button
                          type="button"
                          className="btn btn--ghost btn--icon"
                          disabled={resolvedConditions.length <= 1}
                          aria-label={`Remove condition ${idx + 1}`}
                          onClick={() =>
                            setConditions((prev) => prev.filter((_, i) => i !== idx))
                          }
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>
                  </div>
                  {rowErr && <span className="field__error">{rowErr}</span>}
                </div>
              );
            })}
          </div>

          <div>
            <button
              type="button"
              className="btn btn--secondary"
              onClick={() =>
                setConditions((prev) => [
                  ...prev,
                  {
                    metric_key: metrics[1]?.key ?? metrics[0]?.key ?? "",
                    operator: "gt",
                    value: "",
                    value_to: "",
                    duration_amount: "2",
                    duration_unit: "minutes",
                  },
                ])
              }
            >
              <Plus />
              Add condition
            </button>
          </div>
        </section>

        {/* Section 3 */}
        <section className="rule-section">
          <div className="rule-section__head">
            <span className="rule-section__num">3</span>
            <h2>Then</h2>
          </div>

          <div className="choice" role="radiogroup" aria-label="Rule response">
            <label className="choice__item">
              <input
                type="radio"
                name="response"
                value="emergency"
                checked={response === "emergency"}
                onChange={() => setResponse("emergency")}
              />
              <div style={{ display: "grid", gap: "var(--s-2)" }}>
                <div className="choice__title">Emergency</div>
                <div className="choice__desc">
                  Creates a work order immediately and alerts the technician. The technician must
                  respond within the time you set.
                </div>
                {response === "emergency" && (
                  <div className="field" style={{ maxWidth: 220 }}>
                    <label className="field__label" htmlFor="rb-sla">
                      Response time (hours, 1 to 4)
                    </label>
                    <input
                      id="rb-sla"
                      type="number"
                      min={1}
                      max={4}
                      className="input"
                      value={slaHours}
                      onChange={(e) => setSlaHours(e.target.value)}
                    />
                  </div>
                )}
              </div>
            </label>

            <label className="choice__item">
              <input
                type="radio"
                name="response"
                value="workorder"
                checked={response === "workorder"}
                onChange={() => setResponse("workorder")}
              />
              <div style={{ display: "grid", gap: "var(--s-2)" }}>
                <div className="choice__title">Work order request</div>
                <div className="choice__desc">
                  Sends a request to the approver. If nobody responds, it is approved
                  automatically.
                </div>
                {response === "workorder" && (
                  <div className="field" style={{ maxWidth: 220 }}>
                    <label className="field__label" htmlFor="rb-auto-approve">
                      Auto-approve after (hours, 1 to 72)
                    </label>
                    <input
                      id="rb-auto-approve"
                      type="number"
                      min={1}
                      max={72}
                      className="input"
                      value={autoApproveHours}
                      onChange={(e) => setAutoApproveHours(e.target.value)}
                    />
                  </div>
                )}
              </div>
            </label>

            <label className="choice__item">
              <input
                type="radio"
                name="response"
                value="inspection"
                checked={response === "inspection"}
                onChange={() => setResponse("inspection")}
              />
              <div style={{ display: "grid", gap: "var(--s-2)" }}>
                <div className="choice__title">Inspection alert</div>
                <div className="choice__desc">
                  Tells the team the machine needs a look. No work order is created unless someone
                  raises one.
                </div>
                {response === "inspection" && (
                  <div style={{ display: "flex", gap: "var(--s-4)" }}>
                    <label className="checkbox-row">
                      <input
                        type="checkbox"
                        checked={notifyRoles.includes("approver")}
                        onChange={(e) =>
                          setNotifyRoles((prev) =>
                            e.target.checked
                              ? Array.from(new Set([...prev, "approver"]))
                              : prev.filter((r) => r !== "approver")
                          )
                        }
                      />
                      Approver
                    </label>
                    <label className="checkbox-row">
                      <input
                        type="checkbox"
                        checked={notifyRoles.includes("technician")}
                        onChange={(e) =>
                          setNotifyRoles((prev) =>
                            e.target.checked
                              ? Array.from(new Set([...prev, "technician"]))
                              : prev.filter((r) => r !== "technician")
                          )
                        }
                      />
                      Technician
                    </label>
                  </div>
                )}
              </div>
            </label>
          </div>
        </section>

        {/* Section 4 */}
        <section className="rule-section">
          <div className="rule-section__head">
            <span className="rule-section__num">4</span>
            <h2>Name and save</h2>
          </div>

          <div className="field">
            <label className="field__label" htmlFor="rb-name">
              Rule name
            </label>
            <input
              id="rb-name"
              className="input"
              value={displayName}
              onChange={(e) => {
                setNameTouched(true);
                setName(e.target.value);
              }}
              required
            />
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "var(--s-3)" }}>
            <Switch.Root
              id="rb-enabled"
              className="switch"
              checked={isEnabled}
              onCheckedChange={setIsEnabled}
            >
              <Switch.Thumb className="switch__thumb" />
            </Switch.Root>
            <label htmlFor="rb-enabled" style={{ fontWeight: 500, cursor: "pointer" }}>
              Rule enabled
            </label>
          </div>

          <div className="form__actions">
            <button
              type="button"
              className="btn btn--secondary"
              onClick={() => navigate(-1)}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn--primary btn--lg"
              disabled={saveMut.isPending}
              aria-busy={saveMut.isPending}
            >
              <Check />
              Save rule
            </button>
          </div>
        </section>

        <div className="sentence sticky-sentence" role="status" aria-live="polite">
          When <strong>{liveSentence.when}</strong> {liveSentence.target},{" "}
          {liveSentence.then}
        </div>
      </form>
    </div>
  );
};
