# Roles, permissions and screens

| Permission | Super admin | Admin (operator) | Fleet admin | Customer |
|---|:-:|:-:|:-:|:-:|
| Own profile, vehicles, bookings, charging, wallet, invoices | – | – | ✓ | ✓ |
| `station.manage` stations, chargers, prices | all | own | | |
| `session.view`, `session.control` | all | own | | |
| `user.view` | all | charged at own stations | | |
| `revenue.view`, `refund.decide`, `ticket.manage` | all | own | | |
| `charger.control` restart, unlock, emergency stop | all | own | | |
| `wallet.adjust`, `promo.manage`, `platform.control` | ✓ | | | |
| `fleet.manage` | ✓ | | own company | |
| `user.manage`, `admin.manage`, `operator.manage` | ✓ | | | |
| `provider.manage`, `settings.manage`, `vehicle_catalogue.manage`, `audit.view` | ✓ | | | |

"Own" means stations of operators assigned to that admin. The super admin can take single permissions away from an admin.

## Mobile app

```mermaid
flowchart LR
  splash[Splash] --> login[Login + OTP] --> onboard[Add vehicle] --> home[Home / map]
  home --> station[Station] --> charger[Charger]
  charger --> book[Booking]
  charger --> live
  home --> qr[QR scanner] --> live[Live charging] --> done[Summary + invoice]
  home --> wallet[Wallet] --> pay[Payment]
  home --> history[Activity: bookings and history] --> done
  done --> review[Rating] & refund[Refund] & support
  home --> profile[Profile] --> vehicles[Vehicles] & notifications[Notifications] & support[Support]
```

## Admin portal

One portal; the menu follows the permissions.

```mermaid
flowchart LR
  login[Login] --> dash[Dashboard]
  dash --> ops["Operations<br/>stations, chargers,<br/>live sessions, bookings"]
  dash --> money["Money<br/>payments, wallets, invoices,<br/>refunds, reports"]
  dash --> people["People<br/>customers, support"]
  dash --> platform["Super admin only<br/>admins, providers, vehicles,<br/>settings, audit logs"]
```
