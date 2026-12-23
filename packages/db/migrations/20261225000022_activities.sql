-- migrate:up
-- Tasks, meetings and calls each have a screen of their own (docs/crm-design.md), so each kind is read whole.
-- Tasks still open come first, the oldest due date at the top; the rest follows, the latest first.
CREATE FUNCTION crm_activities_for_me(p_kind text) RETURNS SETOF crm_activity_list
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM _require_crm(_actor(), 'The CRM');
  RETURN QUERY SELECT * FROM crm_activity_list v WHERE v.kind = p_kind
    ORDER BY v.is_open DESC, CASE WHEN v.is_open THEN v.due_on END NULLS LAST, coalesce(v.done_at, v.happened_at) DESC, v.id DESC;
END $$;
GRANT EXECUTE ON FUNCTION crm_activities_for_me TO rc_app;
DROP FUNCTION crm_follow_ups_for_me();

-- migrate:down
-- Forward-only.
