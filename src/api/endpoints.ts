import { apiRequest, buildQuery, uploadWithProgress } from "./client";
import type {
  AiChatResponse,
  AiStatusSummary,
  AlertItem,
  ApproverQueues,
  Asset,
  AssetDetail,
  AssetModelManifest,
  AssetTelemetrySnapshot,
  AssetType,
  AssetTypeDetail,
  AssetWorkingsPayload,
  AuditLogEntry,
  CommandCenterData,
  DashboardSummary,
  DocumentItem,
  DocumentKind,
  Organization,
  PaginatedResponse,
  PartDrawerContext,
  Plan,
  Plant,
  PlantDetail,
  PlantScopedAssetSummary,
  Rule,
  RuleCondition,
  RuleMatch,
  RuleResponse,
  SignupStatus,
  TechnicianWorkOrderDetail,
  TechnicianWorkspaceData,
  TelemetryPoint,
  TypeMetric,
  TypePart,
  User,
  UserRole,
  WorkOrderItem,
} from "./types";

export const api = {
  health: () => apiRequest<{ status: string }>("/health"),

  // Auth
  signupStatus: () => apiRequest<SignupStatus>("/auth/signup-status"),
  signup: (payload: {
    full_name: string;
    email: string;
    password: string;
    organization_name?: string;
  }) =>
    apiRequest<{ user: User; pending_approval: boolean }>("/auth/signup", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  login: (payload: { email: string; password: string }) =>
    apiRequest<User>("/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  logout: () => apiRequest<{ ok: boolean }>("/auth/logout", { method: "POST" }),
  changePassword: (payload: { current_password: string; new_password: string }) =>
    apiRequest<User>("/auth/change-password", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  me: () => apiRequest<User>("/auth/me"),
  refresh: () => apiRequest<User>("/auth/refresh", { method: "POST" }),
  devSwitch: (user_id: number) =>
    apiRequest<User>("/auth/dev-switch", {
      method: "POST",
      body: JSON.stringify({ user_id }),
    }),
  aiStatus: () => apiRequest<AiStatusSummary>("/ai/status"),

  // Users
  listUsers: (params: { q?: string; role?: string; status?: string; page?: number; page_size?: number } = {}) =>
    apiRequest<PaginatedResponse<User>>(`/users${buildQuery(params)}`),
  createUser: (payload: {
    full_name: string;
    email: string;
    role: UserRole;
    plant_id?: number | null;
    temporary_password?: string;
  }) =>
    apiRequest<{ user: User; temporary_password: string }>("/users", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateUser: (id: number, payload: { full_name?: string; role?: UserRole; plant_id?: number | null }) =>
    apiRequest<User>(`/users/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  resetUserPassword: (id: number) =>
    apiRequest<{ user: User; temporary_password: string }>(`/users/${id}/reset-password`, {
      method: "POST",
    }),
  deactivateUser: (id: number) =>
    apiRequest<User>(`/users/${id}/deactivate`, { method: "POST" }),
  reactivateUser: (id: number) =>
    apiRequest<User>(`/users/${id}/reactivate`, { method: "POST" }),

  // Plans & Organization
  listPlans: () => apiRequest<Plan[]>("/plans"),
  createPlan: (payload: Omit<Plan, "id">) =>
    apiRequest<Plan>("/plans", { method: "POST", body: JSON.stringify(payload) }),
  updatePlan: (id: number, payload: Omit<Plan, "id">) =>
    apiRequest<Plan>(`/plans/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  getOrganization: () => apiRequest<Organization>("/organization"),
  switchOrganizationPlan: (plan_id: number) =>
    apiRequest<Organization>("/organization/plan", {
      method: "POST",
      body: JSON.stringify({ plan_id }),
    }),

  // Plants
  listPlants: (params: { q?: string; status?: string; page?: number; page_size?: number } = {}) =>
    apiRequest<PaginatedResponse<Plant>>(`/plants${buildQuery(params)}`),
  getPlant: (id: number) => apiRequest<PlantDetail>(`/plants/${id}`),
  createPlant: (payload: { name: string; code: string; location?: string | null }) =>
    apiRequest<Plant>("/plants", { method: "POST", body: JSON.stringify(payload) }),
  updatePlant: (id: number, payload: { name: string; code: string; location?: string | null }) =>
    apiRequest<Plant>(`/plants/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  deactivatePlant: (id: number) =>
    apiRequest<Plant>(`/plants/${id}/deactivate`, { method: "POST" }),
  reactivatePlant: (id: number) =>
    apiRequest<Plant>(`/plants/${id}/reactivate`, { method: "POST" }),

  // Asset models & types
  listAssetModels: () => apiRequest<AssetModelManifest[]>("/asset-models"),
  listAssetTypes: (params: { q?: string; status?: string; page?: number; page_size?: number } = {}) =>
    apiRequest<PaginatedResponse<AssetType>>(`/asset-types${buildQuery(params)}`),
  getAssetType: (id: number) => apiRequest<AssetTypeDetail>(`/asset-types/${id}`),
  createAssetType: (payload: {
    name: string;
    code: string;
    category: string;
    description?: string | null;
    model_key: string;
    parts: Array<{ component_id: string; label: string; parent_component_id: string | null }>;
    metrics: Array<{ key: string; label: string; unit: string; min_value: number; max_value: number }>;
  }) =>
    apiRequest<AssetTypeDetail>("/asset-types", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateAssetType: (
    id: number,
    payload: { name?: string; code?: string; category?: string; description?: string | null }
  ) =>
    apiRequest<AssetTypeDetail>(`/asset-types/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deactivateAssetType: (id: number) =>
    apiRequest<AssetTypeDetail>(`/asset-types/${id}/deactivate`, { method: "POST" }),
  reactivateAssetType: (id: number) =>
    apiRequest<AssetTypeDetail>(`/asset-types/${id}/reactivate`, { method: "POST" }),
  updateTypePartLabel: (assetTypeId: number, partId: number, label: string) =>
    apiRequest<TypePart>(`/asset-types/${assetTypeId}/parts/${partId}`, {
      method: "PATCH",
      body: JSON.stringify({ label }),
    }),
  updateTypePart: (
    assetTypeId: number,
    partId: number,
    payload: { label?: string; explode_vector?: [number, number, number] }
  ) =>
    apiRequest<TypePart>(`/asset-types/${assetTypeId}/parts/${partId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  updateTypeMetrics: (
    assetTypeId: number,
    metrics: Array<{ key: string; label: string; unit: string; min_value: number; max_value: number }>
  ) =>
    apiRequest<TypeMetric[]>(`/asset-types/${assetTypeId}/metrics`, {
      method: "PUT",
      body: JSON.stringify(metrics),
    }),

  // Documents
  listDocuments: (assetTypeId: number) =>
    apiRequest<DocumentItem[]>(`/asset-types/${assetTypeId}/documents`),
  uploadDocument: (
    assetTypeId: number,
    payload: { title: string; kind: DocumentKind; type_part_id?: number | null; file: File },
    onProgress?: (pct: number) => void
  ) => {
    const fd = new FormData();
    fd.append("title", payload.title);
    fd.append("kind", payload.kind);
    if (payload.type_part_id != null) {
      fd.append("type_part_id", String(payload.type_part_id));
    }
    fd.append("file", payload.file);
    return uploadWithProgress<DocumentItem>(`/asset-types/${assetTypeId}/documents`, fd, onProgress);
  },
  uploadPlantDocument: (
    plantId: number,
    payload: { title: string; kind: DocumentKind; file: File },
    onProgress?: (pct: number) => void
  ) => {
    const fd = new FormData();
    fd.append("title", payload.title);
    fd.append("kind", payload.kind);
    fd.append("file", payload.file);
    return uploadWithProgress<DocumentItem>(`/plants/${plantId}/documents`, fd, onProgress);
  },
  uploadAssetDocument: (
    assetId: number,
    payload: { title: string; kind: DocumentKind; file: File },
    onProgress?: (pct: number) => void
  ) => {
    const fd = new FormData();
    fd.append("title", payload.title);
    fd.append("kind", payload.kind);
    fd.append("file", payload.file);
    return uploadWithProgress<DocumentItem>(`/assets/${assetId}/documents`, fd, onProgress);
  },
  deleteDocument: (id: number) =>
    apiRequest<void>(`/documents/${id}`, { method: "DELETE" }),
  documentDownloadUrl: (id: number) => `/api/v1/documents/${id}/download`,

  // Assets
  listAssets: (params: {
    q?: string;
    plant_id?: number | string;
    asset_type_id?: number | string;
    status?: string;
    page?: number;
    page_size?: number;
  } = {}) => apiRequest<PaginatedResponse<Asset>>(`/assets${buildQuery(params)}`),
  getAsset: (id: number) => apiRequest<AssetDetail>(`/assets/${id}`),
  createAsset: (payload: {
    asset_type_id: number;
    plant_id: number;
    name: string;
    tag: string;
    serial_no?: string | null;
    installed_on?: string | null;
    notes?: string | null;
  }) =>
    apiRequest<AssetDetail>("/assets", { method: "POST", body: JSON.stringify(payload) }),
  updateAsset: (
    id: number,
    payload: {
      plant_id?: number;
      name?: string;
      tag?: string;
      serial_no?: string | null;
      installed_on?: string | null;
      notes?: string | null;
    }
  ) => apiRequest<AssetDetail>(`/assets/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  deactivateAsset: (id: number) =>
    apiRequest<AssetDetail>(`/assets/${id}/deactivate`, { method: "POST" }),
  reactivateAsset: (id: number) =>
    apiRequest<AssetDetail>(`/assets/${id}/reactivate`, { method: "POST" }),
  checkAssetTag: (tag: string, excludeId?: number) =>
    apiRequest<{ available: boolean; tag: string }>(
      `/assets/check-tag${buildQuery({ tag, exclude_id: excludeId })}`
    ),

  // Rules
  listRules: (params: {
    q?: string;
    asset_id?: number | string;
    response?: string;
    status?: string;
    page?: number;
    page_size?: number;
  } = {}) => apiRequest<PaginatedResponse<Rule>>(`/rules${buildQuery(params)}`),
  getRule: (id: number) => apiRequest<Rule>(`/rules/${id}`),
  createRule: (payload: {
    asset_id: number;
    type_part_id: number | null;
    name: string;
    response: RuleResponse;
    match: RuleMatch;
    sla_hours: number | null;
    auto_approve_hours: number | null;
    notify_roles: UserRole[];
    is_enabled: boolean;
    conditions: RuleCondition[];
  }) => apiRequest<Rule>("/rules", { method: "POST", body: JSON.stringify(payload) }),
  updateRule: (
    id: number,
    payload: {
      asset_id: number;
      type_part_id: number | null;
      name: string;
      response: RuleResponse;
      match: RuleMatch;
      sla_hours: number | null;
      auto_approve_hours: number | null;
      notify_roles: UserRole[];
      is_enabled: boolean;
      conditions: RuleCondition[];
    }
  ) => apiRequest<Rule>(`/rules/${id}`, { method: "PUT", body: JSON.stringify(payload) }),
  deleteRule: (id: number) => apiRequest<void>(`/rules/${id}`, { method: "DELETE" }),
  duplicateRule: (id: number) =>
    apiRequest<Rule>(`/rules/${id}/duplicate`, { method: "POST" }),
  setRuleEnabled: (id: number, is_enabled: boolean) =>
    apiRequest<Rule>(`/rules/${id}/enabled`, {
      method: "PATCH",
      body: JSON.stringify({ is_enabled }),
    }),

  // Dashboard & Audit Log
  dashboard: () => apiRequest<DashboardSummary>("/dashboard"),
  commandCenter: (params: { plant_id?: number | null; response?: string } = {}) =>
    apiRequest<CommandCenterData>(`/command-center${buildQuery(params)}`),
  listAuditLog: (params: {
    user_id?: number | string;
    entity?: string;
    date_from?: string;
    date_to?: string;
    page?: number;
    page_size?: number;
  } = {}) => apiRequest<PaginatedResponse<AuditLogEntry>>(`/audit-log${buildQuery(params)}`),

  // Telemetry & Alerts (Phase C)
  getAssetTelemetry: (assetId: number, limit = 40) =>
    apiRequest<AssetTelemetrySnapshot>(
      `/telemetry/assets/${assetId}${buildQuery({ limit })}`
    ),
  stepTelemetry: (assetId: number) =>
    apiRequest<{
      point: TelemetryPoint;
      alerts_created: number[];
      work_orders_created: number[];
    }>(`/telemetry/assets/${assetId}/step`, { method: "POST" }),
  injectFault: (
    assetId: number,
    payload: { rule_id?: number | null; metrics?: Record<string, number> }
  ) =>
    apiRequest<{
      point: TelemetryPoint;
      alerts_created: Array<{ id: number; tier: string; title: string }>;
      work_orders_created: Array<{ id: number; tier: string; status: string; title: string }>;
    }>(`/telemetry/assets/${assetId}/inject-fault`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  uploadTelemetryLog: (assetId: number, file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return uploadWithProgress<{ asset_id: number; rows_loaded: number; source_type: string }>(
      `/telemetry/assets/${assetId}/upload`,
      fd
    );
  },
  fastForwardTime: (hours: number) =>
    apiRequest<{ fast_forwarded_hours: number; auto_approved_ids: number[] }>(
      "/telemetry/fast-forward",
      { method: "POST", body: JSON.stringify({ hours }) }
    ),
  listAlerts: (
    params: {
      plant_id?: number;
      asset_id?: number;
      tier?: string;
      status?: string;
      page?: number;
      page_size?: number;
    } = {}
  ) => apiRequest<PaginatedResponse<AlertItem>>(`/alerts${buildQuery(params)}`),
  raiseWorkOrderFromAlert: (alertId: number) =>
    apiRequest<{ work_order_id: number; status: string; already_exists: boolean }>(
      `/alerts/${alertId}/raise-work-order`,
      { method: "POST" }
    ),
  dismissAlert: (alertId: number) =>
    apiRequest<{ id: number; status: string }>(`/alerts/${alertId}/dismiss`, {
      method: "POST",
    }),

  // Approver Workspace (Phase D)
  approverQueues: (plantId?: number | null) =>
    apiRequest<ApproverQueues>(`/approver/queues${buildQuery({ plant_id: plantId ?? undefined })}`),
  approverApproveWorkOrder: (woId: number) =>
    apiRequest<WorkOrderItem>(`/approver/work-orders/${woId}/approve`, { method: "POST" }),
  approverDismissWorkOrder: (woId: number) =>
    apiRequest<WorkOrderItem>(`/approver/work-orders/${woId}/dismiss`, { method: "POST" }),
  approverQaCloseWorkOrder: (woId: number, notes?: string) =>
    apiRequest<WorkOrderItem>(`/approver/work-orders/${woId}/qa-close`, {
      method: "POST",
      body: JSON.stringify({ notes: notes ?? null }),
    }),
  approverHoldWorkOrder: (woId: number, hold_reason: string) =>
    apiRequest<WorkOrderItem>(`/approver/work-orders/${woId}/hold`, {
      method: "POST",
      body: JSON.stringify({ hold_reason }),
    }),
  approverHistory: (params: { page?: number; page_size?: number } = {}) =>
    apiRequest<PaginatedResponse<WorkOrderItem>>(`/approver/history${buildQuery(params)}`),
  approverAssets: (params: { page?: number; page_size?: number } = {}) =>
    apiRequest<PaginatedResponse<PlantScopedAssetSummary>>(`/approver/assets${buildQuery(params)}`),
  approverAssetDetail: (assetId: number) =>
    apiRequest<AssetWorkingsPayload>(`/approver/assets/${assetId}`),

  // Technician Workspace (Phase D)
  technicianWorkspace: (plantId?: number | null) =>
    apiRequest<TechnicianWorkspaceData>(
      `/technician/workspace${buildQuery({ plant_id: plantId ?? undefined })}`
    ),
  technicianWorkOrderDetail: (woId: number) =>
    apiRequest<TechnicianWorkOrderDetail>(`/technician/work-orders/${woId}`),
  technicianStartWorkOrder: (woId: number) =>
    apiRequest<WorkOrderItem>(`/technician/work-orders/${woId}/start`, { method: "POST" }),
  technicianSubmitQa: (woId: number, repairNotes: string, files: File[]) => {
    const fd = new FormData();
    fd.append("repair_notes", repairNotes);
    files.forEach((f) => fd.append("files", f));
    return uploadWithProgress<WorkOrderItem>(`/technician/work-orders/${woId}/submit-qa`, fd);
  },
  technicianHistory: (params: { page?: number; page_size?: number } = {}) =>
    apiRequest<PaginatedResponse<WorkOrderItem>>(`/technician/history${buildQuery(params)}`),
  technicianAssets: (params: { page?: number; page_size?: number } = {}) =>
    apiRequest<PaginatedResponse<PlantScopedAssetSummary>>(`/technician/assets${buildQuery(params)}`),
  technicianAssetDetail: (assetId: number) =>
    apiRequest<AssetWorkingsPayload>(`/technician/assets/${assetId}`),

  // AI & 4-scope RAG (Phase E)
  aiChat: (payload: {
    question: string;
    asset_id?: number | null;
    type_part_id?: number | null;
    asset_type_id?: number | null;
    plant_id?: number | null;
  }) =>
    apiRequest<AiChatResponse>("/ai/chat", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getPartDrawer: (assetId: number, componentId?: string | null) =>
    apiRequest<PartDrawerContext>(
      `/ai/part-drawer${buildQuery({ asset_id: assetId, component_id: componentId ?? undefined })}`
    ),
};
