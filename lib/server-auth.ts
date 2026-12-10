import { redirect } from "next/navigation";
import { getServerSession, type SessionPayload } from "./auth";

/**
 * Require a verified admin session inside Server Components, redirecting to /login if unauthenticated.
 */
export async function requireServerSession(): Promise<SessionPayload> {
  const session = await getServerSession();
  if (!session) {
    redirect("/login");
  }
  return session;
}
