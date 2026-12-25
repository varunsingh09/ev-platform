# Plan and status

"Done" means it works and has tests. Everything else is listed as open.

| Phase | Status | Open |
|---|---|---|
| 1 Architecture, screen flows | Done | Brand: the name "EV Platform", the icon and the app identifiers (`com.example.evplatform`) are placeholders |
| 2 Database, login, permissions | Done | Real SMS provider |
| 3 Backend and REST API | Core done | Photo and document uploads, emailed invoices, saved payment methods |
| 4 Mobile app (iOS, Android) | All screens done, tested in a browser; both native bundles compile | Test on real phones: map, camera, Razorpay, keyboard; store builds |
| 5 Admin and super admin portal | Done | Second login factor; screens for fleet and settlements come with phase 8 |
| 6 Payments and invoices | Razorpay, wallet, invoices, credit notes done | Test with real Razorpay sandbox keys, Cashfree, PayU, refund to the original payment method |
| 7 Charging networks | OCPP 1.6J done with a simulator | Test with real chargers, OCPP 2.0.1, OCPI 2.2.1, several server instances |
| 8 Notifications, fleet, reports | Reports, promo codes, in-app messages done; the rest has only tables | Push, SMS, email; fleet; settlements; subscription plans |
| 9 Tests and security | 42 backend tests, 6 end-to-end journeys | Load test, external security test |
| 10 Deployment | Dockerfile and test pipeline written, not yet run | Terraform for AWS, deployment, backups, monitoring |

## Needed from the business

1. Razorpay test keys, then a live account.
2. An SMS provider with DLT-registered templates (required in India).
3. A real OCPP 1.6J charger, or access to one, for testing.
4. A Google Maps key, Firebase project, Apple and Google developer accounts.
5. Partner agreements for any other network, including Statiq.
6. Tax and legal answers listed in ARCHITECTURE.md.
