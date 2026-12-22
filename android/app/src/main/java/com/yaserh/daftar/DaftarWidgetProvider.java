package com.yaserh.daftar;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;

/**
 * أداة الشاشة الرئيسية: مجموع «عليهم» و«لهم» وزر تسجيل سريع.
 * الأرقام والنصوص يرسلها التطبيق (DaftarExtrasPlugin.updateWidget) كلما تغيّرت البيانات،
 * وتُحفظ هنا لتبقى ظاهرة بعد إعادة تشغيل الجوال.
 */
public class DaftarWidgetProvider extends AppWidgetProvider {

    public static final String PREFS = "daftar_widget";
    public static final String ACTION_QUICK = "com.yaserh.daftar.action.QUICK_ADD";

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        if (ids == null) return;
        for (int id : ids) manager.updateAppWidget(id, build(context));
    }

    /** إعادة رسم كل نسخ الأداة الموجودة على الشاشة */
    public static void refreshAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        if (manager == null) return;
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, DaftarWidgetProvider.class));
        if (ids == null) return;
        for (int id : ids) manager.updateAppWidget(id, build(context));
    }

    private static RemoteViews build(Context context) {
        SharedPreferences sp = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        boolean ready = sp.getBoolean("ready", false);
        RemoteViews v = new RemoteViews(context.getPackageName(), R.layout.widget_daftar);
        v.setTextViewText(R.id.widget_title, text(sp, "title", context.getString(R.string.app_name)));
        v.setTextViewText(R.id.widget_label_me, text(sp, "labelMe", context.getString(R.string.widget_label_me)));
        v.setTextViewText(R.id.widget_label_on, text(sp, "labelOn", context.getString(R.string.widget_label_on)));
        v.setTextViewText(R.id.widget_me, ready ? text(sp, "me", "—") : "—");
        v.setTextViewText(R.id.widget_on, ready ? text(sp, "on", "—") : "—");
        v.setTextViewText(R.id.widget_add, "+ " + text(sp, "add", context.getString(R.string.widget_add)));

        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;

        // لمس الأداة يفتح التطبيق
        Intent open = new Intent(context, MainActivity.class);
        open.setAction(Intent.ACTION_MAIN);
        open.addCategory(Intent.CATEGORY_LAUNCHER);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        v.setOnClickPendingIntent(R.id.widget_root, PendingIntent.getActivity(context, 1, open, flags));

        // زر «+ تسجيل» يفتح التطبيق على «سجّل بجملة»
        Intent quick = new Intent(context, MainActivity.class);
        quick.setAction(ACTION_QUICK);
        quick.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        v.setOnClickPendingIntent(R.id.widget_add, PendingIntent.getActivity(context, 2, quick, flags));
        return v;
    }

    private static String text(SharedPreferences sp, String key, String fallback) {
        String s = sp.getString(key, "");
        return s == null || s.isEmpty() ? fallback : s;
    }
}
