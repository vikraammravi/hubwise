import { describe, expect, it } from "vitest";
import { DEFAULT_EMAIL_TEMPLATES, EMAIL_TEMPLATE_KINDS, emailTemplateProblems, exampleValues, fillTemplate, isEmailTemplateKind, parseEmailTemplate, renderEmail } from "./email-templates";

const brand = { name: "Aaha", accent: "#f0a020", logoUrl: null };
const template = { subject: "Hi {business}", heading: "Heading", body: "Line one\nLine two", button: "Open", footer: "" };

describe("checks", () => {
  it("accepts every built-in template", () => {
    for (const kind of EMAIL_TEMPLATE_KINDS) expect(emailTemplateProblems(kind, DEFAULT_EMAIL_TEMPLATES[kind])).toEqual({});
  });

  it("names the field and the problem", () => {
    expect(emailTemplateProblems("password_reset", { ...template, subject: "Reset {busines}" })).toEqual({ subject: "{busines} is not available in this email." });
    // Placeholders belong to their own email: an invoice total is not in a password email.
    expect(emailTemplateProblems("password_reset", { ...template, body: "Total {total}" })).toEqual({ body: "{total} is not available in this email." });
    expect(emailTemplateProblems("invoice_sent", { ...template, body: "Total {total}" })).toEqual({});
    expect(emailTemplateProblems("password_reset", { ...template, heading: "  " })).toEqual({ heading: "Enter some text." });
    expect(emailTemplateProblems("password_reset", { ...template, button: "x".repeat(41) })).toEqual({ button: "Keep it to 40 characters." });
    expect(emailTemplateProblems("password_reset", { ...template, subject: "One\nTwo" })).toEqual({ subject: "Keep it on one line." });
  });

  it("leaves the footer optional", () => {
    expect(emailTemplateProblems("password_changed", { ...template, footer: "" })).toEqual({});
  });

  it("parses stored rows, trimmed, and refuses broken ones", () => {
    expect(parseEmailTemplate("password_reset", { ...template, subject: "  Hi {business} ", body: "A\r\nB" })).toEqual({ ...template, body: "A\nB" });
    expect(parseEmailTemplate("password_reset", { ...template, footer: null })).toEqual(template);
    expect(parseEmailTemplate("password_reset", { ...template, subject: "{total}" })).toBeNull();
    expect(parseEmailTemplate("password_reset", undefined)).toBeNull();
    expect(isEmailTemplateKind("invoice_sent")).toBe(true);
    expect(isEmailTemplateKind("welcome")).toBe(false);
  });
});

describe("rendering", () => {
  it("fills values and leaves no stray space when an optional one is empty", () => {
    expect(fillTemplate("Invoice {invoice_number} {period}, total {total}.", { invoice_number: "INV-1", period: "", total: "$5" })).toBe("Invoice INV-1, total $5.");
    expect(fillTemplate("Keep {unknown}", {})).toBe("Keep {unknown}");
  });

  it("wraps the words in the business's branding, with every value as text", () => {
    const email = renderEmail({ name: "A&B <Foods>", accent: "#f0a020", logoUrl: null }, { ...template, body: "Hello <script>x</script>\n\n{branch}", footer: "Small print" },
      { branch: "\"Oshawa\"" }, "https://example.com/a?b=1&c=2");
    expect(email.subject).toBe("Hi A&B <Foods>");
    expect(email.html).toContain("border-top:4px solid #f0a020");
    expect(email.html).toContain("A&amp;B &lt;Foods&gt;");
    expect(email.html).toContain("Hello &lt;script&gt;x&lt;/script&gt;");
    expect(email.html).toContain("&quot;Oshawa&quot;");
    expect(email.html).not.toContain("<script>");
    expect(email.html).toContain('href="https://example.com/a?b=1&amp;c=2"');
    expect(email.html).toContain("Small print");
    expect(email.text).toBe("Heading\n\nHello <script>x</script>\n\"Oshawa\"\nOpen: https://example.com/a?b=1&c=2\n\nSmall print");
  });

  it("uses the Hubwise colour for a missing or odd accent and drops an empty footer", () => {
    const email = renderEmail({ ...brand, accent: "red;background:url(x)" }, template, {}, "#");
    expect(email.html).toContain("border-top:4px solid #0f766e");
    expect(email.html).not.toContain("red;background");
    expect(email.html).not.toContain("font-size:12px;color:#78716c");
    expect(email.text.endsWith("Open: #")).toBe(true);
  });

  it("shows the business's name in the examples", () => {
    expect(exampleValues("password_reset", "Spice Route")).toEqual({ business: "Spice Route", minutes: "60" });
    expect(renderEmail(brand, DEFAULT_EMAIL_TEMPLATES.invoice_sent, exampleValues("invoice_sent", "Aaha"), "#").subject).toBe("Invoice INV-2026-0042 from Aaha");
  });
});
