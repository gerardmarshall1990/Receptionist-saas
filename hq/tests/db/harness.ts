/**
 * Shared DB test harness: a throwaway Postgres database per test file, with the Supabase stand-in
 * (supabase_stub.sql), every migration, four users (first = admin), three territories and five sites.
 * Usage in a test file:  const h = useTestDb();  then h.db / h.as(uid, sql, params) inside tests.
 * Needs a local Postgres: TEST_DATABASE_URL (default postgres://postgres:postgres@localhost:5432/postgres).
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll } from "vitest";

export const ADMIN = "00000000-0000-0000-0000-00000000000a";
export const ALICE = "00000000-0000-0000-0000-0000000000a1";
export const BOB = "00000000-0000-0000-0000-0000000000b0";
export const GONE = "00000000-0000-0000-0000-0000000000c0";
const BASE = process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";

export interface TestDb {
  db: pg.Client;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  as<T = any>(uid: string | null, sql: string, params?: unknown[]): Promise<T[]>;
}

export function useTestDb(name = "t"): TestDb {
  const DB = `hq_${name}_${process.pid}_${Math.floor(Math.random() * 1e6)}`;
  const h = {} as TestDb;
  h.as = async (uid, sql, params = []) => {
    const db = h.db;
    await db.query("begin");
    try {
      await db.query(`set local role ${uid ? "authenticated" : "anon"}`);
      await db.query("select set_config('request.jwt.claim.sub', $1, true)", [uid ?? ""]);
      const r = await db.query(sql, params);
      await db.query("commit");
      return r.rows;
    } catch (e) {
      await db.query("rollback");
      throw e;
    }
  };
  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: BASE });
    await admin.connect();
    await admin.query(`drop database if exists ${DB} with (force)`);
    await admin.query(`create database ${DB}`);
    await admin.end();
    const url = new URL(BASE); url.pathname = "/" + DB;
    const db = new pg.Client({ connectionString: url.toString() });
    h.db = db;
    await db.connect();
    await db.query(readFileSync(join(__dirname, "supabase_stub.sql"), "utf8"));
    const dir = join(__dirname, "../../supabase/migrations");
    for (const f of readdirSync(dir).sort()) await db.query(readFileSync(join(dir, f), "utf8"));
    for (const [id, email] of [[ADMIN, "boss@x.nz"], [ALICE, "alice@x.nz"], [BOB, "bob@x.nz"], [GONE, "gone@x.nz"]])
      await db.query("insert into auth.users (id, email) values ($1, $2)", [id, email]);
    await db.query("update profiles set active = false where id = $1", [GONE]);
    await db.query(`insert into territories (id, name, closer_id) values
      ('10000000-0000-0000-0000-000000000001', 'Alice patch', $1),
      ('10000000-0000-0000-0000-000000000002', 'Bob patch', $2),
      ('10000000-0000-0000-0000-000000000003', 'Gone patch', $3)`, [ALICE, BOB, GONE]);
    await db.query(`insert into sites (site_id, address, suburb, tier, lat, lon, territory_id, fits_2bed, rent_2bed_median) values
      ('A1', '1 Alice St', 'Henderson', 'tier1', -36.88, 174.63, '10000000-0000-0000-0000-000000000001', true, 600),
      ('A2', '2 Alice St', 'Henderson', 'tier1', -36.88, 174.63, '10000000-0000-0000-0000-000000000001', true, 600),
      ('B1', '1 Bob St', 'Glendene', 'tier2', -36.88, 174.64, '10000000-0000-0000-0000-000000000002', true, 600),
      ('G1', '1 Gone St', 'Glendene', 'tier2', -36.88, 174.64, '10000000-0000-0000-0000-000000000003', true, 600),
      ('X1', '1 Nobody St', 'Ranui', 'tier1', -36.86, 174.60, null, true, 600)`);
    await db.query(`insert into site_plans values ('A1', '{"parcel": []}')`);
  });
  afterAll(async () => {
    await h.db?.end();
    const admin = new pg.Client({ connectionString: BASE });
    await admin.connect();
    await admin.query(`drop database if exists ${DB} with (force)`);
    await admin.end();
  });
  return h;
}
