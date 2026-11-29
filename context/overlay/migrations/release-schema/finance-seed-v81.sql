-- Initial ledger data from the published v81 schema. Used only when establishing a missing ledger.
INSERT OR IGNORE INTO finance_accounts (code, name, type, active) VALUES
  ('1000', 'Stripe clearing',                'clearing', 1),
  ('1010', 'Settled cash',                   'asset',    1),
  ('2000', 'Deferred subscription revenue',  'liability', 1),
  ('2100', 'Refund liability',               'liability', 1),
  ('2200', 'Dispute liability',              'liability', 1),
  ('2300', 'Tax payable',                    'liability', 1),
  ('2400', 'Cloud billing payable',          'liability', 1),
  ('4000', 'Subscription revenue',           'revenue',  1),
  ('4100', 'Plugin marketplace revenue',     'revenue',  1),
  ('5000', 'Payment processor fees',         'expense',  1),
  ('5100', 'AI Support cost',                'expense',  1),
  ('5200', 'Marketplace payout expense',     'expense',  1),
  ('5300', 'Unclassified expense',           'expense',  1),
  ('5400', 'Cloud infrastructure expense',   'expense',  1),
  ('5500', 'Email delivery expense',         'expense',  1),
  ('5600', 'Domain and DNS expense',         'expense',  1),
  ('5900', 'Manual adjustment clearing',     'clearing', 1);

INSERT OR IGNORE INTO finance_rules (id, version, name, definition, active, created_by, created_at) VALUES
  ('RUL-000001', 1, 'v1 baseline',
   '{"mapping":{"checkout.session.completed":"payment","invoice.paid":"payment","charge.refunded":"refund","charge.dispute.created":"dispute_created","charge.dispute.closed":"dispute_closed","invoice.payment_failed":"failed","charge.failed":"failed","customer.subscription.deleted":"subscription_ended","payout.paid":"payout_paid"},"payment":[{"account":"1000","side":"debit","amountExpr":"gross_micro"},{"account":"2000","side":"credit","amountExpr":"gross_micro"}],"refund":[{"account":"2000","side":"debit","amountExpr":"refunded_micro"},{"account":"1000","side":"credit","amountExpr":"refunded_micro"}],"dispute_created":[{"account":"2000","side":"debit","amountExpr":"gross_micro"},{"account":"2200","side":"credit","amountExpr":"gross_micro"}],"dispute_closed":[{"account":"2200","side":"debit","amountExpr":"gross_micro"},{"account":"2000","side":"credit","amountExpr":"gross_micro"}],"dispute_lost":[{"account":"2200","side":"debit","amountExpr":"gross_micro"},{"account":"1000","side":"credit","amountExpr":"gross_micro"}],"payout_paid":[{"account":"1010","side":"debit","amountExpr":"net_micro"},{"account":"1000","side":"credit","amountExpr":"net_micro"}],"fee":[{"account":"5000","side":"debit","amountExpr":"fee_micro"},{"account":"1000","side":"credit","amountExpr":"fee_micro"}],"ai_cost":[{"account":"5100","side":"debit","amountExpr":"amount_micro"},{"account":"1010","side":"credit","amountExpr":"amount_micro"}],"cloud_cost":[{"account":"5400","side":"debit","amountExpr":"amount_micro"},{"account":"2400","side":"credit","amountExpr":"amount_micro"}],"plugin_payout":[{"account":"5200","side":"debit","amountExpr":"amount_micro"},{"account":"1010","side":"credit","amountExpr":"amount_micro"}],"recognition":[{"account":"2000","side":"debit","amountExpr":"amount_micro"},{"account":"4000","side":"credit","amountExpr":"amount_micro"}],"failed":[],"subscription_ended":[]}',
   1, 'automation', '2026-08-27T00:00:00.000Z');

INSERT OR IGNORE INTO finance_sync_state (id, environment) VALUES (1, 'staging');

INSERT OR IGNORE INTO finance_accounts (code, name, type, active) VALUES
  ('4200', 'Donations', 'revenue', 1),
  ('4300', 'Other operating income', 'revenue', 1),
  ('5700', 'Other operating expenses', 'expense', 1),
  ('5800', 'Taxes paid', 'expense', 1);
