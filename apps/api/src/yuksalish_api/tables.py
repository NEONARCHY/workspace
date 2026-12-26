import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

metadata = sa.MetaData()

workspace_branding = sa.Table(
    "workspace_branding", metadata,
    sa.Column("id", sa.SmallInteger(), primary_key=True),
    sa.Column("company_name", sa.String(160)),
    sa.Column("logo_storage_key", sa.String(240)),
    sa.Column("revision", sa.Integer(), nullable=False),
    sa.Column("updated_by_user_id", postgresql.UUID(as_uuid=True), nullable=False),
    sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
)

reference_profile = sa.Table(
    "reference_profile", metadata,
    sa.Column("id", sa.SmallInteger(), primary_key=True),
    sa.Column("legal_name", sa.String(240)), sa.Column("short_name", sa.String(160)),
    sa.Column("tin", sa.String(24)), sa.Column("registered_address", sa.Text()),
    sa.Column("postal_address", sa.Text()), sa.Column("bank_name", sa.String(240)),
    sa.Column("bank_code", sa.String(40)), sa.Column("bank_account", sa.String(64)),
    sa.Column("phone", sa.String(80)), sa.Column("email", sa.String(240)),
    sa.Column("website", sa.String(240)), sa.Column("revision", sa.Integer()),
    sa.Column("updated_by_user_id", postgresql.UUID(as_uuid=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)
reference_partners = sa.Table(
    "reference_partners", metadata,
    sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
    sa.Column("name", sa.String(240)), sa.Column("kind", sa.String(32)),
    sa.Column("tin", sa.String(24)), sa.Column("address", sa.Text()),
    sa.Column("contact_person", sa.String(160)), sa.Column("phone", sa.String(80)),
    sa.Column("email", sa.String(240)), sa.Column("website", sa.String(240)),
    sa.Column("notes", sa.Text()), sa.Column("archived", sa.Boolean()),
    sa.Column("revision", sa.Integer()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
    sa.Column("updated_by_user_id", postgresql.UUID(as_uuid=True)),
)
reference_experts = sa.Table(
    "reference_experts", metadata,
    sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
    sa.Column("name", sa.String(160)), sa.Column("specialization", sa.String(240)),
    sa.Column("partner_id", postgresql.UUID(as_uuid=True)),
    sa.Column("phone", sa.String(80)), sa.Column("email", sa.String(240)),
    sa.Column("notes", sa.Text()), sa.Column("archived", sa.Boolean()),
    sa.Column("revision", sa.Integer()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
    sa.Column("updated_by_user_id", postgresql.UUID(as_uuid=True)),
)
reference_templates = sa.Table(
    "reference_templates", metadata,
    sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
    sa.Column("title", sa.String(240)), sa.Column("kind", sa.String(32)),
    sa.Column("locale", sa.String(16)), sa.Column("description", sa.Text()),
    sa.Column("archived", sa.Boolean()), sa.Column("revision", sa.Integer()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
    sa.Column("updated_by_user_id", postgresql.UUID(as_uuid=True)),
)
reference_template_versions = sa.Table(
    "reference_template_versions", metadata,
    sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
    sa.Column("template_id", postgresql.UUID(as_uuid=True)),
    sa.Column("version", sa.Integer()), sa.Column("file_name", sa.String(240)),
    sa.Column("content_type", sa.String(160)), sa.Column("storage_key", sa.String(240)),
    sa.Column("byte_size", sa.Integer()),
    sa.Column("uploaded_by_user_id", postgresql.UUID(as_uuid=True)),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

edo_incoming_access = sa.Table(
    "edo_incoming_access", metadata,
    sa.Column("user_id", postgresql.UUID(as_uuid=True), primary_key=True),
    sa.Column("mode", sa.String(16)),
    sa.Column("department_ids", postgresql.JSONB()),
    sa.Column("revision", sa.Integer()),
    sa.Column("updated_by_user_id", postgresql.UUID(as_uuid=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)
uuid_type = postgresql.UUID(as_uuid=True)

task_proposal_import_batches = sa.Table(
    "task_proposal_import_batches", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("creator_user_id", uuid_type),
    sa.Column("author_user_id", uuid_type),
    sa.Column("content_hash", sa.String(64)),
    sa.Column("source_name", sa.String(240)),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

task_proposals = sa.Table(
    "task_proposals", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("creator_user_id", uuid_type),
    sa.Column("author_user_id", uuid_type),
    sa.Column("status", sa.String(16)),
    sa.Column("payload", postgresql.JSONB()),
    sa.Column("task_id", uuid_type),
    sa.Column("reason", sa.Text()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("decided_at", sa.DateTime(timezone=True)),
    sa.Column("import_batch_id", uuid_type),
    sa.Column("import_source_key", sa.String(300)),
)

survey_analyses = sa.Table(
    "survey_analyses", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("owner_user_id", uuid_type), sa.Column("request_id", uuid_type),
    sa.Column("content_hash", sa.String(64)), sa.Column("title", sa.String(240)),
    sa.Column("file_name", sa.String(240)), sa.Column("original_key", sa.String(200)),
    sa.Column("parsed_key", sa.String(200)), sa.Column("configuration", postgresql.JSONB()),
    sa.Column("revision", sa.Integer()), sa.Column("archived", sa.Boolean()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

project_document_imports = sa.Table(
    "project_document_imports", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("created_by_user_id", uuid_type),
    sa.Column("project_id", uuid_type),
    sa.Column("state", sa.String(16)),
    sa.Column("revision", sa.Integer()),
    sa.Column("documents", postgresql.JSONB()),
    sa.Column("content", postgresql.JSONB()),
    sa.Column("error", sa.Text()),
    sa.Column("published_request", postgresql.JSONB()),
    sa.Column("lease_id", uuid_type),
    sa.Column("lease_until", sa.DateTime(timezone=True)),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

project_budget_articles = sa.Table(
    "project_budget_articles", metadata,
    sa.Column("id", uuid_type), sa.Column("project_id", uuid_type),
    sa.Column("title", sa.String(500)), sa.Column("planned_amount", sa.String(30)),
    sa.Column("currency", sa.String(3)), sa.Column("funding", sa.String(16)),
    sa.Column("import_id", uuid_type), sa.Column("created_by_user_id", uuid_type),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)
project_payment_expenses = sa.Table(
    "project_payment_expenses", metadata,
    sa.Column("id", uuid_type), sa.Column("request_id", uuid_type),
    sa.Column("project_id", uuid_type), sa.Column("article_id", uuid_type),
    sa.Column("amount", sa.Numeric(30, 0)), sa.Column("currency", sa.String(3)),
    sa.Column("request_version", sa.Integer()), sa.Column("snapshot", postgresql.JSONB()),
    sa.Column("actor_user_id", uuid_type), sa.Column("created_at", sa.DateTime(timezone=True)),
)

edo_employee_sync = sa.Table(
    "edo_employee_sync",
    metadata,
    sa.Column("user_id", uuid_type, primary_key=True),
    sa.Column("payload", postgresql.JSONB()),
    sa.Column("payload_hash", sa.String(64)),
    sa.Column("revision", sa.BigInteger()),
    sa.Column("delivered_revision", sa.BigInteger()),
    sa.Column("edo_user_id", sa.BigInteger()),
    sa.Column("state", sa.String(16)),
    sa.Column("attempts", sa.Integer()),
    sa.Column("next_attempt_at", sa.DateTime(timezone=True)),
    sa.Column("lease_token", uuid_type),
    sa.Column("lease_until", sa.DateTime(timezone=True)),
    sa.Column("last_error_code", sa.String(48)),
    sa.Column("last_synced_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

release_read_entries = sa.Table(
    "workspace_release_read_entries", metadata,
    sa.Column("user_id", uuid_type, primary_key=True),
    sa.Column("entry_id", sa.String(220), primary_key=True),
    sa.Column("acknowledged_at", sa.DateTime(timezone=True)),
)

personal_preferences = sa.Table(
    "workspace_personal_preferences", metadata,
    sa.Column("user_id", uuid_type, primary_key=True),
    sa.Column("pinned_chat_ids", postgresql.JSONB()),
    sa.Column("archived_chat_ids", postgresql.JSONB()),
    sa.Column("navigation_order", postgresql.JSONB()),
    sa.Column("locale", sa.String(16)),
    sa.Column("revision", sa.Integer()),
)

sidebar_visibility = sa.Table(
    "workspace_sidebar_visibility", metadata,
    sa.Column("user_id", uuid_type, primary_key=True),
    sa.Column("hidden_keys", postgresql.JSONB()),
    sa.Column("revision", sa.Integer()),
    sa.Column("updated_by_user_id", uuid_type),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

departments = sa.Table(
    "core_departments",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("code", sa.String(64)),
    sa.Column("name", sa.String(200)),
    sa.Column("icon_key", sa.String(32)),
    sa.Column("scope", sa.String(16)),
    sa.Column("parent_id", uuid_type),
    sa.Column("lead_user_id", uuid_type),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

module_access_rules = sa.Table(
    "core_module_access_rules",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("subject_type", sa.String(16)),
    sa.Column("subject_key", sa.String(96)),
    sa.Column("module_key", sa.String(64)),
    sa.Column("permissions", postgresql.JSONB()),
    sa.Column("created_by_user_id", uuid_type),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

positions = sa.Table(
    "core_positions",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("name", sa.String(160)),
    sa.Column("is_active", sa.Boolean()),
    sa.Column(
        "can_reopen_completed_tasks", sa.Boolean(), nullable=False, server_default=sa.false(),
    ),
    sa.Column("sort_order", sa.Integer()),
    sa.Column("source", sa.String(32)),
    sa.Column("aliases", postgresql.JSONB()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

users = sa.Table(
    "core_users",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("username", sa.String(64)),
    sa.Column("full_name", sa.String(200)),
    sa.Column("job_title", sa.String(160)),
    sa.Column("password_hash", sa.Text()),
    sa.Column("role", sa.String(24)),
    sa.Column("status", sa.String(24)),
    sa.Column("department_id", uuid_type),
    sa.Column("position_id", uuid_type),
    sa.Column("direct_manager_user_id", uuid_type),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
    sa.Column("failed_login_count", sa.Integer()),
    sa.Column("locked_until", sa.DateTime(timezone=True)),
    sa.Column("password_changed_at", sa.DateTime(timezone=True)),
    sa.Column("avatar_storage_key", sa.String(500)),
    sa.Column("avatar_content_type", sa.String(80)),
    sa.Column("avatar_updated_at", sa.DateTime(timezone=True)),
    sa.Column("birthday_month", sa.SmallInteger()),
    sa.Column("birthday_day", sa.SmallInteger()),
)

assistant_chats = sa.Table(
    "assistant_chats", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("user_id", uuid_type),
    sa.Column("title", sa.String(100)),
    sa.Column("is_default", sa.Boolean()),
    sa.Column("is_pinned", sa.Boolean()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

assistant_messages = sa.Table(
    "assistant_messages", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("user_id", uuid_type),
    sa.Column("role", sa.String(16)),
    sa.Column("model", sa.String(64)),
    sa.Column("content", sa.Text()),
    sa.Column("source_labels", postgresql.JSONB()),
    sa.Column("references", postgresql.JSONB()),
    sa.Column("action_draft", postgresql.JSONB()),
    sa.Column("chat_id", uuid_type),
    sa.Column("cleared_at", sa.DateTime(timezone=True)),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

workday_schedules = sa.Table(
    "workday_schedules", metadata,
    sa.Column("user_id", uuid_type, primary_key=True),
    sa.Column("starts_at", sa.Time()),
    sa.Column("ends_at", sa.Time()),
    sa.Column("updated_by_user_id", uuid_type),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

workday_sessions = sa.Table(
    "workday_sessions", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("user_id", uuid_type),
    sa.Column("work_date", sa.Date()),
    sa.Column("started_at", sa.DateTime(timezone=True)),
    sa.Column("ended_at", sa.DateTime(timezone=True)),
    sa.Column("scheduled_start_at", sa.DateTime(timezone=True)),
    sa.Column("scheduled_end_at", sa.DateTime(timezone=True)),
    sa.Column("closed_at", sa.DateTime(timezone=True)),
    sa.Column("close_source", sa.String(16)),
)

update_releases = sa.Table(
    "workspace_update_releases", metadata,
    sa.Column("version", sa.String(32), primary_key=True),
    sa.Column("title", sa.String(120)),
    sa.Column("notes", postgresql.JSONB()),
    sa.Column("file_name", sa.String(160)),
    sa.Column("sha512", sa.String(128)),
    sa.Column("size_bytes", sa.BigInteger()),
    sa.Column("uploaded_by_user_id", uuid_type),
    sa.Column("uploaded_at", sa.DateTime(timezone=True)),
    sa.Column("published_at", sa.DateTime(timezone=True)),
)

update_policy = sa.Table(
    "workspace_update_policy", metadata,
    sa.Column("id", sa.Integer(), primary_key=True),
    sa.Column("published_version", sa.String(32)),
    sa.Column("minimum_version", sa.String(32)),
    sa.Column("mandatory", sa.Boolean()),
    sa.Column("updated_by_user_id", uuid_type),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

audit_events = sa.Table(
    "core_audit_events",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("actor_user_id", uuid_type),
    sa.Column("action", sa.String(96)),
    sa.Column("target_type", sa.String(64)),
    sa.Column("target_id", uuid_type),
    sa.Column("details", postgresql.JSONB()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

admin_chat_inspections = sa.Table(
    "messenger_admin_inspections",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("chat_id", uuid_type),
    sa.Column("actor_user_id", uuid_type),
    sa.Column("reason", sa.Text()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("expires_at", sa.DateTime(timezone=True)),
    sa.Column("last_accessed_at", sa.DateTime(timezone=True)),
    sa.Column("revoked_at", sa.DateTime(timezone=True)),
)

auth_invitations = sa.Table(
    "auth_invitations",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("user_id", uuid_type),
    sa.Column("invited_by_user_id", uuid_type),
    sa.Column("token_hash", sa.String(64)),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("expires_at", sa.DateTime(timezone=True)),
    sa.Column("accepted_at", sa.DateTime(timezone=True)),
    sa.Column("revoked_at", sa.DateTime(timezone=True)),
)

auth_sessions = sa.Table(
    "auth_sessions",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("user_id", uuid_type),
    sa.Column("parent_session_id", uuid_type, nullable=True),
    sa.Column("refresh_token_hash", sa.String(64)),
    sa.Column("client_kind", sa.String(16), nullable=False, server_default="desktop"),
    sa.Column("admin_mode_enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
    sa.Column("csrf_token_hash", sa.String(64), nullable=True),
    sa.Column("device_label", sa.String(160)),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("expires_at", sa.DateTime(timezone=True)),
    sa.Column("last_seen_at", sa.DateTime(timezone=True)),
    sa.Column("revoked_at", sa.DateTime(timezone=True)),
)

auth_totp_factors = sa.Table(
    "auth_totp_factors",
    metadata,
    sa.Column("user_id", uuid_type, primary_key=True),
    sa.Column("secret_ciphertext", sa.Text()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("confirmed_at", sa.DateTime(timezone=True)),
    sa.Column("last_used_step", sa.BigInteger()),
)

auth_password_resets = sa.Table(
    "auth_password_resets",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("user_id", uuid_type),
    sa.Column("issued_by_user_id", uuid_type),
    sa.Column("token_hash", sa.String(64)),
    sa.Column("reset_totp", sa.Boolean()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("expires_at", sa.DateTime(timezone=True)),
    sa.Column("consumed_at", sa.DateTime(timezone=True)),
    sa.Column("revoked_at", sa.DateTime(timezone=True)),
)

chats = sa.Table(
    "messenger_chats",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("kind", sa.String(24)),
    sa.Column("direct_key", sa.String(73)),
    sa.Column("description", sa.Text()),
    sa.Column("avatar_icon_key", sa.String(24)),
    sa.Column("title", sa.String(240)),
    sa.Column("context_type", sa.String(32)),
    sa.Column("context_id", uuid_type),
    sa.Column("created_by_user_id", uuid_type),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
    sa.Column("deleted_at", sa.DateTime(timezone=True)),
    sa.Column("deleted_by_user_id", uuid_type),
)

chat_members = sa.Table(
    "messenger_chat_members",
    metadata,
    sa.Column("chat_id", uuid_type, primary_key=True),
    sa.Column("user_id", uuid_type, primary_key=True),
    sa.Column("member_role", sa.String(16)),
    sa.Column("permissions", postgresql.JSONB()),
    sa.Column("joined_at", sa.DateTime(timezone=True)),
    sa.Column("history_visible_from", sa.DateTime(timezone=True)),
    sa.Column("muted_until", sa.DateTime(timezone=True)),
    # Kept when the object is edited: its own participant list does not name them.
    sa.Column("added_manually", sa.Boolean(), server_default=sa.false()),
)

messages = sa.Table(
    "messenger_messages",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("chat_id", uuid_type),
    sa.Column("author_user_id", uuid_type),
    sa.Column("reply_to_message_id", uuid_type),
    sa.Column("revision", sa.Integer()),
    sa.Column("mention_user_ids", postgresql.JSONB()),
    sa.Column("body", sa.Text()),
    sa.Column("entities", postgresql.JSONB(), server_default="[]"),
    sa.Column("reply_quote", postgresql.JSONB()),
    sa.Column("forwarded", postgresql.JSONB()),
    sa.Column("zoom_meeting_id", uuid_type),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("edited_at", sa.DateTime(timezone=True)),
    sa.Column("deleted_at", sa.DateTime(timezone=True)),
    sa.Column("system_kind", sa.String(32)),
    sa.Column("system_target_user_id", uuid_type),
)

message_receipts = sa.Table(
    "messenger_message_receipts",
    metadata,
    sa.Column("message_id", uuid_type, primary_key=True),
    sa.Column("user_id", uuid_type, primary_key=True),
    sa.Column("delivered_at", sa.DateTime(timezone=True)),
    sa.Column("read_at", sa.DateTime(timezone=True)),
)

message_reactions = sa.Table(
    "messenger_message_reactions",
    metadata,
    sa.Column("message_id", uuid_type, primary_key=True),
    sa.Column("user_id", uuid_type, primary_key=True),
    sa.Column("emoji", sa.String(8), primary_key=True),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

pinned_messages = sa.Table(
    "messenger_pinned_messages",
    metadata,
    sa.Column("message_id", uuid_type, primary_key=True),
    sa.Column("chat_id", uuid_type),
    sa.Column("pinned_by_user_id", uuid_type),
    sa.Column("pinned_at", sa.DateTime(timezone=True)),
    sa.Column("protected", sa.Boolean(), server_default=sa.false()),
)

pin_dismissals = sa.Table(
    "messenger_pin_dismissals", metadata,
    sa.Column("message_id", uuid_type, primary_key=True),
    sa.Column("user_id", uuid_type, primary_key=True),
    sa.Column("pinned_at", sa.DateTime(timezone=True), nullable=False),
)

attachments = sa.Table(
    "workspace_attachments",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("owner_type", sa.String(32)),
    sa.Column("owner_id", uuid_type),
    sa.Column("file_name", sa.String(255)),
    sa.Column("content_type", sa.String(160)),
    sa.Column("byte_size", sa.BigInteger()),
    sa.Column("sha256", sa.String(64)),
    sa.Column("storage_key", sa.String(500)),
    sa.Column("uploaded_by_user_id", uuid_type),
    sa.Column("document_role", sa.String(24)),
    sa.Column("media_kind", sa.String(16)),
    sa.Column("media_duration_ms", sa.Integer()),
    sa.Column("image_width", sa.Integer()),
    sa.Column("image_height", sa.Integer()),
    sa.Column("media_codec", sa.String(32)),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

message_versions = sa.Table(
    "messenger_message_versions",
    metadata,
    sa.Column("id", sa.BigInteger(), primary_key=True),
    sa.Column("message_id", uuid_type),
    sa.Column("body", sa.Text()),
    sa.Column("entities", postgresql.JSONB(), server_default="[]"),
    sa.Column("mention_user_ids", postgresql.JSONB()),
    sa.Column("actor_user_id", uuid_type),
    sa.Column("change_reason", sa.Text()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

tasks = sa.Table(
    "tasks",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("title", sa.String(240)),
    sa.Column("description", sa.Text()),
    sa.Column("status", sa.String(24)),
    sa.Column("priority", sa.String(16)),
    sa.Column("author_user_id", uuid_type),
    sa.Column("primary_assignee_user_id", uuid_type),
    sa.Column("parent_task_id", uuid_type),
    sa.Column("cycle_id", uuid_type),
    sa.Column("cycle_occurrence_key", sa.String(96)),
    sa.Column("project_key", sa.String(240)),
    sa.Column("project_hub_project_id", uuid_type),
    sa.Column("starts_at", sa.DateTime(timezone=True)),
    sa.Column("due_at", sa.DateTime(timezone=True)),
    sa.Column("result_text", sa.Text()),
    sa.Column("source_message_id", uuid_type),
    sa.Column("calendar_event_id", uuid_type),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

task_plans = sa.Table(
    "task_plans", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("title", sa.String(240)),
    sa.Column("kind", sa.String(24)),
    sa.Column("period_start", sa.Date()),
    sa.Column("period_end", sa.Date()),
    sa.Column("owner_user_id", uuid_type),
    sa.Column("status", sa.String(16)),
    sa.Column("created_by_user_id", uuid_type),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

task_plan_links = sa.Table(
    "task_plan_links", metadata,
    sa.Column("plan_id", uuid_type, primary_key=True),
    sa.Column("task_id", uuid_type, primary_key=True),
    sa.Column("linked_by_user_id", uuid_type),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

employee_efficiency_methodologies = sa.Table(
    "employee_efficiency_methodologies",
    metadata,
    sa.Column("version", sa.String(32), primary_key=True),
    sa.Column("timezone", sa.String(64)),
    sa.Column("tracking_started_at", sa.DateTime(timezone=True)),
    sa.Column("rules", postgresql.JSONB()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

task_efficiency_events = sa.Table(
    "task_efficiency_events",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("task_id", uuid_type),
    sa.Column("event_type", sa.String(48)),
    sa.Column("occurred_at", sa.DateTime(timezone=True)),
    sa.Column("actor_user_id", uuid_type),
    sa.Column("assignee_user_id", uuid_type),
    sa.Column("due_at", sa.DateTime(timezone=True)),
    sa.Column("old_value", postgresql.JSONB()),
    sa.Column("new_value", postgresql.JSONB()),
    sa.Column("reason_code", sa.String(48)),
    sa.Column("reason_text", sa.Text()),
    sa.Column("metadata", postgresql.JSONB()),
    sa.Column("methodology_version", sa.String(32)),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

employee_efficiency_snapshots = sa.Table(
    "employee_efficiency_snapshots",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("user_id", uuid_type),
    sa.Column("snapshot_date", sa.Date()),
    sa.Column("period", sa.String(7)),
    sa.Column("percentage", sa.Numeric(7, 3)),
    sa.Column("on_time_count", sa.Integer()),
    sa.Column("eligible_count", sa.Integer()),
    sa.Column("overdue_count", sa.Integer()),
    sa.Column("methodology_version", sa.String(32)),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

task_cycles = sa.Table(
    "tasks_cycles",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("title", sa.String(240)),
    sa.Column("schedule_kind", sa.String(24)),
    sa.Column("schedule_config", postgresql.JSONB()),
    sa.Column("timezone", sa.String(64)),
    sa.Column("next_run_at", sa.DateTime(timezone=True)),
    sa.Column("is_enabled", sa.Boolean()),
    sa.Column("created_by_user_id", uuid_type),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

task_participants = sa.Table(
    "tasks_participants",
    metadata,
    sa.Column("task_id", uuid_type, primary_key=True),
    sa.Column("user_id", uuid_type, primary_key=True),
    sa.Column("participant_role", sa.String(24), primary_key=True),
)

task_deadline_requests = sa.Table(
    "task_deadline_requests",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("task_id", uuid_type),
    sa.Column("message_id", uuid_type),
    sa.Column("requester_user_id", uuid_type),
    sa.Column("old_due_at", sa.DateTime(timezone=True)),
    sa.Column("proposed_due_at", sa.DateTime(timezone=True)),
    sa.Column("reason", sa.Text()),
    sa.Column("status", sa.String(16)),
    sa.Column("decided_by_user_id", uuid_type),
    sa.Column("decided_at", sa.DateTime(timezone=True)),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

task_checklist_items = sa.Table(
    "task_checklist_items",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("task_id", uuid_type),
    sa.Column("title", sa.String(500)),
    sa.Column("is_completed", sa.Boolean()),
    sa.Column("sort_order", sa.Integer()),
    sa.Column("created_by_user_id", uuid_type),
    sa.Column("completed_by_user_id", uuid_type),
    sa.Column("completed_at", sa.DateTime(timezone=True)),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

task_comments = sa.Table(
    "task_comments",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("task_id", uuid_type),
    sa.Column("author_user_id", uuid_type),
    sa.Column("body", sa.Text()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("edited_at", sa.DateTime(timezone=True)),
)

task_comment_reactions = sa.Table(
    "task_comment_reactions",
    metadata,
    sa.Column("comment_id", uuid_type, primary_key=True),
    sa.Column("user_id", uuid_type, primary_key=True),
    sa.Column("emoji", sa.String(16), primary_key=True),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

task_dependencies = sa.Table(
    "task_dependencies",
    metadata,
    sa.Column("task_id", uuid_type, primary_key=True),
    sa.Column("depends_on_task_id", uuid_type, primary_key=True),
    sa.Column("dependency_kind", sa.String(24)),
    sa.Column("created_by_user_id", uuid_type),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

approval_templates = sa.Table(
    "approval_templates",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("template_key", sa.String(96)),
    sa.Column("name", sa.String(240)),
    sa.Column("request_kind", sa.String(32)),
    sa.Column("version", sa.Integer()),
    sa.Column("status", sa.String(16)),
    sa.Column("form_schema", postgresql.JSONB()),
    sa.Column("created_by_user_id", uuid_type),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("published_at", sa.DateTime(timezone=True)),
)

approval_nodes = sa.Table(
    "approval_nodes",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("template_id", uuid_type),
    sa.Column("node_key", sa.String(96)),
    sa.Column("kind", sa.String(24)),
    sa.Column("title", sa.String(240)),
    sa.Column("config", postgresql.JSONB()),
    sa.Column("position_x", sa.Float()),
    sa.Column("position_y", sa.Float()),
)

approval_edges = sa.Table(
    "approval_edges",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("template_id", uuid_type),
    sa.Column("source_node_key", sa.String(96)),
    sa.Column("target_node_key", sa.String(96)),
    sa.Column("outcome", sa.String(32)),
    sa.Column("label", sa.String(160)),
    sa.Column("condition", postgresql.JSONB()),
    sa.Column("sort_order", sa.Integer()),
)

approval_requests = sa.Table(
    "approval_requests",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("template_id", uuid_type),
    sa.Column("requester_user_id", uuid_type),
    sa.Column("responsible_user_id", uuid_type),
    sa.Column("title", sa.String(240)),
    sa.Column("payload", postgresql.JSONB()),
    sa.Column("status", sa.String(24)),
    sa.Column("active_node_keys", postgresql.JSONB()),
    sa.Column("actor_overrides", postgresql.JSONB()),
    sa.Column("source_task_id", uuid_type),
    sa.Column("calendar_event_id", uuid_type),
    sa.Column("current_version", sa.Integer()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
    sa.Column("finished_at", sa.DateTime(timezone=True)),
)

approval_request_versions = sa.Table(
    "approval_request_versions",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("request_id", uuid_type),
    sa.Column("version", sa.Integer()),
    sa.Column("title", sa.String(240)),
    sa.Column("payload", postgresql.JSONB()),
    sa.Column("attachment_ids", postgresql.JSONB()),
    sa.Column("edited_by_user_id", uuid_type),
    sa.Column("change_reason", sa.String(48)),
    sa.Column("change_comment", sa.Text()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

approval_actions = sa.Table(
    "approval_actions",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("request_id", uuid_type),
    sa.Column("node_key", sa.String(96)),
    sa.Column("actor_user_id", uuid_type),
    sa.Column("delegated_to_user_id", uuid_type),
    sa.Column("action", sa.String(24)),
    sa.Column("comment", sa.Text()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

approval_deadline_events = sa.Table(
    "approval_deadline_events",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("request_id", uuid_type),
    sa.Column("recipient_user_id", uuid_type),
    sa.Column("node_key", sa.String(96)),
    sa.Column("event_type", sa.String(32)),
    sa.Column("recipient_role", sa.String(32)),
    sa.Column("threshold_hours", sa.Integer()),
    sa.Column("deadline_at", sa.DateTime(timezone=True)),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

workspace_projects = sa.Table(
    "workspace_projects",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("code", sa.String(48)),
    sa.Column("title", sa.String(240)),
    sa.Column("description", sa.Text()),
    sa.Column("manager_user_id", uuid_type),
    sa.Column("start_date", sa.Date()),
    sa.Column("end_date", sa.Date()),
    sa.Column("budget", sa.BigInteger()),
    sa.Column("spent_budget", sa.BigInteger()),
    sa.Column("currency", sa.String(3)),
    sa.Column("status", sa.String(24)),
    sa.Column("stage", sa.String(24)),
    sa.Column("created_by_user_id", uuid_type),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

project_hub_projects = sa.Table(
    "project_hub_projects", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("code", sa.String(48)),
    sa.Column("title", sa.String(240)),
    sa.Column("description", sa.Text()),
    sa.Column("payment_approver_user_ids", postgresql.JSONB()),
    sa.Column("manager_user_id", uuid_type),
    sa.Column("start_date", sa.Date()),
    sa.Column("end_date", sa.Date()),
    sa.Column("budget", sa.BigInteger()),
    sa.Column("currency", sa.String(3)),
    sa.Column("access_status", sa.String(16)),
    sa.Column("lifecycle_status", sa.String(16)),
    sa.Column("created_by_user_id", uuid_type),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

project_hub_portfolio_viewers = sa.Table(
    "project_hub_portfolio_viewers",
    metadata,
    sa.Column("user_id", uuid_type, primary_key=True),
    sa.Column("granted_by_user_id", uuid_type),
    sa.Column("granted_at", sa.DateTime(timezone=True)),
)


project_hub_people = sa.Table(
    "project_hub_people", metadata,
    sa.Column("project_id", uuid_type, primary_key=True),
    sa.Column("user_id", uuid_type, primary_key=True),
    sa.Column("kind", sa.String(16), primary_key=True),
    sa.Column("sort_order", sa.Integer()),
)

project_hub_workstreams = sa.Table(
    "project_hub_workstreams", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("project_id", uuid_type),
    sa.Column("title", sa.String(240)),
    sa.Column("description", sa.Text()),
    sa.Column("start_date", sa.Date()),
    sa.Column("end_date", sa.Date()),
    sa.Column("sort_order", sa.Integer()),
    sa.Column("created_by_user_id", uuid_type),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

project_hub_items = sa.Table(
    "project_hub_items", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("project_id", uuid_type),
    sa.Column("workstream_id", uuid_type),
    sa.Column("kind", sa.String(16)),
    sa.Column("schedule_pending", sa.Boolean()),
    sa.Column("title", sa.String(240)),
    sa.Column("description", sa.Text()),
    sa.Column("starts_at", sa.DateTime(timezone=True)),
    sa.Column("due_at", sa.DateTime(timezone=True)),
    sa.Column("budget", sa.BigInteger()),
    sa.Column("status", sa.String(16)),
    sa.Column("calendar_event_id", uuid_type),
    sa.Column("created_by_user_id", uuid_type),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

project_hub_item_assignees = sa.Table(
    "project_hub_item_assignees", metadata,
    sa.Column("item_id", uuid_type, primary_key=True),
    sa.Column("user_id", uuid_type, primary_key=True),
)

project_hub_item_actions = sa.Table(
    "project_hub_item_actions", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("item_id", uuid_type),
    sa.Column("actor_user_id", uuid_type),
    sa.Column("action", sa.String(16)),
    sa.Column("from_status", sa.String(16)),
    sa.Column("to_status", sa.String(16)),
    sa.Column("comment", sa.Text()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

project_hub_requests = sa.Table(
    "project_hub_requests", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("project_id", uuid_type),
    sa.Column("item_id", uuid_type),
    sa.Column("title", sa.String(240)),
    sa.Column("purpose", sa.Text()),
    sa.Column("amount", sa.BigInteger()),
    sa.Column("currency", sa.String(3)),
    sa.Column("status", sa.String(16)),
    sa.Column("approver_ids", postgresql.JSONB()),
    sa.Column("current_step", sa.Integer()),
    sa.Column("approval_due_at", sa.DateTime(timezone=True)),
    sa.Column("requester_user_id", uuid_type),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

project_hub_request_actions = sa.Table(
    "project_hub_request_actions", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("request_id", uuid_type),
    sa.Column("actor_user_id", uuid_type),
    sa.Column("action", sa.String(16)),
    sa.Column("step", sa.Integer()),
    sa.Column("comment", sa.Text()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

project_stage_actions = sa.Table(
    "project_stage_actions",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("project_id", uuid_type),
    sa.Column("actor_user_id", uuid_type),
    sa.Column("from_stage", sa.String(24)),
    sa.Column("to_stage", sa.String(24)),
    sa.Column("action", sa.String(24)),
    sa.Column("comment", sa.Text()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

trip_requests = sa.Table(
    "trip_requests",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("requester_user_id", uuid_type),
    sa.Column("workflow_version", sa.Integer()),
    sa.Column("hr_processing_required", sa.Boolean()),
    sa.Column("hr_processor_user_id", uuid_type),
    sa.Column("resolution_actor_user_id", uuid_type),
    sa.Column("resolution_at", sa.DateTime(timezone=True)),
    sa.Column("resolution_snapshot", postgresql.JSONB()),
    sa.Column("resolved_brief_key", sa.String(300)),
    sa.Column("resolved_brief_sha256", sa.String(64)),
    sa.Column("order_series", sa.String(24)),
    sa.Column("order_purpose", sa.Text()),
    sa.Column("order_manually_registered", sa.Boolean()),
    sa.Column("order_revision_stage", sa.String(16)),
    sa.Column("order_revision_snapshot", postgresql.JSONB()),
    sa.Column("deputy_approver_user_id", uuid_type),
    sa.Column("deleted_at", sa.DateTime(timezone=True)),
    sa.Column("purpose", sa.Text()),
    sa.Column("destination", sa.String(240)),
    sa.Column("start_date", sa.Date()),
    sa.Column("end_date", sa.Date()),
    sa.Column("brief_text", sa.Text()),
    sa.Column("brief_format", sa.String(16)),
    sa.Column("brief_font_size", sa.Integer()),
    sa.Column("brief_font_weight", sa.String(8)),
    sa.Column("expense_source", sa.String(300)),
    sa.Column("brief_attachment_key", sa.String(300)),
    sa.Column("brief_attachment_name", sa.String(240)),
    sa.Column("brief_attachment_type", sa.String(100)),
    sa.Column("brief_attachment_size", sa.Integer()),
    sa.Column("brief_attachment_sha256", sa.String(64)),
    sa.Column("original_signature_confirmed_at", sa.DateTime(timezone=True)),
    sa.Column("employee_signature_key", sa.String(300)),
    sa.Column("employee_signature_sha256", sa.String(64)),
    sa.Column("signed_brief_key", sa.String(300)),
    sa.Column("signed_brief_sha256", sa.String(64)),
    sa.Column("order_pdf_key", sa.String(300)),
    sa.Column("order_pdf_sha256", sa.String(64)),
    sa.Column("order_number", sa.String(40)),
    sa.Column("order_year", sa.Integer()),
    sa.Column("order_sequence", sa.Integer()),
    sa.Column("order_signer_user_id", uuid_type),
    sa.Column("order_issued_at", sa.DateTime(timezone=True)),
    sa.Column("stage", sa.String(32)),
    sa.Column("status", sa.String(24)),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
    sa.Column("finished_at", sa.DateTime(timezone=True)),
)

trip_order_counters = sa.Table(
    "trip_order_counters",
    metadata,
    sa.Column("year", sa.Integer(), primary_key=True),
    sa.Column("last_sequence", sa.Integer()),
)

trip_order_registrations = sa.Table(
    "trip_order_registrations", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("request_id", uuid_type),
    sa.Column("order_year", sa.Integer()),
    sa.Column("order_number", sa.String(40)),
    sa.Column("order_series", sa.String(24)),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

trip_document_revisions = sa.Table(
    "trip_document_revisions", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("request_id", uuid_type),
    sa.Column("actor_user_id", uuid_type),
    sa.Column("kind", sa.String(16)),
    sa.Column("storage_key", sa.String(300)),
    sa.Column("sha256", sa.String(64)),
    sa.Column("facts", postgresql.JSONB()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

trip_request_employees = sa.Table(
    "trip_request_employees",
    metadata,
    sa.Column("request_id", uuid_type, primary_key=True),
    sa.Column("user_id", uuid_type, primary_key=True),
)

trip_request_actions = sa.Table(
    "trip_request_actions",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("request_id", uuid_type),
    sa.Column("actor_user_id", uuid_type),
    sa.Column("from_stage", sa.String(32)),
    sa.Column("to_stage", sa.String(32)),
    sa.Column("action", sa.String(24)),
    sa.Column("comment", sa.Text()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

absence_requests = sa.Table(
    "absence_requests",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("requester_user_id", uuid_type),
    sa.Column("direct_manager_user_id", uuid_type),
    sa.Column("kind", sa.String(32)),
    sa.Column("reason", sa.Text()),
    sa.Column("starts_at", sa.DateTime(timezone=True)),
    sa.Column("ends_at", sa.DateTime(timezone=True)),
    sa.Column("status", sa.String(24)),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

absence_request_actions = sa.Table(
    "absence_request_actions",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("request_id", uuid_type),
    sa.Column("actor_user_id", uuid_type),
    sa.Column("action", sa.String(24)),
    sa.Column("comment", sa.Text()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

leave_requests = sa.Table(
    "leave_requests",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("requester_user_id", uuid_type),
    sa.Column("application_text", sa.Text()),
    sa.Column("application_key", sa.String(240)),
    sa.Column("application_sha256", sa.String(64)),
    sa.Column("requested_starts_on", sa.Date()),
    sa.Column("requested_ends_on", sa.Date()),
    sa.Column("starts_on", sa.Date()),
    sa.Column("ends_on", sa.Date()),
    sa.Column("work_year_starts_on", sa.Date()),
    sa.Column("work_year_ends_on", sa.Date()),
    sa.Column("calendar_days", sa.SmallInteger()),
    sa.Column("paid_days", sa.SmallInteger()),
    sa.Column("tenure_additional_days", sa.SmallInteger()),
    sa.Column("organization_employment_date", sa.Date()),
    sa.Column("order_clause_1", sa.Text()),
    sa.Column("order_clause_2", sa.Text()),
    sa.Column("order_clause_3", sa.Text()),
    sa.Column("return_on", sa.Date()),
    sa.Column("accounting_officer", sa.String(200)),
    sa.Column("order_employee_name", sa.String(200)),
    sa.Column("order_job_title", sa.String(240)),
    sa.Column("order_signer_name", sa.String(200)),
    sa.Column("status", sa.String(24)),
    sa.Column("order_number", sa.String(40)),
    sa.Column("order_year", sa.Integer()),
    sa.Column("order_key", sa.String(240)),
    sa.Column("order_sha256", sa.String(64)),
    sa.Column("signed_by_user_id", uuid_type),
    sa.Column("approved_at", sa.DateTime(timezone=True)),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

leave_request_actions = sa.Table(
    "leave_request_actions",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("request_id", uuid_type),
    sa.Column("actor_user_id", uuid_type),
    sa.Column("from_status", sa.String(24)),
    sa.Column("to_status", sa.String(24)),
    sa.Column("action", sa.String(24)),
    sa.Column("comment", sa.Text()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

feed_posts = sa.Table(
    "feed_posts",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("author_user_id", uuid_type),
    sa.Column("title", sa.String(240)),
    sa.Column("body", sa.Text()),
    sa.Column("is_pinned", sa.Boolean()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
    sa.Column("system_kind", sa.String(32)),
    sa.Column("birthday_user_id", uuid_type),
    sa.Column("birthday_year", sa.SmallInteger()),
    sa.Column("deleted_at", sa.DateTime(timezone=True)),
    sa.Column("deleted_by_user_id", uuid_type),
)

feed_comments = sa.Table(
    "feed_comments",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("post_id", uuid_type),
    sa.Column("author_user_id", uuid_type),
    sa.Column("parent_comment_id", uuid_type),
    sa.Column("body", sa.Text()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

feed_comment_reactions = sa.Table(
    "feed_comment_reactions",
    metadata,
    sa.Column("comment_id", uuid_type, primary_key=True),
    sa.Column("user_id", uuid_type, primary_key=True),
    sa.Column("emoji", sa.String(16), primary_key=True),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

feed_reactions = sa.Table(
    "feed_reactions",
    metadata,
    sa.Column("post_id", uuid_type, primary_key=True),
    sa.Column("user_id", uuid_type, primary_key=True),
    sa.Column("kind", sa.String(16)),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

calendar_events = sa.Table(
    "calendar_events",
    metadata,
    sa.Column("color", sa.String(7)),
    sa.Column("icon_key", sa.String(24)),
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("organizer_user_id", uuid_type),
    sa.Column("trip_request_id", uuid_type),
    sa.Column("project_id", uuid_type),
    sa.Column("workstream_id", uuid_type),
    sa.Column("project_item_id", uuid_type),
    sa.Column("title", sa.String(240)),
    sa.Column("description", sa.Text()),
    sa.Column("event_type", sa.String(24)),
    sa.Column("starts_at", sa.DateTime(timezone=True)),
    sa.Column("ends_at", sa.DateTime(timezone=True)),
    sa.Column("all_day", sa.Boolean()),
    sa.Column("location", sa.String(240)),
    sa.Column("status", sa.String(16)),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

calendar_event_attendees = sa.Table(
    "calendar_event_attendees",
    metadata,
    sa.Column("event_id", uuid_type, primary_key=True),
    sa.Column("user_id", uuid_type, primary_key=True),
    sa.Column("status", sa.String(16)),
    sa.Column("responded_at", sa.DateTime(timezone=True)),
)

chat_dismissals = sa.Table(
    "messenger_chat_dismissals", metadata,
    sa.Column("chat_id", uuid_type, primary_key=True),
    sa.Column("user_id", uuid_type, primary_key=True),
    sa.Column("dismissed_at", sa.DateTime(timezone=True)),
)

workspace_notifications = sa.Table(
    "workspace_notifications",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("user_id", uuid_type),
    sa.Column("event_key", sa.String(320)),
    sa.Column("kind", sa.String(24)),
    sa.Column("priority", sa.String(16)),
    sa.Column("title", sa.String(240)),
    sa.Column("body", sa.Text()),
    sa.Column("section", sa.String(32)),
    sa.Column("entity_id", uuid_type),
    sa.Column("requires_action", sa.Boolean()),
    sa.Column("is_reminder", sa.Boolean()),
    sa.Column("occurred_at", sa.DateTime(timezone=True)),
    sa.Column("read_at", sa.DateTime(timezone=True)),
    sa.Column("resolved_at", sa.DateTime(timezone=True)),
    sa.Column("desktop_delivered_at", sa.DateTime(timezone=True)),
    sa.Column("dismissed_at", sa.DateTime(timezone=True)),
)

workspace_notification_preferences = sa.Table(
    "workspace_notification_preferences",
    metadata,
    sa.Column("user_id", uuid_type, primary_key=True),
    sa.Column("feed_enabled", sa.Boolean()),
    sa.Column("sound_enabled", sa.Boolean()),
    sa.Column("sound_volume", sa.SmallInteger()),
    sa.Column("desktop_enabled", sa.Boolean()),
    sa.Column("messages_enabled", sa.Boolean()),
    sa.Column("tasks_enabled", sa.Boolean()),
    sa.Column("approvals_enabled", sa.Boolean()),
    sa.Column("trips_enabled", sa.Boolean()),
    sa.Column("calendar_enabled", sa.Boolean()),
    sa.Column("absences_enabled", sa.Boolean()),
    sa.Column("zoom_enabled", sa.Boolean()),
    sa.Column("reminders_enabled", sa.Boolean()),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

support_requests = sa.Table(
    "workspace_support_requests",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("author_user_id", uuid_type),
    sa.Column("category", sa.String(24)),
    sa.Column("subject", sa.String(160)),
    sa.Column("body", sa.Text()),
    sa.Column("status", sa.String(24)),
    sa.Column("resolution_code", sa.String(40)),
    sa.Column("response_unread", sa.Boolean()),
    sa.Column("latest_response_tone", sa.String(16)),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
    sa.Column("resolved_at", sa.DateTime(timezone=True)),
)

support_request_messages = sa.Table(
    "workspace_support_request_messages",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("request_id", uuid_type),
    sa.Column("author_user_id", uuid_type),
    sa.Column("kind", sa.String(24)),
    sa.Column("body", sa.Text()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

# HR service-tenure records deliberately live outside ``core_users``: an employee's
# account can be archived without losing statutory personnel history.
hr_settings = sa.Table(
    "hr_settings", metadata,
    sa.Column("id", sa.Integer(), primary_key=True),
    sa.Column("hr_user_id", uuid_type),
    sa.Column("chair_user_id", uuid_type),
    sa.Column("accountant_user_id", uuid_type),
    sa.Column("updated_by_user_id", uuid_type),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
    sa.Column("leave_tenure_rules", sa.JSON()),
)

hr_employee_profiles = sa.Table(
    "hr_employee_profiles", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("user_id", uuid_type, unique=True),
    sa.Column("full_name", sa.String(200)),
    sa.Column("job_title", sa.String(160)),
    sa.Column("import_key", sa.String(200), unique=True),
    sa.Column("employment_date", sa.Date()),
    sa.Column("service_anchor_date", sa.Date()),
    sa.Column("service_years", sa.Integer()),
    sa.Column("service_months", sa.Integer()),
    sa.Column("service_days", sa.Integer()),
    sa.Column("service_reason", sa.Text()),
    sa.Column("employment_status", sa.String(24)),
    sa.Column("terminated_on", sa.Date()),
    sa.Column("termination_reason", sa.Text()),
    sa.Column("hidden_after_year", sa.Boolean()),
    sa.Column("created_by_user_id", uuid_type),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

hr_service_history = sa.Table(
    "hr_service_history", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("profile_id", uuid_type),
    sa.Column("actor_user_id", uuid_type),
    sa.Column("service_anchor_date", sa.Date()),
    sa.Column("service_years", sa.Integer()),
    sa.Column("service_months", sa.Integer()),
    sa.Column("service_days", sa.Integer()),
    sa.Column("reason", sa.Text()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

recognition_settings = sa.Table(
    "employee_recognition_settings", metadata,
    sa.Column("id", sa.Integer(), primary_key=True),
    sa.Column("active_task_count_visible", sa.Boolean()),
    sa.Column("updated_by_user_id", uuid_type),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

employee_rewards = sa.Table(
    "employee_rewards", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("recipient_user_id", uuid_type),
    sa.Column("issuer_user_id", uuid_type),
    sa.Column("icon_key", sa.String(32)),
    sa.Column("title", sa.String(100)),
    sa.Column("description", sa.Text()),
    sa.Column("context_note", sa.String(240)),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

hr_monthly_registers = sa.Table(
    "hr_monthly_registers", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("period", sa.String(7)),
    sa.Column("version", sa.Integer()),
    sa.Column("status", sa.String(32)),
    sa.Column("created_by_user_id", uuid_type),
    sa.Column("submitted_at", sa.DateTime(timezone=True)),
    sa.Column("approved_at", sa.DateTime(timezone=True)),
    sa.Column("accounted_at", sa.DateTime(timezone=True)),
    sa.Column("return_comment", sa.Text()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

hr_monthly_register_items = sa.Table(
    "hr_monthly_register_items", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("register_id", uuid_type),
    sa.Column("user_id", uuid_type),
    sa.Column("full_name", sa.String(200)),
    sa.Column("job_title", sa.String(160)),
    sa.Column("service_years", sa.Integer()),
    sa.Column("service_months", sa.Integer()),
    sa.Column("service_days", sa.Integer()),
    sa.Column("allowance_percent", sa.Numeric(5, 2)),
)

zoom_meetings = sa.Table(
    "zoom_meetings",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("organizer_user_id", uuid_type),
    sa.Column("organizer_display_name", sa.String(240)),
    sa.Column("topic", sa.String(200)),
    sa.Column("description", sa.Text()),
    sa.Column("starts_at", sa.DateTime(timezone=True)),
    sa.Column("ends_at", sa.DateTime(timezone=True)),
    sa.Column("duration_minutes", sa.Integer()),
    sa.Column("timezone", sa.String(64)),
    sa.Column("zoom_meeting_id", sa.String(64)),
    sa.Column("join_url", sa.Text()),
    sa.Column("passcode", sa.String(64)),
    sa.Column("status", sa.String(24)),
    sa.Column("source", sa.String(16)),
    sa.Column("reminders_enabled", sa.Boolean()),
    sa.Column("messenger_invitations_enabled", sa.Boolean()),
    sa.Column("technical_error", sa.String(120)),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

zoom_meeting_participants = sa.Table(
    "zoom_meeting_participants",
    metadata,
    sa.Column("meeting_id", uuid_type, primary_key=True),
    sa.Column("user_id", uuid_type, primary_key=True),
    sa.Column("response", sa.String(16)),
    sa.Column("invitation_message_id", uuid_type),
)

ai_referent_letters = sa.Table(
    "ai_referent_letters",
    metadata,
    sa.Column("is_mailing", sa.Boolean(), nullable=False, server_default=sa.false()),
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("outgoing_number", sa.Integer()),
    sa.Column("year_suffix", sa.String(2)),
    sa.Column("subject", sa.String(300)),
    sa.Column("recipient_organization", sa.String(300)),
    sa.Column("recipient_address", sa.String(500)),
    sa.Column("route", sa.String(16)),
    sa.Column("note", sa.Text()),
    sa.Column("status", sa.String(32)),
    sa.Column("workflow_kind", sa.String(16)),
    sa.Column("source", sa.String(24)),
    sa.Column("created_by_user_id", uuid_type),
    sa.Column("reviewer_user_id", uuid_type),
    sa.Column("reviewer_key", sa.String(32)),
    sa.Column("final_reviewer_user_id", uuid_type),
    sa.Column("final_reviewer_key", sa.String(32)),
    sa.Column("initial_reviewer_user_id", uuid_type),
    sa.Column("initial_reviewer_key", sa.String(32)),
    sa.Column("delivery_error", sa.Text()),
    sa.Column("legacy_id", sa.String(128)),
    sa.Column("final_pdf_file_id", uuid_type),
    sa.Column("revision", sa.Integer()),
    sa.Column("sent_at", sa.DateTime(timezone=True)),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

ai_referent_document_checks = sa.Table(
    "ai_referent_document_checks",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("user_id", uuid_type),
    sa.Column("sha256", sa.String(64)),
    sa.Column("workflow_kind", sa.String(16)),
    sa.Column("configuration_revision", sa.Integer()),
    sa.Column("file_name", sa.String(500)),
    sa.Column("storage_key", sa.String(1000)),
    sa.Column("status", sa.String(16)),
    sa.Column("reviewer_keys", postgresql.JSONB()),
    sa.Column("detail", sa.Text()),
    sa.Column("claimed_by", sa.String(128)),
    sa.Column("lease_token", uuid_type),
    sa.Column("lease_until", sa.DateTime(timezone=True)),
    sa.Column("attempt_count", sa.Integer()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

ai_referent_comment_audio = sa.Table(
    "ai_referent_comment_audio",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("letter_id", uuid_type),
    sa.Column("user_id", uuid_type),
    sa.Column("revision", sa.Integer()),
    sa.Column("storage_key", sa.String(1000)),
    sa.Column("content_type", sa.String(120)),
    sa.Column("byte_size", sa.BigInteger()),
    sa.Column("duration_ms", sa.Integer()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

ai_referent_number_counters = sa.Table(
    "ai_referent_number_counters",
    metadata,
    sa.Column("year_suffix", sa.String(2), primary_key=True),
    sa.Column("last_number", sa.Integer()),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

ai_referent_offline_number_reservations = sa.Table(
    "ai_referent_offline_number_reservations",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("agent_id", sa.String(128), nullable=False),
    sa.Column("year_suffix", sa.String(2), nullable=False),
    sa.Column("first_number", sa.Integer(), nullable=False),
    sa.Column("last_number", sa.Integer(), nullable=False),
    sa.Column("valid_until", sa.DateTime(timezone=True), nullable=False),
    sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
)

ai_referent_authority = sa.Table(
    "ai_referent_authority",
    metadata,
    sa.Column("id", sa.Integer(), primary_key=True),
    sa.Column("agent_id", sa.String(128), nullable=False),
    sa.Column("epoch", uuid_type, nullable=False),
    sa.Column("mode", sa.String(24), nullable=False),
    sa.Column("lease_until", sa.DateTime(timezone=True), nullable=False),
    sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
)

ai_referent_offline_rights_snapshots = sa.Table(
    "ai_referent_offline_rights_snapshots",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("agent_id", sa.String(128), nullable=False),
    sa.Column("epoch", uuid_type, nullable=False),
    sa.Column("reviewer_revision", sa.Integer(), nullable=False),
    sa.Column("actors", postgresql.JSONB(), nullable=False),
    sa.Column("content_sha256", sa.String(64), nullable=False),
    sa.Column("verified_at", sa.DateTime(timezone=True), nullable=False),
)

ai_referent_offline_blobs = sa.Table(
    "ai_referent_offline_blobs",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("agent_id", sa.String(128), nullable=False),
    sa.Column("epoch", uuid_type, nullable=False),
    sa.Column("sha256", sa.String(64), nullable=False),
    sa.Column("byte_size", sa.BigInteger(), nullable=False),
    sa.Column("storage_key", sa.String(300), nullable=False),
    sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    sa.UniqueConstraint("agent_id", "epoch", "sha256", name="uq_ai_offline_blob_identity"),
    sa.CheckConstraint("byte_size > 0", name="ck_ai_offline_blob_nonempty"),
)

ai_referent_offline_operation_receipts = sa.Table(
    "ai_referent_offline_operation_receipts",
    metadata,
    sa.Column("operation_id", uuid_type, primary_key=True),
    sa.Column("agent_id", sa.String(128), nullable=False),
    sa.Column("epoch", uuid_type, nullable=False),
    sa.Column("sequence", sa.BigInteger(), nullable=False),
    sa.Column("letter_id", uuid_type, nullable=False),
    sa.Column("kind", sa.String(80), nullable=False),
    sa.Column("fingerprint", sa.String(64), nullable=False),
    sa.Column("result_revision", sa.Integer(), nullable=False),
    sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
    sa.Column("accepted_at", sa.DateTime(timezone=True), nullable=False),
    sa.UniqueConstraint("agent_id", "sequence", name="uq_ai_offline_replay_sequence"),
    sa.CheckConstraint("sequence > 0", name="ck_ai_offline_replay_sequence"),
    sa.CheckConstraint("result_revision > 0", name="ck_ai_offline_replay_revision"),
)

ai_referent_events = sa.Table(
    "ai_referent_events",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("letter_id", uuid_type),
    sa.Column("actor_user_id", uuid_type),
    sa.Column("event_type", sa.String(64)),
    sa.Column("from_status", sa.String(32)),
    sa.Column("to_status", sa.String(32)),
    sa.Column("comment", sa.Text()),
    sa.Column("metadata", postgresql.JSONB()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

ai_referent_mailing_recipients = sa.Table(
    "ai_referent_mailing_recipients",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("letter_id", uuid_type),
    sa.Column("position", sa.Integer()),
    sa.Column("organization", sa.String(500)),
    sa.Column("address", sa.String(500)),
    sa.Column("address_key", sa.String(500)),
    sa.Column("directory_id", sa.String(128)),
    sa.Column("route", sa.String(16)),
    sa.Column("status", sa.String(16)),
    sa.Column("detail", sa.Text()),
    sa.Column("attempts", sa.Integer()),
)

ai_referent_delivery_commands = sa.Table(
    "ai_referent_delivery_commands",
    metadata,
    sa.Column("recipient_id", uuid_type),
    sa.Column("requested_by", uuid_type),
    sa.Column("approved_pdf_id", uuid_type),
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("letter_id", uuid_type),
    sa.Column("route", sa.String(16)),
    sa.Column("status", sa.String(24)),
    sa.Column("idempotency_key", sa.String(160)),
    sa.Column("kind", sa.String(16)),
    sa.Column("lease_token", uuid_type),
    sa.Column("result", postgresql.JSONB()),
    sa.Column("claimed_by", sa.String(160)),
    sa.Column("lease_until", sa.DateTime(timezone=True)),
    sa.Column("attempt_count", sa.Integer()),
    sa.Column("last_error", sa.Text()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
    sa.Column("completed_at", sa.DateTime(timezone=True)),
)

ai_referent_delivery_command_recipients = sa.Table(
    "ai_referent_delivery_command_recipients",
    metadata,
    sa.Column("command_id", uuid_type, primary_key=True),
    sa.Column("recipient_id", uuid_type, primary_key=True),
)

ai_referent_agents = sa.Table(
    "ai_referent_agents",
    metadata,
    sa.Column("agent_id", sa.String(128), primary_key=True),
    sa.Column("display_name", sa.String(200)),
    sa.Column("last_seen_at", sa.DateTime(timezone=True)),
    sa.Column("configuration_revision", sa.Integer()),
    sa.Column("configuration_applied_at", sa.DateTime(timezone=True)),
    sa.Column("configuration_error", sa.String(500)),
    sa.Column("journal_storage_key", sa.String(500)),
    sa.Column("journal_file_name", sa.String(255)),
    sa.Column("journal_content_type", sa.String(160)),
    sa.Column("journal_byte_size", sa.BigInteger()),
    sa.Column("journal_sha256", sa.String(64)),
    sa.Column("journal_updated_at", sa.DateTime(timezone=True)),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

ai_referent_incoming_letters = sa.Table(
    "ai_referent_incoming_letters",
    metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("agent_id", sa.String(128)),
    sa.Column("external_id", sa.String(160)),
    sa.Column("sequence_number", sa.String(32)),
    sa.Column("platform_incoming_number", sa.String(80)),
    sa.Column("sender_letter_number", sa.String(160)),
    sa.Column("platform_incoming_date", sa.Date()),
    sa.Column("platform_outgoing_date", sa.Date()),
    sa.Column("received_at", sa.DateTime(timezone=True)),
    sa.Column("processed_at", sa.DateTime(timezone=True)),
    sa.Column("registered_at", sa.DateTime(timezone=True)),
    sa.Column("sender_organization", sa.String(300)),
    sa.Column("sender_person", sa.String(300)),
    sa.Column("subject", sa.String(500)),
    sa.Column("responsible_external_id", sa.String(160)),
    sa.Column("responsible_display_name", sa.String(300)),
    sa.Column("responsible_user_id", uuid_type),
    sa.Column("urgency", sa.String(32)),
    sa.Column("has_attachments", sa.Boolean()),
    sa.Column("attachments_count", sa.Integer()),
    sa.Column("main_document_filename", sa.String(500)),
    sa.Column("platform_record_id", sa.String(160)),
    sa.Column("status", sa.String(64)),
    sa.Column("fallback_used", sa.Boolean()),
    sa.Column("error_message", sa.Text()),
    sa.Column("source", sa.String(24)),
    sa.Column("payload_sha256", sa.String(64)),
    sa.Column("revision", sa.Integer()),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

ai_referent_incoming_access = sa.Table(
    "ai_referent_incoming_access", metadata,
    sa.Column("user_id", uuid_type, primary_key=True),
    sa.Column("mode", sa.String(16)),
    sa.Column("responsibles", postgresql.JSONB()),
    sa.Column("revision", sa.Integer()),
    sa.Column("updated_by_user_id", uuid_type),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

ai_referent_configuration = sa.Table(
    "ai_referent_configuration", metadata,
    sa.Column("id", sa.Integer(), primary_key=True),
    sa.Column("revision", sa.Integer()),
    sa.Column("execution_agent_id", sa.String(128)),
    sa.Column("updated_by_user_id", uuid_type),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

ai_referent_recipient_catalog = sa.Table(
    "ai_referent_recipient_catalog", metadata,
    sa.Column("agent_id", sa.String(128), primary_key=True),
    sa.Column("revision", sa.String(64), nullable=False),
    sa.Column("entries", postgresql.JSONB(), nullable=False),
    sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
)

ai_referent_manual_recipients = sa.Table(
    "ai_referent_manual_recipients", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("name", sa.String(300), nullable=False),
    sa.Column("address", sa.String(500), nullable=False, unique=True),
    sa.Column("route", sa.String(16), nullable=False),
    sa.Column("category_key", sa.String(30), nullable=False),
    sa.Column("created_by_user_id", uuid_type, nullable=False),
    sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
)

ai_referent_manual_recipient_state = sa.Table(
    "ai_referent_manual_recipient_state", metadata,
    sa.Column("id", sa.Integer(), primary_key=True),
    sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
)

ai_referent_reviewers = sa.Table(
    "ai_referent_reviewers", metadata,
    sa.Column("key", sa.String(32), primary_key=True),
    sa.Column("label", sa.String(160)),
    sa.Column("suggested_username", sa.String(64)),
    sa.Column("user_id", uuid_type),
    sa.Column("telegram_id", sa.String(20)),
    sa.Column("enabled", sa.Boolean()),
)

telegram_identities = sa.Table(
    "core_telegram_identities", metadata,
    sa.Column("user_id", uuid_type, primary_key=True),
    sa.Column("telegram_id", sa.String(20)),
    sa.Column("pending_telegram_id", sa.String(20)),
    sa.Column("verified_at", sa.DateTime(timezone=True)),
    sa.Column("verification_source", sa.String(24)),
    sa.Column("revision", sa.Integer()),
    sa.Column("code_hash", sa.String(64)),
    sa.Column("code_expires_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

# Older AI Referent code uses this symbol; the physical table is now shared.
ai_referent_telegram_links = telegram_identities

telegram_bot_grants = sa.Table(
    "core_telegram_bot_grants", metadata,
    sa.Column("user_id", uuid_type, primary_key=True),
    sa.Column("bot_key", sa.String(40), primary_key=True),
    sa.Column("report_scope", sa.String(16)),
    sa.Column("region_name", sa.String(100)),
    sa.Column("report_required", sa.Boolean()),
    sa.Column("hisobot_manager", sa.Boolean()),
    sa.Column("updated_by_user_id", uuid_type),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

hisobot_activity_drafts = sa.Table(
    "hisobot_activity_drafts", metadata,
    sa.Column("user_id", uuid_type, primary_key=True),
    sa.Column("report_date", sa.Date(), primary_key=True),
    sa.Column("generated_at", sa.DateTime(timezone=True)),
    sa.Column("facts", postgresql.JSONB()),
    sa.Column("seen_at", sa.DateTime(timezone=True)),
)

hisobot_live_reports = sa.Table(
    "hisobot_live_reports", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("user_id", uuid_type),
    sa.Column("telegram_id", sa.String(20)),
    sa.Column("employee_key", sa.String(100)),
    sa.Column("full_name", sa.String(200)),
    sa.Column("position", sa.String(500)),
    sa.Column("report_scope", sa.String(16)),
    sa.Column("region_name", sa.String(100)),
    sa.Column("report_date", sa.Date()),
    sa.Column("content", sa.Text()),
    sa.Column("submitted_at", sa.DateTime(timezone=True)),
    sa.Column("is_late", sa.Boolean()),
    sa.Column("source", sa.String(12)),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

hisobot_unit_reports = sa.Table(
    "hisobot_unit_reports", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("department_id", uuid_type),
    sa.Column("department_name", sa.String(200)),
    sa.Column("reporter_user_id", uuid_type),
    sa.Column("reporter_telegram_id", sa.String(20)),
    sa.Column("reporter_employee_key", sa.String(100)),
    sa.Column("reporter_name", sa.String(200)),
    sa.Column("reporter_position", sa.String(500)),
    sa.Column("report_scope", sa.String(16)),
    sa.Column("region_name", sa.String(100)),
    sa.Column("covered_telegram_ids", postgresql.JSONB()),
    sa.Column("report_date", sa.Date()),
    sa.Column("content", sa.Text()),
    sa.Column("submitted_at", sa.DateTime(timezone=True)),
    sa.Column("is_late", sa.Boolean()),
    sa.Column("source", sa.String(12)),
    sa.Column("created_at", sa.DateTime(timezone=True)),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

hisobot_live_vacations = sa.Table(
    "hisobot_live_vacations", metadata,
    sa.Column("telegram_id", sa.String(20), primary_key=True),
    sa.Column("starts_date", sa.Date()),
    sa.Column("through_date", sa.Date()),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

hisobot_reporting_days = sa.Table(
    "hisobot_reporting_days", metadata,
    sa.Column("report_date", sa.Date(), primary_key=True),
    sa.Column("updated_by_user_id", uuid_type, nullable=False),
    sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
)

ai_referent_operations = sa.Table(
    "ai_referent_operations", metadata,
    sa.Column("operation_id", uuid_type, primary_key=True),
    sa.Column("user_id", uuid_type),
    sa.Column("fingerprint", sa.String(64)),
    sa.Column("letter_id", uuid_type),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

ai_referent_telegram_outbox = sa.Table(
    "ai_referent_telegram_outbox", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("user_id", uuid_type),
    sa.Column("letter_id", uuid_type),
    sa.Column("event_key", sa.String(160)),
    sa.Column("text", sa.Text()),
    sa.Column("lease_token", uuid_type),
    sa.Column("lease_until", sa.DateTime(timezone=True)),
    sa.Column("delivered_at", sa.DateTime(timezone=True)),
    sa.Column("attempt_count", sa.Integer()),
    sa.Column("last_error", sa.String(500)),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

ai_referent_archive = sa.Table(
    "ai_referent_archive", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("agent_id", sa.String(128)),
    sa.Column("external_id", sa.String(160)),
    sa.Column("payload", postgresql.JSONB()),
    sa.Column("updated_at", sa.DateTime(timezone=True)),
)

ai_referent_files = sa.Table(
    "ai_referent_files", metadata,
    sa.Column("id", uuid_type, primary_key=True),
    sa.Column("kind", sa.String(16)),
    sa.Column("owner_id", uuid_type),
    sa.Column("relative_path", sa.String(500)),
    sa.Column("storage_key", sa.String(600)),
    sa.Column("sha256", sa.String(64)),
    sa.Column("byte_size", sa.BigInteger()),
    sa.Column("content_type", sa.String(160)),
    sa.Column("created_at", sa.DateTime(timezone=True)),
)

saas_storage_usage = sa.Table(
    "saas_storage_usage", metadata,
    sa.Column("id", sa.Integer(), primary_key=True),
    sa.Column("charged_bytes", sa.BigInteger(), nullable=False),
    sa.CheckConstraint("id = 1 AND charged_bytes >= 0", name="ck_saas_storage_usage_singleton"),
)

saas_storage_charges = sa.Table(
    "saas_storage_charges", metadata,
    sa.Column("storage_key", sa.Text(), primary_key=True),
    sa.Column("charged_bytes", sa.BigInteger(), nullable=False),
    sa.Column("unsettled", sa.Boolean(), nullable=False),
    sa.CheckConstraint("charged_bytes >= 0", name="ck_saas_storage_charge_nonnegative"),
)
