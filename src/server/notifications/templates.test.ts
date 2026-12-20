import { describe, expect, it } from "vitest";
import { fakeTables } from "@tests/mocks/fake-tables";
import { DEFAULT_EMAIL_TEMPLATES } from "@/features/platform/email-templates";
import { emailTemplateFor, invoiceSentEmail, passwordChangedEmail, passwordResetEmail } from "./templates";

const SHOP = "11111111-1111-4111-8111-111111111111";
const row = (business_id: string | null, subject: string, kind = "password_reset") => ({ business_id, kind, subject, heading: "Heading", body: "Body", button: "Go", footer: "" });
const lookup = (rows: Record<string, unknown>[]) => fakeTables({ email_templates: rows }) as never;
const brand = { name: "Aaha", accent: "#f0a020", logoUrl: null };

describe("which words an email uses", () => {
  it("prefers the business's own, then the default for everyone, then the built-in words", async () => {
    const rows = [row(null, "Default"), row(SHOP, "Own"), row(null, "Invoice default", "invoice_sent")];
    expect((await emailTemplateFor("password_reset", SHOP, lookup(rows))).subject).toBe("Own");
    expect((await emailTemplateFor("password_reset", "22222222-2222-4222-8222-222222222222", lookup(rows))).subject).toBe("Default");
    expect((await emailTemplateFor("password_reset", null, lookup(rows))).subject).toBe("Default");
    expect((await emailTemplateFor("invoice_sent", SHOP, lookup(rows))).subject).toBe("Invoice default");
    expect(await emailTemplateFor("password_changed", SHOP, lookup(rows))).toEqual(DEFAULT_EMAIL_TEMPLATES.password_changed);
  });

  it("skips a stored template that no longer passes the checks", async () => {
    expect((await emailTemplateFor("password_reset", SHOP, lookup([row(SHOP, "Total {total}"), row(null, "Default")]))).subject).toBe("Default");
  });

  it("never stops an email when templates cannot be read", async () => {
    const failing = fakeTables({ email_templates: [row(SHOP, "Own")] });
    failing.fail("email_templates");
    expect(await emailTemplateFor("password_reset", SHOP, failing as never)).toEqual(DEFAULT_EMAIL_TEMPLATES.password_reset);
    const throwing = { from() { throw new Error("offline"); } } as never;
    expect(await emailTemplateFor("password_reset", SHOP, throwing)).toEqual(DEFAULT_EMAIL_TEMPLATES.password_reset);
  });
});

describe("the emails", () => {
  it("fill in each email's own values", () => {
    expect(passwordResetEmail(brand, "https://a.example/reset", 30).text).toContain("expires in 30 minutes");
    expect(passwordChangedEmail(brand, "https://a.example", false).text).toContain("Other devices may stay signed in");
    const invoice = { number: "INV-7", branchName: "Oshawa", total: "$12.00", viewUrl: "https://a.example/i" };
    expect(invoiceSentEmail(brand, { ...invoice, period: "Nov 1 – Nov 7" }).text).toContain("Invoice INV-7 for Nov 1 – Nov 7, total $12.00.");
    expect(invoiceSentEmail(brand, { ...invoice, period: null }).text).toContain("Invoice INV-7, total $12.00.");
  });

  it("use a saved template's words", () => {
    const template = { subject: "{business}: new password link", heading: "Hello", body: "Valid {minutes} min.", button: "Reset", footer: "" };
    const email = passwordResetEmail(brand, "https://a.example/reset", 15, template);
    expect(email.subject).toBe("Aaha: new password link");
    expect(email.text).toBe("Hello\n\nValid 15 min.\nReset: https://a.example/reset");
  });
});
