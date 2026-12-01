import "dotenv/config";
import mongoose from "mongoose";
import connectDB from "../src/config/database.js";
import { provisionRateLimitIndexes } from "../src/services/rate-limit-indexes.js";
import { verifyRateLimitReadiness } from "../src/services/rate-limit-readiness.js";

try {
  await connectDB();
  await provisionRateLimitIndexes(mongoose.connection.db);
  await verifyRateLimitReadiness();
  console.log("Rate-limit indexes provisioned and verified");
} catch {
  console.error("Rate-limit index provisioning failed");
  process.exitCode = 1;
} finally {
  try {
    await mongoose.disconnect();
  } catch {
    console.error("Rate-limit provisioning connection cleanup failed");
    process.exitCode = 1;
  }
}
