import { describe, expect, expectTypeOf, test } from "bun:test";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import type { Infer } from "convex/values";
import { Option, Result, Schema } from "effect";
import { extractResourceProviderManifest, isSafeId, ResourceProviderManifestSchema, validateResourceProvider } from "jive-abstract-resource-provider";
import * as providerModule from "./index";
import { domainHost, RECORD_SET_TYPES, recordId, recordSetId, zoneId, type DomainHostComponentApi, type RecordSetType } from "./index";

/** What a listing under a parent is decided on. */
const placeListed = <Place extends object>(listed: Place | "everything"): Place =>
  listed === "everything" ? expect.unreachable("the type is listed under a parent") : listed;

const example = { id: "example.org", reach: "example.org", parts: { zone: "Example.ORG" } };
const www = { id: "Example.ORG/Rec_123", reach: "example.org", parts: { zone: "Example.ORG", record: "Rec_123" } };
const docsCname = { id: "example.org/docs/cname", reach: "example.org", parts: { zone: "Example.ORG", name: "Docs", type: "CNAME" } };
const apexA = { id: "example.org/@/a", reach: "example.org", parts: { zone: "example.org", name: "@", type: "A" } };
const acmeParts = { zone: "Example.ORG", name: "_acme-challenge.Docs", type: "TXT" };
const acmeTxt = { id: "example.org/_acme-challenge.docs/txt", reach: "example.org", parts: acmeParts };

