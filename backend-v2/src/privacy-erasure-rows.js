'use strict';

const { erasurePaused } = require('./privacy-erasure-hold');

// These tables are catalogs for bytes outside SQLite. Rows may exist before
// file writes finish or after files disappear. Keep the ownership evidence
// intact until a separate, verified media workflow handles those objects.
function mediaReviewRequired(db, user) {
  return !!db.prepare(`
    SELECT EXISTS (SELECT 1 FROM uploads WHERE owner_id = @userId)
        OR EXISTS (SELECT 1 FROM image_assets WHERE owner_id = @userId)
        OR EXISTS (
          SELECT 1 FROM ticket_attachments AS attachment
          LEFT JOIN ticket_messages AS message ON message.id = attachment.message_id
          LEFT JOIN tickets AS ticket ON ticket.id = attachment.ticket_id OR ticket.id = message.ticket_id
          WHERE ticket.user_id = @userId
             OR (message.sender_type = 'user' AND message.sender_id = @userId)
             OR (attachment.uploader_type = 'user' AND attachment.uploader_id = @userId)
        )
        OR EXISTS (
          SELECT 1 FROM cf_attachments AS attachment
          JOIN cf_feedback AS feedback ON feedback.id = attachment.feedback_id
          WHERE attachment.uploader_id = @userId
             OR (feedback.author_id = @userId AND feedback.status = 'draft')
        ) AS required
  `).get({ userId: user.id }).required;
}

function sharedContentReviewRequired(db, user) {
  // Membership removal would leave these teams with a stale owner. Team
  // posts/articles and another author's wiki require an ownership decision
  // before deleting the user or their parent record.
  return !!db.prepare(`
    WITH affected_teams(id) AS (
      SELECT team_id FROM team_members WHERE user_id = @userId AND role = 'owner'
      UNION
      SELECT id FROM teams WHERE CASE WHEN json_valid(data) THEN json_extract(data, '$.ownerId') END = @userId
      UNION
      SELECT team_id FROM articles WHERE author_id = @userId AND team_id IS NOT NULL
      UNION
      SELECT team_id FROM posts WHERE author_id = @userId AND team_id IS NOT NULL
    )
    SELECT EXISTS (
      SELECT 1 FROM affected_teams
      JOIN teams ON teams.id = affected_teams.id
      WHERE EXISTS (SELECT 1 FROM team_members WHERE team_id = teams.id AND user_id <> @userId)
         OR EXISTS (SELECT 1 FROM articles WHERE team_id = teams.id AND author_id <> @userId)
         OR EXISTS (SELECT 1 FROM posts WHERE team_id = teams.id AND author_id <> @userId)
    ) OR EXISTS (
      SELECT 1 FROM nations JOIN wikis ON wikis.nation_id = nations.id
      WHERE nations.owner_id = @userId AND wikis.author_id <> @userId
    ) AS required
  `).get({ userId: user.id }).required;
}

