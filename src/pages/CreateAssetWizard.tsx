import React, { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Check, Plus } from "lucide-react";
import { toast } from "sonner";
import { api } from "../api/endpoints";
import { ApiError } from "../api/client";
import { MachineViewer } from "../components/MachineViewer";
import { ErrorState, IdChip, PageHeader, TableSkeleton } from "../components/ui";
import { PlantFormDialog } from "./PlantsPage";
import { suggestCodeFromName } from "../utils/format";

export const CreateAssetWizard: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialPlantId = searchParams.get("plantId")
    ? Number(searchParams.get("plantId"))
    : null;
  const queryClient = useQueryClient();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [selectedTypeId, setSelectedTypeId] = useState<number | null>(null);
  const [selectedPlantId, setSelectedPlantId] = useState<number | null>(initialPlantId);
  const [addPlantOpen, setAddPlantOpen] = useState(false);

  const [name, setName] = useState("");
  const [tag, setTag] = useState("");
  const [tagTouched, setTagTouched] = useState(false);
  const [serialNo, setSerialNo] = useState("");
  const [installedOn, setInstalledOn] = useState("");
  const [notes, setNotes] = useState("");

  const [tagCheck, setTagCheck] = useState<{ tag: string; available: boolean } | null>(null);
  const [stepError, setStepError] = useState<string | null>(null);

  const typesQuery = useQuery({
    queryKey: ["asset-types", "active-wizard"],
    queryFn: () => api.listAssetTypes({ status: "active", page_size: 100 }),
  });

  const plantsQuery = useQuery({
    queryKey: ["plants", "active-wizard"],
    queryFn: () => api.listPlants({ status: "active", page_size: 100 }),
  });

  const activeTypes = typesQuery.data?.items ?? [];
  const activePlants = plantsQuery.data?.items ?? [];

  const effectiveTypeId = selectedTypeId ?? activeTypes[0]?.id ?? null;
  const chosenType = activeTypes.find((t) => t.id === effectiveTypeId) ?? null;

  const effectivePlantId =
    selectedPlantId ?? (activePlants.length === 1 ? activePlants[0].id : null);
  const chosenPlant = activePlants.find((p) => p.id === effectivePlantId) ?? null;

  const trimmedTag = tag.trim().toUpperCase();
  const tagAvailable =
    trimmedTag && tagCheck?.tag === trimmedTag ? tagCheck.available : null;

  useEffect(() => {
    if (!trimmedTag) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.checkAssetTag(trimmedTag);
        if (!cancelled) setTagCheck({ tag: trimmedTag, available: res.available });
      } catch {
        if (!cancelled) setTagCheck(null);
      }
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmedTag]);

  const createAssetMut = useMutation({
    mutationFn: api.createAsset,
    onSuccess: async (created) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["assets"] }),
        queryClient.invalidateQueries({ queryKey: ["organization"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
      toast.success("Asset created");
      navigate(`/assets/${created.id}`);
    },
    onError: (err) => {
      setStepError(err instanceof ApiError ? err.message : "Could not create asset.");
    },
  });

  const handleNext1 = () => {
    setStepError(null);
    if (!effectiveTypeId) {
      setStepError("Choose an asset type to continue.");
      return;
    }
    setSelectedTypeId(effectiveTypeId);
    setStep(2);
  };

  const handleNext2 = () => {
    setStepError(null);
    if (!effectivePlantId) {
      setStepError("Choose a plant for this asset.");
      return;
    }
    setSelectedPlantId(effectivePlantId);
    setStep(3);
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    setStepError(null);
    if (!name.trim()) {
      setStepError("Enter an asset name.");
      return;
    }
    if (!tag.trim()) {
      setStepError("Enter a unique asset tag.");
      return;
    }
    if (tagAvailable === false) {
      setStepError("This asset tag is already in use. Choose another tag.");
      return;
    }
    if (!effectiveTypeId || !effectivePlantId) return;

    createAssetMut.mutate({
      asset_type_id: effectiveTypeId,
      plant_id: effectivePlantId,
      name: name.trim(),
      tag: tag.trim().toUpperCase(),
      serial_no: serialNo.trim() || null,
      installed_on: installedOn || null,
      notes: notes.trim() || null,
    });
  };

  return (
    <div className="section-stack">
      <PageHeader
        title="Create asset"
        subtitle="Select the asset type, choose a plant, and enter machine details."
        breadcrumbs={[
          { label: "Assets", to: "/assets" },
          { label: "Create asset" },
        ]}
      />

      <div className="stepper" role="list" aria-label="Create asset steps">
        <div className="stepper__step" data-state={step === 1 ? "current" : "done"} role="listitem">
          1. Asset type
        </div>
        <div
          className="stepper__step"
          data-state={step === 2 ? "current" : step > 2 ? "done" : "pending"}
          role="listitem"
        >
          2. Plant
        </div>
        <div
          className="stepper__step"
          data-state={step === 3 ? "current" : "pending"}
          role="listitem"
        >
          3. Details and review
        </div>
      </div>

      {typesQuery.isLoading || plantsQuery.isLoading ? (
        <TableSkeleton rows={4} cols={2} />
      ) : typesQuery.isError || plantsQuery.isError ? (
        <ErrorState
          message="We couldn't load asset types or plants."
          onRetry={() => {
            typesQuery.refetch();
            plantsQuery.refetch();
          }}
        />
      ) : (
        <>
          {step === 1 && (
            <div className="panel panel__body" style={{ maxWidth: 680, display: "grid", gap: "var(--s-4)" }}>
              {stepError && (
                <div className="callout callout--danger" role="alert">
                  {stepError}
                </div>
              )}

              <div className="field">
                <label className="field__label">Choose an asset type</label>
                <div className="choice" role="radiogroup" aria-label="Asset type">
                  {activeTypes.map((t) => (
                    <label key={t.id} className="choice__item">
                      <input
                        type="radio"
                        name="asset_type_id"
                        value={t.id}
                        checked={effectiveTypeId === t.id}
                        onChange={() => setSelectedTypeId(t.id)}
                      />
                      <div>
                        <div className="choice__title">{t.name}</div>
                        <div className="choice__desc">
                          {t.parts_count} parts · {t.category}
                        </div>
                      </div>
                    </label>
                  ))}
                </div>
              </div>

              <div className="form__actions">
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={() => navigate("/assets")}
                >
                  Cancel
                </button>
                <button type="button" className="btn btn--primary" onClick={handleNext1}>
                  Next: Plant
                  <ArrowRight />
                </button>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="panel panel__body" style={{ maxWidth: 600, display: "grid", gap: "var(--s-4)" }}>
              {stepError && (
                <div className="callout callout--danger" role="alert">
                  {stepError}
                </div>
              )}

              <div className="field">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <label className="field__label" htmlFor="wizard-plant-select">
                    Plant
                  </label>
                  <button
                    type="button"
                    className="btn btn--ghost"
                    style={{ height: "auto", padding: "2px 6px" }}
                    onClick={() => setAddPlantOpen(true)}
                  >
                    <Plus size={14} />
                    Add a plant
                  </button>
                </div>
                <select
                  id="wizard-plant-select"
                  className="select"
                  value={effectivePlantId ?? ""}
                  onChange={(e) =>
                    setSelectedPlantId(e.target.value ? Number(e.target.value) : null)
                  }
                >
                  <option value="">Select a plant...</option>
                  {activePlants.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.code})
                    </option>
                  ))}
                </select>
              </div>

              <div className="form__actions">
                <button type="button" className="btn btn--secondary" onClick={() => setStep(1)}>
                  <ArrowLeft />
                  Back
                </button>
                <button type="button" className="btn btn--primary" onClick={handleNext2}>
                  Next: Details and review
                  <ArrowRight />
                </button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="split" style={{ gridTemplateColumns: "minmax(0, 1fr) 360px" }}>
              <form className="panel panel__body form" onSubmit={handleCreate}>
                {stepError && (
                  <div className="callout callout--danger" role="alert">
                    {stepError}
                  </div>
                )}

                <div className="field">
                  <label className="field__label" htmlFor="asset-name">
                    Asset name
                  </label>
                  <input
                    id="asset-name"
                    className="input"
                    placeholder="Hopper-pump line 04"
                    value={name}
                    onChange={(e) => {
                      const val = e.target.value;
                      setName(val);
                      if (!tagTouched) {
                        setTag(suggestCodeFromName(val));
                      }
                    }}
                    required
                  />
                </div>

                <div className="field">
                  <label className="field__label" htmlFor="asset-tag">
                    Asset tag
                  </label>
                  <span className="field__hint">
                    Unique identifier printed on the machine nameplate (e.g. HP-LINE-04).
                  </span>
                  <input
                    id="asset-tag"
                    className="input mono"
                    value={tag}
                    aria-invalid={tagAvailable === false}
                    onChange={(e) => {
                      setTagTouched(true);
                      setTag(e.target.value.toUpperCase());
                    }}
                    required
                  />
                  {tag.trim() && tagAvailable === true && (
                    <span className="field__hint" style={{ color: "var(--success)" }}>
                      Tag is available.
                    </span>
                  )}
                  {tag.trim() && tagAvailable === false && (
                    <span className="field__error">This tag is already in use.</span>
                  )}
                </div>

                <div className="form form--two">
                  <div className="field">
                    <label className="field__label" htmlFor="asset-serial">
                      Serial number <span className="field__optional">optional</span>
                    </label>
                    <input
                      id="asset-serial"
                      className="input mono"
                      value={serialNo}
                      onChange={(e) => setSerialNo(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label className="field__label" htmlFor="asset-installed">
                      Installed on <span className="field__optional">optional</span>
                    </label>
                    <input
                      id="asset-installed"
                      type="date"
                      className="input"
                      value={installedOn}
                      onChange={(e) => setInstalledOn(e.target.value)}
                    />
                  </div>
                </div>

                <div className="field">
                  <label className="field__label" htmlFor="asset-notes">
                    Notes <span className="field__optional">optional</span>
                  </label>
                  <textarea
                    id="asset-notes"
                    className="textarea"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </div>

                <div className="form__actions">
                  <button type="button" className="btn btn--secondary" onClick={() => setStep(2)}>
                    <ArrowLeft />
                    Back
                  </button>
                  <button
                    type="submit"
                    className="btn btn--primary"
                    disabled={createAssetMut.isPending}
                    aria-busy={createAssetMut.isPending}
                  >
                    <Check />
                    Create asset
                  </button>
                </div>
              </form>

              <div className="section-stack" style={{ alignContent: "start" }}>
                <div className="panel panel__body" style={{ display: "grid", gap: "var(--s-3)" }}>
                  <h3>Summary</h3>
                  <div>
                    <div className="table__secondary">Asset type</div>
                    <div className="table__primary">{chosenType?.name}</div>
                  </div>
                  <div>
                    <div className="table__secondary">Plant</div>
                    <div className="table__primary">{chosenPlant?.name}</div>
                  </div>
                  <div>
                    <div className="table__secondary">Tag</div>
                    <div>{tag.trim() ? <IdChip value={tag.trim()} /> : <span className="muted">Pending</span>}</div>
                  </div>
                </div>

                {chosenType && (
                  <MachineViewer
                    modelKey={chosenType.model_key}
                    showControls={false}
                    interactive={false}
                    height={300}
                  />
                )}
              </div>
            </div>
          )}
        </>
      )}

      <PlantFormDialog
        open={addPlantOpen}
        onOpenChange={setAddPlantOpen}
        onSaved={(created) => {
          setSelectedPlantId(created.id);
        }}
      />
    </div>
  );
};
