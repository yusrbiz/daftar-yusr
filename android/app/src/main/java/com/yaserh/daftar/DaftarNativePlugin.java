package com.yaserh.daftar;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.Settings;
import android.os.Build;
import android.provider.DocumentsContract;
import android.content.UriPermission;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintDocumentInfo;
import android.print.PrintManager;
import android.view.WindowManager;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import org.json.JSONArray;
import org.json.JSONObject;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.Scope;

/**
 * إضافة أصلية صغيرة لتطبيق دفتر الديون:
 * - إرسال ملف إلى واتساب مباشرة (مع رقم الشخص إن وجد)
 * - حفظ ملف في مكان يختاره المستخدم (واجهة الحفظ الرسمية في أندرويد)
 * - فتح ملف بالتطبيق المناسب
 * - طباعة ملف PDF
 * - إخفاء محتوى التطبيق من قائمة التطبيقات الأخيرة
 */
@CapacitorPlugin(name = "DaftarNative")
public class DaftarNativePlugin extends Plugin {

    private static final String DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.appdata";
    private PluginCall pendingDriveCall;
    private androidx.activity.result.ActivityResultLauncher<androidx.activity.result.IntentSenderRequest> driveLauncher;
    private androidx.activity.result.ActivityResultLauncher<Intent> legacyLauncher;

    @Override
    public void load() {
        super.load();
        // نافذة اختيار حساب Google وموافقته: تُسجّل مرة واحدة عند إنشاء الشاشة
        driveLauncher = getBridge().registerForActivityResult(
            new androidx.activity.result.contract.ActivityResultContracts.StartIntentSenderForResult(),
            r -> onDriveResult(r.getResultCode(), r.getData())
        );
        legacyLauncher = getBridge().registerForActivityResult(
            new androidx.activity.result.contract.ActivityResultContracts.StartActivityForResult(),
            r -> onLegacyResult(r.getResultCode(), r.getData())
        );
    }

    private File resolveFile(String path) {
        if (path == null || path.isEmpty()) return null;
        String p = path;
        if (p.startsWith("file://")) {
            p = Uri.parse(p).getPath();
        }
        if (p == null) return null;
        File f = new File(p);
        return f.exists() && insideApp(f) ? f : null;
    }

    /** لا نشارك ولا نفتح إلا ملفًا داخل مجلدات التطبيق الخاصة، مهما كان المسار المطلوب */
    private boolean insideApp(File f) {
        try {
            String p = f.getCanonicalPath();
            File[] roots = { getContext().getFilesDir(), getContext().getCacheDir(), getContext().getExternalFilesDir(null), getContext().getExternalCacheDir() };
            for (File r : roots) {
                if (r != null && p.startsWith(r.getCanonicalPath() + File.separator)) return true;
            }
        } catch (java.io.IOException ignore) { }
        return false;
    }

    private Uri contentUri(File f) {
        return FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
    }

    @PluginMethod
    public void shareWhatsApp(PluginCall call) {
        String mime = call.getString("mimeType", "application/pdf");
        String phone = call.getString("phone", "");
        String text = call.getString("text", "");
        ArrayList<File> files = new ArrayList<>();
        String path = call.getString("path");
        if (path != null && !path.isEmpty()) {
            File f = resolveFile(path);
            if (f == null) {
                call.reject("الملف غير موجود", "FILE_NOT_FOUND");
                return;
            }
            files.add(f);
        }
        JSArray extra = call.getArray("paths");
        if (extra != null) {
            try {
                for (int i = 0; i < extra.length(); i++) {
                    File f = resolveFile(extra.getString(i));
                    if (f != null) files.add(f);
                }
            } catch (Exception e) {
                // تجاهل المسارات غير الصالحة
            }
        }
        String[] packages = new String[] { "com.whatsapp", "com.whatsapp.w4b" };
        for (String pkg : packages) {
            try {
                Intent intent;
                if (files.size() > 1) {
                    intent = new Intent(Intent.ACTION_SEND_MULTIPLE);
                    ArrayList<Uri> uris = new ArrayList<>();
                    for (File f : files) uris.add(contentUri(f));
                    intent.setType("*/*");
                    intent.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
                    ClipData clip = ClipData.newRawUri("", uris.get(0));
                    for (int i = 1; i < uris.size(); i++) clip.addItem(new ClipData.Item(uris.get(i)));
                    intent.setClipData(clip);
                    intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                } else if (files.size() == 1) {
                    intent = new Intent(Intent.ACTION_SEND);
                    Uri uri = contentUri(files.get(0));
                    intent.setType(mime);
                    intent.putExtra(Intent.EXTRA_STREAM, uri);
                    intent.setClipData(ClipData.newRawUri("", uri));
                    intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                } else {
                    intent = new Intent(Intent.ACTION_SEND);
                    intent.setType("text/plain");
                }
                intent.setPackage(pkg);
                if (text != null && !text.isEmpty()) {
                    intent.putExtra(Intent.EXTRA_TEXT, text);
                }
                if (phone != null && !phone.isEmpty()) {
                    intent.putExtra("jid", phone + "@s.whatsapp.net");
                }
                getActivity().startActivity(intent);
                JSObject ret = new JSObject();
                ret.put("app", pkg);
                call.resolve(ret);
                return;
            } catch (ActivityNotFoundException e) {
                // جرّب التطبيق التالي (واتساب للأعمال)
            } catch (Exception e) {
                call.reject("تعذر فتح واتساب: " + e.getMessage(), "ERROR", e);
                return;
            }
        }
        call.reject("واتساب غير مثبت على الجوال", "NOT_INSTALLED");
    }

