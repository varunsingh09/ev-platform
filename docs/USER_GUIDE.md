# User guide

Two programs, three kinds of users:

| You are | You use | Go to |
|---|---|---|
| A driver | Customer app | [Part 1](#part-1-customer-app) |
| A station operator | Portal | [Part 2](#part-2-portal-for-operators) |
| The platform owner | Portal, with more menu entries | [Part 3](#part-3-portal-for-the-super-admin) |

Test logins are in the [installation guide](INSTALL.md). All names, numbers and amounts in the pictures are examples.

# Part 1: Customer app

Four tabs at the bottom lead everywhere:

| Tab | What is there |
|---|---|
| **Find** | Search, filters, QR scan, stations near you |
| **Activity** | Bookings, running and past charging |
| **Wallet** | Balance, add money, statement |
| **Account** | Profile, vehicles, invoices, notifications, support, saved stations, log out |

## Log in and add your vehicle

1. Enter your mobile number and tap **Send code**.
2. Enter the 6-digit code and tap **Log in**. On a test installation the code is `123456`.
3. The first time, choose your brand and model, enter the registration number and tap **Save vehicle**. The app then shows only plugs that fit.

<table><tr><td align="center" valign="top"><img src="images/app-01-login.png" width="250" alt="Mobile number"><br>Mobile number</td><td align="center" valign="top"><img src="images/app-02-code.png" width="250" alt="Code"><br>Code</td><td align="center" valign="top"><img src="images/app-03-vehicle.png" width="250" alt="Vehicle"><br>Vehicle</td></tr></table>

More vehicles: **Account**, **Vehicles**. "Use this vehicle" decides which car the search is for.

## Find a charger

- **Find** lists the nearest stations first. Allow location to see distances. On a phone there is also a map; each pin shows how many connectors are free.
- Search by city, area, station name or PIN code.
- **Free now** and **50 kW and faster** shorten the list.
- **Sort and more filters**: nearest, cheapest or fastest first; only stations with a cafe, washroom and so on.
- Tap a station for its connectors, prices with GST, opening hours, amenities and reviews. **Directions** opens your maps app, **Save** keeps the station under **Account**.
- Standing at the charger? **Scan QR code on a charger** opens the right connector at once.

<table><tr><td align="center" valign="top"><img src="images/app-04-find.png" width="250" alt="Find"><br>Find</td><td align="center" valign="top"><img src="images/app-05-station.png" width="250" alt="Station"><br>Station</td><td align="center" valign="top"><img src="images/app-06-connector.png" width="250" alt="Connector"><br>Connector</td></tr></table>

### More on the station page

- **Tell me when free** appears when nothing is free for your car. The app shows a yellow message when a charger is free. It is not reserved for you, and the app must be open.
- **Prices by time of day**: when charging is cheaper. The price at the start holds for the whole session.
- **Busy hours**: how full the station usually is, once there is enough history.
- **Report a problem here**: broken charger, blocked bay, wrong place on the map. The station's operator receives it.

<table><tr><td align="center" valign="top"><img src="images/app-15-filters.png" width="250" alt="Sort and filter"><br>Sort and filter</td><td align="center" valign="top"><img src="images/app-16-busy.png" width="250" alt="Prices and busy hours"><br>Prices and busy hours</td><td align="center" valign="top"><img src="images/app-20-waiting.png" width="250" alt="Waiting for a charger"><br>Waiting for a charger</td></tr></table>

## Charge

1. Plug the cable into your car.
2. Open the connector: from the station page or with the QR code.
3. **How long and how much?** shows about how long your car needs, the cost and the distance gained. It is not shown for cars whose battery size is unknown.
4. Under **Stop at**, choose an amount, an amount of energy, or "Until I stop".
5. Tap **Start charging**. If the wallet balance is too low, the app takes you to **Add money**.
6. Watch energy, cost and battery live. You may close the app; the running session is at the top of **Find**.
7. Tap **Stop charging**. You pay only for the energy used; the rest of the reserved money is free again.
8. Open the GST invoice, rate the station, report a problem or ask for a refund on the last page.

<table><tr><td align="center" valign="top"><img src="images/app-09-charging.png" width="250" alt="Charging"><br>Charging</td><td align="center" valign="top"><img src="images/app-10-summary.png" width="250" alt="Finished"><br>Finished</td></tr></table>

If the phone loses its connection, charging continues at the station. If a charger does not start in time, nothing is charged. "Being checked" means the charger sent an unlikely reading; support settles it before you pay.

## Book a time

On the connector page tap **Book for later**, choose day, length and start, then **Book**. Times already taken are not shown. Booking is free, but arrive within the time shown (normally 15 minutes), or the slot is released. The booking is under **Activity**, where you can also cancel it.

<table><tr><td align="center" valign="top"><img src="images/app-07-book.png" width="250" alt="Choose a time"><br>Choose a time</td><td align="center" valign="top"><img src="images/app-08-activity.png" width="250" alt="Activity"><br>Activity</td></tr></table>

## Wallet and invoices

- **Wallet**, **Add money**: choose an amount and a way to pay. "Test payment (development)" exists only on a test installation and moves no money.
- Money reserved for a running session is shown separately.
- **Use a promo code** adds its credit to the wallet. Each code works once per customer.
- **Account**, **Energy and costs**: cost per month, and energy, distance and cost per km for each car. Distance is an estimate.
- All invoices are under **Account**, **Invoices**. For business invoices, enter your GSTIN under **Profile and GSTIN** before charging.

<table><tr><td align="center" valign="top"><img src="images/app-11-wallet.png" width="250" alt="Wallet"><br>Wallet</td><td align="center" valign="top"><img src="images/app-18-estimate.png" width="250" alt="Estimate"><br>Estimate</td><td align="center" valign="top"><img src="images/app-19-insights.png" width="250" alt="Energy and costs"><br>Energy and costs</td></tr></table>

## Help and refunds

- A problem with one session: **Activity**, open the session, **Report a problem** or **Ask for a refund**. The station decides; an approved refund goes to your wallet.
- Anything else: **Account**, **Help and support**, **Contact support**. Answers appear in the same place.

<table><tr><td align="center" valign="top"><img src="images/app-13-account.png" width="250" alt="Account"><br>Account</td><td align="center" valign="top"><img src="images/app-14-support.png" width="250" alt="Contact support"><br>Contact support</td></tr></table>

# Part 2: Portal for operators

Open the portal, enter email and password. Operators see only their own stations, and the customers, sessions, invoices and refunds that belong to them. On a phone, the menu opens with the button at the left edge.

![Portal login](images/portal-01-login.png)

| Menu | What you do there |
|---|---|
| **Dashboard** | What is happening now, and what needs attention |
| **Reports** | Sessions, energy, revenue and commission; download as CSV |
| **Live sessions** | Watch, stop and settle charging sessions |
| **Stations** | Stations, chargers, connectors, prices, QR codes |
| **Chargers** | All chargers, those needing attention first |
| **Bookings** | Reservations at your stations |
| **Invoices** | Invoices and credit notes as PDF |
| **Refunds** | Approve or reject requests |
| **Customers** | People who charged at your stations |
| **Support** | Answer customers |

## Start of the day: Dashboard

The yellow bar lists what waits for you: offline chargers, sessions to settle, refund requests. Click an entry to go there. The date range at the top right changes the figures and the chart.

![Dashboard](images/portal-02-dashboard.png)

## Add a station

1. **Stations**, **Add station**. Enter name, address and coordinates.
2. On the station page, **Set price**: rate per kWh before GST, a fee per session if you want one, and GST. With **Only from** and **until** it is a price for certain hours, such as cheaper charging at night; **End price** removes it. A new price applies to new sessions; running ones keep theirs.
3. **Add charger**. The portal shows the charger's address and key **once**. Enter both in the charger's own settings before closing the window. Lost it? **New key** makes another.
4. **Add connector** for each plug: number, type and power.
5. **Show QR code**, print it and fix it to the charger.

The charger shows "Online" as soon as it connects. **Start maintenance** takes a charger out of use for a while; **Hide station** removes the station from the app.

![Stations](images/portal-06-stations.png)

![Station page](images/portal-07-station.png)

![QR code of a connector](images/portal-08-qr.png)

## Control chargers and stations

| Button | What it does |
|---|---|
| **Restart** | Restarts the charger. Not possible while somebody is charging |
| **Unlock cable** | Releases a stuck cable, if the charger can do that remotely |
| **Take out of service** | Closes one connector; the others keep working |
| **Start maintenance** | Closes the whole charger |
| **Emergency stop** | Stops every session at the station and closes all its chargers. Put each one back in service when it is safe |
| **Edit station** | Name, opening hours, amenities |

**In danger, use the switch on site first.** If a charger does not answer, the portal says how many sessions could not be stopped.

To cancel a customer's booking, open **Bookings**, **Cancel booking**. The customer sees your reason.

![Emergency stop](images/portal-17-emergency.png)

## Watch and settle sessions

**Live sessions** updates by itself. Click a row to see everything that happened in a session. **Stop charging** stops it remotely.

![Live sessions](images/portal-04-sessions.png)

"Needs review" means the reading was not plausible, or the charger was silent for too long. Nothing has been billed yet. Click **Settle**, enter the energy to bill and your reason. With 0 kWh the session is closed without a charge.

![Settle a session](images/portal-05-settle.png)

## Refunds, invoices and support

- **Refunds**: **Approve** pays the amount into the customer's wallet and issues a credit note. **Reject** changes nothing. A decision is final.
- **Invoices**: **Download PDF**. An invoice is never changed; corrections are credit notes.
- **Support**: open a ticket, set status and priority, and reply. Tick "Internal note" for text the customer must not see.

![Refunds](images/portal-09-refunds.png)

![Invoices](images/portal-10-invoices.png)

![Support ticket](images/portal-12-support.png)

## Reports

Choose by station, city or operator and the dates. "In use" is the share of time the connectors were charging. Click a column title to sort. **Download CSV** opens in Excel.

![Reports](images/portal-03-reports.png)

# Part 3: Portal for the super admin

The super admin sees everything operators see, for all stations, and also:

| Menu | What you do there |
|---|---|
| **Payments**, **Wallets** | Money coming in, and every customer's balance and statement |
| **Promo codes** | Credit for customers, with an end date and a limit |
| **Control** | Pause charging or payments, notice in the app, message to all customers |
| **Admins** | Logins for operators, which operator each may manage, and what each may do |
| **Operators** | Companies that run stations, with GSTIN and commission |
| **Networks** | Charging networks and whether they are connected |
| **Vehicles** | Brands and models offered in the app |
| **Settings** | Starting balance, platform fee, booking grace time |
| **Audit log** | Who changed what, and when |

## Bring a new operator on board

1. **Operators**, **Add operator**: legal name, address, three-letter invoice prefix, state code, GSTIN, commission. The prefix cannot be changed later. Without a GSTIN no GST is charged.
2. **Admins**, **Add admin**: name, email and a first password of at least 12 characters. Pass the password on by a safe route.
3. In the row of the new admin, **Assign operator**. Until then the admin sees nothing.
4. The operator logs in and adds stations as in Part 2.

![Operators](images/portal-14-operators.png)

![Add admin](images/portal-13-add-admin.png)

## Control the platform

- **Control**, **Change switches**: pause new charging or adding money everywhere. Running sessions finish. A notice appears at the top of the app at once, also in apps that are already open.
- **Control**, **Write message**: a message to all customers under Notifications. It cannot be taken back.
- **Operators**, **Suspend**: all its stations leave the app; running sessions finish. **Edit** changes the commission for new sessions.
- **Wallets**, open one, **Correct balance**: add or take money, with a reason the customer sees. Money reserved for a running session cannot be taken.

![Control](images/portal-18-control.png)
![Correct a wallet](images/portal-21-correct.png)

## Decide what an admin may do

**Admins**, **Permissions**: untick what this admin should not do, such as refunds or emergency stop. It works at once. An admin can never get super admin rights this way. **New password** also ends all logins of that admin.

![Permissions of one admin](images/portal-20-permissions.png)

## Promo codes

**Promo codes**, **Add promo code**: code, credit, number of customers and last day. **Stop** ends it early; credit already given stays.

![Promo codes](images/portal-19-promo.png)

## Block a login

**Customers** or **Admins**, **Suspend**. The person is logged out everywhere at once. **Restore** undoes it. For a lost phone, **Log out everywhere** is enough: the person can log in again with a new code.

![Customers](images/portal-11-customers.png)

## Settings and audit log

Changes under **Settings** apply at once. The **Audit log** cannot be edited.

![Settings](images/portal-15-settings.png)

![Audit log](images/portal-16-audit.png)
