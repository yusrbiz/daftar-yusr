package com.yaserh.daftar;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.speech.RecognizerIntent;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;

/**
 * إضافة أصلية ثانية لدفتر الديون (أندرويد):
 * - الإدخال الصوتي عبر نافذة الاستماع الرسمية في الجوال، فلا يحتاج التطبيق إذن الميكروفون
 * - أداة الشاشة الرئيسية: تحديث أرقامها، وطلب إضافتها، وقراءة أمر الفتح القادم من زرّها
 */
@CapacitorPlugin(name = "DaftarExtras")
public class DaftarExtrasPlugin extends Plugin {

    /** الأمر الذي فُتح به التطبيق من الأداة، ويقرؤه التطبيق مرة واحدة */
    private String pendingAction = "";

    @Override
    public void load() {
        super.load();
        Activity a = getActivity();
        readAction(a != null ? a.getIntent() : null, false);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        readAction(intent, true);
    }

    private void readAction(Intent intent, boolean notify) {
        if (intent == null || !DaftarWidgetProvider.ACTION_QUICK.equals(intent.getAction())) return;
        pendingAction = "quick";
        intent.setAction(Intent.ACTION_MAIN); // حتى لا يتكرر الأمر إذا أُعيد إنشاء الشاشة
        if (notify) {
            JSObject data = new JSObject();
            data.put("action", "quick");
            notifyListeners("launchAction", data);
        }
    }

    @PluginMethod
    public void takeLaunchAction(PluginCall call) {
        JSObject r = new JSObject();
        r.put("action", pendingAction);
        pendingAction = "";
        call.resolve(r);
    }

    // ---------- الإدخال الصوتي ----------

    @PluginMethod
    public void speechAvailable(PluginCall call) {
        boolean ok;
        try {
            Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            ok = i.resolveActivity(getContext().getPackageManager()) != null;
        } catch (Exception e) {
            ok = false;
        }
        JSObject r = new JSObject();
        r.put("available", ok);
        call.resolve(r);
    }

    @PluginMethod
    public void speechListen(PluginCall call) {
        String lang = call.getString("lang", "ar-SA");
        String prompt = call.getString("prompt", "");
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, lang);
        i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        if (prompt != null && !prompt.isEmpty()) i.putExtra(RecognizerIntent.EXTRA_PROMPT, prompt);
        try {
            startActivityForResult(call, i, "speechResult");
        } catch (ActivityNotFoundException e) {
            call.reject("تعذر تشغيل الإدخال الصوتي على هذا الجهاز", "SPEECH_UNAVAILABLE");
        }
    }

    @ActivityCallback
    private void speechResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        String text = "";
        Intent data = result.getData();
        if (result.getResultCode() == Activity.RESULT_OK && data != null) {
            ArrayList<String> list = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
            if (list != null && !list.isEmpty() && list.get(0) != null) text = list.get(0);
        }
        JSObject r = new JSObject();
        r.put("text", text);
        call.resolve(r);
    }

    // ---------- أداة الشاشة الرئيسية ----------

    @PluginMethod
    public void updateWidget(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences.Editor e = ctx.getSharedPreferences(DaftarWidgetProvider.PREFS, Context.MODE_PRIVATE).edit();
        e.putString("title", call.getString("title", ""));
        e.putString("labelMe", call.getString("labelMe", ""));
        e.putString("labelOn", call.getString("labelOn", ""));
        e.putString("me", call.getString("me", ""));
        e.putString("on", call.getString("on", ""));
        e.putString("add", call.getString("add", ""));
        e.putBoolean("ready", true);
        e.apply();
        DaftarWidgetProvider.refreshAll(ctx);
        call.resolve();
    }

    @PluginMethod
    public void canPinWidget(PluginCall call) {
        boolean ok = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            AppWidgetManager m = AppWidgetManager.getInstance(getContext());
            ok = m != null && m.isRequestPinAppWidgetSupported();
        }
        JSObject r = new JSObject();
        r.put("supported", ok);
        call.resolve(r);
    }

    /** يطلب من شاشة الجوال إضافة الأداة (أندرويد 8 فأحدث، إن كانت الشاشة تدعم ذلك) */
    @PluginMethod
    public void pinWidget(PluginCall call) {
        boolean ok = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            AppWidgetManager m = AppWidgetManager.getInstance(getContext());
            if (m != null && m.isRequestPinAppWidgetSupported()) {
                ok = m.requestPinAppWidget(new ComponentName(getContext(), DaftarWidgetProvider.class), null, null);
            }
        }
        JSObject r = new JSObject();
        r.put("requested", ok);
        call.resolve(r);
    }
}
