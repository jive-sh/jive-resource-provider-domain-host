import { v } from "convex/values";
import { defineResourceProvider, defineResourceType, segmentedId, type ComponentName, type ProviderComponentApi } from "jive-abstract-resource-provider";

const ZONE = /^(?=.{1,253}$)[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+$/;
const zoneId = segmentedId({ parts: [{ name: "zone", allowed: ZONE }], ignoresCase: true, reach: "zone" });
const recordId = segmentedId({
  parts: [
    { name: "zone", allowed: ZONE },
    { name: "record", allowed: /^[A-Za-z0-9_-]+$/ },
  ],
  ignoresCase: false,
  reach: "zone",
});

const recordFields = { name: v.string(), type: v.string(), value: v.string() };

/** A zone's name is its id; a record's is "<zone>/<record id on the host>". */

/** A domain host: the zones it holds and the records in each. */
export const domainHost = defineResourceProvider({
  kind: "domain-host",
  resourceTypes: {
    zone: defineResourceType({
      module: "zones",
      label: "DNS zones",
      description: "Domains whose DNS records the host serves",
      spec: v.object({ name: v.string() }),
      resource: v.object({ id: v.string(), name: v.string(), nameServers: v.array(v.string()) }),
      changes: v.object({}),
      parent: v.object({}),
      id: zoneId,
      createdIn: { id: zoneId, readId: ({ name }) => zoneId.fromParts({ zone: name }), write: (spec, { parts }) => ({ ...spec, name: parts.zone }) },
      listedIn: "everything",
      idAfterChanges: () => "unchanged",
      permissions: ["read", "write"],
      permissionCapabilities: {
        read: ["Read DNS zone details and name servers", "List DNS zones"],
        write: ["Create DNS zones", "Update DNS zones", "Delete DNS zones"],
      },
      requires: { create: "write", get: "read", list: "read", update: "write", remove: "write" },
      operations: {},
    }),
    record: defineResourceType({
      module: "records",
      label: "DNS records",
      description: "The DNS records in each zone",
      spec: v.object({ zone: v.string(), ...recordFields, ttlSeconds: v.optional(v.number()) }),
      resource: v.object({ id: v.string(), zone: v.string(), ...recordFields, ttlSeconds: v.union(v.number(), v.null()) }),
      changes: v.object({ value: v.optional(v.string()), ttlSeconds: v.optional(v.number()) }),
      parent: v.object({ zone: v.string() }),
      // A record has no id before it exists, so creating one is decided on its zone.
      id: recordId,
      createdIn: { id: zoneId, readId: ({ zone }) => zoneId.parseId(zone), write: (spec, { parts }) => ({ ...spec, zone: parts.zone }) },
      listedIn: { id: zoneId, readId: ({ zone }) => zoneId.parseId(zone), write: (parent, { parts }) => ({ ...parent, zone: parts.zone }) },
      idAfterChanges: () => "unchanged",
      permissions: ["read", "write"],
      permissionCapabilities: {
        read: ["Read DNS record details, values, and TTLs", "List DNS records in a zone"],
        write: ["Create DNS records in a zone", "Update DNS record values and TTLs", "Delete DNS records"],
      },
      requires: { create: "write", get: "read", list: "read", update: "write", remove: "write" },
      operations: {},
    }),
  },
});

/** The functions a domain host connector exposes, as the build checks them. */
export type DomainHostComponentApi<Name extends ComponentName = ComponentName> = ProviderComponentApi<typeof domainHost, Name>;
