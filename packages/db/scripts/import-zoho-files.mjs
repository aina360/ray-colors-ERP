// Puts files downloaded from Zoho CRM into Documents: node packages/db/scripts/import-zoho-files.mjs <folder> [--check]
// Zoho's connector lists the files attached to records but spoils their contents, so they are downloaded by hand.
// A file attached to a record in Zoho is known by its name and size and goes on that record. Any other is a general document, which everyone in Sales
// sees, unless it is in a folder named Darteno or Ray Nano: those only Management sees. Run import-zoho.mjs first. Safe to run again.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { required } from "./env.mjs";

const ALLOWED = /\.(pdf|png|jpe?g|webp|gif|heic|docx?|xlsx?|pptx?|csv|txt|zip)$/i, LARGEST = 20 * 1024 * 1024;
const OTHERS = { darteno: "Darteno", "ray nano": "Ray Nano" };
/** A second download of the same name gets " (1)" from the browser. */
const plain = (name) => name.toLowerCase().replace(/ \(\d+\)(?=\.[^.]+$)/, "").replace(/[^\p{L}\p{N}.]+/gu, " ").trim();
const kindOf = (name) => (/\b(agreement|nda|mou)\b/i.test(name.replaceAll("_", " ")) ? "Agreement" : /catalog/i.test(name) ? "Catalogue" : "Other");

export async function importZohoFiles(url, folder, { check = false } = {}) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  const result = { onRecords: [], general: [], there: [], refused: [], missing: [] };
  try {
    await c.query("BEGIN");
    const by = (await c.query("SELECT u.id FROM app_users u JOIN positions p ON p.id = u.position_id WHERE p.position_code = 'MANAGEMENT' AND u.is_active ORDER BY u.id LIMIT 1")).rows[0]?.id;
    if (!by) throw new Error("There is nobody in Management to add them.");
    // A contact has no documents of its own: its file goes on its company.
    const attached = (await c.query(`
      SELECT a.zoho_id, z.record->>'File_Name' AS name, (z.record->>'Size')::int AS size, a.happened_at, a.business, a.lead_id, CASE WHEN a.lead_id IS NULL THEN a.deal_id END AS deal_id,
             CASE WHEN num_nonnulls(a.lead_id, a.deal_id) = 0 THEN coalesce(a.party_id, x.party_id) END AS party_id
        FROM zoho_originals z JOIN crm_activities a ON a.zoho_id = z.zoho_id LEFT JOIN crm_contacts x ON x.id = a.contact_id WHERE z.module = 'Attachments' ORDER BY a.zoho_id`)).rows;
    const found = new Set();
    async function add(file, bytes, on) {
      const link = [on.lead_id ?? null, on.deal_id ?? null, on.party_id ?? null];
      const there = await c.query(`SELECT 1 FROM crm_documents WHERE file_name = $1 AND size = $2 AND business = $3 AND lead_id IS NOT DISTINCT FROM $4 AND deal_id IS NOT DISTINCT FROM $5 AND party_id IS NOT DISTINCT FROM $6`, [on.name, bytes.length, on.business, ...link]);
      if (there.rows.length) return void result.there.push(file);
      const id = (await c.query(`INSERT INTO crm_documents (name, kind, file_name, size, note, lead_id, deal_id, party_id, business, added_by, created_at, complete) VALUES ($1, $2, $3, $4, 'From Zoho', $5, $6, $7, $8, $9, coalesce($10, now()), true) RETURNING id`,
        [on.name.replace(/\.[^.]+$/, ""), kindOf(on.name), on.name, bytes.length, ...link, on.business, by, on.happened_at ?? null])).rows[0].id;
      await c.query("INSERT INTO crm_document_parts VALUES ($1, 1, $2)", [id, bytes]);
      result[link.some(Boolean) ? "onRecords" : "general"].push(file);
    }
    const files = fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && !/^(\.|desktop\.ini$|thumbs\.db$)/i.test(e.name)).map((e) => path.join(e.parentPath, e.name)).sort();
    for (const full of files) {
      const file = path.relative(folder, full), name = path.basename(full), size = fs.statSync(full).size;
      if (!ALLOWED.test(name) || !size || size > LARGEST) { result.refused.push(`${file}: ${!size ? "empty" : size > LARGEST ? "larger than 20 MB" : "not a kind of file that is kept"}`); continue; }
      const bytes = fs.readFileSync(full), records = attached.filter((a) => a.size === size && plain(a.name) === plain(name));
      for (const a of records) { found.add(a.zoho_id); await add(file, bytes, a); }
      const folderOf = file.split(path.sep).slice(0, -1).map((f) => OTHERS[f.toLowerCase()]).find(Boolean);
      if (!records.length) await add(file, bytes, { name, business: folderOf ?? "Ray Colors" });
    }
    result.missing = attached.filter((a) => !found.has(a.zoho_id)).map((a) => a.name);
    await c.query(check ? "ROLLBACK" : "COMMIT");
    return result;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    await c.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const folder = process.argv[2], check = process.argv.includes("--check");
  if (!folder || folder.startsWith("--")) { console.error("Give the folder: node packages/db/scripts/import-zoho-files.mjs <folder> [--check]"); process.exit(1); }
  try {
    const r = await importZohoFiles(required("DATABASE_URL_OWNER"), folder, { check });
    for (const [title, of] of [["Put on their record", r.onRecords], ["General documents", r.general], ["Here already", r.there], ["Not taken", r.refused], ["Attached in Zoho, but not in the folder", r.missing]]) console.log(`${title}: ${of.length}${of.length ? `\n  ${of.join("\n  ")}` : ""}`);
    console.log(check ? "Checked. Nothing was saved." : "Done.");
  } catch (e) {
    console.error(`Nothing was added. ${e.message}`);
    process.exit(1);
  }
}