function eraseBillingRows(db, userId) {
  // Conflicting ownership in legacy payments or shared customer IDs must not
  // turn an account erasure into a deletion of another account's Stripe events.
  const pending = db.prepare(`
    WITH owned_subscriptions(id) AS (
      SELECT stripe_subscription_id FROM subscriptions WHERE user_id = @userId
      UNION
      SELECT stripe_subscription_id FROM payments WHERE user_id = @userId
    ),
    verified_subscriptions(id) AS (
      SELECT id FROM owned_subscriptions AS candidate
      WHERE NULLIF(TRIM(id), '') IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM subscriptions
          WHERE stripe_subscription_id = candidate.id AND user_id <> @userId
        )
        AND NOT EXISTS (
          SELECT 1 FROM payments
          WHERE stripe_subscription_id = candidate.id AND user_id <> @userId
        )
    ),
    verified_customer(id) AS (
      SELECT target.stripe_customer_id
      FROM users AS target
      WHERE target.id = @userId AND NULLIF(TRIM(target.stripe_customer_id), '') IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM users AS other
          WHERE other.stripe_customer_id = target.stripe_customer_id AND other.id <> @userId
        )
    )
    DELETE FROM stripe_pending_invoices
    WHERE (subscription_id IN (SELECT id FROM verified_subscriptions)
        AND (NULLIF(TRIM(customer_id), '') IS NULL OR customer_id IN (SELECT id FROM verified_customer)))
      OR (NULLIF(TRIM(subscription_id), '') IS NULL AND customer_id IN (SELECT id FROM verified_customer))
  `).run({ userId }).changes;
  const refunds = db.prepare('DELETE FROM refunds WHERE payment_id IN (SELECT id FROM payments WHERE user_id = ?)').run(userId).changes;
  const payments = db.prepare('DELETE FROM payments WHERE user_id = ?').run(userId).changes;
  const subscriptions = db.prepare('DELETE FROM subscriptions WHERE user_id = ?').run(userId).changes;
  return pending + refunds + payments + subscriptions;
}

function eraseSupportRows(db, userId) {
  const ownedTickets = 'SELECT id FROM tickets WHERE user_id = @userId';
  const ownedMessages = `(sender_type = 'user' AND sender_id = @userId) OR ticket_id IN (${ownedTickets})`;
  const ownedTicketMessages = `
    SELECT id FROM ticket_messages WHERE ${ownedMessages}
  `;
  const changes = [
    `DELETE FROM conversations WHERE kind = 'support' AND ticket_id IN (${ownedTickets})`,
    `DELETE FROM support_email_outbox
      WHERE (scope IN ('ticket', 'followup') AND scope_id IN (${ownedTickets}))
        OR (scope = 'report' AND scope_id IN (SELECT id FROM reports WHERE reporter_id = @userId))`,
    `DELETE FROM ticket_attachments WHERE ticket_id IN (${ownedTickets})
      OR message_id IN (${ownedTicketMessages})
      OR (uploader_type = 'user' AND uploader_id = @userId)`,
    `DELETE FROM ticket_links WHERE ticket_id IN (${ownedTickets}) OR (link_type = 'user' AND link_id = @userId)`,
    `DELETE FROM cf_requirement_support WHERE ticket_id IN (${ownedTickets})`,
    `UPDATE tickets SET parent_ticket_id = NULL WHERE parent_ticket_id IN (${ownedTickets}) AND user_id IS NOT @userId`,
    `DELETE FROM ticket_messages WHERE ${ownedMessages}`,
    "DELETE FROM ticket_replies WHERE author_type = 'user' AND author_ref = @userId",
    'DELETE FROM ticket_feedback WHERE user_id = @userId',
    'DELETE FROM ticket_appeals WHERE user_id = @userId',
    'DELETE FROM support_card_answers WHERE user_id = @userId',
    'DELETE FROM tickets WHERE user_id = @userId',
  ];
  return changes.reduce((count, sql) => count + db.prepare(sql).run({ userId }).changes, 0);
}

function eraseCommunityRows(db, userId) {
  const drafts = "SELECT id FROM cf_feedback WHERE author_id = @userId AND status = 'draft'";
  const changes = [
    `DELETE FROM cf_related WHERE feedback_id IN (${drafts}) OR related_id IN (${drafts})`,
    `DELETE FROM cf_requirement_feedback WHERE feedback_id IN (${drafts})`,
    `DELETE FROM cf_notifications WHERE feedback_id IN (${drafts})`,
    `DELETE FROM cf_messages WHERE feedback_id IN (${drafts}) OR (author_kind = 'member' AND user_id = @userId)`,
    `DELETE FROM cf_attachments WHERE feedback_id IN (${drafts}) OR uploader_id = @userId`,
    "DELETE FROM cf_feedback WHERE author_id = @userId AND status = 'draft'",
  ];
  // The FK anonymizes the author of submitted feedback while keeping the
  // committee case, official replies and requirement history available.
  return changes.reduce((count, sql) => count + db.prepare(sql).run({ userId }).changes, 0);
}

