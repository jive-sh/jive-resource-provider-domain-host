# jive-resource-provider-domain-host

The Jive resource provider for domain hosts. It defines what every DNS host looks like to Jive: its resource types
(zones and the records in each), the fields each one takes and returns, the permissions a grant can give on it, and the
functions a connector exposes for it. A connector for a real system, such as `jive-connector-cloudflare`, implements
it, so an organization's workflows manage DNS the same way on every host, and the Jive app shows the same names for
these resources on every domain host connector's page.

This package extends [`jive-abstract-resource-provider`](https://www.npmjs.com/package/jive-abstract-resource-provider),
which provides `defineResourceProvider`, `defineResourceType`, `segmentedId`, and the `jive-resource-provider` CLI.
Signing in, the gate that checks every call, and `defineConnector` belong to
[`jive-abstract-connector`](https://github.com/jive-sh/jive-abstract-connector).

## Resource types

| Type | Label | Module | Is | Permissions |
| --- | --- | --- | --- | --- |
| `zone` | DNS zones | `zones` | A domain whose DNS records the host serves | `read` (get, list), `write` (create, update, remove) |
| `record` | DNS records | `records` | One DNS record in a zone | `read` (get, list), `write` (create, update, remove) |
| `recordSet` | DNS record sets | `recordSets` | A DNS RRset in a zone (`<zone>/<name>/<type>`) | `read` (get, list), `write` (create, update, remove) |

A zone's id is its domain name (`example.org`, case ignored). A record's id is `<zone>/<the host's id for the record>`.
Creating a record requires `write` on the `record` type for that zone. Listing requires `read` on every `record`
and uses the zone to limit the results. To read or update one record, grant permission on that record's full ID.

A record set's id is `<zone>/<relative owner name>/<record type>` (case ignored), using `@` for the zone apex and one of
`A`, `AAAA`, `CNAME`, `TXT`, `MX`, `SRV`, `CAA`, or `NS` for the type (for example, `example.org/docs/cname` or
`example.org/@/a`). Because a record set is created, read, updated, and removed under its own ID, an organization can
grant a deploy job or workflow least-privilege `read`/`write` access to a single hostname and record type without
granting wildcard or zone-wide access to other DNS records.

A `zone` resource may include an optional `immutableId` for the host-assigned immutable zone identifier (for example,
Cloudflare's 32-hex zone ID), letting callers pass explicit zone identifiers without requiring zone listing permissions.
Both `record` and `recordSet` accept and return an optional `proxied` boolean across `spec`, `resource`, and `changes`:
omitting `spec.proxied` defaults to DNS-only, omitting `changes.proxied` preserves the current setting, and non-proxying
DNS hosts omit `resource.proxied`.

To update one record, a workflow declares a named `record` with `write` permission. The workflow's organization
binds that name to the record's id on its own domain host connector.

The definition is in `src/internal/public/domain-host.ts`.

## Implementing it

A connector lists this provider with every other provider its account offers, under one sign-in:

```ts
import { defineConnector } from "jive-abstract-connector";
import { domainHost } from "jive-resource-provider-domain-host";

export const connector = defineConnector({ providers: [domainHost], system });
```

Its component then exposes `DomainHostComponentApi`, and the connector's build fails when the component's functions
differ from it.

## Developing

```sh
bun install
bun run jive:cicd:build:plan
bun run jive:cicd:build
bun run jive:cicd:audit
bun run validate
```
