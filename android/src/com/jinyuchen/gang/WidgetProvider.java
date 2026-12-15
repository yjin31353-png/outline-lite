package com.jinyuchen.gang;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;

import java.util.Calendar;

/** 桌面小部件（默认 2×2）：默认点一下进例行日记；长按可编辑绑定或直达任意带标题的日记。 */
public class WidgetProvider extends AppWidgetProvider {

    private static final String[] WEEK = {"周日", "周一", "周二", "周三", "周四", "周五", "周六"};
    private static final String KEY_WIDGET_DOC_PREFIX = "widget_doc_";

    static String getBoundDocId(Context c, int appWidgetId) {
        SharedPreferences sp = c.getSharedPreferences(Bridge.PREFS, Context.MODE_PRIVATE);
        return sp.getString(KEY_WIDGET_DOC_PREFIX + appWidgetId, "");
    }

    static void setBoundDocId(Context c, int appWidgetId, String docId) {
        SharedPreferences sp = c.getSharedPreferences(Bridge.PREFS, Context.MODE_PRIVATE);
        if (docId == null || docId.trim().isEmpty()) {
            sp.edit().remove(KEY_WIDGET_DOC_PREFIX + appWidgetId).apply();
        } else {
            sp.edit().putString(KEY_WIDGET_DOC_PREFIX + appWidgetId, docId.trim()).apply();
        }
    }

    static void refreshAll(Context c) {
        try {
            AppWidgetManager m = AppWidgetManager.getInstance(c);
            for (int id : m.getAppWidgetIds(new ComponentName(c, WidgetProvider.class))) {
                update(c, m, id, null);
            }
        } catch (Exception ignored) {
        }
    }

    static void update(Context c, AppWidgetManager m, int id, Bundle opts) {
        if (opts == null) {
            try {
                opts = m.getAppWidgetOptions(id);
            } catch (Exception ignored) {
            }
        }

        RemoteViews rv = new RemoteViews(c.getPackageName(), R.layout.widget);

        SharedPreferences sp = c.getSharedPreferences(Bridge.PREFS, Context.MODE_PRIVATE);
        String mode = sp.getString("theme_mode", "auto");
        boolean dark = "auto".equals(mode) ? isSystemNight(c)
                : ("on".equals(mode) || sp.getBoolean("dark", false));

        rv.setInt(R.id.w_root, "setBackgroundResource",
                dark ? R.drawable.widget_bg_dark : R.drawable.widget_bg);
        rv.setTextColor(R.id.w_date, dark ? 0xFFECECF2 : 0xFF17171C);
        rv.setTextColor(R.id.w_week, dark ? 0xFF8E8EC8 : 0xFF8D8DC0);
        rv.setTextColor(R.id.w_label, dark ? 0xFF8FA9F5 : 0xFF5B5BF5);
        rv.setTextColor(R.id.w_preview, dark ? 0xFF9C9CAA : 0xFF7C7C8C);
        rv.setInt(R.id.w_divider, "setBackgroundColor", dark ? 0xFF2C2C36 : 0xFFECECF2);

        String boundId = getBoundDocId(c, id);
        JournalStore.JournalItem journal = boundId.isEmpty() ? null : JournalStore.findById(c, boundId);

        Calendar cal = Calendar.getInstance();
        String todayStr = (cal.get(Calendar.MONTH) + 1) + "月" + cal.get(Calendar.DAY_OF_MONTH) + "日";
        String weekStr = WEEK[cal.get(Calendar.DAY_OF_WEEK) - 1];

        Intent openIntent = new Intent(c, MainActivity.class);
        if (journal != null) {
            rv.setTextViewText(R.id.w_label, "带标题日记");
            rv.setTextViewText(R.id.w_week, todayStr);
            rv.setTextViewText(R.id.w_date, journal.title);
            String jp = journal.preview;
            rv.setTextViewText(R.id.w_preview,
                    (jp == null || jp.trim().isEmpty()) ? "点一下，写这篇日记" : jp);

            openIntent.setAction("com.jinyuchen.gang.OPEN_DOC_" + journal.id);
            openIntent.putExtra("doc_id", journal.id);
        } else {
            rv.setTextViewText(R.id.w_label, "例行日记");
            rv.setTextViewText(R.id.w_week, weekStr);
            rv.setTextViewText(R.id.w_date, todayStr);
            String preview = sp.getString("preview", "");
            rv.setTextViewText(R.id.w_preview,
                    (preview == null || preview.trim().isEmpty()) ? "点一下，写今天的事" : preview);

            openIntent.setAction("com.jinyuchen.gang.OPEN_DAILY");
            openIntent.putExtra("daily", true);
        }

        int minH = 0;
        int minW = 0;
        if (opts != null) {
            minH = opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0);
            minW = opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0);
        }

        // 与小米原生 2×2 正方形规格对齐：长宽不等时自动居中补齐外边距成 1:1 正方卡
        float density = c.getResources().getDisplayMetrics().density;
        int padX = 0;
        int padY = 0;
        if (minW > 0 && minH > 0) {
            if (minH > minW) {
                padY = Math.round(((minH - minW) * density) / 2f);
            } else if (minW > minH) {
                padX = Math.round(((minW - minH) * density) / 2f);
            }
        }
        rv.setViewPadding(R.id.w_outer, padX, padY, padX, padY);

        boolean tall = minH == 0 || minH >= 96;
        boolean showPreview = minH == 0 || minH >= 56;
        boolean narrow = minW > 0 && minW < 150;

        rv.setViewVisibility(R.id.w_top, tall ? View.VISIBLE : View.GONE);
        rv.setViewVisibility(R.id.w_divider, tall ? View.VISIBLE : View.GONE);
        rv.setViewVisibility(R.id.w_preview, showPreview ? View.VISIBLE : View.GONE);

        float dateSp = journal != null
                ? (tall ? 17f : 14f)
                : (tall ? (narrow ? 18f : 20f) : 15f);
        rv.setTextViewTextSize(R.id.w_date, TypedValue.COMPLEX_UNIT_SP, dateSp);
        rv.setTextViewTextSize(R.id.w_preview, TypedValue.COMPLEX_UNIT_SP, tall ? 12f : 10.5f);

        openIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(c, 1000 + id, openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        rv.setOnClickPendingIntent(R.id.w_root, pi);

        m.updateAppWidget(id, rv);
        JournalStore.syncAppShortcuts(c);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int id : appWidgetIds) update(context, appWidgetManager, id, null);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager appWidgetManager,
                                          int appWidgetId, Bundle newOptions) {
        update(context, appWidgetManager, appWidgetId, newOptions);
    }

    @Override
    public void onDeleted(Context context, int[] appWidgetIds) {
        SharedPreferences.Editor ed = context.getSharedPreferences(Bridge.PREFS, Context.MODE_PRIVATE).edit();
        for (int id : appWidgetIds) ed.remove(KEY_WIDGET_DOC_PREFIX + id);
        ed.apply();
    }

    @Override
    public void onEnabled(Context context) {
        refreshAll(context);
    }

    static boolean isSystemNight(Context c) {
        int m = c.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return m == Configuration.UI_MODE_NIGHT_YES;
    }
}
