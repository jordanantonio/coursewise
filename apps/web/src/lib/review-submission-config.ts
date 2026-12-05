export interface ReviewSubmissionConfig {
  /**
   * Explicit ADR-0007 launch gate for the frontend submission UI.
   * Disabled by default; enabled only when `PUBLIC_REVIEWS_SUBMISSIONS_ENABLED="true"`.
   */
  enabled: boolean;
  /** Base URL for the reviews API (defaults to `"/api/reviews"`). */
  apiBaseUrl: string;
  /** Expected institutional email domain shown in the verification prompt. */
  allowedDomain: string;
}

export const DISABLED_REVIEW_SUBMISSION_CONFIG: ReviewSubmissionConfig = {
  enabled: false,
  apiBaseUrl: "/api/reviews",
  allowedDomain: "ualberta.ca",
};

export function readReviewSubmissionConfig(
  env: Record<string, string | boolean | undefined> = import.meta.env,
): ReviewSubmissionConfig {
  const rawFlag = env.PUBLIC_REVIEWS_SUBMISSIONS_ENABLED;
  const enabled = typeof rawFlag === "string" ? rawFlag.trim() === "true" : false;

  const rawApi =
    typeof env.PUBLIC_REVIEWS_API_URL === "string" ? env.PUBLIC_REVIEWS_API_URL.trim() : "";
  const rawDomain =
    typeof env.PUBLIC_REVIEWS_ALLOWED_DOMAIN === "string"
      ? env.PUBLIC_REVIEWS_ALLOWED_DOMAIN.trim().toLowerCase().replace(/^@/, "")
      : "";

  return {
    enabled,
    apiBaseUrl: (rawApi || "/api/reviews").replace(/\/+$/, ""),
    allowedDomain: rawDomain || "ualberta.ca",
  };
}
