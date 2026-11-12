/**
 * Reset the Routes Agro administrator's Better Auth password on Neon.
 *
 * Run from the repository root:
 *   node scripts/reset-neon-admin-password.mjs
 *
 * Reads DATABASE_URL from the environment or prompts for it without echoing.
 * The password is also entered without echoing and is never logged.
 * Does not touch Supabase or any public business records.
 */
import { Pool } from "pg";
import { hashPassword } from "better-auth/crypto";
import { stdin, stdout } from "node:process";

const admin = {
  id: "e62fb546-b2ef-4165-a8d7-b343c2c7aa5b",
  name: "Routes Admin",
  email: "routesagro@gmail.com",
};

function readHidden(prompt) {
  if (!stdin.isTTY || typeof stdin.setRawMode !== "function") {
    throw new Error("Run this command in an interactive Terminal.");
  }
  stdout.write(prompt);
  return new Promise((resolve, reject) => {
    let value = "";
    const cleanup = () => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
    };
    const onData = (chunk) => {
      for (const char of chunk.toString("utf8")) {
        if (char === "\u0003") {
          cleanup();
          reject(new Error("Cancelled."));
          return;
        }
        if (char === "\r" || char === "\n") {
          cleanup();
          stdout.write("\n");
          resolve(value);
          return;
        }
        if (char === "\u007f" || char === "\b") {
          if (value.length) {
            value = value.slice(0, -1);
            stdout.write("\b \b");
          }
        } else if (char >= " " && char !== "\u007f") {
          value += char;
          stdout.write("*");
        }
      }
    };
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
  });
}

let connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  connectionString = await readHidden("Neon DIRECT connection string (migration-test branch): ");
}
if (!connectionString.includes(".neon.tech")) {
  throw new Error("Refusing to continue: DATABASE_URL must be a Neon connection string.");
}

const confirmation = await new Promise((resolve) => {
  stdout.write("Type RESET-NEON-ADMIN to confirm the Neon migration-test database: ");
  stdin.once("data", (data) => resolve(data.toString("utf8").trim()));
});
if (confirmation !== "RESET-NEON-ADMIN") {
  throw new Error("Cancelled. No database changes were made.");
}

const password = await readHidden("Enter a NEW admin password (minimum 12 characters): ");
if (password.length < 12) throw new Error("Password must contain at least 12 characters.");
const passwordHash = await hashPassword(password);
const pool = new Pool({ connectionString, max: 1 });

try {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const found = await client.query(
      'SELECT id, email FROM auth."user" WHERE id = $1 OR lower(email) = lower($2) FOR UPDATE',
      [admin.id, admin.email],
    );
    const conflict = found.rows.find(
      (row) => String(row.id) !== admin.id || row.email.toLowerCase() !== admin.email,
    );
    if (conflict) {
      throw new Error("An account identity conflict exists. No account was changed.");
    }

    await client.query(
      `INSERT INTO auth."user" (id, name, email, "emailVerified", image, "createdAt", "updatedAt")
       VALUES ($1, $2, $3, true, NULL, now(), now())
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         email = EXCLUDED.email,
         "emailVerified" = true,
         "updatedAt" = now()`,
      [admin.id, admin.name, admin.email],
    );

    const accounts = await client.query(
      'SELECT id FROM auth.account WHERE "userId" = $1 AND "providerId" = \'credential\' ORDER BY "createdAt" LIMIT 1',
      [admin.id],
    );

    if (accounts.rowCount) {
      await client.query(
        'UPDATE auth.account SET password = $1, "updatedAt" = now() WHERE id = $2',
        [passwordHash, accounts.rows[0].id],
      );
    } else {
      await client.query(
        `INSERT INTO auth.account
          (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
         VALUES (gen_random_uuid(), $1, 'credential', $1, $2, now(), now())`,
        [admin.id, passwordHash],
      );
    }

    await client.query("COMMIT");
    stdout.write("Admin password reset successfully for routesagro@gmail.com.\n");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
} finally {
  await pool.end();
}
