// Signing in and out. The browser holds only a random token in a cookie that scripts cannot read;
// the database holds that token's hash and decides whether the session is still good.
import { createHash, randomBytes } from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import type pg from "pg";
import { z } from "zod";
import { checkPassword, hashPassword, passwordProblem, temporaryPassword } from "./password.ts";

export type Person = {
  id: string; name: string; username: string; must_change_password: boolean; position_id: string; position_code: string; position_name: string;
  is_head: boolean; is_management: boolean; can_release_qc: boolean; pools_handled: string[];
};
declare global {
  namespace Express {
    interface Request { person: Person; tokenHash: string }
  }
}

const live = process.env.NODE_ENV === "production";
const COOKIE = live ? "__Host-rc_session" : "rc_session";
// Strict: another website can never make the browser send this cookie with a request.
const options = { httpOnly: true, sameSite: "strict", secure: live, path: "/" } as const;
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const tokenOf = (req: Request) => req.get("cookie")?.split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
const refuse = (res: Response, status: number, code: string, message: string) => void res.status(status).json({ code, message });
const WRONG = "Wrong username or password. After 5 wrong tries, sign-in pauses for 15 minutes.";
// Checked when the username is unknown, so that takes as long as a wrong password does.
const nobody = hashPassword(randomBytes(16).toString("hex"));

export function auth(pool: pg.Pool) {
  /** Lets a request through only for a live session, and says whose it is. */
  async function signedIn(req: Request, res: Response, next: NextFunction) {
    const token = tokenOf(req);
    const tokenHash = token && hashToken(token);
    const person = tokenHash ? (await pool.query<Person>("SELECT * FROM session_person($1)", [tokenHash])).rows[0] : undefined;
    if (!person || !tokenHash) return refuse(res, 401, "SIGNED_OUT", "Please sign in");
    req.person = person;
    req.tokenHash = tokenHash;
    next();
  }
  function passwordIsOwn(req: Request, res: Response, next: NextFunction) {
    if (req.person.must_change_password) return refuse(res, 403, "MUST_CHANGE", "Choose your own password first");
    next();
  }
  /** One database call as the signed-in person. */
  async function asPerson(person: Person, sql: string, args: unknown[]) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.user_id', $1, true)", [person.id]);
      const { rows } = await client.query(sql, args);
      await client.query("COMMIT");
      return rows;
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  }
  async function rightPassword(username: string, password: string) {
    const { rows: [account] } = await pool.query<{ user_id: string; password_hash: string }>("SELECT * FROM begin_sign_in($1)", [username]);
    const right = await checkPassword(password, account?.password_hash ?? (await nobody));
    return right && account ? account.user_id : undefined;
  }

  const router = Router();
  const typed = z.string().min(1, "This is mandatory").max(200);

  router.post("/sign-in", async (req, res) => {
    const { username, password } = z.object({ username: typed, password: typed }).parse(req.body);
    const userId = await rightPassword(username, password);
    if (!userId) return refuse(res, 401, "WRONG", WRONG);
    const old = tokenOf(req);
    if (old) await pool.query("SELECT end_session($1)", [hashToken(old)]);
    const token = randomBytes(32).toString("base64url");
    await pool.query("SELECT start_session($1, $2, $3)", [userId, hashToken(token), req.get("user-agent") ?? null]);
    res.cookie(COOKIE, token, { ...options, maxAge: 7 * 24 * 60 * 60 * 1000 });
    res.json((await pool.query("SELECT * FROM session_person($1)", [hashToken(token)])).rows[0]);
  });

  router.post("/sign-out", async (req, res) => {
    const token = tokenOf(req);
    if (token) await pool.query("SELECT end_session($1)", [hashToken(token)]);
    res.clearCookie(COOKIE, options);
    res.json({ result: null });
  });

  router.get("/me", signedIn, (req, res) => void res.json(req.person));

  router.post("/change-password", signedIn, async (req, res) => {
    const { current, next } = z.object({ current: typed, next: z.string() }).parse(req.body);
    const problem = passwordProblem(next, req.person.username) ?? (next === current ? "Choose a password you have not used here" : undefined);
    if (problem) return refuse(res, 400, "INPUT", problem);
    if (!(await rightPassword(req.person.username, current))) return refuse(res, 400, "WRONG", "Your current password is not right. After 5 wrong tries, this pauses for 15 minutes.");
    await asPerson(req.person, "SELECT change_password($1, $2)", [await hashPassword(next), req.tokenHash]);
    res.json({ result: null });
  });

  // The temporary password is shown once to whoever made it, and kept only as a hash.
  router.post("/give-sign-in", signedIn, passwordIsOwn, async (req, res) => {
    const { userId, username } = z.object({ userId: z.string().regex(/^\d{1,18}$/), username: typed }).parse(req.body);
    const password = temporaryPassword();
    await asPerson(req.person, "SELECT give_sign_in($1, $2, $3)", [userId, username, await hashPassword(password)]);
    res.json({ result: password });
  });

  return { router, signedIn, passwordIsOwn, asPerson };
}