    @PluginMethod
    public void saveAs(PluginCall call) {
        File f = resolveFile(call.getString("path"));
        if (f == null) {
            call.reject("الملف غير موجود", "FILE_NOT_FOUND");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(call.getString("mimeType", "application/octet-stream"));
        intent.putExtra(Intent.EXTRA_TITLE, call.getString("fileName", f.getName()));
        startActivityForResult(call, intent, "saveAsResult");
    }

    @ActivityCallback
    private void saveAsResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.reject("تم الإلغاء", "CANCELED");
            return;
        }
        Uri dest = result.getData().getData();
        File f = resolveFile(call.getString("path"));
        if (f == null) {
            call.reject("الملف غير موجود", "FILE_NOT_FOUND");
            return;
        }
        long written = 0;
        try (InputStream in = new FileInputStream(f); OutputStream out = getContext().getContentResolver().openOutputStream(dest, "w")) {
            if (out == null) throw new Exception("لا يمكن الكتابة في المكان المختار");
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
                written += n;
            }
            out.flush();
        } catch (Exception e) {
            call.reject("تعذر الحفظ: " + e.getMessage(), "WRITE_FAILED", e);
            return;
        }
        if (written != f.length()) {
            call.reject("لم يكتمل حفظ الملف", "WRITE_INCOMPLETE");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("uri", dest.toString());
        ret.put("bytes", written);
        call.resolve(ret);
    }

    @PluginMethod
    public void openFile(PluginCall call) {
        File f = resolveFile(call.getString("path"));
        if (f == null) {
            call.reject("الملف غير موجود", "FILE_NOT_FOUND");
            return;
        }
        String mime = call.getString("mimeType", "*/*");
        try {
            Uri uri = contentUri(f);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, mime);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(intent);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("لا يوجد تطبيق على الجوال يفتح هذا النوع من الملفات", "NO_APP");
        } catch (Exception e) {
            call.reject("تعذر فتح الملف: " + e.getMessage(), "ERROR", e);
        }
    }

    @PluginMethod
    public void printPdf(PluginCall call) {
        final File f = resolveFile(call.getString("path"));
        if (f == null) {
            call.reject("الملف غير موجود", "FILE_NOT_FOUND");
            return;
        }
        final String jobName = call.getString("jobName", "كشف حساب");
        getBridge().executeOnMainThread(() -> {
            try {
                PrintManager printManager = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
                PrintDocumentAdapter adapter = new PrintDocumentAdapter() {
                    @Override
                    public void onLayout(
                        PrintAttributes oldAttributes,
                        PrintAttributes newAttributes,
                        CancellationSignal cancellationSignal,
                        LayoutResultCallback callback,
                        Bundle extras
                    ) {
                        if (cancellationSignal.isCanceled()) {
                            callback.onLayoutCancelled();
                            return;
                        }
                        PrintDocumentInfo info = new PrintDocumentInfo.Builder(f.getName())
                            .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT)
                            .build();
                        callback.onLayoutFinished(info, true);
                    }

                    @Override
                    public void onWrite(
                        PageRange[] pages,
                        ParcelFileDescriptor destination,
                        CancellationSignal cancellationSignal,
                        WriteResultCallback callback
                    ) {
                        try (InputStream in = new FileInputStream(f); OutputStream out = new FileOutputStream(destination.getFileDescriptor())) {
                            byte[] buf = new byte[16384];
                            int n;
                            while ((n = in.read(buf)) > 0) {
                                if (cancellationSignal.isCanceled()) {
                                    callback.onWriteCancelled();
                                    return;
                                }
                                out.write(buf, 0, n);
                            }
                            callback.onWriteFinished(new PageRange[] { PageRange.ALL_PAGES });
                        } catch (Exception e) {
                            callback.onWriteFailed(e.getMessage());
                        }
                    }
                };
                PrintAttributes attrs = new PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build();
                printManager.print(jobName, adapter, attrs);
                call.resolve();
            } catch (Exception e) {
                call.reject("تعذرت الطباعة: " + e.getMessage(), "ERROR", e);
            }
        });
    }

    /** يفتح صفحة إشعارات التطبيق في إعدادات الجوال */
    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        try {
            Intent i;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                i.putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
            } else {
                i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getContext().getPackageName(), null));
            }
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("تعذر فتح إعدادات الجوال", "SETTINGS_FAILED", e);
        }
    }

    @PluginMethod
    public void setSecure(PluginCall call) {
        final boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        getBridge().executeOnMainThread(() -> {
            try {
                if (enabled) {
                    getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
                } else {
                    getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
                }
                call.resolve();
            } catch (Exception e) {
                call.reject(e.getMessage());
            }
        });
    }

    // ======================= مجلد النسخ التلقائية (يختاره المستخدم مرة واحدة) =======================

    @PluginMethod
    public void pickFolder(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION |
            Intent.FLAG_GRANT_WRITE_URI_PERMISSION |
            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        );
        startActivityForResult(call, intent, "pickFolderResult");
    }

    @ActivityCallback
    private void pickFolderResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.reject("تم الإلغاء", "CANCELED");
            return;
        }
        Uri tree = result.getData().getData();
        try {
            getContext().getContentResolver().takePersistableUriPermission(
                tree,
                Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
            );
        } catch (Exception e) {
            call.reject("لا يمكن الاحتفاظ بإذن هذا المجلد. اختر مجلدًا آخر على الجوال.", "NO_PERSIST", e);
            return;
        }
        JSObject ret = new JSObject();
        ret.put("uri", tree.toString());
        ret.put("name", folderName(tree));
        call.resolve(ret);
    }

    private String folderName(Uri tree) {
        try {
            String id = DocumentsContract.getTreeDocumentId(tree);
            int i = id.lastIndexOf(':');
            String n = i >= 0 ? id.substring(i + 1) : id;
            return n.isEmpty() ? id : n;
        } catch (Exception e) {
            return tree.getLastPathSegment();
        }
    }

    private boolean hasFolderPermission(Uri tree) {
        for (UriPermission p : getContext().getContentResolver().getPersistedUriPermissions()) {
            if (p.getUri().equals(tree) && p.isWritePermission()) return true;
        }
        return false;
    }

    @PluginMethod
    public void folderStatus(PluginCall call) {
        String t = call.getString("uri");
        JSObject ret = new JSObject();
        ret.put("ok", t != null && hasFolderPermission(Uri.parse(t)));
        call.resolve(ret);
    }

    @PluginMethod
    public void writeToFolder(PluginCall call) {
        String t = call.getString("uri");
        File f = resolveFile(call.getString("path"));
        String name = call.getString("name");
        String mime = call.getString("mimeType", "application/octet-stream");
        if (t == null || f == null || name == null) {
            call.reject("بيانات ناقصة", "BAD_ARGS");
            return;
        }
        Uri tree = Uri.parse(t);
        if (!hasFolderPermission(tree)) {
            call.reject("لم يعد التطبيق يملك إذن الكتابة في المجلد. اختره من جديد.", "NO_PERMISSION");
            return;
        }
        final Uri finalTree = tree;
        final File finalF = f;
        new Thread(() -> {
            Uri doc = null;
            try {
                Uri parent = DocumentsContract.buildDocumentUriUsingTree(finalTree, DocumentsContract.getTreeDocumentId(finalTree));
                doc = DocumentsContract.createDocument(getContext().getContentResolver(), parent, mime, name);
                if (doc == null) throw new Exception("تعذر إنشاء الملف في المجلد");
                long written = 0;
                try (InputStream in = new FileInputStream(finalF); OutputStream out = getContext().getContentResolver().openOutputStream(doc, "w")) {
                    if (out == null) throw new Exception("تعذر الكتابة في المجلد");
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n);
                        written += n;
                    }
                    out.flush();
                }
                if (written != finalF.length()) throw new Exception("لم يكتمل حفظ النسخة في المجلد");
                JSObject ret = new JSObject();
                ret.put("uri", doc.toString());
                ret.put("bytes", written);
                call.resolve(ret);
            } catch (Exception e) {
                if (doc != null) {
                    try { DocumentsContract.deleteDocument(getContext().getContentResolver(), doc); } catch (Exception ignored) {}
                }
                call.reject("تعذر الحفظ في المجلد: " + e.getMessage(), "WRITE_FAILED", e);
            }
        }).start();
    }

    @PluginMethod
    public void listFolder(PluginCall call) {
        String t = call.getString("uri");
        if (t == null) {
            call.reject("بيانات ناقصة", "BAD_ARGS");
            return;
        }
        Uri tree = Uri.parse(t);
        if (!hasFolderPermission(tree)) {
            call.reject("لا يوجد إذن للمجلد", "NO_PERMISSION");
            return;
        }
        JSArray arr = new JSArray();
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
        String[] cols = new String[] {
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_SIZE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED
        };
        try (Cursor c = getContext().getContentResolver().query(children, cols, null, null, null)) {
            if (c != null) {
                while (c.moveToNext()) {
                    JSObject o = new JSObject();
                    Uri du = DocumentsContract.buildDocumentUriUsingTree(tree, c.getString(0));
                    o.put("uri", du.toString());
                    o.put("name", c.getString(1));
                    o.put("size", c.isNull(2) ? 0 : c.getLong(2));
                    o.put("mtime", c.isNull(3) ? 0 : c.getLong(3));
                    arr.put(o);
                }
            }
        } catch (Exception e) {
            call.reject("تعذر قراءة المجلد: " + e.getMessage(), "READ_FAILED", e);
            return;
        }
        JSObject ret = new JSObject();
        ret.put("files", arr);
        call.resolve(ret);
    }

    @PluginMethod
    public void deleteInFolder(PluginCall call) {
        String u = call.getString("uri");
        try {
            boolean ok = DocumentsContract.deleteDocument(getContext().getContentResolver(), Uri.parse(u));
            JSObject ret = new JSObject();
            ret.put("ok", ok);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("تعذر الحذف: " + e.getMessage(), "DELETE_FAILED", e);
        }
    }

    // ======================= اختيار شخص من جهات الاتصال (بدون إذن قراءة جهات الاتصال) =======================
    @PluginMethod
    public void pickContact(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_PICK, android.provider.ContactsContract.CommonDataKinds.Phone.CONTENT_URI);
        try {
            startActivityForResult(call, intent, "pickContactResult");
        } catch (ActivityNotFoundException e) {
            call.reject("لا يوجد تطبيق جهات اتصال على الجوال", "NO_APP");
        }
    }

    @ActivityCallback
    private void pickContactResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.reject("تم الإلغاء", "CANCELED");
            return;
        }
        Uri uri = result.getData().getData();
        String[] cols = {
            android.provider.ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
            android.provider.ContactsContract.CommonDataKinds.Phone.NUMBER
        };
        try (Cursor c = getContext().getContentResolver().query(uri, cols, null, null, null)) {
            if (c == null || !c.moveToFirst()) {
                call.reject("تعذر قراءة جهة الاتصال", "ERROR");
                return;
            }
            JSObject ret = new JSObject();
            ret.put("name", c.getString(0));
            ret.put("phone", c.getString(1));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("تعذر قراءة جهة الاتصال: " + e.getMessage(), "ERROR", e);
        }
    }

    // ======================= Google Drive (مجلد التطبيق الخاص بحساب المستخدم فقط) =======================
    // الطريقة الأولى: AuthorizationClient (الحديثة). إن لم تتوفر على الجوال نستخدم GoogleSignIn (الأقدم والأوسع توافقًا).

    private JSObject detail(Exception e) {
        JSObject d = new JSObject();
        int code = statusOf(e);
        d.put("status", code);
        d.put("detail", (code >= 0 ? code + " · " : "") + String.valueOf(e.getMessage()));
        return d;
    }

    private int statusOf(Exception e) {
        if (e instanceof com.google.android.gms.common.api.ApiException) {
            return ((com.google.android.gms.common.api.ApiException) e).getStatusCode();
        }
        String m = String.valueOf(e.getMessage());
        int i = m.indexOf(':');
        if (i > 0 && i < 6) {
            try { return Integer.parseInt(m.substring(0, i).trim()); } catch (Exception ignore) { }
        }
        return -1;
    }

    private void rejectAuth(PluginCall call, Exception e) {
        int code = statusOf(e);
        if (code == 16 || code == 12501) { call.reject("تم الإلغاء", "CANCELED"); return; }
        if (code == 10 || code == 12500) { call.reject("GOOGLE_SETUP", "AUTH_FAILED", e, detail(e)); return; }
        if (code == 7) { call.reject("لا يوجد اتصال بالإنترنت", "AUTH_FAILED", e, detail(e)); return; }
        if (code == 4) { call.reject("يلزم تسجيل الدخول بحساب Google", "NEED_CONSENT", e, detail(e)); return; }
        call.reject("تعذر تسجيل الدخول بحساب Google", "AUTH_FAILED", e, detail(e));
    }

    private void deliverToken(final PluginCall call, final String token, final String knownEmail) {
        if (token == null || token.isEmpty()) {
            call.reject("لم يمنح Google إذن الوصول", "NO_TOKEN");
            return;
        }
        new Thread(() -> {
            String email = knownEmail == null ? "" : knownEmail;
            if (email.isEmpty()) {
                try {
                    email = drive.email(token);
                } catch (Exception ignore) { }
            }
            JSObject ret = new JSObject();
            ret.put("token", token);
            ret.put("email", email);
            call.resolve(ret);
        }).start();
    }

    private static final String GOOGLE_TYPE = "com.google";

    private static android.accounts.Account accountOf(PluginCall call) {
        String email = call.getString("account", "");
        return email != null && email.contains("@") ? new android.accounts.Account(email, GOOGLE_TYPE) : null;
    }

    /**
     * تسجيل الدخول بحساب Google والحصول على إذن مجلد التطبيق في Drive. interactive=false لا يعرض أي نافذة.
     * account: البريد المربوط، حتى تذهب النسخة اليومية إلى الحساب نفسه دائمًا. choose: يعرض قائمة الحسابات أولًا.
     * invalidToken: إذن رفضته Google، فيُمسح من ذاكرة الجوال قبل طلب غيره.
     */
    @PluginMethod
    public void driveAuth(final PluginCall call) {
        final String invalid = call.getString("invalidToken", "");
        if (invalid != null && !invalid.isEmpty()) {
            new Thread(() -> {
                try { com.google.android.gms.auth.GoogleAuthUtil.clearToken(getContext(), invalid); } catch (Exception ignore) { }
                getActivity().runOnUiThread(() -> authStart(call));
            }).start();
            return;
        }
        if (Boolean.TRUE.equals(call.getBoolean("choose", false))) {
            try {
                Intent pick = android.accounts.AccountManager.newChooseAccountIntent(null, null, new String[] { GOOGLE_TYPE }, null, null, null, null);
                startActivityForResult(call, pick, "driveAccountPicked");
            } catch (Exception e) {
                authStart(call);
            }
            return;
        }
        authStart(call);
    }

    @ActivityCallback
    private void driveAccountPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        String email = result.getData() == null ? null : result.getData().getStringExtra(android.accounts.AccountManager.KEY_ACCOUNT_NAME);
        if (result.getResultCode() != Activity.RESULT_OK || email == null || email.isEmpty()) {
            call.reject("تم الإلغاء", "CANCELED");
            return;
        }
        call.getData().put("account", email);
        authStart(call);
    }

    private void authStart(final PluginCall call) {
        final boolean interactive = !Boolean.FALSE.equals(call.getBoolean("interactive", true));
        // 1) هل خدمات Google Play موجودة وحديثة؟
        try {
            com.google.android.gms.common.GoogleApiAvailability ga = com.google.android.gms.common.GoogleApiAvailability.getInstance();
            int st = ga.isGooglePlayServicesAvailable(getContext());
            if (st != com.google.android.gms.common.ConnectionResult.SUCCESS) {
                JSObject d = new JSObject();
                d.put("status", st);
                d.put("detail", "PlayServices " + st);
                if (ga.isUserResolvableError(st)) {
                    if (interactive) {
                        getActivity().runOnUiThread(() -> {
                            try { ga.makeGooglePlayServicesAvailable(getActivity()); } catch (Exception ignore) { }
                        });
                    }
                    call.reject("PLAY_UPDATE", "PLAY_SERVICES", null, d);
                } else {
                    call.reject("NO_PLAY_SERVICES", "PLAY_SERVICES", null, d);
                }
                return;
            }
        } catch (Exception ignore) { }

        // 2) الطريقة الحديثة
        try {
            AuthorizationRequest.Builder rb = AuthorizationRequest.builder()
                .setRequestedScopes(Arrays.asList(new Scope(DRIVE_SCOPE)));
            android.accounts.Account acc = accountOf(call);
            if (acc != null) rb.setAccount(acc);
            AuthorizationRequest request = rb.build();
            Identity.getAuthorizationClient(getActivity())
                .authorize(request)
                .addOnSuccessListener(result -> {
                    if (result.hasResolution()) {
                        if (!interactive) {
                            call.reject("يلزم تسجيل الدخول بحساب Google", "NEED_CONSENT");
                            return;
                        }
                        try {
                            pendingDriveCall = call;
                            driveLauncher.launch(new androidx.activity.result.IntentSenderRequest.Builder(result.getPendingIntent().getIntentSender()).build());
                        } catch (Exception e) {
                            pendingDriveCall = null;
                            legacyAuth(call, interactive);
                        }
                    } else {
                        deliverToken(call, result.getAccessToken(), null);
                    }
                })
                .addOnFailureListener(e -> {
                    int code = statusOf(e);
                    if (code == 16 || code == 12501) { call.reject("تم الإلغاء", "CANCELED"); return; }
                    if (code == 10) { rejectAuth(call, e); return; }
                    // 17 (غير متاحة) أو 8 (خطأ داخلي) أو غيرها: نجرب الطريقة الأقدم
                    legacyAuth(call, interactive);
                });
        } catch (Exception e) {
            legacyAuth(call, interactive);
        }
    }

    private void onDriveResult(int resultCode, Intent data) {
        final PluginCall call = pendingDriveCall;
        pendingDriveCall = null;
        if (call == null) return;
        if (data != null) {
            try {
                AuthorizationResult result = Identity.getAuthorizationClient(getActivity()).getAuthorizationResultFromIntent(data);
                deliverToken(call, result.getAccessToken(), null);
                return;
            } catch (Exception e) {
                int code = statusOf(e);
                if (code == 16 || code == 12501) { call.reject("تم الإلغاء", "CANCELED"); return; }
                if (code == 10) { rejectAuth(call, e); return; }
                legacyAuth(call, true);
                return;
            }
        }
        if (resultCode == Activity.RESULT_CANCELED) {
            // قد يكون إلغاءً من المستخدم أو رفضًا صامتًا من Google: نجرب الطريقة الأقدم لتظهر رسالة واضحة
            legacyAuth(call, true);
            return;
        }
        call.reject("لم تُرجع Google نتيجة", "CANCELED");
    }

    // ---------- الطريقة الأقدم: GoogleSignIn + GoogleAuthUtil ----------
    private PluginCall pendingLegacyCall;
    private com.google.android.gms.auth.api.signin.GoogleSignInAccount pendingAccount;
    private int legacyStep = 0; // 1 = اختيار الحساب، 2 = موافقة الصلاحية

    @SuppressWarnings("deprecation")
    private com.google.android.gms.auth.api.signin.GoogleSignInClient signInClient(String email) {
        com.google.android.gms.auth.api.signin.GoogleSignInOptions.Builder gso =
            new com.google.android.gms.auth.api.signin.GoogleSignInOptions.Builder(com.google.android.gms.auth.api.signin.GoogleSignInOptions.DEFAULT_SIGN_IN)
                .requestEmail()
                .requestScopes(new Scope(DRIVE_SCOPE));
        if (email != null && email.contains("@")) gso.setAccountName(email);
        return com.google.android.gms.auth.api.signin.GoogleSignIn.getClient(getActivity(), gso.build());
    }

    @SuppressWarnings("deprecation")
    private void legacyAuth(final PluginCall call, final boolean interactive) {
        try {
            signInClient(call.getString("account", "")).silentSignIn()
                .addOnSuccessListener(acc -> fetchLegacyToken(call, acc, interactive))
                .addOnFailureListener(e -> {
                    if (!interactive) { call.reject("يلزم تسجيل الدخول بحساب Google", "NEED_CONSENT"); return; }
                    int code = statusOf(e);
                    if (code == 10 || code == 12500) { rejectAuth(call, e); return; }
                    try {
                        pendingLegacyCall = call;
                        legacyStep = 1;
                        legacyLauncher.launch(signInClient(call.getString("account", "")).getSignInIntent());
                    } catch (Exception ex) {
                        pendingLegacyCall = null;
                        rejectAuth(call, ex);
                    }
                });
        } catch (Exception e) {
            rejectAuth(call, e);
        }
    }

    @SuppressWarnings("deprecation")
    private void fetchLegacyToken(final PluginCall call, final com.google.android.gms.auth.api.signin.GoogleSignInAccount acc, final boolean interactive) {
        if (acc == null || acc.getAccount() == null) { call.reject("تعذر قراءة حساب Google", "AUTH_FAILED"); return; }
        new Thread(() -> {
            try {
                String token = com.google.android.gms.auth.GoogleAuthUtil.getToken(getContext(), acc.getAccount(), "oauth2:" + DRIVE_SCOPE);
                deliverToken(call, token, acc.getEmail());
            } catch (com.google.android.gms.auth.UserRecoverableAuthException ure) {
                if (!interactive || ure.getIntent() == null) { call.reject("يلزم تسجيل الدخول بحساب Google", "NEED_CONSENT"); return; }
                getActivity().runOnUiThread(() -> {
                    try {
                        pendingLegacyCall = call;
                        pendingAccount = acc;
                        legacyStep = 2;
                        legacyLauncher.launch(ure.getIntent());
                    } catch (Exception ex) {
                        pendingLegacyCall = null;
                        rejectAuth(call, ex);
                    }
                });
            } catch (com.google.android.gms.auth.GoogleAuthException gae) {
                // غالبًا: عميل OAuth غير مسجّل لهذا التطبيق (البصمة أو اسم الحزمة)
                String m = String.valueOf(gae.getMessage());
                JSObject d = new JSObject();
                d.put("status", -2);
                d.put("detail", "GoogleAuthException · " + m);
                if (m.contains("UNREGISTERED_ON_API_CONSOLE") || m.contains("INVALID_AUDIENCE") || m.contains("BadUsername") || m.contains("UNREGISTERED")) {
                    call.reject("GOOGLE_SETUP", "AUTH_FAILED", gae, d);
                } else {
                    call.reject("تعذر تسجيل الدخول بحساب Google", "AUTH_FAILED", gae, d);
                }
            } catch (java.io.IOException io) {
                call.reject("لا يوجد اتصال بالإنترنت", "AUTH_FAILED", io, detail(io));
            } catch (Exception e) {
                rejectAuth(call, e);
            }
        }).start();
    }

    @SuppressWarnings("deprecation")
    private void onLegacyResult(int resultCode, Intent data) {
        final PluginCall call = pendingLegacyCall;
        final int step = legacyStep;
        pendingLegacyCall = null;
        legacyStep = 0;
        if (call == null) return;
        if (step == 1) {
            try {
                com.google.android.gms.auth.api.signin.GoogleSignInAccount acc =
                    com.google.android.gms.auth.api.signin.GoogleSignIn.getSignedInAccountFromIntent(data)
                        .getResult(com.google.android.gms.common.api.ApiException.class);
                fetchLegacyToken(call, acc, true);
            } catch (Exception e) {
                rejectAuth(call, e);
            }
            return;
        }
        if (step == 2) {
            final com.google.android.gms.auth.api.signin.GoogleSignInAccount acc = pendingAccount;
            pendingAccount = null;
            if (resultCode != Activity.RESULT_OK) { call.reject("تم الإلغاء", "CANCELED"); return; }
            fetchLegacyToken(call, acc, false);
        }
    }

    /** يمسح ربط Google المحفوظ على الجوال (عند «تغيير الحساب» أو «إيقاف») */
    @SuppressWarnings("deprecation")
    @PluginMethod
    public void driveSignOut(final PluginCall call) {
        try {
            signInClient("").signOut().addOnCompleteListener(t -> call.resolve());
        } catch (Exception e) {
            call.resolve();
        }
    }

    private final DriveApi drive = new DriveApi();

    /** يرفض الطلب برسالة مفهومة. الرمز TOKEN_EXPIRED يجعل التطبيق يطلب إذنًا جديدًا ويعيد المحاولة وحده */
    private void rejectDrive(PluginCall call, Exception e) {
        String m = String.valueOf(e.getMessage());
        int code = e instanceof DriveApi.HttpError ? ((DriveApi.HttpError) e).code : 0;
        if (code == 401) { call.reject("انتهت صلاحية الدخول. أعد ربط Google Drive.", "TOKEN_EXPIRED", e); return; }
        String msg;
        if (code == 403 && m.contains("storageQuotaExceeded")) msg = "مساحة Google Drive ممتلئة";
        else if (code == 403 && m.contains("ateLimitExceeded")) msg = "خدمة Google Drive مشغولة الآن. حاول بعد قليل.";
        else if (code == 403 && m.toLowerCase(java.util.Locale.US).contains("insufficient")) msg = "لم يُمنح التطبيق إذن الحفظ في Google Drive. أعد الربط ووافق على الإذن.";
        else if (code == 403) msg = "Google Drive غير مفعّل لهذا التطبيق (راجع إعداد Google في ملف اقرأني)";
        else if (code == 404) msg = "النسخة غير موجودة في Google Drive";
        else if (code > 0) msg = "خدمة Google Drive مشغولة الآن. حاول بعد قليل.";
        else if (e instanceof DriveApi.VerifyError) msg = "وصلت النسخة إلى Google Drive ناقصة فحُذفت. حاول مرة أخرى.";
        else if (e instanceof java.net.UnknownHostException || e instanceof java.net.ConnectException) msg = "لا يوجد اتصال بالإنترنت";
        else if (e instanceof java.io.IOException) msg = "انقطع الاتصال بالإنترنت قبل اكتمال العملية. حاول مرة أخرى.";
        else msg = "تعذر الاتصال بـ Google Drive: " + m;
        JSObject d = new JSObject();
        d.put("detail", m.length() > 300 ? m.substring(0, 300) : m);
        call.reject(msg, "DRIVE_FAILED", e, d);
    }

    @PluginMethod
    public void driveUpload(final PluginCall call) {
        final String token = call.getString("token");
        final String name = call.getString("name");
        final File f = resolveFile(call.getString("path"));
        if (token == null || name == null || f == null) {
            call.reject("بيانات ناقصة", "BAD_ARGS");
            return;
        }
        new Thread(() -> {
            try {
                JSONObject j = drive.upload(token, f, name);
                JSObject ret = new JSObject();
                ret.put("id", j.optString("id"));
                ret.put("bytes", f.length());
                ret.put("verified", !j.optString("md5Checksum", "").isEmpty());
                call.resolve(ret);
            } catch (Exception e) {
                rejectDrive(call, e);
            }
        }).start();
    }

    @PluginMethod
    public void driveList(final PluginCall call) {
        final String token = call.getString("token");
        if (token == null) {
            call.reject("بيانات ناقصة", "BAD_ARGS");
            return;
        }
        new Thread(() -> {
            try {
                JSONArray in = drive.list(token);
                JSArray arr = new JSArray();
                for (int i = 0; i < in.length(); i++) {
                    JSONObject o = in.getJSONObject(i);
                    JSObject r = new JSObject();
                    r.put("id", o.optString("id"));
                    r.put("name", o.optString("name"));
                    r.put("size", o.optLong("size", 0));
                    r.put("createdTime", o.optString("createdTime"));
                    r.put("md5", o.optString("md5Checksum"));
                    arr.put(r);
                }
                JSObject ret = new JSObject();
                ret.put("files", arr);
                call.resolve(ret);
            } catch (Exception e) {
                rejectDrive(call, e);
            }
        }).start();
    }

    @PluginMethod
    public void driveDownload(final PluginCall call) {
        final String token = call.getString("token");
        final String id = call.getString("id");
        final String md5 = call.getString("md5", "");
        if (token == null || id == null) {
            call.reject("بيانات ناقصة", "BAD_ARGS");
            return;
        }
        new Thread(() -> {
            File dest = new File(getContext().getCacheDir(), "drive-restore.daftar");
            try {
                long total = drive.download(token, id, md5, dest);
                JSObject ret = new JSObject();
                ret.put("path", Uri.fromFile(dest).toString());
                ret.put("bytes", total);
                call.resolve(ret);
            } catch (Exception e) {
                dest.delete();
                rejectDrive(call, e);
            }
        }).start();
    }

    @PluginMethod
    public void driveDelete(final PluginCall call) {
        final String token = call.getString("token");
        final String id = call.getString("id");
        if (token == null || id == null) {
            call.reject("بيانات ناقصة", "BAD_ARGS");
            return;
        }
        new Thread(() -> {
            try {
                drive.delete(token, id);
                call.resolve();
            } catch (Exception e) {
                rejectDrive(call, e);
            }
        }).start();
    }
}
