// Masters that every module shares: items, places, people and positions.
// These tables are written directly; a database trigger checks that a head (or Management, for
// people and positions) is doing it. Nothing is deleted: a row is switched off instead.
import { z } from "zod";
import { action, id, kg, optKg, optText, text, type ApiModule } from "../module.ts";

const code = z.string().trim().min(1, "This is mandatory").max(30).transform((v) => v.toUpperCase());
const active = z.boolean();
const optGstin = z.preprocess((v) => (typeof v === "string" ? v.trim().toUpperCase() || null : (v ?? null)),
  z.string().regex(/^[0-9]{2}[0-9A-Z]{13}$/, "A GSTIN is 15 letters and digits, starting with the 2-digit state code").nullable());
const POOLS = ["QUARANTINE", "RM", "CHIPS", "WASHING", "REUSABLE", "OFF_BATCH", "REJECTION", "FG", "SCRAP"] as const;

export const core: ApiModule = {
  code: "core",
  actions: {
    "add-item": action(
      z.object({ code, name: text, type: z.enum(["RM", "CHIP", "PACKING", "FG"]), packKg: kg, minLevelKg: optKg, reorderKg: optKg }),
      `INSERT INTO items (item_code, item_name, item_type, standard_pack_kg, min_level_kg, reorder_kg)
       VALUES ($1, $2, $3, $4, coalesce($5::numeric, 0), coalesce($6::numeric, 0)) RETURNING id AS result`,
      (i) => [i.code, i.name, i.type, i.packKg, i.minLevelKg, i.reorderKg],
    ),
    // The standard pack is not editable: bags already counted were worked out from it.
    "edit-item": action(
      z.object({ id, name: text, active, minLevelKg: optKg, reorderKg: optKg }),
      `UPDATE items SET item_name = $2, is_active = $3, min_level_kg = coalesce($4::numeric, 0), reorder_kg = coalesce($5::numeric, 0)
       WHERE id = $1 RETURNING id AS result`,
      (i) => [i.id, i.name, i.active, i.minLevelKg, i.reorderKg],
    ),
    // Ray Colors sorts washing by colour. A category is switched off, never deleted: lots carry it.
    "add-washing-category": action(
      z.object({ code, name: text }),
      "INSERT INTO washing_categories (category_code, name) VALUES ($1, $2) RETURNING id AS result",
      (i) => [i.code, i.name],
    ),
    "edit-washing-category": action(
      z.object({ id, name: text, active }),
      "UPDATE washing_categories SET name = $2, is_active = $3 WHERE id = $1 RETURNING id AS result",
      (i) => [i.id, i.name, i.active],
    ),
    // Job workers material is sent to for a process. ITC-04 needs their GSTIN and state.
    "add-job-worker": action(
      z.object({ name: text, gstin: optGstin, state: text, address: optText }),
      "INSERT INTO job_workers (name, gstin, state, address) VALUES ($1, $2, $3, $4) RETURNING id AS result",
      (i) => [i.name, i.gstin, i.state, i.address],
    ),
    "edit-job-worker": action(
      z.object({ id, name: text, gstin: optGstin, state: text, address: optText, active }),
      "UPDATE job_workers SET name = $2, gstin = $3, state = $4, address = $5, is_active = $6 WHERE id = $1 RETURNING id AS result",
      (i) => [i.id, i.name, i.gstin, i.state, i.address, i.active],
    ),
    "add-godown": action(
      z.object({ code, name: text, address: optText, hasGuard: z.boolean() }),
      "INSERT INTO godowns (godown_code, godown_name, site_address, has_guard) VALUES ($1, $2, $3, $4) RETURNING id AS result",
      (i) => [i.code, i.name, i.address, i.hasGuard],
    ),
    "edit-godown": action(
      z.object({ id, name: text, address: optText, hasGuard: z.boolean(), active }),
      "UPDATE godowns SET godown_name = $2, site_address = $3, has_guard = $4, is_active = $5 WHERE id = $1 RETURNING id AS result",
      (i) => [i.id, i.name, i.address, i.hasGuard, i.active],
    ),
    "add-bay": action(
      z.object({ godownId: id, code, name: text }),
      "INSERT INTO sub_locations (godown_id, sub_location_code, name) VALUES ($1, $2, $3) RETURNING id AS result",
      (i) => [i.godownId, i.code, i.name],
    ),
    "edit-bay": action(
      z.object({ id, name: text, active }),
      "UPDATE sub_locations SET name = $2, is_active = $3 WHERE id = $1 RETURNING id AS result",
      (i) => [i.id, i.name, i.active],
    ),
    "add-user": action(
      z.object({ name: text, positionId: id }),
      "INSERT INTO app_users (name, position_id) VALUES ($1, $2) RETURNING id AS result",
      (i) => [i.name, i.positionId],
    ),
    "edit-user": action(
      z.object({ id, name: text, positionId: id, active }),
      "UPDATE app_users SET name = $2, position_id = $3, is_active = $4 WHERE id = $1 RETURNING id AS result",
      (i) => [i.id, i.name, i.positionId, i.active],
    ),
    "edit-position": action(
      z.object({ id, pools: z.array(z.enum(POOLS)), canReleaseQc: z.boolean() }),
      "UPDATE positions SET pools_handled = $2, can_release_qc = $3 WHERE id = $1 RETURNING id AS result",
      (i) => [i.id, i.pools, i.canReleaseQc],
    ),
  },
  lists: {
    users: `SELECT u.id, u.name, p.position_name, p.is_head, p.is_management FROM app_users u JOIN positions p ON p.id = u.position_id
            WHERE u.is_active AND p.is_active ORDER BY p.id, u.name`,
    items: "SELECT id, item_code, item_name, item_type FROM items WHERE is_active ORDER BY item_name",
    "all-items": "SELECT id, item_code, item_name, item_type, standard_pack_kg, min_level_kg, reorder_kg, is_active FROM items ORDER BY is_active DESC, item_type, item_name",
    "all-job-workers": `SELECT w.id, w.name, w.gstin, w.state, w.address, w.is_active,
            (SELECT count(*)::int FROM outwards o WHERE o.job_worker_id = w.id) AS outwards
            FROM job_workers w ORDER BY w.is_active DESC, w.name`,
    "all-washing-categories": `SELECT c.id, c.category_code, c.name, c.is_active,
            (SELECT count(*)::int FROM lot_tags t WHERE t.tag_type = 'washing_category' AND t.tag_value = c.category_code) AS lots
            FROM washing_categories c ORDER BY c.is_active DESC, c.name`,
    "all-godowns": "SELECT id, godown_code, godown_name, site_address, has_guard, is_active FROM godowns ORDER BY id",
    "all-bays": "SELECT id, godown_id, sub_location_code, name, is_active FROM sub_locations ORDER BY godown_id, name",
    "all-users": `SELECT u.id, u.name, u.position_id, p.position_name, u.is_active, s.username, s.is_temporary, s.is_paused, s.last_sign_in FROM app_users u JOIN positions p ON p.id = u.position_id
            LEFT JOIN sign_in_status s ON s.user_id = u.id ORDER BY u.is_active DESC, p.id, u.name`,
    positions: "SELECT id, position_name, is_head, is_management, can_release_qc, pools_handled FROM positions WHERE is_active ORDER BY id",
    pools: "SELECT code, name FROM places WHERE is_pool ORDER BY sort_order",
  },
};
