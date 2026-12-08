import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import * as Dialog from "@radix-ui/react-dialog";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MoreHorizontal, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { api } from "../api/endpoints";
import { ApiError } from "../api/client";
import type { Plant } from "../api/types";
import { suggestCodeFromName } from "../utils/format";
import {
  Badge,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  IdChip,
  PageHeader,
  Pagination,
  TableSkeleton,
} from "../components/ui";

const PlantFormInner: React.FC<{
  plant?: Plant | null;
  onOpenChange: (open: boolean) => void;
  onSaved?: (plant: Plant) => void;
}> = ({ plant, onOpenChange, onSaved }) => {
  const queryClient = useQueryClient();
  const [name, setName] = useState(plant?.name ?? "");
  const [code, setCode] = useState(plant?.code ?? "");
  const [codeTouched, setCodeTouched] = useState(!!plant);
  const [location, setLocation] = useState(plant?.location ?? "");
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: async () => {
      const payload = {
        name: name.trim(),
        code: code.trim().toUpperCase(),
        location: location.trim() || null,
      };
      if (plant) return api.updatePlant(plant.id, payload);
      return api.createPlant(payload);
    },
    onSuccess: async (saved) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["plants"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
      toast.success(plant ? "Plant updated" : "Plant added");
      onOpenChange(false);
      onSaved?.(saved);
    },
    onError: (err) => {
      setError(err instanceof ApiError ? err.message : "Could not save plant.");
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError("Enter a plant name.");
      return;
    }
    if (!code.trim()) {
      setError("Enter a plant code.");
      return;
    }
    mutation.mutate();
  };

  return (
    <form onSubmit={handleSubmit}>
      <div className="dialog__body form">
        {error && (
          <div className="callout callout--danger" role="alert">
            {error}
          </div>
        )}
        <div className="field">
          <label className="field__label" htmlFor="plant-name">
            Name
          </label>
          <input
            id="plant-name"
            className="input"
            value={name}
            onChange={(e) => {
              const nextName = e.target.value;
              setName(nextName);
              if (!codeTouched) {
                setCode(suggestCodeFromName(nextName));
              }
            }}
            required
          />
        </div>
        <div className="field">
          <label className="field__label" htmlFor="plant-code">
            Code
          </label>
          <span className="field__hint">Short unique code (e.g. NORTH-01).</span>
          <input
            id="plant-code"
            className="input mono"
            value={code}
            onChange={(e) => {
              setCodeTouched(true);
              setCode(e.target.value.toUpperCase());
            }}
            required
          />
        </div>
        <div className="field">
          <label className="field__label" htmlFor="plant-location">
            Location <span className="field__optional">optional</span>
          </label>
          <input
            id="plant-location"
            className="input"
            placeholder="Building A, North Wing"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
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
          disabled={mutation.isPending}
          aria-busy={mutation.isPending}
        >
          {plant ? "Save plant" : "Add plant"}
        </button>
      </div>
    </form>
  );
};

export const PlantFormDialog: React.FC<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  plant?: Plant | null;
  onSaved?: (plant: Plant) => void;
}> = ({ open, onOpenChange, plant, onSaved }) => (
  <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <Dialog.Portal>
      <Dialog.Overlay className="overlay" />
      <Dialog.Content className="dialog">
        <div className="dialog__head">
          <Dialog.Title asChild>
            <h2>{plant ? "Edit plant" : "Add plant"}</h2>
          </Dialog.Title>
        </div>
        {open && (
          <PlantFormInner
            key={`${plant?.id ?? "new"}-${open}`}
            plant={plant}
            onOpenChange={onOpenChange}
            onSaved={onSaved}
          />
        )}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
);

