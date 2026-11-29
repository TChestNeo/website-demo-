'use strict';

const STAGES = Object.freeze([
  'home_view', 'creation_click', 'example_open', 'template_select', 'guest_start', 'signup_start', 'signup_complete',
  'editor_open', 'first_card_add', 'first_card_edit', 'first_card_settings', 'first_save', 'first_publish', 'guide_complete', 'guide_skip'
]);

function summary(db, range, now = Date.now()) {
  const counts = db.prepare(`SELECT event, count(*) AS n FROM creation_flow_events
    WHERE seen_at>=? AND seen_at<? GROUP BY event`).all(range.fromIso, range.toIso);
  const inactive = db.prepare(`WITH ranked AS (
    SELECT flow_id,event,seen_at,ROW_NUMBER() OVER (PARTITION BY flow_id ORDER BY seen_at DESC,rowid DESC) AS position
    FROM creation_flow_events WHERE seen_at>=? AND seen_at<?
  ) SELECT r.event, count(*) AS n FROM ranked r
    WHERE r.position=1 AND r.seen_at<=? AND r.event!='first_publish'
    AND NOT EXISTS (SELECT 1 FROM creation_flow_events following
      WHERE following.flow_id=r.flow_id AND (following.seen_at>=? OR following.event='first_publish'))
    GROUP BY r.event`).all(range.fromIso, range.toIso, new Date(now - 30 * 60 * 1000).toISOString(), range.toIso);
  const seen = new Map(counts.map(row => [row.event, row.n]));
  const stalled = new Map(inactive.map(row => [row.event, row.n]));
  return STAGES.map(event => ({ event, n: seen.get(event) || 0, inactive: stalled.get(event) || 0 }));
}

module.exports = { STAGES, summary };