describe("domain-host resource types and ids", () => {
  test("exported id formats match the resource types", () => {
    expect(zoneId).toBe(domainHost.resourceTypes.zone.id);
    expect(recordId).toBe(domainHost.resourceTypes.record.id);
    expect(recordSetId).toBe(domainHost.resourceTypes.recordSet.id);
  });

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

  test("recordSet id parses <zone>/<name>/<type> case-insensitively and scopes creation to itself", () => {
    const { recordSet } = domainHost.resourceTypes;
    expect(recordSet.id.parseId("Example.ORG/Docs/CNAME")).toEqual(Option.some(docsCname));
    expect(isSafeId(docsCname)).toBe(true);

    expect(recordSet.id.parseId("example.org/@/A")).toEqual(Option.some(apexA));
    expect(isSafeId(apexA)).toBe(true);

    expect(recordSet.id.parseId("Example.ORG/_acme-challenge.Docs/TXT")).toEqual(Option.some(acmeTxt));
    expect(isSafeId(acmeTxt)).toBe(true);

    for (const recordType of RECORD_SET_TYPES) {
      const lower = recordType.toLowerCase();
      expect(recordSet.id.parseId(`example.org/docs/${recordType}`)).toEqual(
        Option.some({ id: `example.org/docs/${lower}`, reach: "example.org", parts: { zone: "example.org", name: "docs", type: recordType } }),
      );
      expect(recordSet.id.parseId(`example.org/docs/${lower}`)).toEqual(
        Option.some({ id: `example.org/docs/${lower}`, reach: "example.org", parts: { zone: "example.org", name: "docs", type: lower } }),
      );
    }

    const spec = { zone: "Example.ORG", name: "Docs", type: "CNAME", values: ["jive-sh-docs.pages.dev"], ttlSeconds: 300 };
    expect(recordSet.createdIn.readId(spec)).toEqual(Option.some(docsCname));
    expect(recordSet.createdIn.write({ zone: "other.org", name: "other", type: "TXT", values: spec.values, ttlSeconds: 300 }, docsCname)).toEqual(spec);

    const place = { id: "example.org", reach: "example.org", parts: { zone: "example.org" } };
    const listedIn = placeListed(recordSet.listedIn);
    expect(listedIn.readId({ zone: "example.org" })).toEqual(Option.some(place));
    expect(listedIn.write({ zone: "other.org" }, place)).toEqual({ zone: "example.org" });
    expect(recordSet.idAfterChanges(docsCname, { values: ["other.pages.dev"] })).toBe("unchanged");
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
      { name: "recordSet", module: "recordSets", idParts: Option.some(["zone", "name", "type"]) },
    ]);

    const published = Schema.encodeSync(ResourceProviderManifestSchema)(manifest);
    expect(Schema.decodeUnknownSync(ResourceProviderManifestSchema, { onExcessProperty: "error" })(published)).toEqual(manifest);

    expect(manifest.resourceTypes.map(({ name, permissionCapabilities }) => ({ name, permissionCapabilities }))).toEqual([
      { name: "zone", permissionCapabilities: Option.some(domainHost.resourceTypes.zone.permissionCapabilities) },
      { name: "record", permissionCapabilities: Option.some(domainHost.resourceTypes.record.permissionCapabilities) },
      { name: "recordSet", permissionCapabilities: Option.some(domainHost.resourceTypes.recordSet.permissionCapabilities) },
    ]);
    expect(published.resourceTypes.map((type) => ({ name: type.name, permissionCapabilities: Option.fromUndefinedOr(type.permissionCapabilities) }))).toEqual([
      { name: "zone", permissionCapabilities: Option.some(domainHost.resourceTypes.zone.permissionCapabilities) },
      { name: "record", permissionCapabilities: Option.some(domainHost.resourceTypes.record.permissionCapabilities) },
      { name: "recordSet", permissionCapabilities: Option.some(domainHost.resourceTypes.recordSet.permissionCapabilities) },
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
    type FoundRecord = Extract<FunctionReturnType<Api["records"]["get"]>, { status: "found" }>["resource"];
    type FoundRecordSet = Extract<FunctionReturnType<Api["recordSets"]["get"]>, { status: "found" }>["resource"];
    const { ttlSeconds } = domainHost.resourceTypes.record.resource.fields;
    const { ttlSeconds: recordSetTtlSeconds } = domainHost.resourceTypes.recordSet.resource.fields;

    expectTypeOf<keyof Api>().toEqualTypeOf<"connection" | "zones" | "records" | "recordSets">();
    expectTypeOf<RecordSetType>().toEqualTypeOf<"A" | "AAAA" | "CNAME" | "TXT" | "MX" | "SRV" | "CAA" | "NS">();
    expectTypeOf<FunctionArgs<Api["records"]["create"]>["spec"]["zone"]>().toEqualTypeOf<string>();
    expectTypeOf<FunctionArgs<Api["recordSets"]["create"]>["spec"]["values"]>().toEqualTypeOf<Array<string>>();
    expectTypeOf<FoundRecord["ttlSeconds"]>().toEqualTypeOf<Infer<typeof ttlSeconds>>();
    expectTypeOf<FoundRecordSet["values"]>().toEqualTypeOf<Array<string>>();
    expectTypeOf<FoundRecordSet["ttlSeconds"]>().toEqualTypeOf<Infer<typeof recordSetTtlSeconds>>();
    expect(ttlSeconds.members.map(({ kind }) => kind)).toEqual(["float64", "null"]);
    expect(recordSetTtlSeconds.members.map(({ kind }) => kind)).toEqual(["float64", "null"]);
  });

  test("validates optional zone immutableId and record/recordSet proxied fields", () => {
    type Api = DomainHostComponentApi;
    type FoundZone = Extract<FunctionReturnType<Api["zones"]["get"]>, { status: "found" }>["resource"];
    type RecordSpec = FunctionArgs<Api["records"]["create"]>["spec"];
    type FoundRecord = Extract<FunctionReturnType<Api["records"]["get"]>, { status: "found" }>["resource"];
    type RecordChanges = FunctionArgs<Api["records"]["update"]>["changes"];
    type RecordSetSpec = FunctionArgs<Api["recordSets"]["create"]>["spec"];
    type FoundRecordSet = Extract<FunctionReturnType<Api["recordSets"]["get"]>, { status: "found" }>["resource"];
    type RecordSetChanges = FunctionArgs<Api["recordSets"]["update"]>["changes"];

    const { zone, record, recordSet } = domainHost.resourceTypes;
    const { immutableId } = zone.resource.fields;
    const proxiedValidators = [
      record.spec.fields.proxied,
      record.resource.fields.proxied,
      record.changes.fields.proxied,
      recordSet.spec.fields.proxied,
      recordSet.resource.fields.proxied,
      recordSet.changes.fields.proxied,
    ];

    expect(immutableId.kind).toBe("string");
    expect(immutableId.isOptional).toBe("optional");
    for (const proxied of proxiedValidators) {
      expect(proxied.kind).toBe("boolean");
      expect(proxied.isOptional).toBe("optional");
    }

    expectTypeOf<FoundZone>().toEqualTypeOf<Infer<typeof zone.resource>>();
    expectTypeOf<FoundZone["immutableId"]>().toEqualTypeOf<Infer<typeof zone.resource>["immutableId"]>();
    expectTypeOf<RecordSpec>().toEqualTypeOf<Infer<typeof record.spec>>();
    expectTypeOf<RecordSpec["proxied"]>().toEqualTypeOf<Infer<typeof record.spec>["proxied"]>();
    expectTypeOf<FoundRecord>().toEqualTypeOf<Infer<typeof record.resource>>();
    expectTypeOf<FoundRecord["proxied"]>().toEqualTypeOf<Infer<typeof record.resource>["proxied"]>();
    expectTypeOf<RecordChanges>().toEqualTypeOf<Infer<typeof record.changes>>();
    expectTypeOf<RecordChanges["proxied"]>().toEqualTypeOf<Infer<typeof record.changes>["proxied"]>();
    expectTypeOf<RecordSetSpec>().toEqualTypeOf<Infer<typeof recordSet.spec>>();
    expectTypeOf<RecordSetSpec["proxied"]>().toEqualTypeOf<Infer<typeof recordSet.spec>["proxied"]>();
    expectTypeOf<FoundRecordSet>().toEqualTypeOf<Infer<typeof recordSet.resource>>();
    expectTypeOf<FoundRecordSet["proxied"]>().toEqualTypeOf<Infer<typeof recordSet.resource>["proxied"]>();
    expectTypeOf<RecordSetChanges>().toEqualTypeOf<Infer<typeof recordSet.changes>>();
    expectTypeOf<RecordSetChanges["proxied"]>().toEqualTypeOf<Infer<typeof recordSet.changes>["proxied"]>();

    const cfZoneId = "023e105f4ecef8ad9ca31a8372d0c353";
    const zoneWithoutId: FoundZone = { id: "example.org", name: "example.org", nameServers: ["ns1.example.net"] };
    const zoneWithId: FoundZone = { id: "example.org", name: "example.org", nameServers: ["ns1.example.net"], immutableId: cfZoneId };
    expect(Option.fromUndefinedOr(zoneWithoutId.immutableId)).toEqual(Option.none());
    expect(Option.fromUndefinedOr(zoneWithId.immutableId)).toEqual(Option.some(cfZoneId));

    const recordBase = { zone: "example.org", name: "www", type: "A", value: "192.0.2.1" };
    const recordSpecPlain: RecordSpec = { ...recordBase };
    const recordSpecProxied: RecordSpec = { ...recordBase, ttlSeconds: 300, proxied: true };
    const recordPlain: FoundRecord = { id: "example.org/rec_1", ...recordBase, ttlSeconds: 300 };
    const recordProxied: FoundRecord = { id: "example.org/rec_1", ...recordBase, ttlSeconds: 300, proxied: false };
    const recordChangesPlain: RecordChanges = { value: "192.0.2.2" };
    const recordChangesProxied: RecordChanges = { proxied: true };
    expect(Option.fromUndefinedOr(recordSpecPlain.proxied)).toEqual(Option.none());
    expect(Option.fromUndefinedOr(recordSpecProxied.proxied)).toEqual(Option.some(true));
    expect(Option.fromUndefinedOr(recordPlain.proxied)).toEqual(Option.none());
    expect(Option.fromUndefinedOr(recordProxied.proxied)).toEqual(Option.some(false));
    expect(Option.fromUndefinedOr(recordChangesPlain.proxied)).toEqual(Option.none());
    expect(Option.fromUndefinedOr(recordChangesProxied.proxied)).toEqual(Option.some(true));
    expect(record.createdIn.write(recordSpecPlain, example)).toEqual({ ...recordBase, zone: "Example.ORG" });
    expect(record.createdIn.write(recordSpecProxied, example)).toEqual({ ...recordBase, zone: "Example.ORG", ttlSeconds: 300, proxied: true });
    expect(record.idAfterChanges(www, recordChangesPlain)).toBe("unchanged");
    expect(record.idAfterChanges(www, recordChangesProxied)).toBe("unchanged");

    const setBase = { zone: "Example.ORG", name: "Docs", type: "CNAME", values: ["jive-sh-docs.pages.dev"] };
    const setSpecPlain: RecordSetSpec = { ...setBase };
    const setSpecProxied: RecordSetSpec = { ...setBase, ttlSeconds: 300, proxied: true };
    const setPlain: FoundRecordSet = { id: "example.org/docs/cname", ...setBase, ttlSeconds: 300 };
    const setProxied: FoundRecordSet = { id: "example.org/docs/cname", ...setBase, ttlSeconds: 300, proxied: false };
    const setChangesPlain: RecordSetChanges = { values: ["other.pages.dev"] };
    const setChangesProxied: RecordSetChanges = { proxied: true };
    expect(Option.fromUndefinedOr(setSpecPlain.proxied)).toEqual(Option.none());
    expect(Option.fromUndefinedOr(setSpecProxied.proxied)).toEqual(Option.some(true));
    expect(Option.fromUndefinedOr(setPlain.proxied)).toEqual(Option.none());
    expect(Option.fromUndefinedOr(setProxied.proxied)).toEqual(Option.some(false));
    expect(Option.fromUndefinedOr(setChangesPlain.proxied)).toEqual(Option.none());
    expect(Option.fromUndefinedOr(setChangesProxied.proxied)).toEqual(Option.some(true));
    expect(recordSet.createdIn.readId(setSpecProxied)).toEqual(Option.some(docsCname));
    const unrewrittenSetSpec = { ...setBase, zone: "other.org", name: "other", type: "TXT", ttlSeconds: 300, proxied: true };
    expect(recordSet.createdIn.write(unrewrittenSetSpec, docsCname)).toEqual(setSpecProxied);
    expect(recordSet.idAfterChanges(docsCname, setChangesPlain)).toBe("unchanged");
    expect(recordSet.idAfterChanges(docsCname, setChangesProxied)).toBe("unchanged");
  });
});

