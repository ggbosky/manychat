/** Database row types (subset of columns actually used in code). */
export interface AccountRow {
  id: string;
  workspace_id: string;
  channel: "instagram" | "sandbox";
  external_id: string;
  username: string | null;
  name: string | null;
  avatar_url: string | null;
  status: string;
  status_detail: string | null;
  access_token_enc: string | null;
  token_expires_at: number | null;
  token_refreshed_at: number | null;
  permissions: string;
  webhook_subscribed: number;
  last_webhook_at: number | null;
  settings: string;
  created_at: number;
  updated_at: number;
}

export interface ContactRow {
  id: string;
  account_id: string;
  external_id: string;
  username: string | null;
  name: string | null;
  avatar_url: string | null;
  status: string;
  first_seen_at: number;
  last_interaction_at: number;
  profile_fetched_at: number | null;
  is_test: number;
  created_at: number;
}

export interface ConversationRow {
  id: string;
  account_id: string;
  contact_id: string;
  status: "open" | "resolved";
  mode: "bot" | "human";
  assigned_user_id: string | null;
  human_until: number | null;
  last_message_at: number;
  last_inbound_at: number | null;
  last_preview: string | null;
  unread_count: number;
  lock_until: number;
  active_day: number | null;
  created_at: number;
}

export interface AutomationRow {
  id: string;
  account_id: string;
  name: string;
  description: string;
  status: "draft" | "active" | "inactive";
  flow: string;
  draft_flow: string | null;
  version: number;
  run_count: number;
  last_run_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface TriggerRow {
  id: string;
  account_id: string;
  automation_id: string;
  type: string;
  name: string;
  config: string;
  priority: number;
  active: number;
  match_count: number;
  created_at: number;
  updated_at: number;
}

export interface RunRow {
  id: string;
  account_id: string;
  automation_id: string;
  contact_id: string;
  conversation_id: string;
  trigger_id: string | null;
  status: "running" | "waiting" | "waiting_input" | "retrying" | "completed" | "failed" | "cancelled";
  current_node: string | null;
  context: string;
  steps_executed: number;
  attempts: number;
  depth: number;
  resume_at: number | null;
  lock_until: number;
  error: string | null;
  is_test: number;
  started_at: number;
  finished_at: number | null;
  updated_at: number;
}
