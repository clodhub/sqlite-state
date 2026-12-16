import { createHash } from "node:crypto";
import { validateMoney } from "./money-values.mjs";

export class CapabilityError extends Error {
  constructor(code, message = code) {
    super(message);
    this.name = "CapabilityError";
    this.code = code;
  }
}

export class CapabilityService {
  constructor(operations) { Object.assign(this, operations); }
}

export const fail = (code, message) => { throw new CapabilityError(code, message); };
const refusals = ["invalid_input", "not_found", "conflict", "forbidden", "unauthorised"];
export const copy = value => structuredClone(value);
export const own = (value, key) => Object.hasOwn(value, key);

export function text(value, maximum = 200) {
  if (typeof value !== "string" || !value || value.length > maximum || !value.isWellFormed()
      || /[\u0000-\u001f\u007f]/u.test(value)) fail("invalid_input", "Invalid text");
  return value;
}

export function shape(value, required, optional = []) {
  if (!value || typeof value !== "object" || Array.isArray(value)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(value))
      || required.some(key => !own(value, key))
      || Object.keys(value).some(key => ![...required, ...optional].includes(key))) {
    fail("invalid_input", "Invalid object fields");
  }
  return value;
}

export function integer(value, minimum = 0, maximum = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) fail("invalid_input", "Invalid integer");
  return value;
}

export function instant(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(value)
      || value.startsWith("0000") || !Number.isFinite(Date.parse(value))
      || new Date(value).toISOString() !== value) fail("invalid_input", "Invalid instant");
  return value;
}

export function interval(value) {
  shape(value, ["startsAt", "endsAt"]);
  instant(value.startsAt);
  instant(value.endsAt);
  if (value.startsAt >= value.endsAt) fail("invalid_input", "Empty or reversed interval");
  return value;
}

export function timeZone(value) {
  text(value, 100);
  try { new Intl.DateTimeFormat("en", { timeZone: value }); }
  catch { fail("invalid_input", "Invalid time zone"); }
  return value;
}

export function money(value) {
  try { validateMoney(value); } catch { fail("invalid_input", "Invalid money value"); }
  return value;
}

export function authorise(context, permission) {
  if (!context || typeof context !== "object" || Array.isArray(context)) fail("unauthorised");
  try {
    shape(context, ["organisationId", "actorId", "permissions"]);
    text(context.organisationId, 100);
    text(context.actorId, 100);
    if (!Array.isArray(context.permissions) || context.permissions.some(item => typeof item !== "string")) {
      fail("unauthorised");
    }
  } catch { fail("unauthorised"); }
  if (permission && !context.permissions.includes(permission) && !context.permissions.includes("*")) fail("forbidden");
  return context;
}

export function canonical(value) {
  if (value === null || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) fail("invalid_input", "Only exact integers are portable");
    return JSON.stringify(value);
  }
  if (typeof value === "string") {
    if (!value.isWellFormed()) fail("invalid_input", "Invalid Unicode");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    return "{" + Object.keys(value).sort().map(key => {
      if (!key.isWellFormed()) fail("invalid_input", "Invalid Unicode");
      return JSON.stringify(key) + ":" + canonical(value[key]);
    }).join(",") + "}";
  }
  fail("invalid_input", "Expected a portable value");
}

export const fingerprint = value => createHash("sha256").update(canonical(value)).digest("hex");

export function request(context, namespace, operation, requestKey, payload) {
  authorise(context);
  text(namespace, 100);
  text(operation, 100);
  text(requestKey, 200);
  return { actorId: context.actorId, operation, requestKey, fingerprint: fingerprint(payload) };
}

export function mutate(document, identity, reducer) {
  if (typeof reducer !== "function") fail("invalid_input", "A synchronous reducer is required");
  const previous = document.requests.find(item => item.actorId === identity.actorId
    && item.operation === identity.operation && item.requestKey === identity.requestKey);
  if (previous) {
    if (previous.fingerprint !== identity.fingerprint) fail("conflict", "Request key already used with different input");
    if (previous.error) fail(previous.error.code, previous.error.message);
    return { document, result: copy(previous.result), changed: false };
  }
  let outcome, error;
  try {
    outcome = reducer(copy(document.state));
    if (outcome && typeof outcome.then === "function") fail("invalid_input", "Transaction callbacks must be synchronous");
    shape(outcome, ["state", "result"]);
    canonical(outcome.state);
    canonical(outcome.result);
  } catch (failure) {
    if (failure?.name !== "CapabilityError" || !refusals.includes(failure.code)) throw failure;
    error = { code: failure.code, message: text(failure.message || failure.code, 1000) };
    outcome = { state: document.state, result: null };
  }
  const saved = { ...identity, result: copy(outcome.result), ...(error ? { error } : {}) };
  const changed = { state: outcome.state, requests: [...document.requests, saved] };
  if (Buffer.byteLength(canonical(changed)) > 15 * 1024 * 1024) fail("unavailable", "Namespace request history is full");
  return { document: changed, result: copy(outcome.result), changed: true, ...(error ? { error } : {}) };
}

