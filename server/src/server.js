import "dotenv/config";
import mongoose from "mongoose";
import app from "./app.js";
import connectDB from "./config/database.js";
import { verifyDatabaseReadiness, watchDatabaseReadiness } from "./services/database-readiness.js";
import { watchRateLimitReadiness } from "./services/rate-limit-readiness.js";

const PORT = process.env.PORT;

const startServer = async () => {
  try{
    await connectDB();
    watchRateLimitReadiness();
    watchDatabaseReadiness();
    await verifyDatabaseReadiness();
    app.locals.requireDatabaseReadiness = true;
    app.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
    });

  }catch(err){
    console.log("server startup fail");
    process.exitCode = 1;
    try {
      await mongoose.disconnect();
    } catch {
      console.log("server connection cleanup failed");
    }
  }
}

startServer();
