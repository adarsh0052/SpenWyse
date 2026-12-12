# SpenWyse

SpenWyse is a personal finance application for recording income and expenses, planning a monthly budget, tracking savings goals and commitments, and reviewing cash flow. It provides an Expo mobile app and a separate desktop-oriented web interface backed by the same Supabase project.

## Applications

- **Mobile app:** React Native and Expo Router for Android and iOS.
- **Web app:** Expo Web with a desktop navigation layout and dedicated web pages under `app/web`.
- **Android integrations:** A home-screen widget displays the daily allocation, spending, and remaining amount. An optional notification listener can collect supported payment notifications for review. These native features require an Android build and are not available in Expo Go.

## Features

- Record income, expenses, categories, recurring items, and upcoming commitments.
- Calculate a flexible monthly pool and daily spending plan from income, allocations, recorded spending, and check-ins.
- Review imported statement transactions and recognized receipts before adding them to the expense ledger.
- Set personal savings goals, category budgets, and salary allocation plans.
- View cash-flow forecasts and test hypothetical purchases without changing the real budget.
- Find friends by email, create shared expense splits, and participate in collaborative challenges.
- Create shared savings circles where each member tracks their own confirmed contribution. The app records progress; it does not transfer or hold money.
- Ask budget questions using a local Ollama model. Financial totals and budget rules are calculated by the application and database; the model explains verified results.

## Technical overview

The mobile and web clients use Expo, React Native, and TypeScript. Supabase Auth manages user sessions, and Supabase PostgreSQL stores profiles, transactions, budgets, goals, and group activity. PostgreSQL functions perform operations that need coordinated updates. Row-level security restricts access to user-owned data and to records shared through accepted invitations or group membership.

Budget and forecast values are estimates based on the information entered or reviewed in the app. The application does not connect to bank accounts. Android notification capture is opt-in and does not read the device SMS inbox. Imported transactions require user review before they enter the ledger. Purchase simulations do not create real expenses. Shared savings contributions are tracked as reservations in each member's own budget; payments take place outside the app.

