import {
  type CloudflareReviewsEnv,
  createCloudflareReviewsHandler,
} from "../../../packages/reviews-backend/src/index.ts";

interface PagesContext {
  request: Request;
  env: CloudflareReviewsEnv;
}

/**
 * Cloudflare Pages Function entrypoint for `/api/reviews/*`.
 * Fails closed (HTTP 403 SUBMISSIONS_DISABLED) unless `REVIEWS_SUBMISSIONS_ENABLED="true"`
 * and required storage/HMAC bindings are configured after ADR-0007 maintainer sign-off.
 */
export function onRequest(context: PagesContext): Promise<Response> {
  const handler = createCloudflareReviewsHandler(context.env);
  return handler(context.request);
}
