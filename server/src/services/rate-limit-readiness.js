import mongoose from "mongoose";

const states = new WeakMap();

function stateFor(connection) {
  if (!states.has(connection)) states.set(connection, { generation: 0, db: null, listening: false });
  return states.get(connection);
}

export function invalidateRateLimitReadiness(connection = mongoose.connection) {
  const state = stateFor(connection);
  state.generation += 1;
  state.db = null;
}

export async function verifyRateLimitReadiness(connection = mongoose.connection) {
  const state = stateFor(connection);
  state.db = null;
  const generation = state.generation;
  const db = connection.db;
  if (connection.readyState !== 1 || !db) throw new Error("Rate limit database unavailable");
  const indexes = await db.collection("auth_rate_limits").indexes();
  const idIndex = indexes.find((index) => index.name === "_id_" && Object.keys(index.key).length === 1 && index.key._id === 1);
  const ttlIndexes = indexes.filter((index) => index.expireAfterSeconds !== undefined);
  const ttl = ttlIndexes[0];
  if (!idIndex || ttlIndexes.length !== 1 || Object.keys(ttl.key).length !== 1 || ttl.key.resetTime !== 1 ||
      ttl.expireAfterSeconds !== 0 || ttl.partialFilterExpression || ttl.sparse || ttl.hidden) {
    throw new Error("Rate limit indexes unavailable");
  }
  if (state.generation !== generation || connection.readyState !== 1 || connection.db !== db) {
    throw new Error("Rate limit readiness invalidated");
  }
  state.db = db;
}

export function requireRateLimitReadiness(connection = mongoose.connection) {
  if (connection.readyState !== 1 || !connection.db || stateFor(connection).db !== connection.db) {
    throw new Error("Rate limit database unavailable");
  }
}

export function watchRateLimitReadiness(connection = mongoose.connection) {
  const state = stateFor(connection);
  if (state.listening) return;
  state.listening = true;
  connection.on("disconnected", () => invalidateRateLimitReadiness(connection));
  connection.on("connected", () => {
    invalidateRateLimitReadiness(connection);
    void verifyRateLimitReadiness(connection).catch(() => {
      console.error({ event: "rate_limit_readiness_failed" });
    });
  });
}
