import type { User } from "@supabase/supabase-js";

/** Trust only the verified identity from the Auth server, never user_metadata or a request body. */
export function verifiedGoogleEmail(user: Pick<User, "email" | "email_confirmed_at" | "identities">): string | null {
  const email = user.email?.trim().toLowerCase();
  if (!email || !user.email_confirmed_at) return null;
  const identity = user.identities?.find((item) =>
    item.provider === "google" && item.identity_data?.email_verified === true &&
    typeof item.identity_data.email === "string" &&
    item.identity_data.email.trim().toLowerCase() === email
  );
  return identity ? email : null;
}

export function exactEmailPattern(email: string) {
  return email.replace(/[\\%_]/g, "\\$&");
}
