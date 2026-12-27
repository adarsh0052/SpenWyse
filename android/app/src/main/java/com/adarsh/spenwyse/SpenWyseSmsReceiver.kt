package com.adarsh.spenwyse

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Telephony
import org.json.JSONArray
import org.json.JSONObject

class SpenWyseSmsReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
    val messages = Telephony.Sms.Intents.getMessagesFromIntent(intent)
    if (messages.isEmpty()) return

    val body = messages.joinToString(separator = "") { it.messageBody.orEmpty() }.trim()
    if (body.isEmpty()) return
    val sender = messages.firstOrNull()?.originatingAddress.orEmpty()
    val receivedAt = messages.maxOfOrNull { it.timestampMillis } ?: System.currentTimeMillis()
    val prefs = context.getSharedPreferences(SpenWyseNativeModule.PREFS, Context.MODE_PRIVATE)
    val parsed = SpenWyseTransactionParser.parse("$sender $body")
    val hasFinancialHint = Regex("(?i)(?:₹|\\b(?:rs\\.?|inr)\\b)").containsMatchIn(body) &&
      Regex("(?i)\\b(bank|upi|debited|debit|credited|credit|received|transaction|txn|transfer|spent|purchase|balance)\\b")
        .containsMatchIn("$sender $body")
    if (parsed == null && !hasFinancialHint) return

    prefs.edit()
      .putString(SpenWyseNativeModule.KEY_LAST_RECEIVED_PACKAGE, "android.sms")
      .putLong(SpenWyseNativeModule.KEY_LAST_RECEIVED_AT, receivedAt)
      .putBoolean(SpenWyseNativeModule.KEY_LAST_PACKAGE_ALLOWED, true)
      .putString(SpenWyseNativeModule.KEY_LAST_CAPTURED_TEXT, body.take(4000))
      .apply()
    if (parsed == null) {
      prefs.edit().putString(SpenWyseNativeModule.KEY_LAST_PARSE_RESULT, "No payment parsed from SMS").apply()
      return
    }

    val key = "sms-${receivedAt}-${sender.hashCode()}-${body.hashCode()}"
    val current = try {
      JSONArray(prefs.getString(SpenWyseNativeModule.KEY_PAYMENT_NOTIFICATIONS, "[]") ?: "[]")
    } catch (_: Exception) {
      JSONArray()
    }
    for (index in 0 until current.length()) {
      if (current.optJSONObject(index)?.optString("key") == key) return
    }

    current.put(
      JSONObject()
        .put("key", key)
        .put("packageName", "android.sms")
        .put("source", "sms")
        .put("amount", parsed.amount)
        .put("direction", parsed.direction)
        .put("merchant", parsed.merchant)
        .put("receivedAt", receivedAt)
    )
    while (current.length() > 50) current.remove(0)
    prefs.edit()
      .putString(SpenWyseNativeModule.KEY_PAYMENT_NOTIFICATIONS, current.toString())
      .putString(SpenWyseNativeModule.KEY_LAST_PARSE_RESULT, "Payment parsed from original SMS")
      .putString(SpenWyseNativeModule.KEY_LAST_NOTIFICATION_KEY, key)
      .apply()
  }
}
