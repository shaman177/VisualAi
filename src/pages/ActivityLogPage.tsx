import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api/endpoints";
import {
  EmptyState,
  ErrorState,
  PageHeader,
  Pagination,
  RelativeTime,
  TableSkeleton,
} from "../components/ui";

const ENTITY_OPTIONS = [
  { value: "", label: "All items" },
  { value: "user", label: "Users" },
  { value: "organization", label: "Organization & plan" },
  { value: "plan", label: "Plans" },
  { value: "plant", label: "Plants" },
  { value: "asset_type", label: "Asset types" },
  { value: "type_part", label: "Parts" },
  { value: "document", label: "Documents" },
  { value: "asset", label: "Assets" },
  { value: "rule", label: "Rules" },
];

export const ActivityLogPage: React.FC = () => {
  const [userId, setUserId] = useState("");
  const [entity, setEntity] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);

  const usersQuery = useQuery({
    queryKey: ["users", "activity-filter"],
    queryFn: () => api.listUsers({ page_size: 100 }),
  });

  const logQuery = useQuery({
    queryKey: ["audit-log", userId, entity, dateFrom, dateTo, page],
    queryFn: () =>
      api.listAuditLog({
        user_id: userId || undefined,
        entity: entity || undefined,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
        page,
        page_size: 25,
      }),
  });

  return (
    <div className="section-stack">
      <PageHeader
        title="Activity log"
        subtitle="Audit trail of every team, plant, asset type, asset, document, and rule change."
      />

      {logQuery.isLoading ? (
        <TableSkeleton rows={6} cols={4} />
      ) : logQuery.isError ? (
        <ErrorState
          message="We couldn't load the activity log right now."
          onRetry={() => logQuery.refetch()}
        />
      ) : (
        <div className="panel">
          <div className="toolbar">
            <select
              className="select"
              style={{ width: 190 }}
              aria-label="Filter by person"
              value={userId}
              onChange={(e) => {
                setUserId(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All people</option>
              {usersQuery.data?.items.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.full_name}
                </option>
              ))}
            </select>

            <select
              className="select"
              style={{ width: 180 }}
              aria-label="Filter by item type"
              value={entity}
              onChange={(e) => {
                setEntity(e.target.value);
                setPage(1);
              }}
            >
              {ENTITY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <input
              type="date"
              className="input"
              style={{ width: 160 }}
              aria-label="From date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(1);
              }}
            />

            <input
              type="date"
              className="input"
              style={{ width: 160 }}
              aria-label="To date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
            />

            <span className="toolbar__spacer muted" style={{ fontSize: "var(--text-sm)" }}>
              {logQuery.data?.total ?? 0} entries
            </span>
          </div>

          {logQuery.data && logQuery.data.items.length === 0 ? (
            <EmptyState
              title="No activity matches these filters"
              description="Clear the date range or item filter to see all recorded activity."
            />
          ) : (
            <>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Person</th>
                      <th>Action</th>
                      <th>Item</th>
                    </tr>
                  </thead>
                  <tbody>
                    {logQuery.data?.items.map((entry) => (
                      <tr key={entry.id}>
                        <td>
                          <RelativeTime iso={entry.created_at} />
                        </td>
                        <td>{entry.user_name || "System"}</td>
                        <td>{entry.summary}</td>
                        <td style={{ textTransform: "capitalize" }}>
                          {entry.entity.replace("_", " ")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination
                page={page}
                pageSize={25}
                total={logQuery.data?.total ?? 0}
                onPageChange={setPage}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
};
