import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";

dotenv.config({ path: fileURLToPath(new URL("../.env", import.meta.url)) });

const sqlitePath = fileURLToPath(new URL("../prisma/dev.db", import.meta.url));
const dryRun = process.argv.includes("--dry-run");
const prisma = new PrismaClient();

const definitions = [
  { table: "User", delegate: "user", naturalKey: ["name"] },
  { table: "Group", delegate: "group", naturalKey: ["token"], refs: { leaderId: "User" } },
  { table: "Membership", delegate: "membership", naturalKey: ["userId", "groupId"], refs: { userId: "User", groupId: "Group" } },
  { table: "Contribution", delegate: "contribution", refs: { groupId: "Group", membershipId: "Membership" } },
  { table: "Loan", delegate: "loan", refs: { groupId: "Group", membershipId: "Membership" } },
  { table: "Event", delegate: "event", refs: { groupId: "Group" } },
  { table: "Announcement", delegate: "announcement", refs: { groupId: "Group", authorId: "User" } },
  { table: "Fine", delegate: "fine", refs: { groupId: "Group", membershipId: "Membership" } },
  { table: "Emergency", delegate: "emergency", refs: { groupId: "Group" } },
];

const dateFields = new Set(["createdAt", "joinedAt", "date"]);
const booleanFields = new Set(["prefSms", "prefEmail", "prefReminders", "flagged", "anomalyFlag"]);
const idMaps = new Map(definitions.map(({ table }) => [table, new Map()]));

function readSqliteTable(table) {
  const sql = `SELECT * FROM "${table}" ORDER BY "id"`;
  const output = execFileSync("sqlite3", ["-json", sqlitePath, sql], { encoding: "utf8" });
  return output.trim() ? JSON.parse(output) : [];
}

function normalizeSource(row) {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => {
    if (value == null) return [key, value];
    if (dateFields.has(key)) return [key, new Date(value)];
    if (booleanFields.has(key)) return [key, Boolean(value)];
    return [key, value];
  }));
}

function canonical(value) {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number" && Number.isInteger(value)) return value;
  return value;
}

function matches(source, target, omitId = false) {
  const keys = Object.keys(source).filter((key) => !(omitId && key === "id"));
  return keys.every((key) => canonical(source[key]) === canonical(target[key]));
}

function keyMatches(row, candidate, keys) {
  return keys.every((key) => canonical(row[key]) === canonical(candidate[key]));
}

function quoteIdentifier(value) {
  return `"${value.replaceAll('"', '""')}"`;
}

function quoteValue(value) {
  if (value === null || value === undefined) return "NULL";
  if (value instanceof Date) {
    return `'${value.toISOString().replace("T", " ").replace("Z", "")}'`;
  }
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Encountered a non-finite numeric value.");
    return String(value);
  }
  return `'${String(value).replaceAll("'", "''")}'`;
}

function transferTable(definition, sources, existing, maps, statements) {
  const { table, delegate, naturalKey = [], refs = {} } = definition;
  const idMap = maps.get(table);
  const maxId = Math.max(0, ...sources.map((row) => row.id), ...existing.map((row) => row.id));
  let nextId = maxId + 1;
  const actions = { copied: 0, updated: 0, matched: 0, remapped: 0 };

  for (const raw of sources) {
    const source = normalizeSource(raw);
    for (const [field, parentTable] of Object.entries(refs)) {
      source[field] = maps.get(parentTable).get(source[field]);
      if (source[field] === undefined) {
        throw new Error(`${table} row ${raw.id} references a missing ${parentTable} row.`);
      }
    }

    const byNaturalKey = naturalKey.length
      ? existing.find((row) => keyMatches(row, source, naturalKey))
      : null;
    const byId = existing.find((row) => row.id === source.id);
    if (byNaturalKey) {
      if (matches(source, byNaturalKey, true)) {
        idMap.set(raw.id, byNaturalKey.id);
        actions.matched++;
        continue;
      }

      const target = { ...source, id: byNaturalKey.id };
      const fields = Object.keys(source).filter((key) => key !== "id");
      statements.push(
        `UPDATE public.${quoteIdentifier(table)} SET ${fields.map((key) => `${quoteIdentifier(key)} = ${quoteValue(target[key])}`).join(", ")} WHERE ${quoteIdentifier("id")} = ${quoteValue(byNaturalKey.id)};`
      );
      Object.assign(byNaturalKey, target);
      idMap.set(raw.id, byNaturalKey.id);
      actions.updated++;
      continue;
    }

    if (byId && matches(source, byId)) {
      idMap.set(raw.id, byId.id);
      actions.matched++;
      continue;
    }

    const targetId = byId ? nextId++ : source.id;
    const target = { ...source, id: targetId };
    existing.push(target);
    idMap.set(raw.id, targetId);
    actions.copied++;
    if (targetId !== raw.id) actions.remapped++;
    statements.push(
      `INSERT INTO public.${quoteIdentifier(table)} (${Object.keys(target).map(quoteIdentifier).join(", ")}) VALUES (${Object.values(target).map(quoteValue).join(", ")});`
    );
  }

  return actions;
}

