import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { fetchEmailTemplates, resetEmailTemplate, saveEmailTemplate, type EmailTemplateEntry, type PlatformBusiness } from "../data";
import { DEFAULT_EMAIL_TEMPLATES, EMAIL_TEMPLATE_KINDS } from "../email-templates";
import { EmailTemplatesView } from "./EmailTemplatesView";

vi.mock("../data", async importOriginal => ({ ...await importOriginal<typeof import("../data")>(),
  fetchEmailTemplates: vi.fn(), saveEmailTemplate: vi.fn(), resetEmailTemplate: vi.fn() }));

const SHOP = "11111111-1111-4111-8111-111111111111";
const shop = { id: SHOP, name: "Aaha", slug: "aaha", status: "active", isolation_ready: true, owner_assigned: true, created_at: "2026-11-01T00:00:00Z",
  branding: { display_name: "Aaha Store", accent: "#f0a020", logo_url: null } } as unknown as PlatformBusiness;
const entries = (own: Partial<Record<string, typeof DEFAULT_EMAIL_TEMPLATES.password_reset>> = {}, shared: typeof own = {}): EmailTemplateEntry[] =>
  EMAIL_TEMPLATE_KINDS.map(kind => ({ kind, own: own[kind] ?? null, shared: shared[kind] ?? null, updatedAt: own[kind] ? "2026-12-05T12:00:00Z" : null }));
const preview = () => screen.getByTitle(/^Preview of the/).getAttribute("srcdoc") ?? "";

beforeEach(() => {
  vi.mocked(fetchEmailTemplates).mockImplementation(async businessId => businessId ? entries({}, { password_reset: { ...DEFAULT_EMAIL_TEMPLATES.password_reset, subject: "Shared {business} subject" } }) : entries());
});

it("starts on the defaults with the built-in words and a Hubwise preview", async () => {
  render(<EmailTemplatesView businesses={[shop]} onBack={vi.fn()} />);
  expect(await screen.findByLabelText("Subject")).toHaveValue("Reset your {business} password");
  expect(screen.getByText("Built-in words")).toBeInTheDocument();
  expect(screen.getByText(/Subject:/).parentElement).toHaveTextContent("Subject: Reset your Hubwise password");
  expect(fetchEmailTemplates).toHaveBeenCalledWith(null, expect.any(AbortSignal));
});

it("loads a business's templates when it is chosen, in its branding", async () => {
  const user = userEvent.setup();
  render(<EmailTemplatesView businesses={[shop]} onBack={vi.fn()} />);
  await screen.findByLabelText("Subject");
  await user.selectOptions(screen.getByLabelText("Applies to"), SHOP);
  expect(await screen.findByDisplayValue("Shared {business} subject")).toBeInTheDocument();
  expect(fetchEmailTemplates).toHaveBeenLastCalledWith(SHOP, expect.any(AbortSignal));
  expect(screen.getByText("Using the default")).toBeInTheDocument();
  expect(screen.getByText(/Aaha uses the default for every business/)).toBeInTheDocument();
  expect(preview()).toContain("#f0a020");
  expect(screen.getByText(/Subject:/).parentElement).toHaveTextContent("Subject: Shared Aaha Store subject");
});

it("flags an unknown placeholder and keeps Save off until it is fixed", async () => {
  const user = userEvent.setup();
  render(<EmailTemplatesView businesses={[shop]} onBack={vi.fn()} />);
  const subject = await screen.findByLabelText("Subject");
  const save = screen.getByRole("button", { name: "Save template" });
  expect(save).toBeDisabled();
  await user.clear(subject);
  await user.type(subject, "Reset {{total}");
  expect(subject).toHaveAttribute("aria-invalid", "true");
  expect(screen.getByText("{total} is not available in this email.")).toBeInTheDocument();
  expect(save).toBeDisabled();
  await user.clear(subject);
  expect(screen.getByText("Enter some text.")).toBeInTheDocument();
  await user.type(subject, "New subject");
  expect(save).toBeEnabled();
});

it("inserts a placeholder at the cursor of the field last used", async () => {
  const user = userEvent.setup();
  render(<EmailTemplatesView businesses={[shop]} onBack={vi.fn()} />);
  const heading = await screen.findByLabelText("Heading");
  await user.clear(heading);
  await user.type(heading, "Hello ");
  await user.click(screen.getByRole("button", { name: "{minutes}" }));
  expect(heading).toHaveValue("Hello {minutes}");
});

it("saves, marks the email as edited and says so, then resets it", async () => {
  const user = userEvent.setup();
  const own = { ...DEFAULT_EMAIL_TEMPLATES.invoice_sent, heading: "Invoice for {branch}" };
  vi.mocked(saveEmailTemplate).mockResolvedValue(entries({ invoice_sent: own }));
  vi.mocked(resetEmailTemplate).mockResolvedValue(entries());
  render(<EmailTemplatesView businesses={[shop]} onBack={vi.fn()} />);
  await screen.findByLabelText("Subject");
  await user.click(screen.getByRole("button", { name: "Invoice sent" }));
  const heading = screen.getByLabelText("Heading");
  await user.clear(heading);
  await user.type(heading, "Invoice for {{branch}");
  await user.click(screen.getByRole("button", { name: "Save template" }));

  expect(saveEmailTemplate).toHaveBeenCalledWith(null, "invoice_sent", own);
  expect(await screen.findByText("Template saved. The next emails use it.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Invoice sent.*Edited/ })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText("Edited default")).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Reset to built-in" }));
  const dialog = await screen.findByRole("dialog");
  expect(dialog).toHaveTextContent("the built-in words are used from the next email");
  await user.click(within(dialog).getByRole("button", { name: "Reset" }));
  expect(resetEmailTemplate).toHaveBeenCalledWith(null, "invoice_sent");
  expect(await screen.findByText("Template reset. The next emails use the built-in words.")).toBeInTheDocument();
  expect(screen.getByLabelText("Heading")).toHaveValue(DEFAULT_EMAIL_TEMPLATES.invoice_sent.heading);
  expect(screen.queryByText("· Edited")).not.toBeInTheDocument();
});

it("shows why templates could not load", async () => {
  vi.mocked(fetchEmailTemplates).mockRejectedValue(new Error("Apply the email templates migration first."));
  render(<EmailTemplatesView businesses={[shop]} onBack={vi.fn()} />);
  expect(await screen.findByText("Apply the email templates migration first.")).toBeInTheDocument();
});

it("goes back to the overview", async () => {
  const onBack = vi.fn();
  render(<EmailTemplatesView businesses={[shop]} onBack={onBack} />);
  await userEvent.setup().click(screen.getByRole("button", { name: "Email overview" }));
  await waitFor(() => expect(onBack).toHaveBeenCalled());
});
