import { expect, it } from "vitest";
import { businessEntrySlug, expectedBusinessHeader, parseWorkspace, selectedBusiness } from "./context";
import { businessAddressIsReserved, businessEntryPath, businessSlugSpellings, canonicalBusinessSlug } from "./business-address";
import { businessId, businessWorkspace, workspaceProfile } from "@tests/mocks/workspaces";

it("treats selection as an untrusted preference and rejects malformed or duplicate cookies", () => {
  expect(selectedBusiness(`other=value; aaha_business=${businessId}`)).toBe(businessId);
  expect(selectedBusiness("other=value")).toBeNull();
  for (const cookie of ["aaha_business=bad", "aaha_business=%ZZ", `aaha_business=${businessId}; aaha_business=${businessId}`]) {
    expect(() => selectedBusiness(cookie)).toThrow("Invalid workspace selection");
  }
});
it("accepts only local, canonical business entry paths", () => {
  expect(businessEntrySlug("/example-business")).toBe("example-business");
  expect(businessEntryPath("example-business")).toBe("/example-business");
  expect(businessEntryPath("login")).toBeNull();
  for (const path of [null,"/", "/login", "/admin", "/superadmin", "//other.test/b/example", "/b/example-business", "/b/a", "/b/Example", "/b/example/../admin", "/b/example?next=//other.test", "/b/%2fexample", "/%2fexample", `/${"a".repeat(61)}`]) expect(businessEntrySlug(path)).toBeNull();
});

it("keeps Aaha's workspace identity behind the /aaha sign-in address", () => {
  expect(businessEntryPath("aaha")).toBe("/aaha");
  expect(businessEntrySlug("/aaha")).toBe("aaha");
  expect(businessEntrySlug("/b/aaha")).toBeNull();
});

it("still opens Aaha under its old id, ahaa, from links, the database and other businesses' names", () => {
  expect(businessEntrySlug("/ahaa")).toBe("aaha");
  expect(businessEntryPath("ahaa")).toBe("/aaha");
  expect(canonicalBusinessSlug("ahaa")).toBe("aaha");
  expect(canonicalBusinessSlug("maple-kitchen")).toBe("maple-kitchen");
  expect(businessSlugSpellings("aaha")).toEqual(["aaha", "ahaa"]);
  expect(businessSlugSpellings("maple-kitchen")).toEqual(["maple-kitchen"]);
  expect(businessAddressIsReserved("ahaa")).toBe(true);
  expect(businessAddressIsReserved("aaha")).toBe(true);
  const stored = { ...businessWorkspace, business: { ...businessWorkspace.business, slug: "ahaa" } };
  expect(parseWorkspace(stored, workspaceProfile.id).business.slug).toBe("aaha");
});

it("keeps a selection saved under the old cookie name, but prefers the new one", () => {
  expect(selectedBusiness(`ahaa_business=${businessId}`)).toBe(businessId);
  expect(selectedBusiness(`ahaa_business=00000000-0000-4000-8000-0000000000ff; aaha_business=${businessId}`)).toBe(businessId);
  expect(() => selectedBusiness("ahaa_business=bad")).toThrow("Invalid workspace selection");
});

it("reads the business a tab expects under the new or the old header name", () => {
  expect(expectedBusinessHeader(new Headers({ "x-aaha-expected-business-id": businessId }))).toBe(businessId);
  expect(expectedBusinessHeader(new Headers({ "x-ahaa-expected-business-id": businessId }))).toBe(businessId);
  expect(expectedBusinessHeader(new Headers())).toBeNull();
});

it("requires an active, correctly assigned profile belonging to the authenticated identity", () => {
  expect(parseWorkspace(businessWorkspace, workspaceProfile.id)).toEqual(businessWorkspace);
  for (const value of [null, {}, { ...businessWorkspace, profile: { ...workspaceProfile, status: "disabled" } },
    { ...businessWorkspace, profile: { ...workspaceProfile, location_id: null } },
    { ...businessWorkspace, business: { ...businessWorkspace.business, id: "invalid" } }]) {
    expect(() => parseWorkspace(value, workspaceProfile.id)).toThrow("Workspace access");
  }
  expect(() => parseWorkspace(businessWorkspace, "different-user")).toThrow("Workspace access");
});
