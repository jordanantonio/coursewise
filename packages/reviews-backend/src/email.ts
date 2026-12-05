import { normalizeEmail } from "./crypto.ts";

// Practical RFC 5322-safe local-part and domain validation; forbids whitespace, quotes, and CRLF.
const LOCAL_PART_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const DOMAIN_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export type ParsedInstitutionalEmail =
  | { ok: true; normalized: string; domain: string }
  | { ok: false; reason: "invalid_format" | "disallowed_domain" };

export function normalizeAllowedDomains(domains: readonly string[]): string[] {
  return [
    ...new Set(
      domains
        .map((d) => d.trim().toLowerCase().replace(/^@/, ""))
        .filter((d) => d.length > 0 && DOMAIN_RE.test(d)),
    ),
  ];
}

/**
 * Validates an email address and enforces exact membership in `allowedDomains`.
 * Rejects header-injection characters, consecutive dots, and lookalike subdomains.
 */
export function parseInstitutionalEmail(
  rawEmail: unknown,
  allowedDomains: readonly string[],
): ParsedInstitutionalEmail {
  if (typeof rawEmail !== "string") {
    return { ok: false, reason: "invalid_format" };
  }
  const normalized = normalizeEmail(rawEmail);
  if (normalized.length === 0 || normalized.length > 254) {
    return { ok: false, reason: "invalid_format" };
  }
  const parts = normalized.split("@");
  if (parts.length !== 2) {
    return { ok: false, reason: "invalid_format" };
  }
  const [localPart, domain] = parts;
  if (
    !localPart ||
    !domain ||
    localPart.length > 64 ||
    localPart.startsWith(".") ||
    localPart.endsWith(".") ||
    localPart.includes("..") ||
    !LOCAL_PART_RE.test(localPart) ||
    !DOMAIN_RE.test(domain)
  ) {
    return { ok: false, reason: "invalid_format" };
  }

  const normalizedDomains = normalizeAllowedDomains(allowedDomains);
  if (!normalizedDomains.includes(domain)) {
    return { ok: false, reason: "disallowed_domain" };
  }

  return { ok: true, normalized, domain };
}
