import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import type * as schema from "./schema";

/** Cadence's database: the app's connection or a test database. */
export type Db = BetterSQLite3Database<typeof schema>;

/** A transaction opened with `db.transaction`. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Anything queries can run on: the database itself or a transaction. */
export type Queryable = Db | Tx;
