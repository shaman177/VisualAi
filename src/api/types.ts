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
  plant_id: number | null;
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
  explode_vector?: [number, number, number];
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
  source_type?: "CAD_STEP" | "IMG2THREEJS";
  model_url?: string | null;
  parts: ManifestPart[];
  default_metrics: ManifestMetric[];
}

export interface TypePart {
  id: number;
  asset_type_id: number;
  component_id: string;
  label: string;
  parent_component_id: string | null;
  explode_vector: [number, number, number];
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
  status?: "pending" | "processing" | "ready" | "failed";
  revision?: string;
  approval_status?: string;
  provenance?: "real_public" | "synthetic";
  uploaded_by: number | null;
  uploaded_by_name?: string | null;
  uploaded_at: string;
}

export interface AiProviderStatusItem {
  name: string;
  configured: boolean;
  reachable?: boolean;
  chat_model?: string;
  embed_model?: string;
  installed_models?: string[];
}

export interface AiStatusSummary {
  providers: AiProviderStatusItem[];
  provider_order: string[];
  ollama_reachable: boolean;
  ollama_message: string;
  fallback_mode: string;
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

export interface TelemetryPoint {
  id: number;
  ts: string;
  metrics: Record<string, number>;
  is_injected: boolean;
}

export interface AssetTelemetrySnapshot {
  asset_id: number;
  stream_id: string;
  cursor_index: number;
  fault_component_ids: string[];
  points: TelemetryPoint[];
}

export interface AlertItem {
  id: number;
  plant_id: number | null;
  asset_id: number;
  asset_name: string;
  asset_tag: string;
  type_part_id: number | null;
  part_label: string | null;
  component_id: string | null;
  rule_id: number | null;
  tier: "EMERGENCY_4H" | "WARNING_24H_AUTO" | "INSPECTION_ALERT";
  status: "OPEN" | "ACKNOWLEDGED" | "RAISED_WO" | "DISMISSED";
  title: string;
  summary: string;
  metrics_snapshot: Record<string, number>;
  created_at: string;
}

export type WorkOrderStatus =
  | "PENDING_APPROVAL"
  | "AUTO_APPROVED"
  | "OPEN"
  | "IN_PROGRESS"
  | "SUBMITTED_QA"
  | "CLOSED"
  | "ON_HOLD"
  | "DISMISSED";

export interface WorkOrderItem {
  id: number;
  org_id: number;
  plant_id: number;
  plant_name: string;
  asset_id: number;
  asset_name: string;
  asset_tag: string;
  model_key: string;
  asset_type_name: string;
  type_part_id: number | null;
  part_label: string | null;
  component_id: string | null;
  rule_id: number | null;
  alert_id: number | null;
  tier: "EMERGENCY_4H" | "WARNING_24H_AUTO" | "INSPECTION_ALERT";
  status: WorkOrderStatus;
  title: string;
  description: string | null;
  sla_deadline: string | null;
  auto_approve_at: string | null;
  assigned_tech_id: number | null;
  assigned_tech_name: string | null;
  approved_by: number | null;
  approved_by_name: string | null;
  approved_at: string | null;
  closed_at: string | null;
  hold_reason: string | null;
  evidence_urls: string[];
  repair_notes: string | null;
  ai_summary: string | null;
  ai_compliance_summary: string | null;
  ai_breakdown_summary?: string | null;
  telemetry_points?: TelemetryPoint[];
  created_at: string;
  updated_at: string;
}

export interface ApproverQueues {
  pending_approval: WorkOrderItem[];
  qa_queue: WorkOrderItem[];
  counts: {
    pending_approval: number;
    qa_queue: number;
    active_repairs: number;
    closed_total: number;
  };
}

export interface TechnicianWorkspaceData {
  work_orders: WorkOrderItem[];
  inspection_alerts: AlertItem[];
  counts: {
    emergency: number;
    active_wos: number;
    inspection_alerts: number;
  };
}

export interface AssetWorkingsPayload {
  asset: AssetDetail;
  fault_component_ids: string[];
  telemetry_points: TelemetryPoint[];
  repair_history: WorkOrderItem[];
}

export interface TechnicianWorkOrderDetail {
  work_order: WorkOrderItem;
  asset: AssetDetail;
  fault_component_ids: string[];
  telemetry_points: TelemetryPoint[];
  repair_history: WorkOrderItem[];
  inherited_documents: DocumentItem[];
  part_history_summary: string;
}

export interface PlantScopedAssetSummary {
  id: number;
  name: string;
  tag: string;
  status: AssetStatus;
  plant_id: number;
  plant_name: string;
  asset_type_id: number;
  asset_type_name: string;
  model_key: string;
  rules_count?: number;
}

export interface RagCitation {
  chunk_id: number;
  document_id: number;
  document_title: string;
  scope: "plant" | "asset_type" | "part" | "asset";
  revision: string;
  provenance: string;
  page: number | null;
  section: string | null;
  excerpt: string;
  score: number;
}

export interface AiChatResponse {
  answer: string;
  abstained: boolean;
  citations: RagCitation[];
  provider: string;
  model: string;
  badge: string;
  used_fallback: boolean;
}

export interface PartDrawerContext {
  asset_id: number;
  asset_name: string;
  component_id: string | null;
  type_part_id: number | null;
  part_label: string;
  rules_count: number;
  documents: DocumentItem[];
  past_repairs: Array<{
    id: number;
    title: string;
    repair_notes: string | null;
    closed_at: string | null;
  }>;
  ai_summary: AiChatResponse;
}
