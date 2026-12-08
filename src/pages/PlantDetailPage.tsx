import React, { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import * as Tabs from "@radix-ui/react-tabs";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus } from "lucide-react";
import { api } from "../api/endpoints";
import { DocumentSection } from "../components/DocumentSection";
import {
  Badge,
  EmptyState,
  ErrorState,
  IdChip,
  PageHeader,
  TableSkeleton,
} from "../components/ui";
import { PlantFormDialog } from "./PlantsPage";

export const PlantDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const plantId = Number(id);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState("machines");
  const [editOpen, setEditOpen] = useState(false);

  const plantQuery = useQuery({
    queryKey: ["plant", plantId],
    queryFn: () => api.getPlant(plantId),
    enabled: Number.isFinite(plantId),
  });

  const refreshPlant = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["plant", plantId] }),
      queryClient.invalidateQueries({ queryKey: ["plants"] }),
      queryClient.invalidateQueries({ queryKey: ["command-center"] }),
      queryClient.invalidateQueries({ queryKey: ["organization"] }),
    ]);
  };

  if (plantQuery.isLoading) {
    return (
      <div className="section-stack">
        <TableSkeleton rows={4} cols={4} />
      </div>
    );
  }

  if (plantQuery.isError || !plantQuery.data) {
    return (
      <ErrorState
        message="We couldn't load this plant."
        onRetry={() => plantQuery.refetch()}
      />
    );
  }

  const plant = plantQuery.data;

  return (
    <div className="section-stack">
      <PageHeader
        title={plant.name}
        subtitle={plant.location ? `${plant.location} · Plant workspace` : "Plant workspace"}
        breadcrumbs={[{ label: "Plants", to: "/plants" }, { label: plant.name }]}
        actions={
          <>
            <IdChip value={plant.code} copyable />
            <Badge tone={plant.is_active ? "success" : "neutral"}>
              {plant.is_active ? "Active" : "Inactive"}
            </Badge>
            <button
              type="button"
              className="btn btn--secondary"
              onClick={() => setEditOpen(true)}
            >
              <Pencil />
              Edit plant
            </button>
            <Link
              to={`/assets/new?plantId=${plant.id}`}
              className="btn btn--primary"
            >
              <Plus />
              Add machine
            </Link>
          </>
        }
      />

      <div className="summary">
        <div className="summary__item">
          <div className="summary__value">{plant.assets.length}</div>
          <div className="summary__label">Machines</div>
        </div>
        <div className="summary__item">
          <div className="summary__value" style={{ color: "var(--emergency)" }}>
            {plant.rules_summary.emergency ?? 0}
          </div>
          <div className="summary__label">Emergency SLA rules</div>
        </div>
        <div className="summary__item">
          <div className="summary__value" style={{ color: "var(--workorder)" }}>
            {plant.rules_summary.workorder ?? 0}
          </div>
          <div className="summary__label">Work order rules</div>
        </div>
        <div className="summary__item">
          <div className="summary__value" style={{ color: "var(--inspection)" }}>
            {plant.rules_summary.inspection ?? 0}
          </div>
          <div className="summary__label">Inspection alerts</div>
        </div>
        <div className="summary__item">
          <div className="summary__value">{plant.documents.length}</div>
          <div className="summary__label">Plant documents</div>
        </div>
      </div>

      <Tabs.Root value={tab} onValueChange={setTab}>
        <Tabs.List className="tabs" aria-label="Plant sections">
          <Tabs.Trigger value="machines" className="tabs__tab">
            Machines ({plant.assets.length})
          </Tabs.Trigger>
          <Tabs.Trigger value="documents" className="tabs__tab">
            Plant documents ({plant.documents.length})
          </Tabs.Trigger>
        </Tabs.List>

        <Tabs.Content value="machines">
          {plant.assets.length === 0 ? (
            <EmptyState
              title="No machines in this plant yet"
              description={`Add a machine to ${plant.name} to manage its 3D parts, manuals, and rules.`}
              action={
                <Link
                  to={`/assets/new?plantId=${plant.id}`}
                  className="btn btn--primary"
                >
                  <Plus />
                  Add machine
                </Link>
              }
            />
          ) : (
            <div className="panel">
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Machine</th>
                      <th>Asset type</th>
                      <th>Rules</th>
                      <th>Status</th>
                      <th className="table__actions">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plant.assets.map((a) => (
                      <tr
                        key={a.id}
                        data-clickable="true"
                        onClick={() => navigate(`/assets/${a.id}`)}
                      >
                        <td>
                          <div className="table__primary">{a.name}</div>
                          <div style={{ marginTop: 2 }}>
                            <IdChip value={a.tag} />
                          </div>
                        </td>
                        <td>{a.asset_type_name}</td>
                        <td className="tabular">{a.rules_count}</td>
                        <td>
                          <Badge tone={a.status === "active" ? "success" : "neutral"}>
                            {a.status === "active" ? "Active" : "Inactive"}
                          </Badge>
                        </td>
                        <td
                          className="table__actions"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Link
                            to={`/rules/new?assetId=${a.id}`}
                            className="btn btn--secondary"
                          >
                            <Plus />
                            Add rule
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </Tabs.Content>

        <Tabs.Content value="documents">
          <DocumentSection
            plantId={plant.id}
            sectionTitle={`Plant documents for ${plant.name}`}
            documents={plant.documents}
            onChanged={refreshPlant}
          />
        </Tabs.Content>
      </Tabs.Root>

      <PlantFormDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        plant={plant}
        onSaved={() => {
          void refreshPlant();
        }}
      />
    </div>
  );
};
