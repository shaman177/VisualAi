export type UserRole = "admin" | "approver" | "technician";
export type DocumentKind = "manual" | "sop" | "datasheet" | "wiring" | "other";
export type AssetStatus = "active" | "inactive";
export type RuleResponse = "emergency" | "workorder" | "inspection";
export type RuleMatch = "all" | "any";
export type ConditionOperator = "gt" | "gte" | "lt" | "lte" | "eq" | "between";

export interface ApiErrorPayload {
  code: string;
  message: string;
  fields?: Record<string, string>;
}

export interface User {
  id: number;
  org_id: number;
  email: string;
  full_name: string;
  role: UserRole;
  is_active: boolean;
  must_change_password: boolean;
  last_login_at: string | null;
  created_at: string;
}

export interface SignupStatus {
  open: boolean;
  mode: "first_admin" | "public_technician" | "closed";
  has_users: boolean;
}

export interface Plan {
  id: number;
  name: string;
  max_users: number | null;
  max_assets: number | null;
  max_documents: number | null;
  max_storage_mb: number | null;
  is_active: boolean;
}

export interface OrganizationUsage {
  users: number;
  assets: number;
  documents: number;
  storage_bytes: number;
  storage_mb: number;
}

export interface Organization {
  id: number;
  name: string;
  plan_id: number;
  plan: Plan;
  usage: OrganizationUsage;
}

export interface Plant {
  id: number;
  org_id: number;
  name: string;
  code: string;
  location: string | null;
  is_active: boolean;
  asset_count: number;
  documents_count?: number;
}

export interface ManifestPart {
  component_id: string;
  label: string;
  parent_component_id: string | null;
}

export interface ManifestMetric {
  key: string;
  label: string;
  unit: string;
  min_value: number;
  max_value: number;
}

export interface AssetModelManifest {
  model_key: string;
  name: string;
  code: string;
  category: string;
  description: string;
  parts: ManifestPart[];
  default_metrics: ManifestMetric[];
}

export interface TypePart {
  id: number;
  asset_type_id: number;
  component_id: string;
  label: string;
  parent_component_id: string | null;
}

export interface TypeMetric {
  id: number;
  asset_type_id: number;
  key: string;
  label: string;
  unit: string;
  min_value: number;
  max_value: number;
}

export interface DocumentItem {
  id: number;
  org_id: number;
  asset_type_id: number | null;
  type_part_id: number | null;
  plant_id?: number | null;
  asset_id?: number | null;
  scope?: "plant" | "asset" | "asset_type" | "part";
  part_label?: string | null;
  component_id?: string | null;
  title: string;
  kind: DocumentKind;
  file_name: string;
  size_bytes: number;
  uploaded_by: number | null;
  uploaded_by_name?: string | null;
  uploaded_at: string;
}

export interface AssetType {
  id: number;
  org_id: number;
  name: string;
  code: string;
  category: string;
  description: string | null;
  model_key: string;
  is_active: boolean;
  parts_count: number;
  assets_count: number;
  active_assets_count?: number;
  documents_count: number;
}

export interface AssetTypeDetail extends AssetType {
  parts: TypePart[];
  metrics: TypeMetric[];
  documents: DocumentItem[];
}

export interface Asset {
  id: number;
  org_id: number;
  asset_type_id: number;
  asset_type_name: string;
  asset_type_code: string;
  model_key: string;
  plant_id: number;
  plant_name: string;
  plant_code: string;
  name: string;
  tag: string;
  serial_no: string | null;
  installed_on: string | null;
  status: AssetStatus;
  notes: string | null;
  created_at: string;
  rules_count: number;
}

export interface RuleCondition {
  id?: number;
  metric_key: string;
  operator: ConditionOperator;
  value: number;
  value_to: number | null;
  duration_seconds: number;
}

export interface Rule {
  id: number;
  org_id: number;
  asset_id: number;
  asset_name: string;
  asset_tag: string;
  asset_type_id: number;
  type_part_id: number | null;
  part_label: string | null;
  component_id: string | null;
  name: string;
  response: RuleResponse;
  match: RuleMatch;
  sla_hours: number | null;
  auto_approve_hours: number | null;
  notify_roles: UserRole[];
  is_enabled: boolean;
  created_by: number | null;
  created_at: string;
  updated_at: string;
  conditions: RuleCondition[];
  summary_sentence: string;
}

export interface AssetDetail extends Asset {
  parts: TypePart[];
  metrics: TypeMetric[];
  documents: DocumentItem[];
  machine_documents: DocumentItem[];
  plant_documents: DocumentItem[];
  rules: Rule[];
}

export interface PlantDetail extends Plant {
  documents: DocumentItem[];
  assets: Asset[];
  rules_summary: {
    emergency: number;
    workorder: number;
    inspection: number;
  };
}

export interface CommandCenterMachine {
  id: number;
  name: string;
  tag: string;
  status: AssetStatus;
  plant_id: number;
  plant_name: string;
  plant_code: string;
  asset_type_id: number;
  asset_type_name: string;
  model_key: string;
  parts_count: number;
  docs_count: number;
  emergency_count: number;
  min_sla_hours: number | null;
  workorder_count: number;
  min_auto_approve_hours: number | null;
  inspection_count: number;
}

export interface CommandCenterRule extends Rule {
  plant_id: number | null;
  plant_name: string;
}

export interface CommandCenterData {
  role_counts: {
    admin: number;
    approver: number;
    technician: number;
  };
  plants: Plant[];
  machines: CommandCenterMachine[];
  rules: CommandCenterRule[];
  total_documents: number;
  recent_activity: AuditLogEntry[];
}

export interface AuditLogEntry {
  id: number;
  org_id: number;
  user_id: number | null;
  user_name: string | null;
  user_email: string | null;
  action: string;
  entity: string;
  entity_id: number | null;
  summary: string;
  created_at: string;
}

export interface DashboardSummary {
  setup: {
    has_team: boolean;
    has_asset_types_ready: boolean;
    has_assets: boolean;
    has_rules: boolean;
    all_done: boolean;
  };
  counts: {
    users: number;
    plants: number;
    asset_types: number;
    assets: number;
    active_rules: number;
  };
  recent_activity: AuditLogEntry[];
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}
