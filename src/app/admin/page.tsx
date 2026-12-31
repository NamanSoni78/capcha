import { redirect } from "next/navigation";
import { hasServerSession } from "@/lib/auth";
import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";

export const metadata = { title: "Admin · captcha service", robots: { index: false, follow: false } };

export default async function AdminLoginPage() {
  if (await hasServerSession()) redirect("/admin/dashboard");
  return (
    <main className="auth">
      <LoginForm />
    </main>
  );
}
