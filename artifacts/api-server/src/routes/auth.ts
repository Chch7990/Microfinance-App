import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import { adminSessions } from "../lib/sessions";
import { findUserByEmail, type Role } from "./users";

const router: IRouter = Router();

function genToken(): string {
  return (
    Math.random().toString(36).slice(2) +
    Math.random().toString(36).slice(2) +
    Date.now().toString(36)
  );
}

function isValidEmail(s: unknown): s is string {
  return typeof s === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

function normalizeEmail(s: unknown): string {
  return (typeof s === "string" ? s : "").trim().toLowerCase();
}

// Password + role-based login — replaces the previous OTP flow.
// role='user' accounts can only log in on the User tab, role='admin'
// accounts only on the Admin tab (strict match, no overlap).
router.post("/auth/login", async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const password = (req.body?.password ?? "").toString();
  const role: Role = req.body?.role === "admin" ? "admin" : "user";

  if (!isValidEmail(email)) {
    return res.status(400).json({ ok: false, error: "Invalid email" });
  }
  if (!password) {
    return res.status(400).json({ ok: false, error: "Password required" });
  }

  const u = await findUserByEmail(email);
  if (!u) {
    return res
      .status(403)
      .json({ ok: false, error: "Email not registered. Ask admin to create your account." });
  }
  if (u.role !== role) {
    return res.status(403).json({
      ok: false,
      error:
        role === "admin"
          ? "This account is not an admin. Use the User tab instead."
          : "This account is an admin. Use the Admin tab instead.",
    });
  }
  if (u.password !== password) {
    return res.status(401).json({ ok: false, error: "Incorrect password" });
  }

  const user = { uid: u.uid, name: u.name, email: u.email, branch: u.branch };

  if (role === "admin") {
    const token = genToken();
    adminSessions.set(token, {
      uid: u.uid,
      name: u.name,
      email: u.email,
      branch: u.branch,
      createdAt: Date.now(),
    });
    return res.json({ ok: true, role: "admin", token, user, mustChangePassword: u.mustChangePassword });
  }

  return res.json({ ok: true, role: "user", user, mustChangePassword: u.mustChangePassword });
});

// Change password — called right after login when mustChangePassword is true
// (or any time after, since there's no forgot-password flow). Identifies the
// user by current email + current password rather than a session token, so
// it works immediately after the first-ever login.
router.post("/auth/change-password", async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const currentPassword = (req.body?.currentPassword ?? "").toString();
  const newPassword = (req.body?.newPassword ?? "").toString();
  const role: Role = req.body?.role === "admin" ? "admin" : "user";

  if (!isValidEmail(email)) {
    return res.status(400).json({ ok: false, error: "Invalid email" });
  }
  if (newPassword.length < 4) {
    return res.status(400).json({ ok: false, error: "New password must be at least 4 characters" });
  }

  const u = await findUserByEmail(email);
  if (!u || u.role !== role) {
    return res.status(403).json({ ok: false, error: "Account not found" });
  }
  if (u.password !== currentPassword) {
    return res.status(401).json({ ok: false, error: "Current password is incorrect" });
  }

  await db
    .update(usersTable)
    .set({ password: newPassword, mustChangePassword: false })
    .where(eq(usersTable.uid, u.uid));

  res.json({ ok: true });
});

export default router;
