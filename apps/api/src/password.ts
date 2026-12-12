// Password hashing. Also used by the database scripts, so it depends on nothing but Node.
import { randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";

const N = 2 ** 15, r = 8, p = 3; // about 32 MB and a tenth of a second for each try
const derive = (password: string, salt: Buffer, n: number, rr: number, pp: number) =>
  new Promise<Buffer>((ok, no) => scrypt(password.normalize("NFKC"), salt, 32, { N: n, r: rr, p: pp, maxmem: 256 * n * rr }, (e, key) => (e ? no(e) : ok(key))));

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return ["scrypt", N, r, p, salt.toString("base64"), (await derive(password, salt, N, r, p)).toString("base64")].join("$");
}
export async function checkPassword(password: string, hash: string): Promise<boolean> {
  const [, n, rr, pp, salt, key] = hash.split("$");
  const want = Buffer.from(key!, "base64");
  return timingSafeEqual(want, await derive(password, Buffer.from(salt!, "base64"), Number(n), Number(rr), Number(pp)));
}

/** Easy to read out over the phone: no letters or numbers that look alike. */
export function temporaryPassword(): string {
  const letters = "abcdefghjkmnpqrstuvwxyz23456789";
  const part = () => Array.from({ length: 4 }, () => letters[randomInt(letters.length)]).join("");
  return [part(), part(), part()].join("-");
}

const common = ["password", "raycolor", "12345678", "87654321", "qwerty", "admin123", "welcome", "abcd1234", "11111111", "00000000"];
/** What is wrong with a new password, or nothing. */
export function passwordProblem(password: string, username: string): string | undefined {
  const low = password.toLowerCase();
  if (password.length < 10) return "Use at least 10 characters. A few words together work well";
  if (password.length > 200) return "Use at most 200 characters";
  if (new Set(low).size < 5 || common.some((c) => low.startsWith(c)) || low.includes(username)) return "That password is too easy to guess";
}
