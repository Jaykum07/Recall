import { isDeepStrictEqual } from "node:util";
import User from "../models/user.model.js";
import Problem from "../models/problem.model.js";
import Topic from "../models/topic.model.js";
import Revision from "../models/revision.model.js";
import OtpChallenge from "../models/otp-challenge.model.js";

const models = [User, Problem, Topic, Revision, OtpChallenge];
export class DatabaseSchemaError extends Error {}

export const databaseSchema = [
  ...models.map((model) => ({
    name: model.collection.name,
    validator: model.schema.options.collectionOptions?.validator ?? null,
    indexes: model.schema.indexes().map(([key, options]) => ({ key, options })),
  })),
  { name: "auth_rate_limits", validator: null, indexes: [{ key: { resetTime: 1 }, options: { expireAfterSeconds: 0 } }] },
];

function sameKey(left, right) {
  return isDeepStrictEqual(Object.entries(left), Object.entries(right));
}

function indexLabel(definition) {
  return definition.options.name ?? Object.entries(definition.key).map(([field, direction]) => `${field}_${direction}`).join("_");
}

function compatibleIndex(index, definition) {
  const options = definition.options;
  return sameKey(index.key, definition.key) &&
    (!options.name || index.name === options.name) &&
    Boolean(index.unique) === Boolean(options.unique) &&
    Boolean(index.sparse) === Boolean(options.sparse) && !index.hidden &&
    index.expireAfterSeconds === options.expireAfterSeconds &&
    isDeepStrictEqual(index.partialFilterExpression, options.partialFilterExpression) &&
    !index.collation;
}

function validatorState(info, spec) {
  const existing = info.options?.validator;
  const empty = !existing || Object.keys(existing).length === 0;
  if (!spec.validator) return empty ? "compatible" : "incompatible";
  if (empty) return "missing";
  return isDeepStrictEqual(existing, spec.validator) &&
    (info.options.validationLevel ?? "strict") === "strict" &&
    (info.options.validationAction ?? "error") === "error" ? "compatible" : "incompatible";
}

async function inspectCollection(db, spec) {
  const info = await db.listCollections({ name: spec.name }, { nameOnly: false }).next();
  if (!info) return null;
  if (info.type !== "collection") throw new DatabaseSchemaError(`Incompatible collection: ${spec.name}`);
  const indexes = await db.collection(spec.name).indexes();
  if (!indexes.some((index) => index.name === "_id_" && sameKey(index.key, { _id: 1 }))) {
    throw new DatabaseSchemaError(`Missing _id index: ${spec.name}`);
  }
  const missing = [];
  for (const definition of spec.indexes) {
    const same = indexes.filter((index) => sameKey(index.key, definition.key) ||
      (definition.options.name && index.name === definition.options.name));
    if (same.length && !same.some((index) => compatibleIndex(index, definition))) {
      throw new DatabaseSchemaError(`Incompatible index: ${spec.name}.${indexLabel(definition)}`);
    }
    if (!same.length) missing.push(definition);
  }
  for (const index of indexes) {
    if (index.expireAfterSeconds !== undefined && !spec.indexes.some((definition) => compatibleIndex(index, definition))) {
      throw new DatabaseSchemaError(`Unexpected TTL index: ${spec.name}`);
    }
  }
  const validator = validatorState(info, spec);
  if (validator === "incompatible") throw new DatabaseSchemaError(`Incompatible validator: ${spec.name}`);
  return { missing, validator };
}

export async function verifyDatabaseSchema(db) {
  for (const spec of databaseSchema) {
    const state = await inspectCollection(db, spec);
    if (!state) throw new DatabaseSchemaError(`Missing collection: ${spec.name}`);
    if (state.validator === "missing") throw new DatabaseSchemaError(`Missing validator: ${spec.name}`);
    if (state.missing.length) throw new DatabaseSchemaError(`Missing index: ${spec.name}.${indexLabel(state.missing[0])}`);
  }
}

export async function provisionDatabaseSchema(db) {
  for (const spec of databaseSchema) {
    let state = await inspectCollection(db, spec);
    if (!state) {
      await db.createCollection(spec.name, spec.validator ? { validator: spec.validator, validationLevel: "strict", validationAction: "error" } : {});
      state = await inspectCollection(db, spec);
    }
    if (state.validator === "missing") {
      const invalid = await db.collection(spec.name).countDocuments({ $nor: [spec.validator] }, { limit: 1 });
      if (invalid) throw new DatabaseSchemaError(`Existing documents violate validator: ${spec.name}`);
      await db.command({ collMod: spec.name, validator: spec.validator, validationLevel: "strict", validationAction: "error" });
    }
    for (const { key, options } of state.missing) await db.collection(spec.name).createIndex(key, options);
  }
  await verifyDatabaseSchema(db);
}
