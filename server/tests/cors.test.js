import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { before, test } from "node:test";
import request from "supertest";
import { createApiCors } from "../src/middleware/cors.middleware.js";
import Topic from "../src/models/topic.model.js";
import User from "../src/models/user.model.js";
import { generateAccessToken } from "../src/services/token.service.js";

const localOrigin = "http://localhost:5173";
const productionOrigin = "https://recall.example.com";
const allowOrigin = "access-control-allow-origin";
const allowCredentials = "access-control-allow-credentials";
let app;

before(async () => {
  const previous = process.env.CORS_ALLOWED_ORIGINS;
  process.env.CORS_ALLOWED_ORIGINS = `${localOrigin}, ${productionOrigin}`;
  try {
    ({ default: app } = await import("../src/app.js"));
  } finally {
    if (previous === undefined) delete process.env.CORS_ALLOWED_ORIGINS;
    else process.env.CORS_ALLOWED_ORIGINS = previous;
  }
});

test("configured local and production origins receive credentialed CORS headers", async () => {
  for (const origin of [localOrigin, productionOrigin]) {
    await request(app).get("/api/health").set("Origin", origin)
      .expect(200).expect(allowOrigin, origin).expect(allowCredentials, "true")
      .expect("Vary", "Origin");
  }
});

test("unapproved origins are forbidden on both API requests and preflights", async () => {
  for (const origin of [
    "http://recall.example.com",
    "https://recall.example.com.other.test",
    "http://127.0.0.1:5173",
    "http://localhost:5174",
    "null",
  ]) {
    const res = await request(app).get("/api/health").set("Origin", origin)
      .expect(403).expect("Vary", "Origin");
    assert.deepEqual(res.body, { success: false, message: "Forbidden", errors: null });
    assert.equal(res.headers[allowOrigin], undefined);
    assert.equal(res.headers[allowCredentials], undefined);
  }

  const res = await request(app).options("/api/problems").set("Origin", "https://other.test")
    .set("Access-Control-Request-Method", "POST").expect(403);
  assert.equal(res.headers[allowOrigin], undefined);
  assert.equal(res.headers[allowCredentials], undefined);
});

test("requests without Origin reach the API without credentialed CORS headers", async () => {
  const res = await request(app).get("/api/health").expect(200).expect("Vary", "Origin");
  assert.equal(res.body.success, true);
  assert.equal(res.headers[allowOrigin], undefined);
  assert.equal(res.headers[allowCredentials], undefined);
  await request(app).get("/api/topics").expect(401);
});

test("approved preflight allows Authorization and JSON before route authentication", async () => {
  await request(app).options("/api/problems").set("Origin", localOrigin)
    .set("Access-Control-Request-Method", "POST")
    .set("Access-Control-Request-Headers", "authorization,content-type")
    .expect(204, "").expect(allowOrigin, localOrigin).expect(allowCredentials, "true")
    .expect("Access-Control-Allow-Methods", "GET,HEAD,POST,PATCH,DELETE")
    .expect("Access-Control-Allow-Headers", "Authorization,Content-Type");

  await request(app).options("/api/problems").set("Origin", localOrigin).expect(401);
  await request(app).post("/api/problems").set("Origin", localOrigin).send({})
    .expect(401).expect(allowOrigin, localOrigin);
});

test("an approved request can use its Bearer token on a protected endpoint", async (t) => {
  const settings = {
    JWT_SECRET: randomBytes(32).toString("hex"),
    JWT_ISSUER: "recall-test-api",
    JWT_AUDIENCE: "recall-test-client",
  };
  for (const [key, value] of Object.entries(settings)) {
    const previous = process.env[key];
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
    process.env[key] = value;
  }

  const userId = "507f1f77bcf86cd799439011";
  const user = { _id: userId, name: "Jay", email: "jay@example.com" };
  const lookup = t.mock.method(User, "findById", () => ({
    select: () => ({ lean: async () => user }),
  }));
  const list = t.mock.method(Topic, "find", () => ({
    sort: () => ({ lean: async () => [] }),
  }));

  const res = await request(app).get("/api/topics").set("Origin", localOrigin)
    .set("Authorization", `Bearer ${generateAccessToken(userId)}`)
    .expect(200).expect(allowOrigin, localOrigin).expect(allowCredentials, "true");
  assert.deepEqual(res.body.data, []);
  assert.deepEqual(lookup.mock.calls[0].arguments, [userId]);
  assert.deepEqual(list.mock.calls[0].arguments, [{ userId }]);
});

test("invalid allowlist entries fail without exposing the configured value", () => {
  for (const origin of ["*", "https://*.example.com", "null", "ftp://example.com", "https://example.com/"]) {
    assert.throws(() => createApiCors(`${localOrigin},${origin}`), {
      message: "CORS_ALLOWED_ORIGINS must contain exact HTTP(S) origins",
    });
  }
});
