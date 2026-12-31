import { describe, expect, expectTypeOf, test } from "bun:test";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import type { Infer } from "convex/values";
import { Option, Result, Schema } from "effect";
import { extractResourceProviderManifest, isSafeId, ResourceProviderManifestSchema, validateResourceProvider } from "jive-abstract-resource-provider";
import * as providerModule from "./index";
import { domainHost, type DomainHostComponentApi } from "./index";

/** What a listing under a parent is decided on. */
const placeListed = <Place extends object>(listed: Place | "everything"): Place =>
  listed === "everything" ? expect.unreachable("the type is listed under a parent") : listed;

const example = { id: "example.org", reach: "example.org", parts: { zone: "Example.ORG" } };
const www = { id: "Example.ORG/Rec_123", reach: "example.org", parts: { zone: "Example.ORG", record: "Rec_123" } };

describe("domain-host resource types and ids", () => {
  test("zone id parses domains case-insensitively and rejects invalid names", () => {
    const { zone } = domainHost.resourceTypes;
    expect(zone.id.parseId("Example.ORG")).toEqual(Option.some(example));
    expect(isSafeId(example)).toBe(true);

    for (const text of ["localhost", ".example.org", "example.org/sub", "*"]) expect(zone.id.parseId(text)).toEqual(Option.none());

    const spec = { name: "Example.ORG" };
    expect(zone.createdIn.readId(spec)).toEqual(Option.some(example));
    expect(zone.createdIn.write(spec, example)).toEqual(spec);
    expect(zone.listedIn).toBe("everything");
    expect(zone.idAfterChanges(example, {})).toBe("unchanged");
  });

  test("record id preserves case and scopes creation and listing to its zone", () => {
    const { record } = domainHost.resourceTypes;
    expect(record.id.parseId("Example.ORG/Rec_123")).toEqual(Option.some(www));
    expect(isSafeId(www)).toBe(true);

    for (const text of ["example.org", "example.org/a/b", "example.org/bad.id"]) expect(record.id.parseId(text)).toEqual(Option.none());

    const place = { id: "example.org", reach: "example.org", parts: { zone: "example.org" } };
    const spec = { zone: "example.org", name: "www", type: "A", value: "192.0.2.1", ttlSeconds: 300 };
    expect(record.createdIn.readId(spec)).toEqual(Option.some(place));
    expect(record.createdIn.write(spec, place)).toEqual(spec);

    const listedIn = placeListed(record.listedIn);
    expect(listedIn.readId({ zone: "example.org" })).toEqual(Option.some(place));
    expect(listedIn.write({ zone: "other.org" }, place)).toEqual({ zone: "example.org" });
    expect(record.idAfterChanges(www, { value: "192.0.2.2" })).toBe("unchanged");
  });
});

describe("jive-abstract-resource-provider contract validation", () => {
  const source = { packageName: "jive-resource-provider-domain-host", maybeConfiguredKind: Option.none() };

  test("extractResourceProviderManifest discovers domainHost as the single provider export", () => {
    const manifest = Result.getOrThrow(extractResourceProviderManifest({ ...source, entry: providerModule }));
    expect(manifest.kind).toBe("domain-host");
    expect(manifest.exportName).toBe("domainHost");
    expect(manifest.resourceTypes.map(({ name, module, idParts }) => ({ name, module, idParts }))).toEqual([
      { name: "zone", module: "zones", idParts: Option.some(["zone"]) },
      { name: "record", module: "records", idParts: Option.some(["zone", "record"]) },
    ]);

    const published = Schema.encodeSync(ResourceProviderManifestSchema)(manifest);
    expect(Schema.decodeUnknownSync(ResourceProviderManifestSchema, { onExcessProperty: "error" })(published)).toEqual(manifest);

    expect(manifest.resourceTypes.map(({ name, permissionCapabilities }) => ({ name, permissionCapabilities }))).toEqual([
      { name: "zone", permissionCapabilities: Option.some(domainHost.resourceTypes.zone.permissionCapabilities) },
      { name: "record", permissionCapabilities: Option.some(domainHost.resourceTypes.record.permissionCapabilities) },
    ]);
    expect(published.resourceTypes.map((type) => ({ name: type.name, permissionCapabilities: Option.fromUndefinedOr(type.permissionCapabilities) }))).toEqual([
      { name: "zone", permissionCapabilities: Option.some(domainHost.resourceTypes.zone.permissionCapabilities) },
      { name: "record", permissionCapabilities: Option.some(domainHost.resourceTypes.record.permissionCapabilities) },
    ]);
  });

  test("validateResourceProvider succeeds directly on domainHost", () => {
    const validated = validateResourceProvider({ ...source, provider: domainHost, exportName: "domainHost" });
    expect(Result.isSuccess(validated)).toBe(true);
  });
});

