import { describe, expect, it } from "vitest";
import {
  ContactPointInputSchema, CreateOrganisationSchema, CreatePersonSchema, OrganisationProfileSchema,
  PeopleSearchResultsSchema, PersonProfileSchema, PersonRowSchema, PersonSchema, SetMembershipsSchema,
  UpdateOrganisationSchema, UpdatePersonSchema, isUsablePhone, normaliseEmail, normalisePhone,
} from "../people.js";
import { PeopleOrganisationSchema } from "../index.js";

const VENUE = "00000000-0000-4000-8000-0000000000a1";
const ORG_A = "00000000-0000-4000-8000-0000000000b1";
const ORG_B = "00000000-0000-4000-8000-0000000000b2";

describe("normaliseEmail", () => {
  it("lowercases and trims, and gives none for a blank", () => {
    expect(normaliseEmail(" Aileen.Murray@Example.TEST ")).toBe("aileen.murray@example.test");
    expect(normaliseEmail("\tkirsty@example.test\n")).toBe("kirsty@example.test");
    for (const blank of ["", "   ", null, undefined]) expect(normaliseEmail(blank)).toBeNull();
  });
});

const PHONE_CASES = [
  ["07700 900123", "07700900123"], ["+44 7700 900123", "07700900123"], ["0044 7700 900123", "07700900123"],
  ["00 44 7700 900123", "07700900123"], ["+44 (0)141 496 0000", "01414960000"], ["+44 0141 496 0000", "01414960000"],
  ["(0141) 496-0000", "01414960000"], ["+1 (212) 555-0100", "+12125550100"], ["44 141 496 0000", "441414960000"],
  ["0141 496 0000 ext 12", "0141496000012"], ["+44", null], ["+", null], ["  ", null], ["", null],
] as const;

describe("normalisePhone", () => {
  it.each(PHONE_CASES)("%s is %s", (raw, expected) => { expect(normalisePhone(raw)).toBe(expected); });
  it("gives none for no value", () => { expect(normalisePhone(null)).toBeNull(); expect(normalisePhone(undefined)).toBeNull(); });
  it("takes 6 to 15 digits as a usable number", () => {
    expect(isUsablePhone("07700 900123")).toBe(true);
    expect(isUsablePhone("+1 (212) 555-0100")).toBe(true);
    expect(isUsablePhone("12345")).toBe(false);
    expect(isUsablePhone("+44 7700 900123 456789")).toBe(false);
    expect(isUsablePhone("call me")).toBe(false);
  });
});

