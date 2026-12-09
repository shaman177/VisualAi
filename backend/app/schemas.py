from datetime import date, datetime
from typing import Literal
from pydantic import BaseModel, ConfigDict, EmailStr, Field

UserRole = Literal["admin", "approver", "technician"]
DocumentKind = Literal["manual", "sop", "datasheet", "wiring", "other"]
AssetStatus = Literal["active", "inactive"]
RuleResponse = Literal["emergency", "workorder", "inspection"]
RuleMatch = Literal["all", "any"]
ConditionOperator = Literal["gt", "gte", "lt", "lte", "eq", "between"]


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    org_id: int
    plant_id: int | None = None
    email: str
    full_name: str
    role: str
    is_active: bool
    must_change_password: bool
    last_login_at: datetime | None
    created_at: datetime


class SignupStatusOut(BaseModel):
    open: bool
    mode: Literal["first_admin", "public_technician", "closed"]
    has_users: bool


class SignupRequest(BaseModel):
    full_name: str = Field(min_length=2, max_length=160)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    organization_name: str | None = Field(default=None, max_length=160)


class SignupResponse(BaseModel):
    user: UserOut
    pending_approval: bool = False


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)


class UserCreateRequest(BaseModel):
    full_name: str = Field(min_length=2, max_length=160)
    email: EmailStr
    role: UserRole
    plant_id: int | None = None
    temporary_password: str | None = Field(default=None, min_length=8, max_length=128)


class UserCreateResponse(BaseModel):
    user: UserOut
    temporary_password: str


class UserUpdateRequest(BaseModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=160)
    role: UserRole | None = None
    plant_id: int | None = None


class DevSwitchRequest(BaseModel):
    user_id: int


class ResetPasswordResponse(BaseModel):
    user: UserOut
    temporary_password: str


class PlanOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    max_users: int | None
    max_assets: int | None
    max_documents: int | None
    max_storage_mb: int | None
    is_active: bool


