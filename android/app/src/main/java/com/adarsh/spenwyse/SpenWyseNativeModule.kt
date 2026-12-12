package com.adarsh.spenwyse

import android.content.Context
import android.content.ComponentName
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions

class SpenWyseNativeModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "SpenWyseNative"

  init {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
      .remove("sms_capture_enabled")
      .remove("sms_allowed_senders")
      .apply()
  }

  @ReactMethod
  fun updateWidget(todayLimit: Double, todaySpent: Double) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
      .putFloat(KEY_LIMIT, todayLimit.toFloat())
      .putFloat(KEY_SPENT, todaySpent.toFloat())
      .apply()
    SpenWyseWidgetProvider.updateAll(context)
  }

  @ReactMethod
  fun extractReceiptText(uri: String, promise: Promise) {
    try {
      val image = InputImage.fromFilePath(context, Uri.parse(uri))
      TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS).process(image)
        .addOnSuccessListener { result -> promise.resolve(result.text) }
        .addOnFailureListener { error -> promise.reject("RECEIPT_OCR_FAILED", error.message, error) }
    } catch (error: Exception) {
      promise.reject("RECEIPT_OCR_FAILED", error.message, error)
    }
  }

  @ReactMethod
  fun openNotificationAccessSettings() {
    context.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
  }

  @ReactMethod
  fun hasNotificationAccess(promise: Promise) {
    try {
      val enabled = Settings.Secure.getString(context.contentResolver, "enabled_notification_listeners").orEmpty()
      val listener = ComponentName(context, SpenWyseNotificationListener::class.java).flattenToString()
      promise.resolve(enabled.split(':').any { it.equals(listener, ignoreCase = true) })
    } catch (error: Exception) {
      promise.reject("NOTIFICATION_ACCESS_CHECK_FAILED", error.message, error)
    }
  }

  @ReactMethod
  fun getPaymentNotifications(promise: Promise) {
    try {
      val raw=context.getSharedPreferences(PREFS,Context.MODE_PRIVATE).getString(KEY_PAYMENT_NOTIFICATIONS,"[]")?:"[]"
      val json=org.json.JSONArray(raw);val result=Arguments.createArray()
      for(i in 0 until json.length()) {
        val item=json.getJSONObject(i);val map=Arguments.createMap()
        map.putString("key",item.optString("key"));map.putString("packageName",item.optString("packageName"))
        map.putString("title",item.optString("title"));map.putString("text",item.optString("text"))
        map.putString("source",item.optString("source","notification"))
        map.putDouble("amount",item.optDouble("amount"))
        map.putString("direction",item.optString("direction","expense"))
        map.putString("merchant",item.optString("merchant"))
        map.putDouble("receivedAt",item.optDouble("receivedAt"));result.pushMap(map)
      }
      promise.resolve(result)
    } catch(error:Exception) { promise.reject("PAYMENT_NOTIFICATIONS_FAILED",error.message,error) }
  }

  @ReactMethod
  fun clearPaymentNotification(key:String) {
    try {
      val prefs=context.getSharedPreferences(PREFS,Context.MODE_PRIVATE)
      val current=org.json.JSONArray(prefs.getString(KEY_PAYMENT_NOTIFICATIONS,"[]")?:"[]");val kept=org.json.JSONArray()
      for(i in 0 until current.length()) { val item=current.getJSONObject(i);if(item.optString("key")!=key)kept.put(item) }
      prefs.edit().putString(KEY_PAYMENT_NOTIFICATIONS,kept.toString()).apply()
    } catch(_:Exception) { }
  }

  companion object {
    const val PREFS = "spenwyse_native"
    const val KEY_LIMIT = "widget_today_limit"
    const val KEY_SPENT = "widget_today_spent"
    const val KEY_PAYMENT_NOTIFICATIONS = "upi_payment_notifications"
  }
}

class SpenWyseNativePackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(SpenWyseNativeModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}
