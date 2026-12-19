import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const authHeader = req.headers.get("Authorization") || "";
    const caller = createClient(url, anon, { global: { headers: { Authorization: authHeader } } });
    const { data: { user }, error: userError } = await caller.auth.getUser();
    if (userError || !user) return json({ error: "Bạn cần đăng nhập." }, 401);

    const admin = createClient(url, service);
    const { data: profile } = await admin.from("vbi_profiles").select("role,is_active").eq("user_id", user.id).maybeSingle();
    if (!profile || profile.role !== "admin" || !profile.is_active) return json({ error: "Chỉ Admin được phép thực hiện thao tác này." }, 403);

    const body = await req.json();
    if (body.action === "list_users") {
      const { data, error } = await admin.from("vbi_profiles").select("user_id,email,display_name,role,is_active,created_at").order("created_at", { ascending: false });
      if (error) throw error;
      return json({ users: data || [] });
    }
    if (body.action === "login_history") {
      const { data, error } = await admin.from("vbi_login_history").select("id,user_id,email,event,device_label,occurred_at").order("occurred_at", { ascending: false }).limit(200);
      if (error) throw error;
      return json({ history: data || [] });
    }
    if (body.action === "create_user") {
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const displayName = String(body.display_name || "").trim();
      if (!email || password.length < 8) return json({ error: "Email hợp lệ và mật khẩu tối thiểu 8 ký tự là bắt buộc." }, 400);
      const { data, error } = await admin.auth.admin.createUser({
        email, password, email_confirm: true,
        user_metadata: { display_name: displayName }
      });
      if (error) throw error;
      const { error: profileError } = await admin.from("vbi_profiles").upsert({
        user_id: data.user.id, email, display_name: displayName, role: "user", is_active: true
      });
      if (profileError) throw profileError;
      return json({ ok: true, user_id: data.user.id });
    }
    if (body.action === "set_active") {
      const userId = String(body.user_id || "");
      const active = body.is_active === true;
      if (!userId || userId === user.id) return json({ error: "Không thể khóa chính tài khoản Admin đang sử dụng." }, 400);
      const { error } = await admin.from("vbi_profiles").update({ is_active: active, updated_at: new Date().toISOString() }).eq("user_id", userId);
      if (error) throw error;
      if (!active) await admin.from("vbi_device_sessions").delete().eq("user_id", userId);
      return json({ ok: true });
    }
    if (body.action === "revoke_session") {
      const userId = String(body.user_id || "");
      const { error } = await admin.from("vbi_device_sessions").delete().eq("user_id", userId);
      if (error) throw error;
      return json({ ok: true });
    }
    return json({ error: "Thao tác không hợp lệ." }, 400);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Lỗi máy chủ." }, 500);
  }
});
