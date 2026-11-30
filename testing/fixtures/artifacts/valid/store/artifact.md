---
format: 1
pr: 4797
commit: a08fba8e2a6dd7a5b35a34d1c1efd71a59252e87
---

## tl;dr

Requests over a quota now wait in a [bucket](term:bucket) for a [credit](term:credit) instead of
failing, and each of the [tenants](term:tenants) gets one bucket, for a [lease](term:lease).

## Glossary

- **bucket**: the [credits](term:credit) a tenant has to spend.
- **credit** (changed): what a request spends to go through, one each.
- **lease** (new): how long a bucket is held.
- **tenants**: the accounts the quota is
  counted for.