function postgresArgs(databaseUrl) {
  const url = new URL(databaseUrl);
  const baseEnv = { ...process.env };
  delete baseEnv.DATABASE_URL;
  return {
    args: [
      "--no-psqlrc", "--no-password", "--quiet", "--set", "ON_ERROR_STOP=1",
      "--host", url.hostname,
      "--port", url.port || "5432",
      "--username", decodeURIComponent(url.username),
      "--dbname", decodeURIComponent(url.pathname.slice(1)),
    ],
    env: {
      ...baseEnv,
      PGPASSWORD: decodeURIComponent(url.password),
      PGSSLMODE: "require",
    },
  };
}

async function main() {
  if (!existsSync(sqlitePath)) throw new Error("Local prisma/dev.db was not found.");
  if (!process.env.DATABASE_URL?.startsWith("postgresql://") && !process.env.DATABASE_URL?.startsWith("postgres://")) {
    throw new Error("DATABASE_URL must point to PostgreSQL/Neon.");
  }

  const sourceRows = new Map(definitions.map(({ table }) => [table, readSqliteTable(table)]));
  const remoteRows = new Map();
  for (const { table, delegate } of definitions) {
    remoteRows.set(table, await prisma[delegate].findMany());
  }

  const statements = [];
  const results = {};
  for (const definition of definitions) {
    results[definition.table] = transferTable(
      definition,
      sourceRows.get(definition.table),
      remoteRows.get(definition.table),
      idMaps,
      statements,
    );
  }

  if (dryRun) {
    console.log("Dry run only; no database rows were written. Matching unique identities will be updated from SQLite.");
  } else {
    const sequenceStatements = definitions.map(({ table }) =>
      `SELECT setval(pg_get_serial_sequence('public.${quoteIdentifier(table)}', 'id'), GREATEST(COALESCE((SELECT MAX(${quoteIdentifier("id")}) FROM public.${quoteIdentifier(table)}), 1), 1), EXISTS (SELECT 1 FROM public.${quoteIdentifier(table)}));`
    );
    const sql = ["BEGIN;", ...statements, ...sequenceStatements, "COMMIT;", ""].join("\n");
    const connection = postgresArgs(process.env.DATABASE_URL);
    const result = spawnSync("psql", connection.args, {
      input: sql,
      encoding: "utf8",
      env: connection.env,
      maxBuffer: 10 * 1024 * 1024,
    });
    if (result.status !== 0) {
      throw new Error(result.stderr.trim() || `psql exited with status ${result.status}`);
    }
    console.log("SQLite data imported into Neon in one PostgreSQL transaction.");
  }
  for (const [table, counts] of Object.entries(results)) {
    console.log(`${table}: source=${sourceRows.get(table).length}, copied=${counts.copied}, updated=${counts.updated}, matched=${counts.matched}, remapped=${counts.remapped}`);
  }
}

try {
  await main();
} catch (error) {
  console.error(`SQLite-to-Neon migration stopped: ${error.message}`);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}