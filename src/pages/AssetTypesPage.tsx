import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Plus, Search } from "lucide-react";
import { api } from "../api/endpoints";
import {
  Badge,
  EmptyState,
  ErrorState,
  IdChip,
  PageHeader,
  Pagination,
  TableSkeleton,
} from "../components/ui";

export const AssetTypesPage: React.FC = () => {
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);

  const typesQuery = useQuery({
    queryKey: ["asset-types", search, statusFilter, page],
    queryFn: () =>
      api.listAssetTypes({
        q: search.trim() || undefined,
        status: statusFilter || undefined,
        page,
        page_size: 20,
      }),
  });

  return (
    <div className="section-stack">
      <PageHeader
        title="Asset types"
        subtitle="Manage 3D machine templates, their parts, metric catalogs, and technical documents."
        actions={
          <Link to="/asset-types/new" className="btn btn--primary">
            <Plus />
            Create asset type
          </Link>
        }
      />

      {typesQuery.isLoading ? (
        <TableSkeleton rows={4} cols={6} />
      ) : typesQuery.isError ? (
        <ErrorState
          message="We couldn't load asset types right now."
          onRetry={() => typesQuery.refetch()}
        />
      ) : typesQuery.data && typesQuery.data.total === 0 && !search && !statusFilter ? (
        <EmptyState
          title="No asset types yet"
          description="Create an asset type from one of the 3D machine models to define its parts and manuals."
          action={
            <Link to="/asset-types/new" className="btn btn--primary">
              <Plus />
              Create asset type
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
                placeholder="Search name, code, or category..."
                aria-label="Search asset types"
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
              {typesQuery.data?.total ?? 0} total
            </span>
          </div>

          {typesQuery.data && typesQuery.data.items.length === 0 ? (
            <EmptyState
              title="No asset types match your filters"
              description="Clear your search or status filter."
            />
          ) : (
            <>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Asset type</th>
                      <th>Category</th>
                      <th>Parts</th>
                      <th>Assets</th>
                      <th>Documents</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {typesQuery.data?.items.map((at) => (
                      <tr
                        key={at.id}
                        data-clickable="true"
                        tabIndex={0}
                        onClick={() => navigate(`/asset-types/${at.id}`)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            navigate(`/asset-types/${at.id}`);
                          }
                        }}
                      >
                        <td>
                          <div className="table__primary">{at.name}</div>
                          <div style={{ marginTop: 2 }}>
                            <IdChip value={at.code} />
                          </div>
                        </td>
                        <td>{at.category}</td>
                        <td className="tabular">{at.parts_count}</td>
                        <td className="tabular">{at.assets_count}</td>
                        <td className="tabular">{at.documents_count}</td>
                        <td>
                          <Badge tone={at.is_active ? "success" : "neutral"}>
                            {at.is_active ? "Active" : "Inactive"}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination
                page={page}
                pageSize={20}
                total={typesQuery.data?.total ?? 0}
                onPageChange={setPage}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
};
