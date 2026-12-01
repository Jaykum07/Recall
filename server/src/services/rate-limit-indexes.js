export async function provisionRateLimitIndexes(db) {
  await db.collection("auth_rate_limits").createIndex({ resetTime: 1 }, { expireAfterSeconds: 0 });
}