function eraseAccountRows(db, user) {
  if (erasurePaused()) throw new Error('account_erasure_paused');
  if (!db.inTransaction) throw new Error('Account erasure requires an active database transaction');
  const userId = user.id;
  let changed = eraseBillingRows(db, userId) + eraseSupportRows(db, userId) + eraseCommunityRows(db, userId);

  // Updates remove links to the target's content without deleting another
  // user's replies or posts. Comments on a deleted post follow its FK cascade.
  const ownedPosts = 'SELECT id FROM posts WHERE author_id = @userId';
  const ownedComments = `
    SELECT id FROM comments WHERE author_id = @userId OR post_id IN (${ownedPosts})
  `;
  const related = [
    `UPDATE comments SET parent_id = NULL WHERE parent_id IN (${ownedComments})`,
    'UPDATE posts SET topic_id = NULL WHERE topic_id IN (SELECT id FROM topics WHERE creator_id = @userId)',
    `UPDATE messages
      SET content = '', forwarded_from_message_id = NULL, forwarded_from_sender_id = NULL, forwarded_from_sender_name = ''
      WHERE forwarded_from_sender_id = @userId
        OR forwarded_from_message_id IN (SELECT id FROM messages WHERE sender_type = 'user' AND sender_id = @userId)`,
    "DELETE FROM following WHERE target_type = 'user' AND target_id = @userId",
    "DELETE FROM fc_extensions WHERE distribution = 'personal' AND author_id = @userId",
    "UPDATE fc_extensions SET author_id = 'erased', author_name = 'Deleted account' WHERE author_id = @userId",
    "UPDATE plugins SET author_id = 'erased', author_name = 'Deleted account', author_avatar = NULL WHERE author_id = @userId",
  ];
  for (const sql of related) changed += db.prepare(sql).run({ userId }).changes;

  // Deliberately list account-scoped records not handled by ON DELETE CASCADE.
  // A newly introduced restrictive FK must stop and roll back the entire job.
  const owned = [
    "DELETE FROM conversation_members WHERE actor_type = 'user' AND actor_id = @userId",
    "DELETE FROM messages WHERE sender_type = 'user' AND sender_id = @userId",
    "DELETE FROM login_history WHERE actor_type = 'user' AND (actor_id = @userId OR (actor_id = '' AND email = @email))",
    "DELETE FROM email_codes WHERE actor_type = 'user' AND email = @email",
    "DELETE FROM security_events WHERE actor_type = 'user' AND actor_id = @userId",
    'DELETE FROM social_auth_flows WHERE email = @email COLLATE NOCASE',
    'DELETE FROM activity_daily WHERE user_id = @userId',
    'DELETE FROM chat_logs WHERE user_id = @userId',
    'DELETE FROM checkout_events WHERE user_id = @userId',
    'DELETE FROM moderation_decisions WHERE user_id = @userId',
    'DELETE FROM reports WHERE reporter_id = @userId',
    'DELETE FROM comments WHERE author_id = @userId',
    'DELETE FROM posts WHERE author_id = @userId',
    'DELETE FROM topics WHERE creator_id = @userId',
    'DELETE FROM article_comments WHERE author_id = @userId',
    'DELETE FROM articles WHERE author_id = @userId',
    'DELETE FROM wikis WHERE author_id = @userId',
    'DELETE FROM nations WHERE owner_id = @userId',
    'DELETE FROM uploads WHERE owner_id = @userId',
    'DELETE FROM user_exports WHERE user_id = @userId',
    'DELETE FROM users WHERE id = @userId',
  ];
  for (const sql of owned) changed += db.prepare(sql).run({ userId, email: user.email }).changes;
  return changed;
}

module.exports = { eraseAccountRows, mediaReviewRequired, sharedContentReviewRequired };
