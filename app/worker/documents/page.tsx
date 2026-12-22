import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import DocumentsClient from "./documents-client";

// 📄 08.12 (Tamuz): Form 101 per tax year + ID photo + discharge certificate, each reviewed by the office.
export default async function DocumentsPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");
  const { data: me } = await supabase.from("users").select("id_number, full_name").eq("id", user.id).single();
  return <DocumentsClient userId={user.id} idNumber={String(me?.id_number ?? "").replace(/\D/g, "")} name={me?.full_name ?? ""} />;
}
