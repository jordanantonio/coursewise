import { type ModerationStatus, moderationStatuses } from "@coursewise/core";
import { timingSafeEqual } from "./crypto.ts";
import type { ReviewsService } from "./service.ts";
import type { ServiceError } from "./types.ts";

export interface ReviewsHttpHandlerOptions {
  /** URL path prefix. Defaults to `"/api/reviews"`. */
  basePath?: string;
  /** Bearer token required to access moderation endpoints. Omit to disable moderation HTTP routes. */
  moderatorApiToken?: string;
  /** Optional list of allowed CORS origins (exact match). */
  allowedOrigins?: readonly string[];
  /** Maximum accepted JSON request body size in bytes. Defaults to 16 KiB. */
  maxBodyBytes?: number;
}

export interface RequestMeta {
  clientIp?: string;
}

const DEFAULT_MAX_BODY_BYTES = 16 * 1024;
const validStatuses = new Set<string>(moderationStatuses);

function baseHeaders(originHeader: string | null, allowedOrigins?: readonly string[]): Headers {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  if (originHeader && allowedOrigins?.includes(originHeader)) {
    headers.set("Access-Control-Allow-Origin", originHeader);
    headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
    headers.set("Vary", "Origin");
  }
  return headers;
}

function jsonResponse(
  body: unknown,
  status: number,
  headers: Headers,
  extraHeaders?: Record<string, string>,
): Response {
  const out = new Headers(headers);
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      out.set(k, v);
    }
  }
  return new Response(JSON.stringify(body), { status, headers: out });
}

function errorResponse(error: ServiceError, headers: Headers): Response {
  const extra: Record<string, string> = {};
  if (error.retryAfterSeconds && error.retryAfterSeconds > 0) {
    extra["Retry-After"] = String(error.retryAfterSeconds);
  }
  return jsonResponse({ error }, error.status, headers, extra);
}

async function readJsonBody(
  request: Request,
  maxBodyBytes: number,
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; error: ServiceError }> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return {
      ok: false,
      error: {
        code: "VALIDATION_ERROR",
        status: 415,
        message: "Content-Type must be application/json.",
      },
    };
  }

  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const declaredBytes = Number(contentLength);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBodyBytes) {
      return {
        ok: false,
        error: {
          code: "VALIDATION_ERROR",
          status: 413,
          message: "Request body exceeds the maximum allowed size.",
        },
      };
    }
  }

  let text: string;
  try {
    if (request.body) {
      const reader = request.body.getReader();
      const chunks: Uint8Array[] = [];
      let totalBytes = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          totalBytes += value.byteLength;
          if (totalBytes > maxBodyBytes) {
            await reader.cancel();
            return {
              ok: false,
              error: {
                code: "VALIDATION_ERROR",
                status: 413,
                message: "Request body exceeds the maximum allowed size.",
              },
            };
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      const combined = new Uint8Array(totalBytes);
      let offset = 0;
      for (const chunk of chunks) {
        combined.set(chunk, offset);
        offset += chunk.byteLength;
      }
      text = new TextDecoder("utf-8", { fatal: false }).decode(combined);
    } else {
      const buffer = await request.arrayBuffer();
      if (buffer.byteLength > maxBodyBytes) {
        return {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            status: 413,
            message: "Request body exceeds the maximum allowed size.",
          },
        };
      }
      text = new TextDecoder("utf-8", { fatal: false }).decode(buffer);
    }
  } catch {
    return {
      ok: false,
      error: {
        code: "VALIDATION_ERROR",
        status: 400,
        message: "Unable to read request body.",
      },
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {
      ok: false,
      error: {
        code: "VALIDATION_ERROR",
        status: 400,
        message: "Request body must be valid JSON.",
      },
    };
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return {
      ok: false,
      error: {
        code: "VALIDATION_ERROR",
        status: 400,
        message: "Request body must be a JSON object.",
      },
    };
  }

  return { ok: true, data: parsed as Record<string, unknown> };
}

function extractClientIp(request: Request, meta?: RequestMeta): string {
  if (meta?.clientIp) return meta.clientIp;
  const cfIp = request.headers.get("cf-connecting-ip");
  if (cfIp) return cfIp.trim();
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return "unknown";
}

async function authorizeModerator(
  request: Request,
  expectedToken: string | undefined,
): Promise<{ ok: true } | { ok: false; status: number; message: string }> {
  if (!expectedToken || expectedToken.length < 16) {
    return { ok: false, status: 503, message: "Moderation API is not configured." };
  }
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  const provided = match?.[1]?.trim();
  if (!provided) {
    return { ok: false, status: 401, message: "Moderator authorization is required." };
  }
  const matches = await timingSafeEqual(provided, expectedToken);
  if (!matches) {
    return { ok: false, status: 403, message: "Invalid moderator credentials." };
  }
  return { ok: true };
}