export function validateStateDocument(document) {
  shape(document, ["state", "requests"]);
  if (!Array.isArray(document.requests)) fail("invalid_input");
  const keys = new Set();
  for (const item of document.requests) {
    shape(item, ["actorId", "operation", "requestKey", "fingerprint", "result"], ["error"]);
    text(item.actorId, 100); text(item.operation, 100); text(item.requestKey, 200);
    if (typeof item.fingerprint !== "string" || !/^[a-f0-9]{64}$/u.test(item.fingerprint)) fail("invalid_input");
    const key = canonical([item.actorId, item.operation, item.requestKey]);
    if (keys.has(key)) fail("invalid_input", "Duplicate request record");
    keys.add(key);
    canonical(item.result);
    if (own(item, "error")) {
      shape(item.error, ["code", "message"]);
      if (!refusals.includes(item.error.code) || item.result !== null) fail("invalid_input", "Invalid recorded refusal");
      text(item.error.message, 1000);
    }
  }
  if (Buffer.byteLength(canonical(document)) > 15 * 1024 * 1024) fail("invalid_input", "Namespace storage limit exceeded");
}

export function snapshot(namespace, organisationId, document) {
  const payload = { format: 1, namespace, organisationId, ...copy(document) };
  return canonical({ ...payload, digest: fingerprint(payload) }) + "\n";
}

export function readSnapshot(raw, namespace, organisationId, validateState) {
  if (typeof raw !== "string" || Buffer.byteLength(raw) > 16 * 1024 * 1024) fail("invalid_input");
  let document;
  try { document = JSON.parse(raw); } catch { fail("invalid_input", "Invalid snapshot"); }
  shape(document, ["format", "namespace", "organisationId", "state", "requests", "digest"]);
  const { digest, ...payload } = document;
  if (document.format !== 1 || document.namespace !== namespace || document.organisationId !== organisationId
      || digest !== fingerprint(payload) || !Array.isArray(document.requests)) fail("invalid_input", "Invalid snapshot binding");
  validateState(document.state);
  const result = { state: document.state, requests: document.requests };
  validateStateDocument(result);
  return result;
}

export function domain(store, namespace, initial, validateState, validateReferences, validateRequests) {
  if (!store || ["read", "change", "exportNamespace", "importNamespace"].some(key => typeof store[key] !== "function")) {
    fail("invalid_input", "A transactional state provider is required");
  }
  const validate = state => { if (state !== null) validateState(state); };
  return {
    async read(context) {
      authorise(context, namespace + ":read");
      const state = await store.read(context, namespace);
      validate(state);
      return state ?? initial();
    },
    async change(context, operation, key, payload, update) {
      authorise(context, namespace + ":write");
      return store.change(context, namespace, operation, key, payload, current => {
        validate(current);
        const state = current ?? initial();
        const result = update(state);
        validateState(state);
        return { state, result };
      });
    },
    async exportAll(context) {
      authorise(context, namespace + ":export");
      const document = await store.exportNamespace(context, namespace);
      validate(document.state);
      if (validateRequests) validateRequests(document);
      return snapshot(namespace, context.organisationId, document);
    },
    async importAll(context, raw) {
      authorise(context, namespace + ":import");
      const document = readSnapshot(raw, namespace, context.organisationId, validate);
      if (validateRequests) validateRequests(document);
      if (document.state !== null && validateReferences) await validateReferences(context, document.state);
      return store.importNamespace(context, namespace, document);
    },
  };
}

export function validateOutcomes(document, operations) {
  const indexes = new Map();
  for (const request of document.requests) {
    const rule = own(operations, request.operation) && operations[request.operation];
    if (!rule) fail("invalid_input", "Unknown recorded operation");
    if (request.error) continue;
    const [collection, validate, immutable, additional] = rule;
    validate(request.result);
    if (!indexes.has(collection)) indexes.set(collection, new Map((document.state?.[collection] ?? []).map(row => [row.id, row])));
    const current = indexes.get(collection).get(request.result.id);
    if (!current || immutable.some(key => canonical(current[key]) !== canonical(request.result[key]))) {
      fail("invalid_input", "Recorded result does not match an owned record");
    }
    if (own(current, "revision") && (request.result.revision > current.revision
        || request.result.revision === current.revision && canonical(request.result) !== canonical(current))) {
      fail("invalid_input", "Invalid recorded revision");
    }
    if (additional) additional(request.result, current, request);
  }
}

export function uniqueRows(rows, validate) {
  if (!Array.isArray(rows) || rows.length > 100000) fail("invalid_input", "Invalid record collection");
  const ids = new Set();
  for (const row of rows) {
    validate(row);
    if (ids.has(row.id)) fail("invalid_input", "Duplicate record identifier");
    ids.add(row.id);
  }
}

export function record(rows, id) {
  text(id);
  return rows.find(row => row.id === id) ?? fail("not_found");
}
