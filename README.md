# jive-abstract-resource-provider-domain-host

The Jive resource provider for domain hosts. It defines what every DNS host looks like to Jive: its resource types
(zones and the records in each), the fields each one takes and returns, the permissions a grant can give on it, and the
functions a connector exposes for it. A connector for a real system, such as `jive-connector-cloudflare`, implements
it, so an organization's workflows manage DNS the same way on every host, and the Jive app shows the same names for
these resources on every domain host connector's page.

This package is a library with no sign-in and no CLI. Signing in, the gate that checks every call, and the
`jive-connector` CLI that builds a connector belong to
[jive-abstract-connector](https://github.com/jive-sh/jive-abstract-connector), which defines `defineProvider` and
`defineConnector`.

## Resource types

| Type | Label | Module | Is | Permissions |
| --- | --- | --- | --- | --- |
| `zone` | DNS zones | `zones` | A domain whose DNS records the host serves | `read` (get, list), `write` (create, update, remove) |
| `record` | DNS records | `records` | One DNS record in a zone | `read` (get, list), `write` (create, update, remove) |

A zone's id is its domain name (`example.org`, case ignored). A record's id is `<zone>/<the host's id for the record>`.
Creating a record requires `write` on the `record` type for that zone. Listing requires `read` on every `record`
and uses the zone to limit the results. To read or update one record, grant permission on that record's full ID.

To update one record, a workflow declares a named `record` with `write` permission. The workflow's organization
binds that name to the record's id on its own domain host connector.

The definition is in `src/internal/public/domain-host.ts`.

## Implementing it

A connector lists this provider with every other provider its account offers, under one sign-in:

```ts
import { defineConnector } from "jive-abstract-connector";
import { domainHost } from "jive-abstract-resource-provider-domain-host";

export const connector = defineConnector({ providers: [domainHost], system });
```

Its component then exposes `DomainHostComponentApi`, and the connector's build fails when the component's functions
differ from it.
