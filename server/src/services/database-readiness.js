import mongoose from "mongoose";
import { verifyDatabaseSchema } from "./database-schema.js";
import { requireRateLimitReadiness, verifyRateLimitReadiness } from "./rate-limit-readiness.js";

const states = new WeakMap();
function stateFor(connection) {
  if (!states.has(connection)) states.set(connection, { generation: 0, db: null, listening: false });
  return states.get(connection);
}

export function invalidateDatabaseReadiness(connection = mongoose.connection) {
  const state = stateFor(connection);
  state.generation += 1;
  state.db = null;
}

export async function verifyDatabaseReadiness(connection = mongoose.connection) {
  const state = stateFor(connection);
  state.db = null;
  const generation = state.generation;
  const db = connection.db;
  if (connection.readyState !== 1 || !db) throw new Error("Database unavailable");
  await verifyDatabaseSchema(db);
  await verifyRateLimitReadiness(connection);
  if (state.generation !== generation || connection.readyState !== 1 || connection.db !== db) {
    throw new Error("Database readiness invalidated");
  }
  state.db = db;
}

export function requireDatabaseReadiness(connection = mongoose.connection) {
  if (connection.readyState !== 1 || !connection.db || stateFor(connection).db !== connection.db) {
    throw new Error("Database not ready");
  }
  requireRateLimitReadiness(connection);
}

export function watchDatabaseReadiness(connection = mongoose.connection) {
  const state = stateFor(connection);
  if (state.listening) return;
  state.listening = true;
  connection.on("disconnected", () => invalidateDatabaseReadiness(connection));
  connection.on("connected", () => {
    invalidateDatabaseReadiness(connection);
    void verifyDatabaseReadiness(connection).catch(() => console.error({ event: "database_readiness_failed" }));
  });
}
