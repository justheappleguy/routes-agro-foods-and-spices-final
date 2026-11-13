/**
 * Bootstrap the two existing Routes Agro staff identities in Better Auth.
 *
 * This preserves the UUIDs referenced by public.profiles, public.user_roles,
 * and historical created_by/staff_id columns. It intentionally does NOT
 * import Supabase bcrypt password hashes. Each staff member chooses a new
 * password interactively; passwords are never printed or written to disk.
 *
 * Run only after db/migrations/0001_better_auth.sql has been applied:
 *   DATABASE_URL='(Neon migration-test URL)' node scripts/bootstrap-neon-auth-users.mjs
 *
 * Then import the public business rows from routes-agro-neon-import.sql.
 */

import { Pool } from "pg";
import { hashPassword } from "better-auth/crypto";
import { stdin, stdout } from "node:process";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL must point to the Neon migration-test branch.");
}

const users = [
  {
    id: "95b93d10-a9f9-4f24-984f-9cf5f82e927d",
    name: "preejithmohan98",
    email: "preejithmohan98@gmail.com",
  },
  {
    id: "e62fb546-b2ef-4165-a8d7-b343c2c7aa5b",
    name: "Routes Admin",
    email: "routesagro@gmail.com",
  },
];

function readHidden(prompt) {
  if (!stdin.isTTY || typeof stdin.setRawMode !== "function") {
    return Promise.reject(
      new Error("Run this script in an interactive Terminal so passwords can be entered securely."),
    );
  }

  stdout.write(prompt);
  return new Promise((resolve, reject) => {
    let value = "";
    const onData = (chunk) => {
      for (const char of chunk.toString("utf8")) {
        if (char === "\u0003") {
          cleanup();
          reject(new Error("Password entry cancelled."));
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
          continue;
        }
        if (char >= " " && char !== "\u007f") {
          value += char;
          stdout.write("*");
        }
      }
    };

    const cleanup = () => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
    };

    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
  });
}

const pool = new Pool({ connectionString, max: 1 });

try {
  for (const user of users) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const existing = await client.query(
        'SELECT id, email FROM auth."user" WHERE id = $1 OR lower(email) = lower($2) FOR UPDATE',
        [user.id, user.email],
      );

      const conflicting = existing.rows.find(
        (row) => String(row.id) !== user.id || row.email.toLowerCase() !== user.email.toLowerCase(),
      );
      if (conflicting) {
        throw new Error(`Identity conflict found for ${user.email}; refusing to change another account.`);
      }

      await client.query(
        `INSERT INTO auth."user" (id, name, email, "emailVerified", image, "createdAt", "updatedAt")
         VALUES ($1, $2, $3, true, NULL, now(), now())
         ON CONFLICT (id) DO UPDATE
           SET name = EXCLUDED.name, email = EXCLUDED.email,
               "emailVerified" = true, "updatedAt" = now()`,
        [user.id, user.name, user.email],
      );

      const credential = await client.query(
        'SELECT id, password FROM auth.account WHERE "userId" = $1 AND "providerId" = \'credential\' LIMIT 1',
        [user.id],
      );

      if (credential.rowCount && credential.rows[0].password) {
        await client.query("COMMIT");
        stdout.write(`Already configured: ${user.email}\n`);
        continue;
      }

      const password = await readHidden(`Set a new password for ${user.email}: `);
      if (password.length < 12) {
        throw new Error("Use a password with at least 12 characters. No changes were committed for this user.");
      }

      const passwordHash = await hashPassword(password);
      if (credential.rowCount) {
        await client.query(
          'UPDATE auth.account SET password = $1, "updatedAt" = now() WHERE id = $2',
          [passwordHash, credential.rows[0].id],
        );
      } else {
        await client.query(
          `INSERT INTO auth.account
             (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
           VALUES (gen_random_uuid(), $1, 'credential', $1, $2, now(), now())`,
          [user.id, passwordHash],
        );
      }

      await client.query("COMMIT");
      stdout.write(`Better Auth identity ready: ${user.email}\n`);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
} finally {
  await pool.end();
}
