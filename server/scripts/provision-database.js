import "dotenv/config";
import mongoose from "mongoose";
import connectDB from "../src/config/database.js";
import { DatabaseSchemaError, provisionDatabaseSchema } from "../src/services/database-schema.js";

try {
  await connectDB();
  await provisionDatabaseSchema(mongoose.connection.db);
  console.log("Database collections, validators, and indexes provisioned and verified");
} catch (error) {
  const message = error instanceof DatabaseSchemaError ? error.message : "Database provisioning failed";
  console.error(message);
  process.exitCode = 1;
} finally {
  try { await mongoose.disconnect(); } catch { console.error("Database connection cleanup failed"); process.exitCode = 1; }
}
