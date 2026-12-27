import pg from "pg";
import { mkdirSync } from "node:fs";
export async function connect(url, filename = "data/live.sqlite") {
  let query, close;
  if (url) {
    const client = new pg.Client({
      connectionString: url,
      connectionTimeoutMillis: 10000,
      statement_timeout: 15000,
    });
    client.on("error", () => {
      console.error("Lost database connection. Restart required.");
      process.exit(1);
    });
    await client.connect();
    await client.query("CREATE SCHEMA IF NOT EXISTS krikbuzz");
    await client.query("SET search_path TO krikbuzz");
    query = async (sql, ...args) => {
      let i = 0;
      return (
        await client.query(
          sql.replaceAll("?", () => "$" + ++i),
          args,
        )
      ).rows;
    };
    close = () => client.end();
  } else {
    const { DatabaseSync } = await import("node:sqlite");
    mkdirSync("data", { recursive: true });
    const db = new DatabaseSync(filename);
    db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON");
    query = async (sql, ...args) => db.prepare(sql).all(...args);
    close = () => db.close();
  }
  const schema = [
    "CREATE TABLE IF NOT EXISTS push_config(id INTEGER PRIMARY KEY,public_key TEXT,private_key TEXT)",
    "CREATE TABLE IF NOT EXISTS alerts(uid TEXT PRIMARY KEY,game INTEGER,subscription TEXT)",
    "CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE,name TEXT,hash TEXT,role TEXT)",
    "CREATE TABLE IF NOT EXISTS sessions(digest TEXT PRIMARY KEY,uid TEXT REFERENCES users(id),expires BIGINT)",
    "CREATE TABLE IF NOT EXISTS balls(seq INTEGER PRIMARY KEY, game INTEGER, innings INTEGER, outcome TEXT, stamp BIGINT, line TEXT)",
    "CREATE INDEX IF NOT EXISTS games ON balls(game,seq)",
    "CREATE TABLE IF NOT EXISTS predictions(uid TEXT REFERENCES users(id),game INTEGER,innings INTEGER,ov INTEGER,bucket TEXT,points INTEGER,PRIMARY KEY(uid,game,innings,ov))",
    "CREATE INDEX IF NOT EXISTS picks ON predictions(game,innings,ov)",
    "CREATE TABLE IF NOT EXISTS chat(id TEXT PRIMARY KEY,uid TEXT REFERENCES users(id),body TEXT,stamp BIGINT)",
    "CREATE INDEX IF NOT EXISTS recent ON chat(stamp)",
    "CREATE TABLE IF NOT EXISTS summaries(game INTEGER, innings INTEGER, content TEXT,PRIMARY KEY(game,innings))",
  ];
  for (const sql of schema) await query(sql);
  // All access goes through one queue. No other request can enter an open transaction.
  let tail = Promise.resolve();
  function serial(fn) {
    const job = tail.then(fn);
    tail = job.catch(() => {});
    return job;
  }
  async function transaction(fn) {
    await query("BEGIN");
    try {
      await fn();
      await query("COMMIT");
    } catch (e) {
      await query("ROLLBACK");
      throw e;
    }
  }
  return { query, serial, transaction, close };
}
