import { pgTable, text, bigint, boolean, pgEnum } from "drizzle-orm/pg-core";

export const userRoleEnum = pgEnum("user_role", ["user", "admin"]);

export const DEFAULT_PASSWORD = "Light@123";

export const usersTable = pgTable("users", {
  uid: text("uid").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  branch: text("branch").notNull(),
  role: userRoleEnum("role").notNull().default("user"),
  // Stored in plain text intentionally — no forgot/reset-password flow exists,
  // so admins need to be able to read/communicate a user's password directly.
  password: text("password").notNull().default(DEFAULT_PASSWORD),
  mustChangePassword: boolean("must_change_password").notNull().default(true),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
});

export type InsertUser = typeof usersTable.$inferInsert;
export type AppUser = typeof usersTable.$inferSelect;
