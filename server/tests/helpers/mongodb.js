import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import mongoose from "mongoose";
import { provisionRateLimitIndexes } from "../../src/services/rate-limit-indexes.js";
import { verifyRateLimitReadiness, watchRateLimitReadiness } from "../../src/services/rate-limit-readiness.js";
import { provisionDatabaseSchema } from "../../src/services/database-schema.js";
import { verifyDatabaseReadiness, watchDatabaseReadiness } from "../../src/services/database-readiness.js";

// Each test owns a loopback-only process and directory. Never use MONGO_URI.
export async function startTestMongoDB(t, databaseName) {
  const temporaryRoot = path.resolve(os.tmpdir());
  const dataDirectory = await mkdtemp(path.join(temporaryRoot, "recall-mongodb-"));
  let mongod;
  let startupError;

  t.after(async () => {
    try {
      await mongoose.disconnect();
    } finally {
      if (mongod && mongod.exitCode === null && mongod.signalCode === null && mongod.pid) {
        const stopped = once(mongod, "exit");
        mongod.kill();
        await stopped;
      }
      const resolved = path.resolve(dataDirectory);
      if (path.dirname(resolved) !== temporaryRoot || !path.basename(resolved).startsWith("recall-mongodb-")) {
        throw new Error("Refusing cleanup outside the test temporary directory");
      }
      await rm(resolved, { recursive: true, force: true });
    }
  });

  const probe = net.createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise((resolve, reject) => probe.close((error) => error ? reject(error) : resolve()));

  mongod = spawn(process.env.MONGOD_BINARY, [
    "--dbpath", dataDirectory, "--port", String(port), "--bind_ip", "127.0.0.1",
    "--replSet", "recallTest", "--setParameter", "diagnosticDataCollectionEnabled=false", "--quiet",
  ], { windowsHide: true, stdio: "ignore" });
  mongod.on("error", (error) => { startupError = error; });

  const uri = `mongodb://127.0.0.1:${port}/${databaseName}?directConnection=true`;
  const deadline = Date.now() + 30000;
  let initialized = false;
  let lastError;
  const client = new mongoose.mongo.MongoClient(uri, { serverSelectionTimeoutMS: 500 });
  try {
    while (Date.now() < deadline) {
      if (startupError || mongod.exitCode !== null || mongod.signalCode !== null) {
        throw new Error("Isolated MongoDB process could not start", { cause: startupError });
      }
      try {
        await client.connect();
        const admin = client.db("admin").admin();
        const status = await admin.command({ serverStatus: 1 });
        if (Number(status.pid) !== mongod.pid) {
          throw new Error("MongoDB port is occupied by another process");
        }
        if (!initialized) {
          await admin.command({ replSetInitiate: {
            _id: "recallTest", members: [{ _id: 0, host: `127.0.0.1:${port}` }],
          } });
          initialized = true;
        }
        const hello = await admin.command({ hello: 1 });
        if (hello.isWritablePrimary && hello.setName === "recallTest") {
          await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
          await provisionRateLimitIndexes(mongoose.connection.db);
          await provisionDatabaseSchema(mongoose.connection.db);
          watchRateLimitReadiness();
          watchDatabaseReadiness();
          await verifyRateLimitReadiness();
          await verifyDatabaseReadiness();
          return uri;
        }
      } catch (error) {
        if (error.message === "MongoDB port is occupied by another process") throw error;
        lastError = error;
      }
      await delay(100);
    }
  } finally {
    await client.close();
  }
  throw new Error("Isolated MongoDB replica set did not become primary", { cause: lastError });
}