describe("what a grant on a zone, record, or recordSet is checked against", () => {
  const { zone, record, recordSet } = domainHost.resourceTypes;
  const recordListedIn = placeListed(record.listedIn);
  const recordSetListedIn = placeListed(recordSet.listedIn);
  const fields = { name: "www", type: "A", value: "192.0.2.1" };
  const recordSetSpecFields = { name: "docs", type: "CNAME", values: ["jive-sh-docs.pages.dev"] };

  test("the parts of an id give the same id back", () => {
    expect(zone.id.fromParts(example.parts)).toEqual(Option.some(example));
    expect(record.id.fromParts(www.parts)).toEqual(Option.some(www));
    expect(recordSet.id.fromParts(docsCname.parts)).toEqual(Option.some(docsCname));
    expect(recordSet.id.fromParts(apexA.parts)).toEqual(Option.some(apexA));
    expect(recordSet.id.fromParts(acmeTxt.parts)).toEqual(Option.some(acmeTxt));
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
      expect(recordSet.createdIn.readId({ zone: name, ...recordSetSpecFields })).toEqual(Option.none());
      expect(recordSetListedIn.readId({ zone: name })).toEqual(Option.none());
    }
  });

  test("an id no record can have is refused", () => {
    for (const text of ["", "*", "example.org", "example.org/", "example.org/*", "example.org/..", "localhost/Rec_123", "example.org/a/b"]) {
      expect(record.id.parseId(text)).toEqual(Option.none());
    }
  });

  test("an id no recordSet can have is refused", () => {
    for (const text of [
      "",
      "*",
      "example.org",
      "example.org/docs",
      "example.org/docs/",
      "example.org//cname",
      "/docs/cname",
      "example.org/docs/cname/extra",
      "localhost/docs/cname",
      ".example.org/docs/cname",
      "example.org./docs/cname",
      "example.org/*/cname",
      "example.org/*.docs/cname",
      "example.org/a*b/cname",
      "example.org/./cname",
      "example.org/../cname",
      "example.org/.docs/cname",
      "example.org/docs./cname",
      "example.org/a..b/cname",
      "example.org/@docs/cname",
      "example.org/docs@/cname",
      "example.org/bad name/cname",
      `example.org/${"a".repeat(254)}/cname`,
      "example.org/docs/PTR",
      "example.org/docs/SOA",
      "example.org/docs/ANY",
      "example.org/docs/CNAME.foo",
      "example.org/docs/*",
      "example.org/docs/123",
    ]) {
      expect(recordSet.id.parseId(text)).toEqual(Option.none());
    }

    for (const badName of ["", "*", "*.docs", ".", "..", ".docs", "docs.", "a..b", "@docs", "docs@", "a/b", "a".repeat(254)]) {
      expect(recordSet.createdIn.readId({ zone: "example.org", name: badName, type: "CNAME", values: ["target.example.net"] })).toEqual(Option.none());
    }
    for (const badType of ["", "*", "PTR", "SOA", "ANY", "CNAME.extra", "A/B"]) {
      expect(recordSet.createdIn.readId({ zone: "example.org", name: "docs", type: badType, values: ["target.example.net"] })).toEqual(Option.none());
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

  test("a recordSet is created under its own id, and record sets are listed under their zone", () => {
    expect(recordSet.createdIn.id).toBe(recordSet.id);
    expect(recordSetListedIn.id).toBe(zone.id);
    const createdSpec = { zone: "Example.ORG", name: "Docs", type: "CNAME", values: ["jive-sh-docs.pages.dev"] };
    const withTtl = { ...createdSpec, ttlSeconds: 300 };
    expect(recordSet.createdIn.readId(createdSpec)).toEqual(Option.some(docsCname));
    expect(recordSet.createdIn.write({ ...withTtl, zone: "other.org", name: "other", type: "TXT" }, docsCname)).toEqual(withTtl);
    expect(recordSetListedIn.write({ zone: "other.org" }, example)).toEqual({ zone: "Example.ORG" });
  });

  test("reading needs read, and every change needs write", () => {
    const requires = { create: "write", get: "read", list: "read", update: "write", remove: "write" } as const;
    for (const { permissions, requires: needed, operations } of [zone, record, recordSet]) {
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
    expect(recordSet.permissionCapabilities).toEqual({
      read: ["Read DNS record set values and TTLs for a hostname and record type", "List DNS record sets in a zone"],
      write: ["Create DNS record sets for a hostname and record type", "Update DNS record set values and TTLs", "Delete DNS record sets"],
    });
  });
});
