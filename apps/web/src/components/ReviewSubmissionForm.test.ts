import { describe, expect, test } from "vitest";
import { isValidInstitutionalEmail } from "./ReviewSubmissionForm.tsx";

describe("isValidInstitutionalEmail", () => {
  test("accepts valid emails matching the allowed domain (case- and whitespace-insensitive)", () => {
    expect(isValidInstitutionalEmail("student@ualberta.ca", "ualberta.ca")).toBe(true);
    expect(isValidInstitutionalEmail("  Student.Name+1@UAlberta.CA  ", "ualberta.ca")).toBe(true);
    expect(isValidInstitutionalEmail("ccid@example.edu", "@Example.EDU")).toBe(true);
  });

  test("rejects empty local part", () => {
    expect(isValidInstitutionalEmail("@ualberta.ca", "ualberta.ca")).toBe(false);
    expect(isValidInstitutionalEmail("   @ualberta.ca", "ualberta.ca")).toBe(false);
  });

  test("rejects emails with multiple @ symbols or missing @", () => {
    expect(isValidInstitutionalEmail("a@b@ualberta.ca", "ualberta.ca")).toBe(false);
    expect(isValidInstitutionalEmail("@@ualberta.ca", "ualberta.ca")).toBe(false);
    expect(isValidInstitutionalEmail("ualberta.ca", "ualberta.ca")).toBe(false);
    expect(isValidInstitutionalEmail("", "ualberta.ca")).toBe(false);
  });

  test("rejects wrong domains, lookalike domains, and subdomains", () => {
    expect(isValidInstitutionalEmail("student@gmail.com", "ualberta.ca")).toBe(false);
    expect(isValidInstitutionalEmail("student@sub.ualberta.ca", "ualberta.ca")).toBe(false);
    expect(isValidInstitutionalEmail("student@evilualberta.ca", "ualberta.ca")).toBe(false);
    expect(isValidInstitutionalEmail("student@ualberta.ca.evil.com", "ualberta.ca")).toBe(false);
  });

  test("rejects whitespace inside the local part or empty allowed domain", () => {
    expect(isValidInstitutionalEmail("first last@ualberta.ca", "ualberta.ca")).toBe(false);
    expect(isValidInstitutionalEmail("student@ualberta.ca", "")).toBe(false);
  });
});