export function createReviewsHandler(
  service: ReviewsService,
  options: ReviewsHttpHandlerOptions = {},
): (request: Request, meta?: RequestMeta) => Promise<Response> {
  const basePath = (options.basePath ?? "/api/reviews").replace(/\/+$/, "");
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;

  return async (request: Request, meta?: RequestMeta): Promise<Response> => {
    const url = new URL(request.url);
    const headers = baseHeaders(request.headers.get("origin"), options.allowedOrigins);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }

    if (!url.pathname.startsWith(basePath)) {
      return jsonResponse(
        { error: { code: "NOT_FOUND", status: 404, message: "Not found." } },
        404,
        headers,
      );
    }

    const route = url.pathname.slice(basePath.length).replace(/\/+$/, "") || "/";

    // Public status route
    if (route === "/status" && request.method === "GET") {
      return jsonResponse(service.getStatus(), 200, headers);
    }

    // Verification request route
    if (route === "/verify/request" && request.method === "POST") {
      const body = await readJsonBody(request, maxBodyBytes);
      if (!body.ok) return errorResponse(body.error, headers);
      const result = await service.requestVerification({
        email: body.data.email,
        courseCode: body.data.courseCode,
        term: body.data.term,
        clientKey: extractClientIp(request, meta),
        ...(typeof body.data.challengeToken === "string"
          ? { challengeToken: body.data.challengeToken }
          : {}),
      });
      if (!result.ok) return errorResponse(result.error, headers);
      return jsonResponse({ ok: true, ...result.data }, 202, headers);
    }

    // Review submission route
    if (route === "/submit" && request.method === "POST") {
      const body = await readJsonBody(request, maxBodyBytes);
      if (!body.ok) return errorResponse(body.error, headers);

      // Extract token and optional challengeToken; pass all remaining keys directly into
      // strict schema validation so unexpected/PII fields (like `email` or `name`) are rejected.
      const { token, challengeToken, ...reviewFields } = body.data;
      const result = await service.submitReview({
        token,
        review: reviewFields,
        clientKey: extractClientIp(request, meta),
        ...(typeof challengeToken === "string" ? { challengeToken } : {}),
      });
      if (!result.ok) return errorResponse(result.error, headers);
      return jsonResponse(result.data, 201, headers);
    }

    // Moderation routes (Bearer-authenticated)
    if (route.startsWith("/moderation/")) {
      const auth = await authorizeModerator(request, options.moderatorApiToken);
      if (!auth.ok) {
        return jsonResponse(
          { error: { code: "UNAUTHORIZED", status: auth.status, message: auth.message } },
          auth.status,
          headers,
        );
      }

      if (route === "/moderation/queue" && request.method === "GET") {
        const statusParam = url.searchParams.get("status");
        const courseParam = url.searchParams.get("courseCode")?.trim();
        let statusFilter: ModerationStatus | undefined;
        if (statusParam === null) {
          statusFilter = "pending";
        } else if (statusParam === "all") {
          statusFilter = undefined;
        } else if (validStatuses.has(statusParam)) {
          statusFilter = statusParam as ModerationStatus;
        } else {
          return errorResponse(
            {
              code: "VALIDATION_ERROR",
              status: 400,
              message: `status must be one of: pending, approved, rejected, all.`,
            },
            headers,
          );
        }

        const items = await service.listModerationQueue({
          ...(statusFilter ? { status: statusFilter } : {}),
          ...(courseParam ? { courseCode: courseParam } : {}),
        });
        return jsonResponse({ items }, 200, headers);
      }

      if (route === "/moderation/decision" && request.method === "POST") {
        const body = await readJsonBody(request, maxBodyBytes);
        if (!body.ok) return errorResponse(body.error, headers);
        const result = await service.moderateReview({
          reviewId: body.data.reviewId,
          action: body.data.action,
          moderatorId: body.data.moderatorId,
          reasonCode: body.data.reasonCode,
          note: body.data.note,
        });
        if (!result.ok) return errorResponse(result.error, headers);
        return jsonResponse({ item: result.data }, 200, headers);
      }

      if (route === "/moderation/export" && request.method === "GET") {
        const reviews = await service.exportApprovedReviews();
        return jsonResponse(reviews, 200, headers);
      }
    }

    return jsonResponse(
      { error: { code: "NOT_FOUND", status: 404, message: "Route not found." } },
      404,
      headers,
    );
  };
}
