import { badRequest } from "./http.js";

// Tiny, dependency-free validators. Each throws a 400 ApiError with a clear
// message on failure, otherwise returns the cleaned value.

export function asString(v, name, { min = 1, max = 10000, trim = true } = {}) {
  if (v === undefined || v === null) throw badRequest(`${name} is required.`);
  let s = String(v);
  if (trim) s = s.trim();
  if (s.length < min) throw badRequest(`${name} is required.`);
  if (s.length > max) throw badRequest(`${name} must be at most ${max} characters.`);
  return s;
}

export function optionalString(v, name, { max = 10000, trim = true } = {}) {
  if (v === undefined || v === null || v === "") return "";
  let s = String(v);
  if (trim) s = s.trim();
  if (s.length > max) throw badRequest(`${name} must be at most ${max} characters.`);
  return s;
}

export function asNumber(v, name, { min = -Infinity, max = Infinity, integer = false } = {}) {
  const n = Number(v);
  if (v === undefined || v === null || v === "" || Number.isNaN(n))
    throw badRequest(`${name} must be a number.`);
  if (integer && !Number.isInteger(n)) throw badRequest(`${name} must be a whole number.`);
  if (n < min) throw badRequest(`${name} must be at least ${min}.`);
  if (n > max) throw badRequest(`${name} must be at most ${max}.`);
  return n;
}

export function asId(v, name = "id") {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw badRequest(`Invalid ${name}.`);
  return n;
}

export function asEnum(v, name, allowed) {
  const s = String(v || "").toUpperCase();
  if (!allowed.includes(s))
    throw badRequest(`${name} must be one of: ${allowed.join(", ")}.`);
  return s;
}

export function asEmail(v, name = "Email") {
  const s = optionalString(v, name, { max: 200 });
  if (s && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw badRequest(`${name} looks invalid.`);
  return s;
}

// Normalise a Kenyan phone number to the 2547XXXXXXXX / 2541XXXXXXXX form that
// Daraja and Africa's Talking expect. Accepts 07xx, 01xx, +2547xx, 2547xx.
export function normalizePhone(v, name = "Phone") {
  let s = String(v || "").replace(/[\s+\-()]/g, "");
  if (!s) throw badRequest(`${name} is required.`);
  if (s.startsWith("0")) s = "254" + s.slice(1);
  else if (s.startsWith("7") || s.startsWith("1")) s = "254" + s;
  if (!/^254\d{9}$/.test(s)) throw badRequest(`${name} must be a valid Kenyan number.`);
  return s;
}
