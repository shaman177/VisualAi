import React, { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, MoreHorizontal, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { api } from "../api/endpoints";
import { ApiError } from "../api/client";
import type { Asset } from "../api/types";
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

export const AssetsPage: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [search, setSearch] = useState("");
  const [plantId, setPlantId] = useState("");
  const [assetTypeId, setAssetTypeId] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const [deactivateTarget, setDeactivateTarget] = useState<Asset | null>(null);

  const orgQuery = useQuery({ queryKey: ["organization"], queryFn: api.getOrganization });
  const plantsQuery = useQuery({
    queryKey: ["plants", "filter"],
    queryFn: () => api.listPlants({ page_size: 100 }),
  });
  const typesQuery = useQuery({
    queryKey: ["asset-types", "filter"],
    queryFn: () => api.listAssetTypes({ page_size: 100 }),
  });
  const assetsQuery = useQuery({
    queryKey: ["assets", search, plantId, assetTypeId, statusFilter, page],
    queryFn: () =>
      api.listAssets({
        q: search.trim() || undefined,
        plant_id: plantId || undefined,
        asset_type_id: assetTypeId || undefined,
        status: statusFilter || undefined,
        page,
        page_size: 20,
      }),
  });

  const atAssetQuota = useMemo(() => {
    const org = orgQuery.data;
    if (!org || org.plan.max_assets === null) return false;
    return org.usage.assets >= org.plan.max_assets;
  }, [orgQuery.data]);

  const toggleActiveMut = useMutation({
    mutationFn: ({ id, active }: { id: number; active: boolean }) =>
      active ? api.reactivateAsset(id) : api.deactivateAsset(id),
    onSuccess: async (saved) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["assets"] }),
        queryClient.invalidateQueries({ queryKey: ["organization"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
      setDeactivateTarget(null);
      toast.success(saved.status === "active" ? "Asset reactivated" : "Asset deactivated");
    },
    onError: (err) => {
      toast.error(err instanceof ApiError ? err.message : "Could not update asset status.");
    },
  });

  const hasFilters = !!(search || plantId || assetTypeId || statusFilter);

  return (
    <div className="section-stack">
      <PageHeader
        title="Assets"
        subtitle="Manage machines installed in your plants, inspect their 3D parts, and assign rules."
        actions={
          <Link to="/assets/new" className="btn btn--primary">
            <Plus />
            Create asset
          </Link>
        }
      />

      {atAssetQuota && orgQuery.data && (
        <div className="callout callout--warning" role="status">
          <AlertTriangle size={18} style={{ flex: "none", marginTop: 2 }} />
          <div>
            Your <strong>{orgQuery.data.plan.name}</strong> plan includes{" "}
            {orgQuery.data.plan.max_assets} assets. Deactivate an asset or{" "}
            <Link to="/plan-and-users">switch plan</Link> to create more.
          </div>
        </div>
      )}

      {assetsQuery.isLoading ? (
        <TableSkeleton rows={5} cols={6} />
      ) : assetsQuery.isError ? (
        <ErrorState
          message="We couldn't load assets right now."
          onRetry={() => assetsQuery.refetch()}
        />
      ) : assetsQuery.data && assetsQuery.data.total === 0 && !hasFilters ? (
        <EmptyState
          title="No assets yet"
          description="Create your first machine asset and place it in a plant so you can assign monitoring rules."
          action={
            <Link to="/assets/new" className="btn btn--primary">
              <Plus />
              Create asset
            </Link>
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
                placeholder="Search name, tag, or serial..."
                aria-label="Search assets"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
              />
            </div>
            <select
              className="select"
              style={{ width: 170 }}
              aria-label="Filter by plant"
              value={plantId}
              onChange={(e) => {
                setPlantId(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All plants</option>
              {plantsQuery.data?.items.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select
              className="select"
              style={{ width: 190 }}
              aria-label="Filter by asset type"
              value={assetTypeId}
              onChange={(e) => {
                setAssetTypeId(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All asset types</option>
              {typesQuery.data?.items.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <select
              className="select"
              style={{ width: 140 }}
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
              {assetsQuery.data?.total ?? 0} total
            </span>
          </div>

          {assetsQuery.data && assetsQuery.data.items.length === 0 ? (
            <EmptyState
              title="No assets match your filters"
              description="Try clearing your search or filter selections."
            />
          ) : (
            <>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Asset</th>
                      <th>Asset type</th>
                      <th>Plant</th>
                      <th>Rules</th>
                      <th>Status</th>
                      <th className="table__actions">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {assetsQuery.data?.items.map((asset) => (
                      <tr
                        key={asset.id}
                        data-clickable="true"
                        tabIndex={0}
                        onClick={() => navigate(`/assets/${asset.id}`)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            navigate(`/assets/${asset.id}`);
                          }
                        }}
                      >
                        <td>
                          <div className="table__primary">{asset.name}</div>
                          <div style={{ marginTop: 2 }}>
                            <IdChip value={asset.tag} />
                          </div>
                        </td>
                        <td>{asset.asset_type_name}</td>
                        <td>{asset.plant_name}</td>
                        <td className="tabular">{asset.rules_count}</td>
                        <td>
                          <Badge tone={asset.status === "active" ? "success" : "neutral"}>
                            {asset.status === "active" ? "Active" : "Inactive"}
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
                                aria-label={`Actions for ${asset.name}`}
                              >
                                <MoreHorizontal size={16} />
                              </button>
                            </DropdownMenu.Trigger>
                            <DropdownMenu.Portal>
                              <DropdownMenu.Content className="popover" align="end" style={{ zIndex: 60 }}>
                                <DropdownMenu.Item
                                  className="menu-item"
                                  onSelect={() => navigate(`/assets/${asset.id}`)}
                                >
                                  Open asset
                                </DropdownMenu.Item>
                                <DropdownMenu.Item
                                  className="menu-item"
                                  onSelect={() =>
                                    navigate(`/rules/new?assetId=${asset.id}`)
                                  }
                                >
                                  Add rule
                                </DropdownMenu.Item>
                                {asset.status === "active" ? (
                                  <DropdownMenu.Item
                                    className="menu-item menu-item--danger"
                                    onSelect={() => setDeactivateTarget(asset)}
                                  >
                                    Deactivate
                                  </DropdownMenu.Item>
                                ) : (
                                  <DropdownMenu.Item
                                    className="menu-item"
                                    onSelect={() =>
                                      toggleActiveMut.mutate({ id: asset.id, active: true })
                                    }
                                  >
                                    Reactivate
                                  </DropdownMenu.Item>
                                )}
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
                total={assetsQuery.data?.total ?? 0}
                onPageChange={setPage}
              />
            </>
          )}
        </div>
      )}

      <ConfirmDialog
        open={!!deactivateTarget}
        onOpenChange={(open) => {
          if (!open) setDeactivateTarget(null);
        }}
        title={`Deactivate ${deactivateTarget?.name}?`}
        description="Its rules and history stay intact, and you can reactivate it later if your plan allows."
        confirmLabel="Deactivate asset"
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
