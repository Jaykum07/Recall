import mongoose from "mongoose";

export class MongoRateLimitStore {
  constructor(namespace) {
    this.prefix = `auth:${namespace}:`;
    this.localKeys = false;
  }

  init({ windowMs }) {
    this.windowMs = windowMs;
  }

  async collection() {
    const connection = mongoose.connection;
    if (connection.readyState !== 1 || !connection.db) {
      throw new Error("Rate limit database unavailable");
    }

    const db = connection.db;
    if (this.indexDatabase !== db) {
      this.indexDatabase = db;
      this.indexReady = db.collection("auth_rate_limits").createIndex(
        { resetTime: 1 },
        { expireAfterSeconds: 0 },
      ).catch((error) => {
        if (this.indexDatabase === db) this.indexDatabase = undefined;
        throw error;
      });
    }
    await this.indexReady;
    return db.collection("auth_rate_limits");
  }

  async increment(key) {
    const collection = await this.collection();
    const id = this.prefix + key;
    const expired = { $lte: [{ $ifNull: ["$resetTime", new Date(0)] }, "$$NOW"] };
    const update = [{
      $set: {
        totalHits: { $cond: [expired, 1, { $add: ["$totalHits", 1] }] },
        resetTime: { $cond: [expired, { $add: ["$$NOW", this.windowMs] }, "$resetTime"] },
      },
    }];

    // Concurrent upserts can race on the unique _id. Retry as an update.
    let result;
    try {
      result = await collection.findOneAndUpdate(
        { _id: id }, update, { upsert: true, returnDocument: "after" },
      );
    } catch (error) {
      if (error.code !== 11000) throw error;
      result = await collection.findOneAndUpdate(
        { _id: id }, update, { upsert: true, returnDocument: "after" },
      );
    }
    return { totalHits: result.totalHits, resetTime: result.resetTime };
  }

  async decrement(key) {
    const collection = await this.collection();
    await collection.updateOne(
      { _id: this.prefix + key, totalHits: { $gt: 0 } },
      { $inc: { totalHits: -1 } },
    );
  }

  async resetKey(key) {
    const collection = await this.collection();
    await collection.deleteOne({ _id: this.prefix + key });
  }
}
