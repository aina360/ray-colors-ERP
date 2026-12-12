-- migrate:up

-- Who may open the app. The API hashes passwords and session tokens; only the hashes reach the
-- database. Neither table is readable by the app or the reports role: the functions below are the
-- only way in, so a stray query cannot leak a hash.
CREATE TABLE sign_in_accounts (
  user_id         bigint PRIMARY KEY REFERENCES app_users,
  username        text NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9][a-z0-9._-]{2,39}$'),
  password_hash   text NOT NULL,
  is_temporary    boolean NOT NULL DEFAULT true,   -- must be changed before anything else
  failed_tries    int NOT NULL DEFAULT 0,
  paused_until    timestamptz,
  password_set_at timestamptz NOT NULL DEFAULT now(),
  password_set_by bigint REFERENCES app_users      -- null: from the command line
);
CALL _protect_table('sign_in_accounts');
REVOKE ALL ON sign_in_accounts FROM rc_app, rc_report;

CREATE TABLE sign_in_sessions (
  token_hash   text PRIMARY KEY CHECK (length(token_hash) = 64),
  user_id      bigint NOT NULL REFERENCES sign_in_accounts,
  device       text,
  started_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  ended_at     timestamptz
);
CREATE INDEX ON sign_in_sessions (user_id) WHERE ended_at IS NULL;
CALL _protect_table('sign_in_sessions');
REVOKE ALL ON sign_in_sessions FROM rc_app, rc_report;

-- A session ends after 12 hours without use, and after 7 days whatever happens.
CREATE FUNCTION _session_is_live(s sign_in_sessions) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT s.ended_at IS NULL AND s.last_seen_at > now() - interval '12 hours' AND s.started_at > now() - interval '7 days'
$$;

-- Counts the try BEFORE the password is checked, under a row lock, so many guesses sent at once
-- cannot slip past the limit. The fifth try in a row pauses the account for 15 minutes; a right
-- password clears the count. Returns nothing for an unknown, switched-off or paused account.
CREATE FUNCTION begin_sign_in(p_username text) RETURNS TABLE (user_id bigint, password_hash text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a sign_in_accounts;
BEGIN
  SELECT x.* INTO a FROM sign_in_accounts x WHERE x.username = lower(btrim(p_username)) FOR UPDATE;
  IF NOT FOUND OR a.paused_until > now() THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM app_users u JOIN positions p ON p.id = u.position_id WHERE u.id = a.user_id AND u.is_active AND p.is_active) THEN RETURN; END IF;
  UPDATE sign_in_accounts x SET
    failed_tries = CASE WHEN a.failed_tries >= 4 THEN 0 ELSE a.failed_tries + 1 END,
    paused_until = CASE WHEN a.failed_tries >= 4 THEN now() + interval '15 minutes' END
   WHERE x.user_id = a.user_id;
  RETURN QUERY SELECT a.user_id, a.password_hash;
END $$;

CREATE FUNCTION start_session(p_user_id bigint, p_token_hash text, p_device text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE sign_in_accounts SET failed_tries = 0, paused_until = NULL WHERE user_id = p_user_id;
  INSERT INTO sign_in_sessions (token_hash, user_id, device) VALUES (p_token_hash, p_user_id, left(p_device, 200));
END $$;

-- Who a session belongs to right now. Switching a person or position off locks them out at once.
CREATE FUNCTION session_person(p_token_hash text)
RETURNS TABLE (id bigint, name text, username text, must_change_password boolean, position_id bigint, position_name text,
               is_head boolean, is_management boolean, can_release_qc boolean, pools_handled text[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE sign_in_sessions s SET last_seen_at = now()
   WHERE s.token_hash = p_token_hash AND _session_is_live(s) AND s.last_seen_at < now() - interval '1 minute';
  RETURN QUERY
  SELECT u.id, u.name::text, a.username, a.is_temporary, p.id, p.position_name::text, p.is_head, p.is_management, p.can_release_qc, p.pools_handled::text[]
    FROM sign_in_sessions s JOIN sign_in_accounts a ON a.user_id = s.user_id
    JOIN app_users u ON u.id = s.user_id JOIN positions p ON p.id = u.position_id
   WHERE s.token_hash = p_token_hash AND _session_is_live(s) AND u.is_active AND p.is_active;
END $$;

CREATE FUNCTION end_session(p_token_hash text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE sign_in_sessions SET ended_at = now() WHERE token_hash = p_token_hash AND ended_at IS NULL
$$;

-- A person's own new password. Every other device they are signed in on is signed out.
CREATE FUNCTION change_password(p_password_hash text, p_keep_token_hash text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor := _actor();
BEGIN
  UPDATE sign_in_accounts SET password_hash = _require_text(p_password_hash, 'Password'), is_temporary = false,
         failed_tries = 0, paused_until = NULL, password_set_at = now(), password_set_by = a.user_id
   WHERE user_id = a.user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'You have no sign-in' USING ERRCODE = 'RC008'; END IF;
  UPDATE sign_in_sessions SET ended_at = now() WHERE user_id = a.user_id AND ended_at IS NULL AND token_hash <> p_keep_token_hash;
END $$;

-- Gives someone a sign-in, or a new temporary password when they forget theirs. It signs them out
-- everywhere and lifts a pause.
CREATE FUNCTION give_sign_in(p_user_id bigint, p_username text, p_password_hash text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a actor;
  v_username text := lower(_require_text(p_username, 'Username'));
BEGIN
  IF session_user <> 'rc_owner' THEN                     -- the command line makes the first one
    a := _actor();
    PERFORM _require_management(a, 'Giving a sign-in');
    IF a.user_id = p_user_id THEN
      RAISE EXCEPTION 'Change your own password from the menu under your name' USING ERRCODE = 'RC004';
    END IF;
  END IF;
  IF v_username !~ '^[a-z0-9][a-z0-9._-]{2,39}$' THEN
    RAISE EXCEPTION 'A username is 3 to 40 letters, numbers, dots or dashes, with no spaces' USING ERRCODE = 'RC008';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app_users WHERE id = p_user_id AND is_active) THEN
    RAISE EXCEPTION 'That person is switched off' USING ERRCODE = 'RC008';
  END IF;
  IF EXISTS (SELECT 1 FROM sign_in_accounts WHERE username = v_username AND user_id <> p_user_id) THEN
    RAISE EXCEPTION 'Someone else already has the username %', v_username USING ERRCODE = 'RC008';
  END IF;
  INSERT INTO sign_in_accounts (user_id, username, password_hash, password_set_by)
  VALUES (p_user_id, v_username, _require_text(p_password_hash, 'Password'), a.user_id)
  ON CONFLICT (user_id) DO UPDATE SET username = excluded.username, password_hash = excluded.password_hash, is_temporary = true,
    failed_tries = 0, paused_until = NULL, password_set_at = now(), password_set_by = excluded.password_set_by;
  UPDATE sign_in_sessions SET ended_at = now() WHERE user_id = p_user_id AND ended_at IS NULL;
END $$;

-- What Setup shows about sign-ins: never a hash.
CREATE VIEW sign_in_status AS
SELECT a.user_id, a.username, a.is_temporary, coalesce(a.paused_until > now(), false) AS is_paused,
       (SELECT max(s.started_at) FROM sign_in_sessions s WHERE s.user_id = a.user_id) AS last_sign_in
  FROM sign_in_accounts a;
GRANT SELECT ON sign_in_status TO rc_app;

GRANT EXECUTE ON FUNCTION begin_sign_in, start_session, session_person, end_session, change_password, give_sign_in TO rc_app;

-- migrate:down
-- Forward-only.
