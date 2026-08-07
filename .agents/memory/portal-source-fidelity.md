---
name: Portal source fidelity
description: Durable decisions and environment constraints for the uploaded IL Digital Portal recreation.
---

The uploaded IL Digital Portal should be treated as the product specification: preserve its route structure, session behavior, role separation, forms, exports, and visual treatment rather than replacing it with a simplified dashboard.

**Why:** The user explicitly requested the same web app with the same logic and UI, and the archive contains a complete working reference implementation.

**How to apply:** When extending this portal, start from the existing reference-derived pages and API routes. Keep the user/admin password flow and the requirement that accounts are provisioned by an administrator unless the user explicitly requests a product change.

The workspace uses a fresh database and does not seed an administrator automatically.

**Why:** The reference implementation has no startup seed path and login is designed around administrator-provisioned accounts.

**How to apply:** Do not silently add a default account or credentials. If onboarding is needed later, add it as an explicit product decision with an appropriate provisioning flow.