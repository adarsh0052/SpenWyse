package com.adarsh.spenwyse

import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONArray
import org.json.JSONObject

class SpenWyseNotificationListener : NotificationListenerService() {
  override fun onNotificationPosted(sbn: StatusBarNotification) {
    val packageName = sbn.packageName ?: return
    val source = when {
      supportedPaymentApps.contains(packageName) -> "notification"
      supportedSmsApps.contains(packageName) -> "sms"
      else -> return
    }
    val extras = sbn.notification.extras ?: return
    val title = extras.getCharSequence("android.title")?.toString()?.trim().orEmpty()
    val text = (extras.getCharSequence("android.bigText") ?: extras.getCharSequence("android.text"))
      ?.toString()?.trim().orEmpty()
    val parsed = parseTransaction("$title $text") ?: return
    val key = "${sbn.postTime}-${packageName.hashCode()}-${(title + text).hashCode()}"
    val prefs = getSharedPreferences(SpenWyseNativeModule.PREFS, MODE_PRIVATE)

    synchronized(this) {
      val current = try {
        JSONArray(prefs.getString(SpenWyseNativeModule.KEY_PAYMENT_NOTIFICATIONS, "[]") ?: "[]")
      } catch (_: Exception) {
        JSONArray()
      }
      for (index in 0 until current.length()) {
        if (current.optJSONObject(index)?.optString("key") == key) return
      }

      // Parse on-device and persist only the transaction fields. Never retain the notification text.
      current.put(
        JSONObject()
          .put("key", key)
          .put("packageName", packageName)
          .put("source", source)
          .put("amount", parsed.amount)
          .put("direction", parsed.direction)
          .put("merchant", parsed.merchant)
          .put("receivedAt", sbn.postTime)
      )
      while (current.length() > 50) current.remove(0)
      prefs.edit().putString(SpenWyseNativeModule.KEY_PAYMENT_NOTIFICATIONS, current.toString()).apply()
    }
  }

  private data class ParsedTransaction(val amount: Double, val direction: String, val merchant: String)

  private fun parseTransaction(content: String): ParsedTransaction? {
    if (content.length < 8) return null
    if (Regex("(?i)\\b(failed|declined|unsuccessful|cancelled|canceled|reversed|pending|processing|otp|verification code)\\b")
        .containsMatchIn(content)) return null

    val hasOutcome = Regex("(?i)\\b(paid|sent|debited|debit|credited|credit|received|withdrawn|deposited|transferred|transfer|spent|purchase|txn|transaction|successful|success|refund)\\b")
      .containsMatchIn(content)
    if (!hasOutcome) return null

    val transactionText = Regex("(?i)\\b(?:available|avl\\.?|current)\\s+bal(?:ance)?\\b.*$")
      .replace(content, "")
    val amountMatch = Regex("(?i)(?:₹\\s*|rs\\.?\\s*|inr\\s*)([\\d,]+(?:\\.\\d{1,2})?)")
      .find(transactionText) ?: return null
    val amount = amountMatch.groupValues[1].replace(",", "").toDoubleOrNull() ?: return null
    if (amount <= 0) return null

    val direction = if (Regex("(?i)\\b(credited|credit|received|deposited|refund)\\b").containsMatchIn(content)) "income" else "expense"
    val relation = if (direction == "income") "(?:from|by)" else "(?:to|at)"
    val rawMerchant = Regex("(?i)\\b$relation\\s+([^₹,\\n.;]{2,48})")
      .find(transactionText)?.groupValues?.getOrNull(1).orEmpty()
    val merchant = rawMerchant
      .split(Regex("(?i)\\b(?:via|using|on|ref|utr|txn|transaction|upi|a/c|account|card|avl|available)\\b|[,;@]"))
      .firstOrNull()
      ?.trim()
      ?.take(40)
      ?.takeIf { it.length >= 2 }
      ?: "Bank transaction"

    return ParsedTransaction(amount, direction, merchant)
  }

  companion object {
    private val supportedPaymentApps = setOf(
      "com.google.android.apps.nbu.paisa.user",
      "com.phonepe.app",
      "net.one97.paytm",
      "in.org.npci.upiapp",
      "com.amazon.mShop.android.shopping"
    )
    private val supportedSmsApps = setOf(
      "com.google.android.apps.messaging",
      "com.samsung.android.messaging",
      "com.android.messaging",
      "com.android.mms",
      "com.miui.sms",
      "com.oneplus.mms",
      "com.truecaller"
    )
  }
}
