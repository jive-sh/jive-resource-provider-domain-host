import { describe, expect, test } from "bun:test";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { Result, Schema } from "effect";
import {
  extractResourceProviderManifest,
  isSafeId,
  ResourceProviderManifestSchema,
  validateResourceProvider,
} from "jive-abstract-resource-provider";
import * as providerModule from "./index";
import { domainHost, type DomainHostComponentApi } from "./index";

type AssertEqual<Actual, Expected> =
  (<T>() => T extends Actual ? 1 : 2) extends (<T>() => T extends Expected ? 1 : 2) ? true : false;

const assertType = <Check extends true>(_proof?: Check): void => {};

describe("domain-host resource types and ids", () => {
  test("zone id parses domains case-insensitively and rejects invalid names", () => {
    const { zone } = domainHost.resourceTypes;
    const parsed = zone.id.parse("Example.ORG");
    expect(parsed).not.toBeNull();
    expect(parsed!.id).toBe("example.org");
    expect(parsed!.reach).toBe("example.org");
    expect(parsed!.parts).toEqual({ zone: "Example.ORG" });
    expect(isSafeId(parsed!)).toBe(true);

    expect(zone.id.parse("localhost")).toBeNull();
    expect(zone.id.parse(".example.org")).toBeNull();
    expect(zone.id.parse("example.org/sub")).toBeNull();
    expect(zone.id.parse("*")).toBeNull();

    const spec = { name: "Example.ORG" };
    const createdIn = zone.createdIn.read(spec);
    expect(createdIn).toEqual(parsed);
    expect(zone.createdIn.write(spec, createdIn!)).toEqual(spec);
    expect(zone.listedIn.read({})).toBe("everything");
    expect(zone.idAfter(parsed!, {})).toBe("unchanged");
  });

  test("record id preserves case and scopes creation and listing to its zone", () => {
    const { record } = domainHost.resourceTypes;
    const parsed = record.id.parse("Example.ORG/Rec_123");
    expect(parsed).not.toBeNull();
    expect(parsed!.id).toBe("Example.ORG/Rec_123");
    expect(parsed!.reach).toBe("example.org");
    expect(parsed!.parts).toEqual({ zone: "Example.ORG", record: "Rec_123" });
    expect(isSafeId(parsed!)).toBe(true);

    expect(record.id.parse("example.org")).toBeNull();
    expect(record.id.parse("example.org/a/b")).toBeNull();
    expect(record.id.parse("example.org/bad.id")).toBeNull();

    const spec = { zone: "example.org", name: "www", type: "A", value: "192.0.2.1", ttlSeconds: 300 };
    const createdIn = record.createdIn.read(spec);
    expect(createdIn).not.toBeNull();
    expect(createdIn!.id).toBe("example.org");
    expect(record.createdIn.write(spec, createdIn!)).toEqual(spec);

    const listedIn = record.listedIn.read({ zone: "example.org" });
    expect(listedIn).toEqual(createdIn);
    expect(record.listedIn.write({ zone: "other.org" }, createdIn!)).toEqual({ zone: "example.org" });
    expect(record.idAfter(parsed!, { value: "192.0.2.2" })).toBe("unchanged");
  });
});

describe("jive-abstract-resource-provider contract validation", () => {
  test("extractResourceProviderManifest discovers domainHost as the single provider export", () => {
    const extracted = extractResourceProviderManifest({
      packageName: "jive-resource-provider-domain-host",
      entry: providerModule,
    });
    expect(Result.isSuccess(extracted)).toBe(true);
    if (Result.isFailure(extracted)) return;

    const manifest = extracted.success;
    expect(manifest.kind).toBe("domain-host");
    expect(manifest.exportName).toBe("domainHost");
    expect(manifest.resourceTypes.map((rt) => rt.name)).toEqual(["zone", "record"]);
    expect(manifest.resourceTypes.map((rt) => rt.module)).toEqual(["zones", "records"]);
    expect(manifest.resourceTypes[0]!.idParts).toEqual(["zone"]);
    expect(manifest.resourceTypes[1]!.idParts).toEqual(["zone", "record"]);

    expect(() =>
      Schema.decodeUnknownSync(ResourceProviderManifestSchema, { onExcessProperty: "error" })(manifest),
    ).not.toThrow();
  });

  test("validateResourceProvider succeeds directly on domainHost", () => {
    const validated = validateResourceProvider({
      provider: domainHost,
      exportName: "domainHost",
      packageName: "jive-resource-provider-domain-host",
    });
    expect(Result.isSuccess(validated)).toBe(true);
  });
});

describe("DomainHostComponentApi", () => {
  test("type-checks component modules and resource shapes", () => {
    type Api = DomainHostComponentApi;
    assertType<AssertEqual<keyof Api, "connection" | "zones" | "records">>();
    assertType<AssertEqual<FunctionArgs<Api["records"]["create"]>["spec"]["zone"], string>>();
    assertType<
      AssertEqual<
        Extract<FunctionReturnType<Api["records"]["get"]>, { status: "found" }>["resource"]["ttlSeconds"],
        number | null
      >
    >();
  });
});
