import {
  randomBytes,
  randomUUID,
  scrypt,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import { promisify } from "node:util";
import { input, fail } from "./validation.js";
const derive = promisify(scrypt);
const digest = (token) => createHash("sha256").update(token).digest("hex");
export async function registerAuth(app, { q, serial, limit, env }) {
  async function create(email, password, name, role) {
    const salt = randomBytes(16).toString("hex");
    const hash =
      salt + ":" + (await derive(password, salt, 64)).toString("hex");
    const id = randomUUID();
    const rows = await serial(() =>
      q(
        "INSERT INTO users VALUES(?,?,?,?,?) ON CONFLICT(email) DO NOTHING RETURNING id",
        id,
        email,
        name,
        hash,
        role,
      ),
    );
    if (!rows.length) fail(409, "Email already registered.");
    return { id, email, name, role };
  }
  if (env.ADMIN_EMAIL && env.ADMIN_PASSWORD?.length >= 12) {
    const email = env.ADMIN_EMAIL.trim().toLowerCase();
    if (
      !(await serial(() => q("SELECT id FROM users WHERE email=?", email)))
        .length
    )
      await create(email, env.ADMIN_PASSWORD, "Scorer", "admin");
  }
  app.post(["/api/auth/signup", "/api/auth/login"], async (req, res) => {
    limit("auth" + req.ip, 40, 60000);
    const email = input(req.body?.email, 254).toLowerCase();
    const password = req.body.password;
    if (
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      typeof password !== "string" ||
      password.length < 8 ||
      password.length > 256
    )
      fail(400, "Use a valid email and at least 8 password characters.");
    let user;
    if (req.path.endsWith("signup"))
      user = await create(email, password, input(req.body.name, 36), "fan");
    else {
      const row = (
        await serial(() => q("SELECT * FROM users WHERE email=?", email))
      )[0];
      const [salt, hash] = (row?.hash || "dummy:").split(":");
      const test = await derive(password, salt, 64);
      if (!row || !timingSafeEqual(test, Buffer.from(hash, "hex")))
        fail(401, "Incorrect email or password.");
      user = { id: row.id, email, name: row.name, role: row.role };
    }
    const token = randomBytes(32).toString("hex");
    await serial(() =>
      q(
        "INSERT INTO sessions VALUES(?,?,?)",
        digest(token),
        user.id,
        Date.now() + 604800000,
      ),
    );
    res.json({ token, user });
  });
  async function auth(req, res, next) {
    const token = req.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
    const user =
      token &&
      (
        await serial(() =>
          q(
            "SELECT users.id,name,role FROM users JOIN sessions ON users.id=uid WHERE digest=? AND expires>?",
            digest(token),
            Date.now(),
          ),
        )
      )[0];
    if (!user) fail(401, "Sign in to continue.");
    req.user = user;
    req.digest = digest(token);
    next();
  }
  app.post("/api/auth/logout", auth, async (req, res) => {
    await serial(() => q("DELETE FROM alerts WHERE uid=?", req.user.id));
    await serial(() => q("DELETE FROM sessions WHERE digest=?", req.digest));
    res.json({ ok: true });
  });
  return auth;
}
