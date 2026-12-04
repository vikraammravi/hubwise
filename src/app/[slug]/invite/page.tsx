import { AcceptInvitationForm } from "@/components/auth/AcceptInvitationForm";
import { businessPage } from "../business-page";

export const metadata = { title: "Set up your account" };

/** The invitation token stays in the address fragment (#token=…), which never reaches the server. */
export default async function BusinessInvitationPage({ params }: { params: Promise<{ slug: string }> }) {
  const { entry } = await businessPage(params, "invite");
  return <AcceptInvitationForm signInHref={entry} />;
}
