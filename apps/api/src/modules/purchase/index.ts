// Purchase, so far only its suppliers. The table is written directly; a trigger checks who is doing it.
import { z } from "zod";
import { action, id, optText, text, type ApiModule } from "../../module.ts";

const optGstin = z.preprocess((v) => (typeof v === "string" ? v.trim().toUpperCase() || null : (v ?? null)),
  z.string().regex(/^[0-9]{2}[0-9A-Z]{13}$/, "A GSTIN is 15 letters and digits, starting with the 2-digit state code").nullable());
const supplier = { name: text, gstin: optGstin, pan: optText, contactName: optText, phone: optText, email: optText, address: optText, city: optText, state: optText, pincode: optText };
const values = (i: z.infer<z.ZodObject<typeof supplier>>) => [i.name, i.gstin, i.pan, i.contactName, i.phone, i.email, i.address, i.city, i.state, i.pincode];

export const purchase: ApiModule = {
  code: "purchase",
  actions: {
    "add-supplier": action(
      z.object(supplier),
      `INSERT INTO suppliers (name, gstin, pan, contact_name, phone, email, address, city, state, pincode)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id AS result`,
      values,
    ),
    "edit-supplier": action(
      z.object({ id, ...supplier, active: z.boolean() }),
      `UPDATE suppliers SET name = $1, gstin = $2, pan = $3, contact_name = $4, phone = $5, email = $6, address = $7, city = $8, state = $9, pincode = $10, is_active = $11
       WHERE id = $12 RETURNING id AS result`,
      (i) => [...values(i), i.active, i.id],
    ),
  },
  // Personal, because Management also sees the vendors of the other businesses.
  lists: { suppliers: { personal: true, sql: "SELECT * FROM suppliers_for_me()", params: [] } },
};
