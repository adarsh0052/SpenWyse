package com.adarsh.spenwyse

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.RemoteViews
import java.text.NumberFormat
import java.util.Locale

class SpenWyseWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
    ids.forEach { updateOne(context, manager, it) }
  }

  companion object {
    fun updateAll(context: Context) {
      val manager = AppWidgetManager.getInstance(context)
      val ids = manager.getAppWidgetIds(ComponentName(context, SpenWyseWidgetProvider::class.java))
      ids.forEach { updateOne(context, manager, it) }
    }

    private fun updateOne(context: Context, manager: AppWidgetManager, widgetId: Int) {
      val prefs = context.getSharedPreferences(SpenWyseNativeModule.PREFS, Context.MODE_PRIVATE)
      val limit = prefs.getFloat(SpenWyseNativeModule.KEY_LIMIT, 0f).toDouble()
      val spent = prefs.getFloat(SpenWyseNativeModule.KEY_SPENT, 0f).toDouble()
      val formatter = NumberFormat.getNumberInstance(Locale("en", "IN"))
      val views = RemoteViews(context.packageName, R.layout.spenwyse_widget)
      views.setTextViewText(R.id.widget_daily_limit, "₹${formatter.format(limit.toLong())}")
      val remaining = (limit - spent).coerceAtLeast(0.0)
      views.setTextViewText(R.id.widget_today_remaining, "₹${formatter.format(remaining.toLong())}")
      val progress = if (limit > 0) ((spent / limit) * 100).toInt().coerceIn(0, 100) else 0
      views.setProgressBar(R.id.widget_today_progress, 100, progress, false)

      val open = Intent(Intent.ACTION_VIEW, Uri.parse("spenwyse://"), context, MainActivity::class.java)
      val pending = PendingIntent.getActivity(context, 4102, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
      views.setOnClickPendingIntent(R.id.widget_root, pending)
      manager.updateAppWidget(widgetId, views)
    }
  }
}
