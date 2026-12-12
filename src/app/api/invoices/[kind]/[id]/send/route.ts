export const runtime = "nodejs";
// Sending renders the PDF and emails each branch manager (each email waits at most 15 seconds).
export const maxDuration = 60;
export { sendCombinedInvoice as POST } from "@/server/business/billing/endpoints";
