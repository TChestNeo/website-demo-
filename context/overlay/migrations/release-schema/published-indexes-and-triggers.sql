-- Indexes and triggers are applied after shared columns are reconciled.

CREATE INDEX IF NOT EXISTS idx_fc_advanced_ai_user_month ON fc_advanced_ai_usage (user_id, month_utc);

CREATE INDEX IF NOT EXISTS idx_fexc_first ON finance_exceptions (first_seen_at);

CREATE INDEX IF NOT EXISTS idx_fexc_status ON finance_exceptions (status, severity);

CREATE INDEX IF NOT EXISTS idx_fexports_created ON finance_exports (created_at);

CREATE INDEX IF NOT EXISTS idx_fj_account ON finance_journals (account_code, posted_at);

CREATE UNIQUE INDEX IF NOT EXISTS idx_fj_group ON finance_journals (journal_id, line_no);

CREATE INDEX IF NOT EXISTS idx_fj_posted ON finance_journals (posted_at);

CREATE INDEX IF NOT EXISTS idx_frec_period ON finance_reconciliations (period_date);

CREATE INDEX IF NOT EXISTS idx_frec_status ON finance_reconciliations (status);

CREATE INDEX IF NOT EXISTS idx_fruns_started ON finance_automation_runs (started_at);

CREATE INDEX IF NOT EXISTS idx_fsd_billing_day ON finance_source_details (provider, charge_type, billing_day);

CREATE INDEX IF NOT EXISTS idx_fsd_provider_period ON finance_source_details (provider, invoice_month, classification);

CREATE INDEX IF NOT EXISTS idx_ft_created ON finance_transactions (created_at);

CREATE INDEX IF NOT EXISTS idx_ft_ledger ON finance_transactions (ledger_status, created_at);

CREATE INDEX IF NOT EXISTS idx_ft_provider ON finance_transactions (provider, created_at);

CREATE INDEX IF NOT EXISTS idx_outbox_status ON support_email_outbox(status, created_at);

CREATE INDEX IF NOT EXISTS idx_page_views_anonymous_public_created ON page_views (created_at) WHERE anonymous_public = 1;

CREATE INDEX IF NOT EXISTS idx_platform_announcement_blocks_media ON platform_announcement_blocks (media_id);

CREATE INDEX IF NOT EXISTS idx_platform_announcement_translations_jobs
  ON platform_announcement_translations (status, updated_at);

CREATE INDEX IF NOT EXISTS idx_platform_announcements_public
  ON platform_announcements (status, published_at DESC, seq DESC);

CREATE INDEX IF NOT EXISTS idx_social_auth_browser ON social_auth_flows(browser_hash);

CREATE INDEX IF NOT EXISTS idx_social_auth_expires ON social_auth_flows(expires_at);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sv_provider_hash ON student_verifications(provider, provider_verification_hash) WHERE provider_verification_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sv_user ON student_verifications(user_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sv_user_active ON student_verifications(user_id) WHERE status IN ('pending','verified');

CREATE INDEX IF NOT EXISTS idx_tickets_device_type ON tickets(device_type)
  WHERE device_type IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tickets_due ON tickets(status, first_human_reply_due_at);

CREATE INDEX IF NOT EXISTS idx_user_geo_expires ON user_geo_observations(expires_at);

CREATE INDEX IF NOT EXISTS idx_user_profile_penalties_active
  ON user_profile_penalties (user_id, action, expires_at) WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_user_profile_penalties_history
  ON user_profile_penalties (user_id, created_at DESC, decision_seq DESC);

CREATE INDEX IF NOT EXISTS idx_users_country ON users(country) WHERE country IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_users_preferred_language ON users(preferred_language) WHERE preferred_language IS NOT NULL;

CREATE TRIGGER IF NOT EXISTS ai_support_clear_deleted_preferences
AFTER UPDATE OF status ON users WHEN NEW.status='deleted'
BEGIN
  DELETE FROM ai_support_preferences WHERE user_id=NEW.id;
END;

CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_log(action, created_at);

CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_log(actor_id, created_at);

CREATE INDEX IF NOT EXISTS idx_audit_target ON audit_log(target_type, target_id);

CREATE INDEX IF NOT EXISTS idx_tickets_activity ON tickets(last_activity_at DESC);

CREATE INDEX IF NOT EXISTS idx_tickets_assignee ON tickets(assigned_staff_id, status);

CREATE INDEX IF NOT EXISTS idx_tickets_category ON tickets(category, status);

CREATE UNIQUE INDEX IF NOT EXISTS idx_tickets_idempotency ON tickets(idempotency_scope, idempotency_key_hash)
  WHERE idempotency_key_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tickets_parent ON tickets(parent_ticket_id);

CREATE INDEX IF NOT EXISTS idx_tickets_sla ON tickets(sla_due_at);

CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status, submitted_at);

CREATE TRIGGER IF NOT EXISTS trg_audit_no_delete BEFORE DELETE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log is append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_audit_no_update BEFORE UPDATE ON audit_log
WHEN NOT (OLD.id IS NULL AND NEW.id IS NOT NULL
  AND OLD.actor_type = NEW.actor_type AND OLD.actor_id = NEW.actor_id
  AND OLD.action = NEW.action AND OLD.target_type IS NEW.target_type
  AND OLD.target_id IS NEW.target_id AND OLD.prev_value IS NEW.prev_value
  AND OLD.new_value IS NEW.new_value AND OLD.reason IS NEW.reason
  AND OLD.ip = NEW.ip AND OLD.result = NEW.result AND OLD.created_at = NEW.created_at
  AND OLD.prev_hash IS NEW.prev_hash AND OLD.hash = NEW.hash)
BEGIN
  SELECT RAISE(ABORT, 'audit_log is append-only');
END;
