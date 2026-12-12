import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const allowedActions = new Set(["spend", "avoid", "save", "none"]);
const allowedBalances = new Set([
  "pool",
  "today_limit",
  "savings",
  "income",
  "monthly_spent",
  "category_spent",
  "category_highest",
  "average_daily_spent",
  "locker_total",
  "locker_named",
  "affordability",
  "future_limit",
  "weekend_budget",
  "none",
]);
const allowedCategories = new Set([
  "Food",
  "Shopping",
  "Transport",
  "Bills",
  "Health",
  "Others",
  "none",
]);

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const authorization = request.headers.get("Authorization");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const groqApiKey = Deno.env.get("GROQ_API_KEY");
  if (!authorization || !supabaseUrl || !supabaseAnonKey) {
    return jsonResponse({ error: "Authentication is required." }, 401);
  }
  if (!groqApiKey) {
    return jsonResponse({
      error: "Groq is not configured yet. Add the GROQ_API_KEY secret.",
    }, 503);
  }

  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    return jsonResponse({
      error: "Your session is no longer valid. Sign in and try again.",
    }, 401);
  }

  let body: { question?: unknown; recentQuestions?: unknown };
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Send a valid question." }, 400);
  }

  const question = typeof body.question === "string"
    ? body.question.trim().slice(0, 500)
    : "";
  if (!question) return jsonResponse({ error: "Type a question first." }, 400);
  const recentQuestions = Array.isArray(body.recentQuestions)
    ? body.recentQuestions.filter((value): value is string =>
      typeof value === "string"
    ).slice(-5).map((value) => value.slice(0, 250))
    : [];

  const system =
    `You are the intent and detail extractor for SpenWyse, a personal budgeting app. Return one JSON object matching the supplied schema. Understand natural, informal and misspelled questions; classify by meaning, not exact keywords.
Supported budget questions include current/future daily limits, available pool, monthly income and spending, average daily spending, category totals and comparisons, savings, named or total locker amounts, purchase affordability, hypothetical spending/saving/avoiding expenses, time to reach a savings target, and how the app's budget/check-in features work. Do not label a genuine budget or SpenWyse help question unsupported.
intent: scenario for a hypothetical purchase/spend/one-time saving change; saving_timeline when asking how long/how many days it would take to build a savings target using daily limits or remaining allowance; projection for a future daily limit/window that depends on not spending for some time; balance for a current amount or past total; help for questions about how SpenWyse features work; clarify only when essential details are missing or materially ambiguous; unsupported only for clearly unrelated topics like general trivia, weather, or coding. If unsure whether a question is budget-related, clarify or treat it as supported rather than refusing.
action: spend for a planned purchase, avoid for an expense skipped or deferred, save for money moved out of the flexible pool, otherwise none. For saving_timeline, amount is the savings goal (not a purchase); never classify a 'how many days to save/reach/accumulate [amount]' question as planned spend. A direct request to set aside/save an amount now is a scenario with action=save. amount is only a positive amount explicitly present in the current question, else null. count is an explicitly requested count from 1 to 31, else 1. Never infer an amount or count and never calculate balances.
balanceType: pool, today_limit, savings, income, monthly_spent, category_spent, category_highest, average_daily_spent, locker_total, locker_named, affordability, future_limit, weekend_budget, or none. For a weekend budget/limit request, use intent=projection, balanceType=weekend_budget, targetPeriod=weekend, action=avoid when the user plans no spending before then. For 'tomorrow' use future_limit with targetPeriod=after_days and waitDays=1. For 'after N days' use future_limit, targetPeriod=after_days and waitDays=N. For 'after a week' or 'after not spending for a week' use future_limit and targetPeriod=after_week. 'Next week' means the next Monday, so use targetPeriod=next_week. For locker questions use locker_total or locker_named and extract the locker name into allocationTitle. For affordability set compareScope=today only if the user asks whether they can spend it today; otherwise use pool. For category ranking use category_highest. For average daily spending use average_daily_spent. For other future-limit questions with no clear date, ask one short clarifying question.
category is Food, Shopping, Transport, Bills, Health, Others, or none. allocationTitle is the locker name mentioned, otherwise empty. compareScope is today when the question asks about today's available limit, pool for the whole flexible balance, otherwise none. helpText is a concise practical answer only for genuine SpenWyse feature/how-to questions; describe only these facts: the monthly pool is split across remaining days, expenses reduce the pool, locker money is set aside from the flexible pool, check-in lets the user roll over or save unused daily allowance, and each month starts independently with no cross-month carryover. Never invent controls or account data. Keep helpText free of made-up balances or financial calculations. clarification is a single clear question only when needed. For unsupported questions leave helpText empty; the app will show a polite scope response.
replyLead is a friendly opening of at most 8 words, with no digits, currency symbols, or numeric claims. Avoid repeating the same opening as recent questions. Use recent questions only to resolve a clear follow-up such as 'what about tomorrow?'; never answer an older question instead of the current one.`;
  const userPrompt = recentQuestions.length
    ? `Current question to classify:\n${question}\n\nRecent questions are context only (do not answer them):\n${
      JSON.stringify(recentQuestions)
    }`
    : question;
  const messages = [
    { role: "system", content: system },
    { role: "user", content: userPrompt },
  ];

  let response: Response;
  try {
    response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${groqApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: Deno.env.get("GROQ_MODEL") || "openai/gpt-oss-20b",
        messages,
        reasoning_effort: "low",
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "budget_question_classification",
            strict: true,
            schema: {
              type: "object",
              properties: {
                intent: {
                  type: "string",
                  enum: [
                    "scenario",
                    "balance",
                    "projection",
                    "saving_timeline",
                    "help",
                    "clarify",
                    "unsupported",
                  ],
                },
                action: {
                  type: "string",
                  enum: ["spend", "avoid", "save", "none"],
                },
                amount: { type: ["number", "null"] },
                count: { type: "integer", minimum: 1, maximum: 31 },
                balanceType: {
                  type: "string",
                  enum: [
                    "pool",
                    "today_limit",
                    "savings",
                    "income",
                    "monthly_spent",
                    "category_spent",
                    "category_highest",
                    "average_daily_spent",
                    "locker_total",
                    "locker_named",
                    "affordability",
                    "future_limit",
                    "weekend_budget",
                    "none",
                  ],
                },
                category: {
                  type: "string",
                  enum: [
                    "Food",
                    "Shopping",
                    "Transport",
                    "Bills",
                    "Health",
                    "Others",
                    "none",
                  ],
                },
                targetPeriod: {
                  type: "string",
                  enum: [
                    "weekend",
                    "after_days",
                    "after_week",
                    "next_week",
                    "none",
                  ],
                },
                waitDays: { type: ["integer", "null"], minimum: 0 },
                allocationTitle: { type: "string" },
                compareScope: {
                  type: "string",
                  enum: ["today", "pool", "none"],
                },
                replyLead: { type: "string" },
                clarification: { type: "string" },
                helpText: { type: "string" },
              },
              required: [
                "intent",
                "action",
                "amount",
                "count",
                "balanceType",
                "category",
                "targetPeriod",
                "waitDays",
                "allocationTitle",
                "compareScope",
                "replyLead",
                "clarification",
                "helpText",
              ],
              additionalProperties: false,
            },
          },
        },
        max_completion_tokens: 600,
      }),
    });
  } catch {
    return jsonResponse({
      error: "Could not reach Groq. Check your connection and try again.",
    }, 502);
  }

  if (!response.ok) {
    console.error("Groq request failed with status", response.status);
    return jsonResponse({
      error: "The assistant is temporarily unavailable. Please try again.",
    }, 502);
  }

  let result: any;
  try {
    const completion = await response.json();
    const content = completion?.choices?.[0]?.message?.content;
    result = JSON.parse(typeof content === "string" ? content : "");
  } catch {
    return jsonResponse({
      error:
        "I could not interpret that clearly. Try rephrasing your question.",
    }, 502);
  }

  const intent = [
      "scenario",
      "balance",
      "projection",
      "saving_timeline",
      "help",
      "clarify",
      "unsupported",
    ]
      .includes(result?.intent)
    ? result.intent
    : "clarify";
  const amount =
    typeof result?.amount === "number" && Number.isFinite(result.amount) &&
      result.amount > 0
      ? result.amount
      : null;
  const count = Number.isInteger(result?.count)
    ? Math.max(1, Math.min(31, result.count))
    : 1;
  const replyLead = typeof result?.replyLead === "string"
    ? result.replyLead.replace(/[₹$€£\d]/g, "").trim().split(/\s+/).slice(0, 10)
      .join(" ").slice(0, 70)
    : "";
  const clarification = typeof result?.clarification === "string"
    ? result.clarification.replace(/[₹$€£\d]/g, "").trim().slice(0, 180)
    : "";

  return jsonResponse({
    intent,
    action: allowedActions.has(result?.action) ? result.action : "none",
    amount,
    count,
    balanceType: allowedBalances.has(result?.balanceType)
      ? result.balanceType
      : "none",
    category: allowedCategories.has(result?.category)
      ? result.category
      : "none",
    targetPeriod:
      ["weekend", "after_days", "after_week", "next_week", "none"].includes(
          result?.targetPeriod,
        )
        ? result.targetPeriod
        : "none",
    waitDays: Number.isInteger(result?.waitDays) && result.waitDays >= 0
      ? Math.min(result.waitDays, 31)
      : null,
    allocationTitle: typeof result?.allocationTitle === "string"
      ? result.allocationTitle.trim().slice(0, 80)
      : "",
    compareScope: ["today", "pool", "none"].includes(result?.compareScope)
      ? result.compareScope
      : "none",
    replyLead,
    clarification,
    helpText: typeof result?.helpText === "string"
      ? result.helpText.slice(0, 500)
      : "",
  });
});
