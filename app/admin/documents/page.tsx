import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import AdminDocsClient from "./admin-docs-client";

// 📄 08.12 (Tamuz): review workers' documents (101 per year, ID, discharge) + the yearly renewal picture. Admin only (the RPCs check too).
export default async function AdminDocumentsPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");
  const { data: me } = await supabase.from("users").select("role").eq("id", user.id).single();
  if (!me || me.role !== "admin") redirect("/");
  return <AdminDocsClient />;
}
