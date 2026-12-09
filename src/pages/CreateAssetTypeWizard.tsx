import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Check, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api } from "../api/endpoints";
import { ApiError } from "../api/client";
import type { AssetModelManifest, ManifestMetric, ManifestPart } from "../api/types";
import { MachineViewer } from "../components/MachineViewer";
import { ErrorState, IdChip, PageHeader, TableSkeleton } from "../components/ui";
import { suggestCodeFromName } from "../utils/format";

export const CreateAssetTypeWizard: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [selectedModelKey, setSelectedModelKey] = useState<string>("fanel_mikser");

  // Step 2
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [detailsError, setDetailsError] = useState<string | null>(null);

  // Step 3
  const [parts, setParts] = useState<ManifestPart[]>([]);
  const [metrics, setMetrics] = useState<ManifestMetric[]>([]);
  const [saveError, setSaveError] = useState<string | null>(null);

  const modelsQuery = useQuery({
    queryKey: ["asset-models"],
    queryFn: api.listAssetModels,
  });

  const models: AssetModelManifest[] = modelsQuery.data ?? [];
  const chosenModel = models.find((m) => m.model_key === selectedModelKey) ?? models[0];

  const applyModelDefaults = (model: AssetModelManifest) => {
    setSelectedModelKey(model.model_key);
    setName(model.name);
    setCode(model.code);
    setCategory(model.category);
    setDescription(model.description);
    setParts(model.parts.map((p) => ({ ...p })));
    setMetrics(model.default_metrics.map((m) => ({ ...m })));
  };

  const goStep2 = () => {
    if (!chosenModel) return;
    if (!name.trim()) {
      applyModelDefaults(chosenModel);
    } else if (parts.length === 0) {
      setParts(chosenModel.parts.map((p) => ({ ...p })));
      setMetrics(chosenModel.default_metrics.map((m) => ({ ...m })));
    }
    setStep(2);
  };

  const goStep3 = () => {
    setDetailsError(null);
    if (!name.trim() || !code.trim() || !category.trim()) {
      setDetailsError("Name, code, and category are required.");
      return;
    }
    if (parts.length === 0 && chosenModel) {
      setParts(chosenModel.parts.map((p) => ({ ...p })));
      setMetrics(chosenModel.default_metrics.map((m) => ({ ...m })));
    }
    setStep(3);
  };

  const createMutation = useMutation({
    mutationFn: api.createAssetType,
    onSuccess: async (created) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["asset-types"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
      toast.success("Asset type created");
      navigate(`/asset-types/${created.id}`);
    },
    onError: (err) => {
      setSaveError(err instanceof ApiError ? err.message : "Could not create asset type.");
    },
  });

  const handleCreate = () => {
    setSaveError(null);
    if (parts.some((p) => !p.label.trim())) {
      setSaveError("Every part must have a label.");
      return;
    }
    for (const m of metrics) {
      if (!m.label.trim() || !m.key.trim() || !m.unit.trim()) {
        setSaveError("Every metric needs a label, key, and unit.");
        return;
      }
      if (m.min_value >= m.max_value) {
        setSaveError(`Metric "${m.label}" minimum must be less than its maximum.`);
        return;
      }
    }
    createMutation.mutate({
      name: name.trim(),
      code: code.trim().toUpperCase(),
      category: category.trim(),
      description: description.trim() || null,
      model_key: chosenModel?.model_key ?? selectedModelKey,
      parts,
      metrics,
    });
  };

  return (
    <div className="section-stack">
      <PageHeader
        title="Create asset type"
        subtitle="Pick a 3D machine model, set its details, and review parts and metrics."
        breadcrumbs={[
          { label: "Asset types", to: "/asset-types" },
          { label: "Create asset type" },
        ]}
      />

      <div className="stepper" role="list" aria-label="Wizard steps">
        <div className="stepper__step" data-state={step === 1 ? "current" : "done"} role="listitem">
          1. Choose a 3D model
        </div>
        <div
          className="stepper__step"
          data-state={step === 2 ? "current" : step > 2 ? "done" : "pending"}
          role="listitem"
        >
          2. Details
        </div>
        <div
          className="stepper__step"
          data-state={step === 3 ? "current" : "pending"}
          role="listitem"
        >
          3. Review parts and metrics
        </div>
      </div>

      {modelsQuery.isLoading ? (
        <TableSkeleton rows={4} cols={2} />
      ) : modelsQuery.isError ? (
        <ErrorState
          message="We couldn't load the 3D model catalog."
          onRetry={() => modelsQuery.refetch()}
        />
      ) : (
        <>
          {step === 1 && chosenModel && (
            <div className="split" style={{ gridTemplateColumns: "360px minmax(0, 1fr)" }}>
              <div className="panel panel__body" style={{ display: "grid", gap: "var(--s-4)", alignContent: "start" }}>
                <h3>Available 3D models</h3>
                <div className="choice" role="radiogroup" aria-label="Choose a 3D model">
                  {models.map((m) => (
                    <label key={m.model_key} className="choice__item">
                      <input
                        type="radio"
                        name="model_key"
                        value={m.model_key}
                        checked={chosenModel.model_key === m.model_key}
                        onChange={() => applyModelDefaults(m)}
                      />
                      <div>
                        <div className="choice__title">{m.name}</div>
                        <div className="choice__desc">
                          {m.parts.length} parts · {m.category}
                        </div>
                      </div>
                    </label>
                  ))}

                  <div className="choice__item" data-disabled="true" aria-disabled="true">
                    <input type="radio" disabled aria-label="Build from photos: coming soon" />
                    <div>
                      <div className="choice__title">Build from photos: coming soon</div>
                      <div className="choice__desc">
                        Photo reconstruction is planned for a future release.
                      </div>
                    </div>
                  </div>
                </div>

                <div style={{ display: "flex", justifyContent: "space-between", paddingTop: "var(--s-2)" }}>
                  <button
                    type="button"
                    className="btn btn--secondary"
                    onClick={() => navigate("/asset-types")}
                  >
                    Cancel
                  </button>
                  <button type="button" className="btn btn--primary" onClick={goStep2}>
                    Next: Details
                    <ArrowRight />
                  </button>
                </div>
              </div>

              <MachineViewer
                modelKey={chosenModel.model_key}
                parts={chosenModel.parts.map((p) => ({
                  component_id: p.component_id,
                  label: p.label,
                  explode_vector: p.explode_vector ?? [0, 0, 0],
                }))}
                height={460}
              />
            </div>
          )}

          {step === 2 && (
            <div className="panel panel__body" style={{ maxWidth: 680 }}>
              <div className="form">
                {detailsError && (
                  <div className="callout callout--danger" role="alert">
                    {detailsError}
                  </div>
                )}

                <div className="field">
                  <label className="field__label" htmlFor="at-name">
                    Name
                  </label>
                  <input
                    id="at-name"
                    className="input"
                    value={name}
                    onChange={(e) => {
                      const val = e.target.value;
                      setName(val);
                      if (!code.trim()) setCode(suggestCodeFromName(val));
                    }}
                  />
                </div>

                <div className="form form--two">
                  <div className="field">
                    <label className="field__label" htmlFor="at-code">
                      Code
                    </label>
                    <input
                      id="at-code"
                      className="input mono"
                      value={code}
                      onChange={(e) => setCode(e.target.value.toUpperCase())}
                    />
                  </div>
                  <div className="field">
                    <label className="field__label" htmlFor="at-category">
                      Category
                    </label>
                    <input
                      id="at-category"
                      className="input"
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                    />
                  </div>
                </div>

                <div className="field">
                  <label className="field__label" htmlFor="at-desc">
                    Description <span className="field__optional">optional</span>
                  </label>
                  <textarea
                    id="at-desc"
                    className="textarea"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                  />
                </div>

                <div className="form__actions">
                  <button type="button" className="btn btn--secondary" onClick={() => setStep(1)}>
                    <ArrowLeft />
                    Back
                  </button>
                  <button type="button" className="btn btn--primary" onClick={goStep3}>
                    Next: Review parts
                    <ArrowRight />
                  </button>
                </div>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="section-stack">
              {saveError && (
                <div className="callout callout--danger" role="alert">
                  {saveError}
                </div>
              )}

              <div className="panel">
                <div className="panel__head">
                  <div>
                    <h3>Parts from 3D model</h3>
                    <p className="muted" style={{ fontSize: "var(--text-sm)" }}>
                      Rename labels if needed. Component IDs stay fixed so manuals and rules stay
                      linked.
                    </p>
                  </div>
                </div>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Label</th>
                        <th>Component ID</th>
                      </tr>
                    </thead>
                    <tbody>
                      {parts.map((part, idx) => (
                        <tr key={part.component_id}>
                          <td>
                            <input
                              className="input"
                              aria-label={`Label for ${part.component_id}`}
                              value={part.label}
                              onChange={(e) => {
                                const val = e.target.value;
                                setParts((prev) =>
                                  prev.map((p, i) => (i === idx ? { ...p, label: val } : p))
                                );
                              }}
                            />
                          </td>
                          <td>
                            <IdChip
                              value={part.component_id}
                              lockedTooltip="The ID is fixed so manuals and rules stay linked."
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="panel">
                <div className="panel__head">
                  <div>
                    <h3>Metric catalog</h3>
                    <p className="muted" style={{ fontSize: "var(--text-sm)" }}>
                      Metrics and normal ranges used when building rules for assets of this type.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn--secondary"
                    onClick={() =>
                      setMetrics((prev) => [
                        ...prev,
                        {
                          key: `metric_${prev.length + 1}`,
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
                </div>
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
                      {metrics.map((m, idx) => (
                        <tr key={idx}>
                          <td>
                            <input
                              className="input"
                              aria-label={`Metric ${idx + 1} label`}
                              value={m.label}
                              onChange={(e) =>
                                setMetrics((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, label: e.target.value } : row
                                  )
                                )
                              }
                            />
                          </td>
                          <td>
                            <input
                              className="input mono"
                              aria-label={`Metric ${idx + 1} key`}
                              value={m.key}
                              onChange={(e) =>
                                setMetrics((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, key: e.target.value } : row
                                  )
                                )
                              }
                            />
                          </td>
                          <td style={{ width: 96 }}>
                            <input
                              className="input"
                              aria-label={`Metric ${idx + 1} unit`}
                              value={m.unit}
                              onChange={(e) =>
                                setMetrics((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, unit: e.target.value } : row
                                  )
                                )
                              }
                            />
                          </td>
                          <td style={{ width: 100 }}>
                            <input
                              type="number"
                              step="any"
                              className="input"
                              aria-label={`Metric ${idx + 1} minimum`}
                              value={m.min_value}
                              onChange={(e) =>
                                setMetrics((prev) =>
                                  prev.map((row, i) =>
                                    i === idx
                                      ? { ...row, min_value: Number(e.target.value) }
                                      : row
                                  )
                                )
                              }
                            />
                          </td>
                          <td style={{ width: 100 }}>
                            <input
                              type="number"
                              step="any"
                              className="input"
                              aria-label={`Metric ${idx + 1} maximum`}
                              value={m.max_value}
                              onChange={(e) =>
                                setMetrics((prev) =>
                                  prev.map((row, i) =>
                                    i === idx
                                      ? { ...row, max_value: Number(e.target.value) }
                                      : row
                                  )
                                )
                              }
                            />
                          </td>
                          <td className="table__actions">
                            <button
                              type="button"
                              className="btn btn--ghost btn--icon"
                              aria-label={`Remove ${m.label}`}
                              onClick={() =>
                                setMetrics((prev) => prev.filter((_, i) => i !== idx))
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

              <div className="form__actions">
                <button type="button" className="btn btn--secondary" onClick={() => setStep(2)}>
                  <ArrowLeft />
                  Back
                </button>
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={createMutation.isPending}
                  aria-busy={createMutation.isPending}
                  onClick={handleCreate}
                >
                  <Check />
                  Create asset type
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
