import { describe, expect, it } from "vitest";
import type { User } from "@supabase/supabase-js";
import { exactEmailPattern, verifiedGoogleEmail } from "./google-customer-auth";
type IdentityUser = Pick<User, "email" | "email_confirmed_at" | "identities">;
const base: IdentityUser = {
  email: "Client@example.com", email_confirmed_at: "2026-01-01T00:00:00Z",
  identities: [{ id: "1", identity_id: "1", user_id: "2", provider: "google",
    identity_data: { email: "client@example.com", email_verified: true } }],
};
describe("verified Google identity", () => {
  it("normalizes a confirmed matching Google email", () => {
    expect(verifiedGoogleEmail(base)).toBe("client@example.com");
  });
  it("rejects unconfirmed email, non-Google login and missing identities", () => {
    expect(verifiedGoogleEmail({ ...base, email_confirmed_at: undefined })).toBeNull();
    expect(verifiedGoogleEmail({ ...base, identities: [] })).toBeNull();
    expect(verifiedGoogleEmail({ ...base, identities: [{ ...base.identities![0], provider: "email" }] })).toBeNull();
  });
  it("rejects mismatched or unverified Google emails", () => {
    expect(verifiedGoogleEmail({ ...base, email: "other@example.com" })).toBeNull();
    expect(verifiedGoogleEmail({ ...base, identities: [{ ...base.identities![0],
      identity_data: { email: "client@example.com", email_verified: false } }] })).toBeNull();
  });
  it("escapes wildcard characters in lookup", () => {
    expect(exactEmailPattern("a_b%c@example.com")).toBe("a\\_b\\%c@example.com");
  });
});
