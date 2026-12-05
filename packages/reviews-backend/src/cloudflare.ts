import { type CloudflareD1Database, D1RateLimiter, D1ReviewStore } from "./d1.ts";
import { createReviewsHandler } from "./http.ts";
import { HttpVerificationMailer } from "./mailer.ts";
import { InMemoryRateLimiter } from "./rate-limit.ts";
import { ReviewsService } from "./service.ts";
import type { RateLimiter, ReviewStore, VerificationMailer } from "./types.ts";

export interface CloudflareReviewsEnv {
  /**
   * Explicit ADR-0007 launch gate. Must be `"true"` to enable live verification and submission.
   * Anything else (including unset) keeps submissions disabled.
   */
  REVIEWS_SUBMISSIONS_ENABLED?: string;
  /** Comma-separated allowed institutional email domains. Defaults to `"ualberta.ca"`. */
  REVIEWS_ALLOWED_DOMAINS?: string;
  /** Secret (>= 16 chars) for HMAC-SHA256 offering deduplication and rate-limit key hashing. */
  REVIEWS_HMAC_SECRET?: string;
  /** Bearer token (>= 16 chars) required for moderation endpoints. */
  REVIEWS_MODERATOR_TOKEN?: string;
  /** Optional comma-separated CORS origin allowlist. */
  REVIEWS_ALLOWED_ORIGINS?: string;
  /** Email relay HTTP endpoint (e.g. Resend / Postmark / MailChannels relay). */
  REVIEWS_MAILER_URL?: string;
  /** Optional Bearer API key for the email relay. */
  REVIEWS_MAILER_API_KEY?: string;
  /** Sender address for verification emails. */
  REVIEWS_MAILER_FROM?: string;
  /** Optional Cloudflare D1 database binding for persistent storage. */
  REVIEWS_DB?: CloudflareD1Database;
}

/** Fail-closed parser for the ADR-0007 feature flag. Only exact `"true"` enables submissions. */
export function parseReviewsEnabledFlag(raw: string | undefined): boolean {
  return raw?.trim() === "true";
}

class UnconfiguredMailer implements VerificationMailer {
  async sendVerificationToken(): Promise<void> {
    throw new Error("Verification mailer is not configured.");
  }
}

/**
 * Builds a Cloudflare Pages Function / Worker request handler from environment bindings.
 * Fails closed when `REVIEWS_SUBMISSIONS_ENABLED !== "true"` or required secrets are missing.
 */
export function createCloudflareReviewsHandler(
  env: CloudflareReviewsEnv,
  overrides: {
    store?: ReviewStore;
    rateLimiter?: RateLimiter;
    mailer?: VerificationMailer;
    basePath?: string;
  } = {},
): (request: Request) => Promise<Response> {
  const submissionsEnabled = parseReviewsEnabledFlag(env.REVIEWS_SUBMISSIONS_ENABLED);
  const allowedDomains = (env.REVIEWS_ALLOWED_DOMAINS ?? "ualberta.ca")
    .split(",")
    .map((d) => d.trim())
    .filter(Boolean);

  // If submissions are disabled and no D1 binding/secret is configured yet, still serve GET /status
  // and fail-closed 403 on write endpoints without crashing the Pages Function.
  const allowedOrigins = env.REVIEWS_ALLOWED_ORIGINS
    ? env.REVIEWS_ALLOWED_ORIGINS.split(",")
        .map((origin) => origin.trim())
        .filter(Boolean)
    : undefined;

  const store = overrides.store ?? (env.REVIEWS_DB ? new D1ReviewStore(env.REVIEWS_DB) : null);
  const hmacSecret = env.REVIEWS_HMAC_SECRET?.trim();

  if (!store || !hmacSecret || hmacSecret.length < 16) {
    return async (request: Request): Promise<Response> => {
      const url = new URL(request.url);
      const basePath = (overrides.basePath ?? "/api/reviews").replace(/\/+$/, "");
      const route = url.pathname.startsWith(basePath)
        ? url.pathname.slice(basePath.length).replace(/\/+$/, "") || "/"
        : "";
      const headers: Record<string, string> = {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      };
      const origin = request.headers.get("origin");
      if (origin && allowedOrigins?.includes(origin)) {
        headers["Access-Control-Allow-Origin"] = origin;
        headers.Vary = "Origin";
      }
      if (request.method === "OPTIONS") {
        headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
        headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization";
        return new Response(null, { status: 204, headers });
      }
      if (route === "/status" && request.method === "GET") {
        return new Response(JSON.stringify({ submissionsEnabled: false, allowedDomains }), {
          status: 200,
          headers,
        });
      }
      return new Response(
        JSON.stringify({
          error: {
            code: "SUBMISSIONS_DISABLED",
            status: 403,
            message:
              "Live student review submissions are currently closed pending legal, privacy, and moderation sign-off.",
          },
        }),
        { status: 403, headers },
      );
    };
  }

  const rateLimiter =
    overrides.rateLimiter ??
    (env.REVIEWS_DB ? new D1RateLimiter(env.REVIEWS_DB) : new InMemoryRateLimiter());

  const mailerUrl = env.REVIEWS_MAILER_URL?.trim();
  const mailerFrom = env.REVIEWS_MAILER_FROM?.trim();
  const hasMailer = Boolean(overrides.mailer || (mailerUrl && mailerFrom));
  const mailer =
    overrides.mailer ??
    (mailerUrl && mailerFrom
      ? new HttpVerificationMailer({
          endpointUrl: mailerUrl,
          fromAddress: mailerFrom,
          ...(env.REVIEWS_MAILER_API_KEY ? { apiKey: env.REVIEWS_MAILER_API_KEY } : {}),
        })
      : new UnconfiguredMailer());

  const service = new ReviewsService({
    submissionsEnabled: submissionsEnabled && hasMailer,
    allowedDomains,
    hmacSecret,
    store,
    rateLimiter,
    mailer,
  });

  return createReviewsHandler(service, {
    ...(overrides.basePath ? { basePath: overrides.basePath } : {}),
    ...(env.REVIEWS_MODERATOR_TOKEN ? { moderatorApiToken: env.REVIEWS_MODERATOR_TOKEN } : {}),
    ...(allowedOrigins ? { allowedOrigins } : {}),
  });
}
