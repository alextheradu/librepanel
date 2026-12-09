import { redirect } from "next/navigation";

/** Deployments moved into the Stack page; old links and bookmarks keep working. */
export default function DeployPage() {
  redirect("/stack#deployments");
}
