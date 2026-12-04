import { AcceptInvitationForm } from "@/components/auth/AcceptInvitationForm";

export const metadata = { title: "Set up your account" };

/** Invitation links issued before business addresses were used (/<business>/invite). */
export default function AcceptInvitationPage() {
  return <AcceptInvitationForm />;
}
