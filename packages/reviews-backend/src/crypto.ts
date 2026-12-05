import type { Term } from "@coursewise/core";

const encoder = new TextEncoder();

function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export async function sha256Hex(message: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", encoder.encode(message));
  return bytesToHex(new Uint8Array(digest));
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  if (!secret || secret.length < 16) {
    throw new Error("HMAC secret must be at least 16 characters.");
  }
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await globalThis.crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return bytesToHex(new Uint8Array(signature));
}

/**
 * Constant-time string comparison using SHA-256 digests so differing lengths
 * or early mismatches do not leak timing information.
 */
export async function timingSafeEqual(a: string, b: string): Promise<boolean> {
  const [digestA, digestB] = await Promise.all([
    globalThis.crypto.subtle.digest("SHA-256", encoder.encode(a)),
    globalThis.crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const bytesA = new Uint8Array(digestA);
  const bytesB = new Uint8Array(digestB);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i += 1) {
    diff |= (bytesA[i] ?? 0) ^ (bytesB[i] ?? 0);
  }
  return diff === 0;
}

/** Generates a high-entropy, URL-safe one-time verification token. */
export function generateOpaqueToken(byteLength = 24): string {
  const bytes = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(bytes);
  return `cwv_${bytesToBase64Url(bytes)}`;
}

/** Generates an opaque review ID that is never derived from student identity. */
export function generateReviewId(): string {
  return `rev_${globalThis.crypto.randomUUID()}`;
}

export function normalizeCourseCode(courseCode: string): string {
  return courseCode.trim().replace(/\s+/g, " ").toUpperCase();
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Computes the keyed one-way HMAC-SHA256 hash for per-offering deduplication
 * (`email + course + term + server secret`). Unambiguous JSON tuple serialization
 * prevents delimiter-collision attacks across fields.
 */
export async function computeOfferingDedupeHash(
  secret: string,
  email: string,
  courseCode: string,
  term: Term,
): Promise<string> {
  const canonical = JSON.stringify([
    "coursewise:review-dedupe:v1",
    normalizeEmail(email),
    normalizeCourseCode(courseCode),
    term.season,
    term.year,
  ]);
  return hmacSha256Hex(secret, canonical);
}

/**
 * Computes a keyed one-way hash for ephemeral abuse/rate-limit keys
 * so raw IP addresses and email addresses are never stored.
 */
export async function computeRateLimitKeyHash(
  secret: string,
  namespace: string,
  rawKey: string,
): Promise<string> {
  return hmacSha256Hex(secret, JSON.stringify(["coursewise:ratelimit:v1", namespace, rawKey]));
}
