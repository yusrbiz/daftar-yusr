package com.yaserh.daftar;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * الاتصال بمجلد التطبيق المخفي في Google Drive الخاص بالمستخدم.
 * - الرفع «قابل للاستئناف»: إذا انقطع الإنترنت يُكمل من حيث توقف، ويصلح للنسخ الكبيرة (أكثر من 5 ميغابايت)
 * - بعد الرفع تُقارَن بصمة الملف وحجمه عند Google بالملف على الجوال، فلا تُعلن نسخة ناقصة أنها ناجحة
 * - عند التنزيل تُفحص البصمة أيضًا قبل الاسترجاع
 * لا تعتمد هذه الفئة على أندرويد، فيمكن اختبارها على الكمبيوتر.
 */
final class DriveApi {

    static final class HttpError extends Exception {
        final int code;
        HttpError(int code, String body) { super("HTTP " + code + " " + body); this.code = code; }
    }

    static final class VerifyError extends Exception {
        VerifyError(String m) { super(m); }
    }

    private static final int SESSIONS = 3;
    private static final int TRIES = 6;

    private final String base;
    private final long pause;

    DriveApi() { this("https://www.googleapis.com", 1500); }
    DriveApi(String base, long pause) { this.base = base; this.pause = pause; }

    // ---------- أدوات ----------
    private HttpURLConnection open(String method, String url, String token) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setRequestMethod(method);
        c.setConnectTimeout(20000);
        c.setReadTimeout(120000);
        c.setInstanceFollowRedirects(false);
        if (token != null) c.setRequestProperty("Authorization", "Bearer " + token);
        return c;
    }

    private static String readAll(InputStream in) throws IOException {
        if (in == null) return "";
        try (InputStream s = in) {
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = s.read(buf)) > 0) bo.write(buf, 0, n);
            return bo.toString("UTF-8");
        }
    }

    private static String enc(String s) throws IOException {
        return URLEncoder.encode(s, "UTF-8").replace("+", "%20");
    }

    static String md5(File f) throws Exception {
        MessageDigest d = MessageDigest.getInstance("MD5");
        try (InputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) d.update(buf, 0, n);
        }
        StringBuilder sb = new StringBuilder();
        for (byte b : d.digest()) sb.append(String.format(java.util.Locale.US, "%02x", b));
        return sb.toString();
    }

    private void waitBefore(int attempt) {
        try { Thread.sleep(pause * (1L << Math.min(attempt - 1, 4))); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
    }

    /** خطأ مؤقت عند Google يستحق إعادة المحاولة */
    private static boolean temporary(int code, String body) {
        return code >= 500 || code == 429 || code == 408 || (code == 403 && (body.contains("ateLimitExceeded")));
    }

    private String text(String method, String url, String token) throws Exception {
        for (int i = 1; ; i++) {
            HttpURLConnection c = open(method, url, token);
            try {
                int code = c.getResponseCode();
                String body = readAll(code >= 400 ? c.getErrorStream() : c.getInputStream());
                if (code < 300) return body;
                if (i >= 3 || !temporary(code, body)) throw new HttpError(code, body);
            } finally {
                c.disconnect();
            }
            waitBefore(i);
        }
    }

    // ---------- الحساب والقائمة ----------
    String email(String token) throws Exception {
        JSONObject about = new JSONObject(text("GET", base + "/drive/v3/about?fields=" + enc("user(emailAddress)"), token));
        JSONObject u = about.optJSONObject("user");
        return u == null ? "" : u.optString("emailAddress", "");
    }

    JSONArray list(String token) throws Exception {
        String url = base + "/drive/v3/files?spaces=appDataFolder&pageSize=200&orderBy=" + enc("createdTime desc") + "&fields=" + enc("files(id,name,size,createdTime,md5Checksum)");
        JSONArray a = new JSONObject(text("GET", url, token)).optJSONArray("files");
        return a == null ? new JSONArray() : a;
    }

    void delete(String token, String id) throws Exception {
        try {
            text("DELETE", base + "/drive/v3/files/" + enc(id), token);
        } catch (HttpError e) {
            if (e.code != 404) throw e; // محذوف مسبقًا
        }
    }

    // ---------- الرفع ----------
    /** يرفع الملف ويتحقق منه، ويعيد بيانات الملف عند Google */
    JSONObject upload(String token, File f, String name) throws Exception {
        final long total = f.length();
        final String md5 = md5(f);
        Exception last = null;
        for (int s = 0; s < SESSIONS; s++) {
            String session;
            try {
                session = start(token, name, total);
            } catch (HttpError e) {
                if (!temporary(e.code, String.valueOf(e.getMessage())) || s == SESSIONS - 1) throw e;
                last = e;
                waitBefore(s + 1);
                continue;
            } catch (IOException e) {
                if (s == SESSIONS - 1) throw e;
                last = e;
                waitBefore(s + 1);
                continue;
            }
            long from = 0;
            for (int i = 1; i <= TRIES; i++) {
                try {
                    if (i > 1) {
                        waitBefore(i - 1);
                        Object st = status(session, total);
                        if (st == null) break; // انتهت الجلسة: نبدأ من جديد
                        if (st instanceof JSONObject) return verified(token, (JSONObject) st, total, md5);
                        from = (Long) st;
                    }
                    JSONObject done = send(session, f, from, total);
                    if (done != null) return verified(token, done, total, md5);
                } catch (HttpError e) {
                    last = e;
                    break; // خطأ يبطل الجلسة: جلسة جديدة
                } catch (IOException e) {
                    last = e; // انقطاع: نسأل Google كم وصل ثم نكمل
                }
            }
        }
        throw last != null ? last : new IOException("upload incomplete");
    }

    private String start(String token, String name, long total) throws Exception {
        JSONObject meta = new JSONObject();
        meta.put("name", name);
        meta.put("parents", new JSONArray().put("appDataFolder"));
        byte[] body = meta.toString().getBytes(StandardCharsets.UTF_8);
        HttpURLConnection c = open("POST", base + "/upload/drive/v3/files?uploadType=resumable&fields=" + enc("id,name,size,md5Checksum"), token);
        try {
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
            c.setRequestProperty("X-Upload-Content-Type", "application/octet-stream");
            c.setRequestProperty("X-Upload-Content-Length", String.valueOf(total));
            c.setFixedLengthStreamingMode(body.length);
            try (OutputStream out = c.getOutputStream()) { out.write(body); }
            int code = c.getResponseCode();
            if (code >= 300) throw new HttpError(code, readAll(c.getErrorStream()));
            String loc = c.getHeaderField("Location");
            if (loc == null || loc.isEmpty()) throw new IOException("no upload session");
            return loc;
        } finally {
            c.disconnect();
        }
    }

    /** يرسل الملف من الموضع from. يعيد بيانات الملف عند الاكتمال، أو null إذا لزم الاستئناف */
    private JSONObject send(String session, File f, long from, long total) throws Exception {
        HttpURLConnection c = open("PUT", session, null);
        try {
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/octet-stream");
            if (from > 0) c.setRequestProperty("Content-Range", "bytes " + from + "-" + (total - 1) + "/" + total);
            c.setFixedLengthStreamingMode(total - from);
            try (InputStream in = new FileInputStream(f); OutputStream out = c.getOutputStream()) {
                long skip = from;
                while (skip > 0) {
                    long k = in.skip(skip);
                    if (k <= 0) throw new IOException("skip");
                    skip -= k;
                }
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                out.flush();
            }
            return finish(c);
        } finally {
            c.disconnect();
        }
    }

    private JSONObject finish(HttpURLConnection c) throws Exception {
        int code = c.getResponseCode();
        if (code == 200 || code == 201) return new JSONObject(readAll(c.getInputStream()));
        if (code == 308) return null;
        String body = readAll(c.getErrorStream());
        if (temporary(code, body)) return null;
        throw new HttpError(code, body);
    }

    /** كم وصل من الملف؟ يعيد Long (الموضع التالي)، أو JSONObject إذا اكتمل، أو null إذا انتهت الجلسة */
    private Object status(String session, long total) throws Exception {
        HttpURLConnection c = open("PUT", session, null);
        try {
            c.setDoOutput(true);
            c.setRequestProperty("Content-Range", "bytes */" + total);
            c.setFixedLengthStreamingMode(0);
            c.getOutputStream().close();
            int code = c.getResponseCode();
            if (code == 200 || code == 201) return new JSONObject(readAll(c.getInputStream()));
            if (code == 308) {
                String r = c.getHeaderField("Range"); // bytes=0-12345
                int i = r == null ? -1 : r.lastIndexOf('-');
                long next = i < 0 ? 0L : Long.parseLong(r.substring(i + 1).trim()) + 1;
                return next >= total ? (Object) 0L : (Object) next;
            }
            String body = readAll(c.getErrorStream());
            if (temporary(code, body)) throw new IOException("HTTP " + code);
            return null;
        } finally {
            c.disconnect();
        }
    }

    private JSONObject verified(String token, JSONObject done, long total, String md5) throws Exception {
        String id = done.optString("id", "");
        String got = done.optString("md5Checksum", "");
        long size = done.optLong("size", -1);
        if (id.isEmpty() || (size >= 0 && size != total) || (!got.isEmpty() && !got.equalsIgnoreCase(md5))) {
            if (!id.isEmpty()) { try { delete(token, id); } catch (Exception ignore) { } }
            throw new VerifyError("uploaded copy differs");
        }
        return done;
    }

    // ---------- التنزيل ----------
    /** ينزّل الملف إلى dest ويتحقق من حجمه وبصمته (إن عُرفت) */
    long download(String token, String id, String md5, File dest) throws Exception {
        Exception last = null;
        for (int i = 1; i <= 3; i++) {
            if (i > 1) waitBefore(i - 1);
            HttpURLConnection c = open("GET", base + "/drive/v3/files/" + enc(id) + "?alt=media", token);
            try {
                c.setRequestProperty("Accept-Encoding", "identity");
                int code = c.getResponseCode();
                if (code >= 300) {
                    String body = readAll(c.getErrorStream());
                    HttpError e = new HttpError(code, body);
                    if (!temporary(code, body)) throw e;
                    last = e;
                    continue;
                }
                String len = c.getHeaderField("Content-Length");
                long expected = len == null ? -1 : Long.parseLong(len.trim());
                long got = 0;
                try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(dest)) {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) > 0) { out.write(buf, 0, n); got += n; }
                    out.flush();
                }
                if (expected >= 0 && got != expected) throw new IOException("incomplete download");
                if (md5 != null && !md5.isEmpty() && !md5.equalsIgnoreCase(md5(dest))) throw new IOException("downloaded copy differs");
                return got;
            } catch (IOException e) {
                last = e;
            } finally {
                c.disconnect();
            }
        }
        throw last;
    }
}
