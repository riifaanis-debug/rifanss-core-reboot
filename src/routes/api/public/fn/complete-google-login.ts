import { createFileRoute } from "@tanstack/react-router";
import { exactEmailPattern, verifiedGoogleEmail } from "@/lib/google-customer-auth";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const UNAVAILABLE = "تعذّر إكمال تسجيل الدخول. يرجى المحاولة مرة أخرى أو التواصل مع الدعم.";
const REVIEW = "يتطلب هذا الحساب مراجعة الدعم قبل ربطه. لم يتم تغيير أي ملف عميل.";

export const Route = createFileRoute("/api/public/fn/complete-google-login")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        const token = (request.headers.get("authorization") || "").match(/^Bearer\s+([^\s]+)$/i)?.[1];
        if (!token) return json({ success: false, error: "يلزم تسجيل الدخول أولاً." }, 401);
        try {
          const { supabaseAdmin: admin } = await import("@/integrations/supabase/client.server");
          const { data: auth, error: authError } = await admin.auth.getUser(token);
          const authUser = auth?.user;
          if (authError || !authUser) return json({ success: false, error: UNAVAILABLE }, 401);
          const email = verifiedGoogleEmail(authUser);
          if (!email) return json({ success: false, error: "تعذّر التحقق من حساب Google." }, 403);
          const [{ data: linked, error: linkError }, { data: adminRole, error: roleError }] = await Promise.all([
            admin.from("app_users").select("id, role").eq("auth_user_id", authUser.id).maybeSingle(),
            admin.from("user_roles").select("role").eq("user_id", authUser.id).eq("role", "admin").maybeSingle(),
          ]);
          if (linkError || roleError) return json({ success: false, error: UNAVAILABLE }, 503);
          if (adminRole || (linked && linked.role !== "user")) return json({ success: false, error: "يرجى استخدام تسجيل دخول الإدارة." }, 403);
          if (!linked) {
            // Never claim older customer files by email, phone or national ID.
            const { data: matches, error: lookupError } = await admin.from("app_users").select("id").ilike("email", exactEmailPattern(email)).limit(1);
            if (lookupError) return json({ success: false, error: UNAVAILABLE }, 503);
            if (matches?.length) return json({ success: false, error: REVIEW }, 409);
            const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");
            const { error: createError } = await admin.from("app_users").insert({
              id: authUser.id, auth_user_id: authUser.id, email, role: "user",
              full_name: "عميل ريفانس",
              file_number: ["RF", date, crypto.randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase()].join("-"),
              phone_verified: false,
            });
            if (createError) {
              const { data: own, error: readError } = await admin.from("app_users").select("id, role").eq("auth_user_id", authUser.id).maybeSingle();
              if (readError || !own || own.role !== "user") return json({ success: false, error: REVIEW }, 409);
            }
          }
          const { error: assignError } = await admin.from("user_roles").upsert({ user_id: authUser.id, role: "user" }, { onConflict: "user_id,role", ignoreDuplicates: true });
          if (assignError) return json({ success: false, error: UNAVAILABLE }, 503);
          return json({ success: true });
        } catch {
          console.error("complete-google-login failed");
          return json({ success: false, error: UNAVAILABLE }, 503);
        }
      },
    },
  },
});
