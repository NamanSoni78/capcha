import { redirect } from "next/navigation";
import { hasServerSession } from "@/lib/auth";
import { Dashboard } from "./dashboard";

export const dynamic = "force-dynamic";

export const metadata = { title: "Dashboard · captcha service", robots: { index: false, follow: false } };

export default async function AdminDashboardPage() {
  if (!(await hasServerSession())) redirect("/admin");
  return <Dashboard />;
}
