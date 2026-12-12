-- Positions and washing categories from the build guide. Safe to run again.
-- pools_handled is our guess at who keeps what; Ray Colors must confirm it (docs/decisions.md).

INSERT INTO positions (position_code, position_name, is_head, is_management, pools_handled, can_release_qc) VALUES
  ('PROD_HEAD',    'Production Head',                 true,  false, '{}', false),
  ('RM_HEAD',      'RM Store Head',                   true,  false, '{QUARANTINE,RM,CHIPS}', false),
  ('FG_HEAD',      'FG Store Head',                   true,  false, '{FG}', false),
  ('QC_HEAD',      'QC Head',                         true,  false, '{}', true),
  ('TECH_HEAD',    'Technical Head',                  true,  false, '{}', false),
  ('MANAGEMENT',   'Management',                      true,  true,  '{}', false),
  ('RM_INCHARGE',  'RM Store Incharge',               false, false, '{QUARANTINE,RM,CHIPS}', false),
  ('WR_INCHARGE',  'Washing & Reusable Incharge',     false, false, '{WASHING,REUSABLE}', false),
  ('OBR_INCHARGE', 'Off Batch / Rejection Incharge',  false, false, '{OFF_BATCH,REJECTION,SCRAP}', false),
  ('FG_INCHARGE',  'FG Stock Incharge',               false, false, '{FG}', false),
  ('DISPATCH',     'Dispatch Incharge',               false, false, '{FG}', false)
ON CONFLICT (position_code) DO NOTHING;

INSERT INTO washing_categories (category_code, name) VALUES
  ('GREENS', 'Greens'), ('SILVER', 'Silver'), ('BLACK', 'Black'), ('ADDITIVE', 'Additive')
ON CONFLICT (category_code) DO NOTHING;
