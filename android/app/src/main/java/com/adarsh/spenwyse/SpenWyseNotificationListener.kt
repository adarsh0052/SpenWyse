package com.adarsh.spenwyse

import android.app.Notification
import android.os.Bundle
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONArray
import org.json.JSONObject

class SpenWyseNotificationListener : NotificationListenerService() {
  override fun onListenerConnected() {
    super.onListenerConnected()
    getSharedPreferences(SpenWyseNativeModule.PREFS, MODE_PRIVATE).edit()
      .putBoolean(SpenWyseNativeModule.KEY_LISTENER_CONNECTED, true)
      .apply()
  }

  override fun onListenerDisconnected() {
    getSharedPreferences(SpenWyseNativeModule.PREFS, MODE_PRIVATE).edit()
      .putBoolean(SpenWyseNativeModule.KEY_LISTENER_CONNECTED, false)
      .apply()
    super.onListenerDisconnected()
  }

  override fun onDestroy() {
    getSharedPreferences(SpenWyseNativeModule.PREFS, MODE_PRIVATE).edit()
      .putBoolean(SpenWyseNativeModule.KEY_LISTENER_CONNECTED, false)
      .apply()
    super.onDestroy()
  }

  override fun onNotificationPosted(sbn: StatusBarNotification) {
    val packageName = sbn.packageName ?: return
    val receivedAt = sbn.postTime
    val prefs = getSharedPreferences(SpenWyseNativeModule.PREFS, MODE_PRIVATE)
    val source = when {
      supportedPaymentApps.contains(packageName) -> "notification"
      supportedSmsApps.contains(packageName) -> "sms"
      else -> null
    }
    val packageAllowed = source != null
    prefs.edit()
      .putString(SpenWyseNativeModule.KEY_LAST_RECEIVED_PACKAGE, packageName)
      .putLong(SpenWyseNativeModule.KEY_LAST_RECEIVED_AT, receivedAt)
      .putBoolean(SpenWyseNativeModule.KEY_LAST_PACKAGE_ALLOWED, packageAllowed)
      .putString(
        SpenWyseNativeModule.KEY_LAST_PARSE_RESULT,
        if (packageAllowed) "Checking supported notification" else "Not checked: package not allowlisted"
      )
      .apply()
    if (source == null) return

    val extras = sbn.notification.extras
    if (extras == null) {
      prefs.edit()
        .putString(SpenWyseNativeModule.KEY_LAST_PARSE_RESULT, "Notification had no readable details")
        .apply()
      return
    }
    val notificationParts = mutableListOf<String>()
    listOf(
      Notification.EXTRA_TITLE,
      Notification.EXTRA_TEXT,
      Notification.EXTRA_BIG_TEXT,
      Notification.EXTRA_SUB_TEXT,
      Notification.EXTRA_SUMMARY_TEXT
    ).forEach { key ->
      extras.getCharSequence(key)?.toString()?.trim()?.takeIf { it.isNotEmpty() }?.let(notificationParts::add)
    }
    extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)?.forEach { line ->
      line?.toString()?.trim()?.takeIf { it.isNotEmpty() }?.let(notificationParts::add)
    }
    extras.getParcelableArray(Notification.EXTRA_MESSAGES)?.forEach { message ->
      val messageBundle = message as? Bundle ?: return@forEach
      messageBundle.getCharSequence("text")?.toString()?.trim()
        ?.takeIf { it.isNotEmpty() }?.let(notificationParts::add)
    }
    val content = notificationParts.distinct().joinToString(" ")
    prefs.edit()
      .putString(SpenWyseNativeModule.KEY_LAST_CAPTURED_TEXT, content.take(4000))
      .apply()
    if (content.isBlank()) {
      prefs.edit()
        .putString(SpenWyseNativeModule.KEY_LAST_PARSE_RESULT, "Notification text unavailable to listener")
        .apply()
      return
    }
    val parsed = SpenWyseTransactionParser.parse(content)
    if (parsed == null) {
      prefs.edit()
        .putString(SpenWyseNativeModule.KEY_LAST_PARSE_RESULT, "No payment parsed")
        .apply()
      return
    }
    val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
    val text = content
    val key = "${sbn.postTime}-${packageName.hashCode()}-${(title + text).hashCode()}"
    prefs.edit()
      .putString(SpenWyseNativeModule.KEY_LAST_NOTIFICATION_KEY, key)
      .putString(SpenWyseNativeModule.KEY_LAST_PARSE_RESULT, "Payment parsed and saved locally")
      .apply()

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

data class ParsedPayment(val amount: Double, val direction: String, val merchant: String)

object SpenWyseTransactionParser {
  fun parse(content: String): ParsedPayment? {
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

    return ParsedPayment(amount, direction, merchant)
  }
}