export const PlantsPage: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingPlant, setEditingPlant] = useState<Plant | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<Plant | null>(null);

  const plantsQuery = useQuery({
    queryKey: ["plants", search, statusFilter, page],
    queryFn: () =>
      api.listPlants({
        q: search.trim() || undefined,
        status: statusFilter || undefined,
        page,
        page_size: 20,
      }),
  });

  const toggleActiveMut = useMutation({
    mutationFn: ({ id, active }: { id: number; active: boolean }) =>
      active ? api.reactivatePlant(id) : api.deactivatePlant(id),
    onSuccess: async (saved) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["plants"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
      setDeactivateTarget(null);
      toast.success(saved.is_active ? "Plant reactivated" : "Plant deactivated");
    },
    onError: (err) => {
      toast.error(err instanceof ApiError ? err.message : "Could not update plant.");
    },
  });

  return (
    <div className="section-stack">
      <PageHeader
        title="Plants"
        subtitle="Manage facility locations where your machines operate."
        actions={
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => {
              setEditingPlant(null);
              setDialogOpen(true);
            }}
          >
            <Plus />
            Add plant
          </button>
        }
      />

      {plantsQuery.isLoading ? (
        <TableSkeleton rows={4} cols={5} />
      ) : plantsQuery.isError ? (
        <ErrorState
          message="We couldn't load plants right now."
          onRetry={() => plantsQuery.refetch()}
        />
      ) : plantsQuery.data && plantsQuery.data.total === 0 && !search && !statusFilter ? (
        <EmptyState
          title="No plants yet"
          description="Add your first plant so you can place machines in it."
          action={
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => {
                setEditingPlant(null);
                setDialogOpen(true);
              }}
            >
              <Plus />
              Add plant
            </button>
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
                placeholder="Search plant name, code, or location..."
                aria-label="Search plants"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
              />
            </div>
            <select
              className="select"
              style={{ width: 150 }}
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
            <span className="toolbar__spacer muted" style={{ fontSize: "var(--text-sm)" }}>
              {plantsQuery.data?.total ?? 0} total
            </span>
          </div>

          {plantsQuery.data && plantsQuery.data.items.length === 0 ? (
            <EmptyState
              title="No plants match your filters"
              description="Try clearing your search or status filter."
            />
          ) : (
            <>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Plant</th>
                      <th>Location</th>
                      <th>Assets</th>
                      <th>Documents</th>
                      <th>Status</th>
                      <th className="table__actions">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plantsQuery.data?.items.map((plant) => (
                      <tr
                        key={plant.id}
                        data-clickable="true"
                        tabIndex={0}
                        onClick={() => navigate(`/plants/${plant.id}`)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            navigate(`/plants/${plant.id}`);
                          }
                        }}
                      >
                        <td>
                          <div className="table__primary">{plant.name}</div>
                          <div style={{ marginTop: 2 }}>
                            <IdChip value={plant.code} />
                          </div>
                        </td>
                        <td>{plant.location || <span className="muted">Not set</span>}</td>
                        <td className="tabular">{plant.asset_count}</td>
                        <td className="tabular">{plant.documents_count ?? 0}</td>
                        <td>
                          <Badge tone={plant.is_active ? "success" : "neutral"}>
                            {plant.is_active ? "Active" : "Inactive"}
                          </Badge>
                        </td>
                        <td
                          className="table__actions"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <DropdownMenu.Root>
                            <DropdownMenu.Trigger asChild>
                              <button
                                type="button"
                                className="btn btn--ghost btn--icon"
                                aria-label={`Actions for ${plant.name}`}
                              >
                                <MoreHorizontal size={16} />
                              </button>
                            </DropdownMenu.Trigger>
                            <DropdownMenu.Portal>
                              <DropdownMenu.Content className="popover" align="end" style={{ zIndex: 60 }}>
                                <DropdownMenu.Item
                                  className="menu-item"
                                  onSelect={() => {
                                    setEditingPlant(plant);
                                    setDialogOpen(true);
                                  }}
                                >
                                  Edit
                                </DropdownMenu.Item>
                                {plant.is_active ? (
                                  <DropdownMenu.Item
                                    className="menu-item menu-item--danger"
                                    onSelect={() => setDeactivateTarget(plant)}
                                  >
                                    Deactivate
                                  </DropdownMenu.Item>
                                ) : (
                                  <DropdownMenu.Item
                                    className="menu-item"
                                    onSelect={() =>
                                      toggleActiveMut.mutate({ id: plant.id, active: true })
                                    }
                                  >
                                    Reactivate
                                  </DropdownMenu.Item>
                                )}
                                <DropdownMenu.Item
                                  className="menu-item"
                                  disabled
                                  style={{ opacity: 0.55, cursor: "not-allowed" }}
                                >
                                  <div>
                                    <div>Delete</div>
                                    <div className="table__secondary">
                                      {plant.asset_count > 0
                                        ? `Cannot delete while ${plant.asset_count} asset${
                                            plant.asset_count === 1 ? " is" : "s are"
                                          } assigned`
                                        : "Plants are deactivated instead of deleted"}
                                    </div>
                                  </div>
                                </DropdownMenu.Item>
                              </DropdownMenu.Content>
                            </DropdownMenu.Portal>
                          </DropdownMenu.Root>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination
                page={page}
                pageSize={20}
                total={plantsQuery.data?.total ?? 0}
                onPageChange={setPage}
              />
            </>
          )}
        </div>
      )}

      <PlantFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        plant={editingPlant}
      />

      <ConfirmDialog
        open={!!deactivateTarget}
        onOpenChange={(open) => {
          if (!open) setDeactivateTarget(null);
        }}
        title={`Deactivate ${deactivateTarget?.name}?`}
        description="Existing assets stay visible, but you cannot assign new assets to an inactive plant."
        confirmLabel="Deactivate plant"
        confirmTone="danger"
        busy={toggleActiveMut.isPending}
        onConfirm={() => {
          if (deactivateTarget) {
            toggleActiveMut.mutate({ id: deactivateTarget.id, active: false });
          }
        }}
      />
    </div>
  );
};