class PlanCreateUpdate(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    max_users: int | None = Field(default=None, ge=1)
    max_assets: int | None = Field(default=None, ge=1)
    max_documents: int | None = Field(default=None, ge=1)
    max_storage_mb: int | None = Field(default=None, ge=1)
    is_active: bool = True


class OrganizationUsageOut(BaseModel):
    users: int
    assets: int
    documents: int
    storage_bytes: int
    storage_mb: float


class OrganizationOut(BaseModel):
    id: int
    name: str
    plan_id: int
    plan: PlanOut
    usage: OrganizationUsageOut


class SwitchPlanRequest(BaseModel):
    plan_id: int


class PlantOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    org_id: int
    name: str
    code: str
    location: str | None
    is_active: bool
    asset_count: int = 0
    documents_count: int = 0


class PlantCreateUpdate(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    code: str = Field(min_length=1, max_length=64)
    location: str | None = Field(default=None, max_length=255)


class TypePartIn(BaseModel):
    component_id: str = Field(min_length=1, max_length=120)
    label: str = Field(min_length=1, max_length=160)
    parent_component_id: str | None = Field(default=None, max_length=120)
    explode_vector: list[float] = Field(default_factory=lambda: [0.0, 0.0, 0.0], min_length=3, max_length=3)


class TypePartOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    asset_type_id: int
    component_id: str
    label: str
    parent_component_id: str | None
    explode_vector: list[float] = Field(default_factory=lambda: [0.0, 0.0, 0.0])


class TypePartUpdate(BaseModel):
    label: str | None = Field(default=None, min_length=1, max_length=160)
    explode_vector: list[float] | None = Field(default=None, min_length=3, max_length=3)


class TypeMetricIn(BaseModel):
    key: str = Field(min_length=1, max_length=80)
    label: str = Field(min_length=1, max_length=120)
    unit: str = Field(min_length=1, max_length=32)
    min_value: float
    max_value: float


class TypeMetricOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    asset_type_id: int
    key: str
    label: str
    unit: str
    min_value: float
    max_value: float


class DocumentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    org_id: int
    asset_type_id: int | None = None
    type_part_id: int | None = None
    plant_id: int | None = None
    asset_id: int | None = None
    scope: str = "asset_type"  # plant | asset | asset_type | part
    part_label: str | None = None
    component_id: str | None = None
    title: str
    kind: str
    file_name: str
    size_bytes: int
    status: str = "ready"
    revision: str = "1.0"
    approval_status: str = "approved"
    provenance: str = "real_public"
    uploaded_by: int | None
    uploaded_by_name: str | None = None
    uploaded_at: datetime


class AssetTypeCreate(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    code: str = Field(min_length=1, max_length=64)
    category: str = Field(min_length=2, max_length=120)
    description: str | None = Field(default=None, max_length=2000)
    model_key: str = Field(min_length=1, max_length=64)
    parts: list[TypePartIn]
    metrics: list[TypeMetricIn]


class AssetTypeUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=160)
    code: str | None = Field(default=None, min_length=1, max_length=64)
    category: str | None = Field(default=None, min_length=2, max_length=120)
    description: str | None = Field(default=None, max_length=2000)


class AssetTypeOut(BaseModel):
    id: int
    org_id: int
    name: str
    code: str
    category: str
    description: str | None
    model_key: str
    source_type: str = "CAD_STEP"
    model_url: str | None = None
    is_active: bool
    parts_count: int
    assets_count: int
    active_assets_count: int
    documents_count: int


class AssetTypeDetailOut(AssetTypeOut):
    parts: list[TypePartOut]
    metrics: list[TypeMetricOut]
    documents: list[DocumentOut]


class AssetCreate(BaseModel):
    asset_type_id: int
    plant_id: int
    name: str = Field(min_length=2, max_length=160)
    tag: str = Field(min_length=1, max_length=64)
    serial_no: str | None = Field(default=None, max_length=120)
    installed_on: date | None = None
    notes: str | None = Field(default=None, max_length=2000)


class AssetUpdate(BaseModel):
    plant_id: int | None = None
    name: str | None = Field(default=None, min_length=2, max_length=160)
    tag: str | None = Field(default=None, min_length=1, max_length=64)
    serial_no: str | None = Field(default=None, max_length=120)
    installed_on: date | None = None
    notes: str | None = Field(default=None, max_length=2000)


class AssetOut(BaseModel):
    id: int
    org_id: int
    asset_type_id: int
    asset_type_name: str
    asset_type_code: str
    model_key: str
    plant_id: int
    plant_name: str
    plant_code: str
    name: str
    tag: str
    serial_no: str | None
    installed_on: date | None
    status: str
    notes: str | None
    created_at: datetime
    rules_count: int


class RuleConditionIn(BaseModel):
    metric_key: str = Field(min_length=1, max_length=80)
    operator: ConditionOperator
    value: float
    value_to: float | None = None
    duration_seconds: int = Field(default=0, ge=0)


class RuleConditionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    metric_key: str
    operator: str
    value: float
    value_to: float | None
    duration_seconds: int


class RuleCreateUpdate(BaseModel):
    asset_id: int
    type_part_id: int | None = None
    name: str = Field(min_length=2, max_length=200)
    response: RuleResponse
    match: RuleMatch = "all"
    sla_hours: int | None = Field(default=None, ge=1, le=4)
    auto_approve_hours: int | None = Field(default=None, ge=1, le=72)
    notify_roles: list[UserRole] = Field(default_factory=list)
    is_enabled: bool = True
    conditions: list[RuleConditionIn] = Field(min_length=1)


class RuleEnabledPatch(BaseModel):
    is_enabled: bool


class RuleOut(BaseModel):
    id: int
    org_id: int
    asset_id: int
    asset_name: str
    asset_tag: str
    asset_type_id: int
    type_part_id: int | None
    part_label: str | None
    component_id: str | None
    name: str
    response: str
    match: str
    sla_hours: int | None
    auto_approve_hours: int | None
    notify_roles: list[str]
    is_enabled: bool
    created_by: int | None
    created_at: datetime
    updated_at: datetime
    conditions: list[RuleConditionOut]
    summary_sentence: str


class AssetDetailOut(AssetOut):
    parts: list[TypePartOut]
    metrics: list[TypeMetricOut]
    documents: list[DocumentOut]
    machine_documents: list[DocumentOut] = Field(default_factory=list)
    plant_documents: list[DocumentOut] = Field(default_factory=list)
    rules: list[RuleOut]


class PlantDetailOut(PlantOut):
    documents: list[DocumentOut] = Field(default_factory=list)
    assets: list[AssetOut] = Field(default_factory=list)
    rules_summary: dict[str, int] = Field(default_factory=dict)


class AuditLogOut(BaseModel):
    id: int
    org_id: int
    plant_id: int | None = None
    user_id: int | None
    user_name: str | None
    user_email: str | None
    action: str
    entity: str
    entity_id: int | None
    summary: str
    details_json: dict | None = None
    created_at: datetime