describe("DomainHostComponentApi", () => {
  test("type-checks component modules and resource shapes", () => {
    type Api = DomainHostComponentApi;
    type Found = Extract<FunctionReturnType<Api["records"]["get"]>, { status: "found" }>["resource"];
    const { ttlSeconds } = domainHost.resourceTypes.record.resource.fields;

    expectTypeOf<keyof Api>().toEqualTypeOf<"connection" | "zones" | "records">();
    expectTypeOf<FunctionArgs<Api["records"]["create"]>["spec"]["zone"]>().toEqualTypeOf<string>();
    expectTypeOf<Found["ttlSeconds"]>().toEqualTypeOf<Infer<typeof ttlSeconds>>();
    expect(ttlSeconds.members.map(({ kind }) => kind)).toEqual(["float64", "null"]);
  });
});

describe("what a grant on a zone or a record is checked against", () => {
  const { zone, record } = domainHost.resourceTypes;
  const recordListedIn = placeListed(record.listedIn);
  const fields = { name: "www", type: "A", value: "192.0.2.1" };

  test("the parts of an id give the same id back", () => {
    expect(zone.id.fromParts(example.parts)).toEqual(Option.some(example));
    expect(record.id.fromParts(www.parts)).toEqual(Option.some(www));
  });

  test("a name that is no domain is refused, wherever it says which zone is meant", () => {
    for (const name of [
      "",
      "*",
      "..",
      "localhost",
      ".example.org",
      "example.org.",
      "example..org",
      "example.org/www",
      "exa mple.org",
      `${"a".repeat(250)}.org`,
    ]) {
      expect(zone.id.parseId(name)).toEqual(Option.none());
      expect(zone.createdIn.readId({ name })).toEqual(Option.none());
      expect(record.createdIn.readId({ zone: name, ...fields })).toEqual(Option.none());
      expect(recordListedIn.readId({ zone: name })).toEqual(Option.none());
    }
  });

  test("an id no record can have is refused", () => {
    for (const text of ["", "*", "example.org", "example.org/", "example.org/*", "example.org/..", "localhost/Rec_123", "example.org/a/b"]) {
      expect(record.id.parseId(text)).toEqual(Option.none());
    }
  });

  test("a zone is created under the name that was checked", () => {
    expect(zone.createdIn.id).toBe(zone.id);
    expect(zone.createdIn.write({ name: "other.org" }, example)).toEqual({ name: "Example.ORG" });
  });

  test("a record is created in, and records are listed under, the zone that was checked", () => {
    expect(record.createdIn.id).toBe(zone.id);
    expect(recordListedIn.id).toBe(zone.id);
    expect(record.createdIn.readId({ zone: "Example.ORG", ...fields })).toEqual(Option.some(example));
    expect(record.createdIn.write({ zone: "other.org", ...fields, ttlSeconds: 300 }, example)).toEqual({ zone: "Example.ORG", ...fields, ttlSeconds: 300 });
    expect(recordListedIn.write({ zone: "other.org" }, example)).toEqual({ zone: "Example.ORG" });
  });

  test("reading needs read, and every change needs write", () => {
    const requires = { create: "write", get: "read", list: "read", update: "write", remove: "write" } as const;
    for (const { permissions, requires: needed, operations } of [zone, record]) {
      expect(permissions).toEqual(["read", "write"]);
      expect(needed).toEqual(requires);
      expect(operations).toEqual({});
    }
  });

  test("every resource type declares non-empty permissionCapabilities covering every declared permission", () => {
    for (const resourceType of Object.values(domainHost.resourceTypes)) {
      const capabilities: Readonly<Record<string, ReadonlyArray<string>>> = resourceType.permissionCapabilities;
      const entries = Object.entries(capabilities);
      expect(entries.map(([permission]) => permission)).toEqual([...resourceType.permissions]);
      for (const [, bullets] of entries) {
        expect(bullets.length).toBeGreaterThan(0);
        for (const bullet of bullets) expect(bullet.trim().length).toBeGreaterThan(0);
      }
    }

    expect(zone.permissionCapabilities).toEqual({
      read: ["Read DNS zone details and name servers", "List DNS zones"],
      write: ["Create DNS zones", "Update DNS zones", "Delete DNS zones"],
    });
    expect(record.permissionCapabilities).toEqual({
      read: ["Read DNS record details, values, and TTLs", "List DNS records in a zone"],
      write: ["Create DNS records in a zone", "Update DNS record values and TTLs", "Delete DNS records"],
    });
  });
});