describe("the people contracts", () => {
  it("takes an email or a usable phone as a contact point", () => {
    expect(ContactPointInputSchema.parse({ kind: "email", value: " Aileen.Murray@Example.TEST " }))
      .toEqual({ kind: "email", value: "Aileen.Murray@Example.TEST", label: "other", isPrimary: false });
    expect(ContactPointInputSchema.safeParse({ kind: "phone", value: "123" }).success).toBe(false);
    expect(ContactPointInputSchema.safeParse({ kind: "email", value: "not an email" }).success).toBe(false);
    expect(ContactPointInputSchema.safeParse({ kind: "fax", value: "0141 496 0000" }).success).toBe(false);
  });
  it("needs a name and turns blank optional text into none", () => {
    expect(CreatePersonSchema.parse({ venueId: VENUE, name: " Aileen Murray ", jobTitle: "  " }))
      .toMatchObject({ name: "Aileen Murray", jobTitle: null, contactPoints: [] });
    expect(CreatePersonSchema.safeParse({ venueId: VENUE, name: "   " }).success).toBe(false);
  });
  it("refuses an edit that changes nothing", () => {
    expect(UpdatePersonSchema.safeParse({ expectedUpdatedAt: "2026-10-18T09:00:00.000Z" }).success).toBe(false);
  });
  it("allows one primary organisation, and each organisation once", () => {
    expect(SetMembershipsSchema.safeParse({ memberships: [{ organisationId: ORG_A, isPrimary: true }, { organisationId: ORG_B, isPrimary: true }] }).success).toBe(false);
    expect(SetMembershipsSchema.safeParse({ memberships: [{ organisationId: ORG_A }, { organisationId: ORG_A }] }).success).toBe(false);
    // One id in capitals is the same organisation.
    const lettered = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
    expect(SetMembershipsSchema.safeParse({ memberships: [{ organisationId: lettered }, { organisationId: lettered.toUpperCase() }] }).success).toBe(false);
    expect(SetMembershipsSchema.parse({ memberships: [] })).toEqual({ memberships: [] });
  });
  it("reaches the People Book's organisation from the package entry, apart from onboarding's", () => {
    const household = PeopleOrganisationSchema.parse({
      id: ORG_A, venueId: VENUE, name: "Murray household", kind: "household", accountType: "household",
      address: null, website: null, vatNumber: null, notes: null, ownerUserId: null, primaryContactId: null,
      sourceSystem: null, sourceId: null, sourceEnquiryId: null,
      createdAt: "2026-10-18T09:00:00.000Z", updatedAt: "2026-10-18T09:00:00.000Z",
    });
    expect(household.kind).toBe("household");
  });
  it("reads names as stored, while writes still trim them and refuse a blank", () => {
    const person = {
      id: "00000000-0000-4000-8000-0000000000c1", venueId: VENUE, givenName: null, familyName: null, jobTitle: null,
      postalAddress: null, notes: null, roleLabel: null, email: null, phone: null, clientAccountId: null,
      ownerUserId: null, lastContactAt: null, sourceSystem: null, sourceId: null, sourceEnquiryId: null,
      createdAt: "2026-10-18T09:00:00.000Z", updatedAt: "2026-10-18T09:00:00.000Z",
    };
    const organisation = {
      id: ORG_A, venueId: VENUE, kind: "household", accountType: "household",
      address: null, website: null, vatNumber: null, notes: null, ownerUserId: null, primaryContactId: null,
      sourceSystem: null, sourceId: null, sourceEnquiryId: null,
      createdAt: "2026-10-18T09:00:00.000Z", updatedAt: "2026-10-18T09:00:00.000Z",
    };
    const live = (name: string) => ({
      status: "live", person: { ...person, name }, contactPoints: [],
      memberships: [{ id: ORG_B, organisation: { id: ORG_A, name, kind: "household" }, roleLabel: null, isPrimary: true }],
      owner: null, duplicateSuggestionCount: 0,
    });
    for (const name of [" padded ", ""]) {
      expect(PersonSchema.parse({ ...person, name }).name).toBe(name);
      expect(PersonRowSchema.parse({ ...person, name, mergedIntoId: null, erasedAt: null, deletedAt: null }).name).toBe(name);
      expect(PeopleOrganisationSchema.parse({ ...organisation, name }).name).toBe(name);
      expect(PersonProfileSchema.parse(live(name))).toMatchObject({ person: { name }, memberships: [{ organisation: { name } }] });
      expect(OrganisationProfileSchema.parse({
        organisation: { ...organisation, name },
        members: [{ personId: person.id, name, roleLabel: null, isPrimary: true }],
        owner: null,
      })).toMatchObject({ organisation: { name }, members: [{ name }] });
      expect(PeopleSearchResultsSchema.parse({
        people: [{ id: person.id, name, organisationName: null, email: null, phone: null, matched: "name" }],
        organisations: [{ id: ORG_A, name, kind: "household", memberCount: 1 }],
      })).toMatchObject({ people: [{ name }], organisations: [{ name }] });
    }
    // The column is varchar(200): longer is not a stored name.
    expect(PersonSchema.safeParse({ ...person, name: "x".repeat(201) }).success).toBe(false);

    expect(CreatePersonSchema.parse({ venueId: VENUE, name: " padded " }).name).toBe("padded");
    expect(UpdatePersonSchema.parse({ name: " padded " }).name).toBe("padded");
    expect(CreateOrganisationSchema.parse({ venueId: VENUE, name: " padded ", kind: "household" }).name).toBe("padded");
    expect(UpdateOrganisationSchema.parse({ name: " padded " }).name).toBe("padded");
    for (const blank of ["", "   "]) {
      expect(CreatePersonSchema.safeParse({ venueId: VENUE, name: blank }).success).toBe(false);
      expect(UpdatePersonSchema.safeParse({ name: blank }).success).toBe(false);
      expect(CreateOrganisationSchema.safeParse({ venueId: VENUE, name: blank, kind: "household" }).success).toBe(false);
      expect(UpdateOrganisationSchema.safeParse({ name: blank }).success).toBe(false);
    }
  });
  it("reads a merged person as where they went", () => {
    const merged = PersonProfileSchema.parse({ status: "merged", mergedInto: { id: ORG_A, name: "Aileen Murray" }, mergeId: ORG_B, mergedAt: "2026-10-18T09:00:00.000Z" });
    expect(merged.status).toBe("merged");
  });
});
