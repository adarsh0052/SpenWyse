# SpendWise

SpendWise is an India-first personal cash-flow and financial decision app for students, early-career professionals, salaried people, and freelancers.

**Know what you can spend today. Understand what it means for tomorrow.**

The first release covers the ten connected product areas: transaction entry and import review; daily Safe-to-Spend and check-ins; budgets, goals, and salary-day plans; cash-flow forecasts; purchase and savings simulations; group expense splits and settlements; the financial copilot and recaps; net-worth tracking; Android UPI notification intake; and mobile/web clients. Friend-connected shared savings circles let a group set a target while each person reserves contributions in their own budget.

## Applications

- **Mobile:** React Native + Expo Router for Android and iOS.
- **Web:** Expo Web using the same responsive React Native screens and Supabase backend.
- **Android home-screen widget:** Native App Widget showing today's daily allowance, amount spent, and remaining amount. The app refreshes it from the same budget overview used by the dashboard. A rebuilt Android app is required; Expo Go cannot load the native widget module.

## Financial data and backend

Supabase Auth and PostgreSQL are the identity and financial data services. PostgreSQL remains the source of truth. User-owned rows use row-level security. Money is stored as `numeric`, and budget calculations use the existing server-side daily budget ledger.

Apply `supabase/migrations` in timestamp order in the Supabase SQL Editor. Existing profile, expense, allocation, and budget history is retained. The migrations add reviewed transaction imports, commitments and budget reservations, category budgets, scenarios, income, forecasts, insights, challenges, friend links, split groups and settlements, shared savings circles, net-worth records, and private document storage. Row-level security keeps user-owned records isolated. Shared goal contributions reserve each member's flexible budget independently; SpendWise does not transfer or custody group money. Never add a service-role key to a client app.

### Forecast and accounting boundaries

- Confirmed commitments are separate from recorded transactions.
- Money owed to the user is not counted as spendable bank balance.
- Forecast figures are estimates based on available profile, allocation, commitment, and expense data; the interface labels them as estimates.
- Purchase simulations never write to `expenses` or change budget balances.
- Statement imports and receipt recognition create review candidates; approval is required before a candidate enters the ledger. PDF extraction uses a Supabase Edge Function. Receipt OCR runs on-device with Android ML Kit or in the web browser with Tesseract.
- Android UPI notification capture is opt-in through Android's notification access settings. Matching notices remain on-device until imported; SpendWise does not request SMS access.
- Shared-expense receivables do not count as available money. A settlement creates an income record only when the payment is marked received.
- Forecast and insight results are estimates based on manually entered balances and transaction history. They include confidence and input counts.

## Local setup

Install dependencies with `npm install`, configure `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` in `.env`, apply database migrations, and run `npm start`. Use `npm run web` for the web client.

Deploy the Edge Functions with `supabase functions deploy parse-statement`. The Money Assistant and Purchase Simulator use the local Ollama model `qwen3:1.7b`; they do not call Groq or return scripted chatbot answers when Ollama is unavailable. Financial totals and budget checks are still calculated by SpendWise code before the model explains them.

Ollama and `qwen3:1.7b` are already installed on the development PC. Start Ollama from PowerShell with:

```powershell
$env:OLLAMA_HOST = "0.0.0.0:11434"
$env:OLLAMA_ORIGINS = "*"
ollama serve
```

Web development defaults to `http://localhost:11434`. The Expo Go app discovers the development PC address from Expo. The EAS preview profile currently points at this PC's Wi-Fi address (`172.18.2.187`); update `EXPO_PUBLIC_OLLAMA_URL` in `eas.json` if the PC's address changes. Keep the phone and PC on the same trusted Wi-Fi network. The phone preview needs to be rebuilt after changing the endpoint or Android network setting.
