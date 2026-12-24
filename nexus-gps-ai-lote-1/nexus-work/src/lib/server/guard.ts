import { redirect } from "next/navigation";
import { getUser } from "./auth";

export async function pageUser(path: string) {
  const user = await getUser();
  if (!user) redirect(`/entrar?next=${encodeURIComponent(path)}`);
  return user;
}
