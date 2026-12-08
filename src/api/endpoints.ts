import { apiRequest, buildQuery, uploadWithProgress } from "./client";
import type {
  Asset,
  AssetDetail,
  AssetModelManifest,
  AssetType,
  AssetTypeDetail,
  AuditLogEntry,
  CommandCenterData,
  DashboardSummary,
  DocumentItem,
  DocumentKind,
  Organization,
  PaginatedResponse,
  Plan,
  Plant,
  PlantDetail,
  Rule,
  RuleCondition,
  RuleMatch,
  RuleResponse,
  SignupStatus,
  TypeMetric,
  TypePart,
  User,
  UserRole,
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

  // Users
  listUsers: (params: { q?: string; role?: string; status?: string; page?: number; page_size?: number } = {}) =>
    apiRequest<PaginatedResponse<User>>(`/users${buildQuery(params)}`),
  createUser: (payload: {
    full_name: string;
    email: string;
    role: UserRole;
    temporary_password?: string;
  }) =>
    apiRequest<{ user: User; temporary_password: string }>("/users", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateUser: (id: number, payload: { full_name?: string; role?: UserRole }) =>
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
};
