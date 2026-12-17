import dns from "node:dns";
import mongoose from "mongoose";

if (process.env.LOCAL_MONGO_DNS_OVERRIDE === "true") {
  dns.setServers(["8.8.8.8", "8.8.4.4"]);
}

const safeErrorNames = new Set([
  "MongoServerSelectionError",
  "MongoNetworkError",
  "MongoNetworkTimeoutError",
  "MongoServerError",
  "MongoParseError",
  "MongoInvalidArgumentError",
  "MongooseError",
]);

let connectedOnce = false;
let awaitingRecovery = false;

mongoose.connection.on("disconnected", () => {
  if (connectedOnce) {
    awaitingRecovery = true;
    console.log({ event: "mongodb_connection_lost" });
  }
});

mongoose.connection.on("connected", () => {
  if (awaitingRecovery) {
    awaitingRecovery = false;
    console.log({ event: "mongodb_connection_recovered" });
  }
});

const connectDB = async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI);
    connectedOnce = true;
    console.log({ event: "mongodb_connection_succeeded" });
  } catch (error) {
    const diagnostic = {
      event: "mongodb_connection_failed",
      errorName: safeErrorNames.has(error?.name) ? error.name : "UnknownError",
    };
    if (
      Number.isSafeInteger(error?.code) &&
      error.code >= 0 &&
      error.code <= 2147483647
    ) {
      diagnostic.code = error.code;
    }
    console.error(diagnostic);
    throw error;
  }
};

export default connectDB;
