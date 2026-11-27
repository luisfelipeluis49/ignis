# M9 formats (for approval, D-022)

## Region directory (a separate tiny service, no personal data)

```text
GET /v1/directory?domain=acme.com   → { region, api_url } | 404 domain_unknown | 429
```

- No sign-in. Only the domain is sent, never the email address. Rate-limited per address.
- Entries (domain, region, api_url) are written by the operator when a company or its domain is added; a domain can exist once. Public webmail domains are refused.
- Clients ask it before sign-in. Without a directory configured, or on 404, they use their built-in server address, as today.
- Guest and magic links already point at their own region's web app, so guests do not depend on it. Room devices keep the address they were set up with.
- Known limit: anyone can learn whether a domain belongs to a customer, and in which region.

## Retention settings

`CompanySettings` (`GET`/`PUT /v1/company/settings`) gains:

```text
report_retention_months   0-12    default 12   (0: no reports are written)
audit_retention_months    12-84   default 24
```

- Changing either from the default is Enterprise only; otherwise 403.
- A shorter period applies to existing rows at the next purge, except the audit log, where it takes effect 30 days after the change (D-102). The change is audited (`settings.updated`).

## Deployment region

A deployment serves only companies of its own region: creating, signing in to or streaming for another region's company is refused with 403 `wrong_region`.
