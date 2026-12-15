package com.jinyuchen.gang;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.GZIPInputStream;

import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/**
 * 网页 ↔ 安卓 的桥：存文档、坚果云 WebDAV 增量同步、主题与震动。
 */
public class Bridge {

    static final String PREFS = "gang";
    private static final String CLOUD_PREFS = "gang_cloud";

    private static final String DEFAULT_EMAIL = "";
    private static final String DEFAULT_PASS = "";
    private static final String DEFAULT_BASE = "https://dav.jianguoyun.com/dav/";
    private static final String DEFAULT_FOLDER = "gang";
    private static final String AI_DEFAULT_URL = "https://opencode.ai/zen/go/v1/chat/completions";
    private static final String AI_DEFAULT_KEY = "";
    private static final String AI_DEFAULT_SESSION = "";
    private static final int MAX_BODY = 32 * 1024 * 1024;

    private final MainActivity act;
    private final WebView web;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService netPool = Executors.newFixedThreadPool(2);

    Bridge(MainActivity a, WebView w) {
        act = a;
        web = w;
        ensureDefaultCloud();
    }

    private File docsFile() {
        return new File(act.getFilesDir(), "docs.json");
    }

    private File syncStateFile() {
        return new File(act.getFilesDir(), "sync_state.json");
    }

    private SharedPreferences prefs() {
        return act.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private SharedPreferences cloudPrefs() {
        return act.getSharedPreferences(CLOUD_PREFS, Context.MODE_PRIVATE);
    }

    private void ensureDefaultCloud() {
        SharedPreferences sp = cloudPrefs();
        if (!sp.contains("email")) {
            sp.edit()
                    .putString("email", DEFAULT_EMAIL)
                    .putString("pass", DEFAULT_PASS)
                    .putString("base", DEFAULT_BASE)
                    .putString("folder", DEFAULT_FOLDER)
                    .apply();
        }
    }

    private String readTextFile(File f, String fallback) {
        FileInputStream in = null;
        try {
            if (!f.exists()) return fallback;
            in = new FileInputStream(f);
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
            return new String(bos.toByteArray(), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return fallback;
        } finally {
            try { if (in != null) in.close(); } catch (Exception ignored) {}
        }
    }

    private void writeTextFile(File f, String tmpName, String content) {
        FileOutputStream out = null;
        try {
            File tmp = new File(act.getFilesDir(), tmpName);
            out = new FileOutputStream(tmp);
            out.write((content == null ? "" : content).getBytes(StandardCharsets.UTF_8));
            out.flush();
            out.close();
            out = null;
            tmp.renameTo(f);
        } catch (Exception ignored) {
        } finally {
            try { if (out != null) out.close(); } catch (Exception ignored) {}
        }
    }

    /* ---------------- 文档与同步状态存取 ---------------- */

    @JavascriptInterface
    public String loadDocs() {
        return readTextFile(docsFile(), "[]");
    }

    @JavascriptInterface
    public void saveDocs(String json) {
        writeTextFile(docsFile(), "docs.tmp", json);
        JournalStore.syncAppShortcuts(act);
        WidgetProvider.refreshAll(act);
    }

    @JavascriptInterface
    public String consumePendingOpen() {
        return act.consumePendingOpenTarget();
    }

    @JavascriptInterface
    public String loadSyncState() {
        return readTextFile(syncStateFile(), "");
    }

    @JavascriptInterface
    public void saveSyncState(String json) {
        if (json == null || json.length() == 0) {
            try { syncStateFile().delete(); } catch (Exception ignored) {}
            return;
        }
        writeTextFile(syncStateFile(), "sync_state.tmp", json);
    }

    /** 小部件上那行预览字 */
    @JavascriptInterface
    public void setPreview(final String text) {
        String t = text == null ? "" : text;
        if (t.length() > 60) t = t.substring(0, 60) + "…";
        prefs().edit().putString("preview", t).apply();
        WidgetProvider.refreshAll(act);
    }

    /* ---------------- 外观 ---------------- */

    @JavascriptInterface
    public boolean isSystemDark() {
        return MainActivity.isNight(act.getResources().getConfiguration());
    }

    /** 网页把当前主题底色和深浅递过来，状态栏/导航栏跟着变 */
    @JavascriptInterface
    public void setTheme(final String bg, final boolean dark, final String mode) {
        ui.post(new Runnable() {
            @Override
            public void run() {
                prefs().edit()
                        .putBoolean("dark", dark)
                        .putString("theme_mode", mode == null ? "auto" : mode)
                        .apply();
                act.applyTheme(bg, dark);
                WidgetProvider.refreshAll(act);
            }
        });
    }

    /* ---------------- 触感 ---------------- */

    /** 手机上的轻震动，毫秒数由网页给；太长会烦，这里封顶 40ms */
    @JavascriptInterface
    public void vibrate(int ms) {
        try {
            int d = ms <= 0 ? 10 : Math.min(ms, 40);
            Vibrator v = (Vibrator) act.getSystemService(Context.VIBRATOR_SERVICE);
            if (v == null || !v.hasVibrator()) return;
            v.vibrate(VibrationEffect.createOneShot(d, 160));
        } catch (Exception ignored) {
        }
    }

    /* ---------------- 坚果云 WebDAV ---------------- */

    private String cloudEmail() {
        return cloudPrefs().getString("email", DEFAULT_EMAIL).trim();
    }

    private String cloudPass() {
        return cloudPrefs().getString("pass", DEFAULT_PASS);
    }

    private String cloudBase() {
        String b = cloudPrefs().getString("base", DEFAULT_BASE).trim();
        if (b.isEmpty()) b = DEFAULT_BASE;
        if (!b.endsWith("/")) b += "/";
        return b;
    }

    private String cloudFolder() {
        String f = cloudPrefs().getString("folder", DEFAULT_FOLDER).trim();
        while (f.startsWith("/")) f = f.substring(1);
        while (f.endsWith("/")) f = f.substring(0, f.length() - 1);
        return f.isEmpty() ? DEFAULT_FOLDER : f;
    }

    @JavascriptInterface
    public boolean cloudConfigured() {
        return !cloudEmail().isEmpty() && !cloudPass().isEmpty();
    }

    @JavascriptInterface
    public String getCloudConfig() {
        try {
            JSONObject o = new JSONObject();
            o.put("configured", cloudConfigured());
            o.put("email", cloudEmail());
            o.put("base", cloudBase());
            o.put("folder", cloudFolder());
            o.put("hasPass", !cloudPass().isEmpty());
            return o.toString();
        } catch (Exception e) {
            return "{}";
        }
    }

    @JavascriptInterface
    public boolean configureCloud(String email, String pass, String base, String folder) {
        String e = email == null ? "" : email.trim();
        String p = (pass != null && pass.length() > 0) ? pass : cloudPass();
        String b = (base == null || base.trim().isEmpty()) ? DEFAULT_BASE : base.trim();
        String f = (folder == null || folder.trim().isEmpty()) ? DEFAULT_FOLDER : folder.trim();
        while (f.startsWith("/")) f = f.substring(1);
        while (f.endsWith("/")) f = f.substring(0, f.length() - 1);
        if (e.isEmpty() || p.isEmpty()) return false;
        if (!b.startsWith("http://") && !b.startsWith("https://")) return false;
        if (!b.endsWith("/")) b += "/";
        if (f.isEmpty()) f = DEFAULT_FOLDER;
        cloudPrefs().edit()
                .putString("email", e)
                .putString("pass", p)
                .putString("base", b)
                .putString("folder", f)
                .apply();
        return true;
    }

    @JavascriptInterface
    public void davRequest(final int id, final String method, final String relPath,
                           final String body, final String etag) {
        netPool.execute(new Runnable() {
            @Override
            public void run() {
                if ("MKCOL".equalsIgnoreCase(method)) {
                    doMkcol(id, relPath);
                } else {
                    doHttp(id, method, relPath, body, etag);
                }
            }
        });
    }

    private String authHeader() {
        String raw = cloudEmail() + ":" + cloudPass();
        return "Basic " + Base64.encodeToString(raw.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
    }

    private String fullUrl(String relPath) {
        String clean = relPath == null ? "" : relPath.trim();
        while (clean.startsWith("/")) clean = clean.substring(1);
        String root = cloudBase() + cloudFolder() + "/";
        return clean.isEmpty() ? root : (root + clean);
    }

    private void doHttp(int id, String method, String relPath, String body, String etag) {
        HttpURLConnection conn = null;
        int code = 0;
        String resp = "";
        String newEtag = "";
        String errMsg = "";
        try {
            URL url = new URL(fullUrl(relPath));
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(12000);
            conn.setReadTimeout(22000);
            conn.setRequestMethod(method);
            conn.setRequestProperty("Authorization", authHeader());
            conn.setRequestProperty("User-Agent", "GangAndroid/2.0");
            conn.setRequestProperty("Accept-Encoding", "gzip");
            if ("GET".equalsIgnoreCase(method) && etag != null && etag.length() > 0) {
                conn.setRequestProperty("If-None-Match", etag);
            }
            if ("PUT".equalsIgnoreCase(method) && etag != null && etag.length() > 0) {
                conn.setRequestProperty("If-Match", etag);
            }
            if ("PUT".equalsIgnoreCase(method)) {
                byte[] data = (body == null ? "" : body).getBytes(StandardCharsets.UTF_8);
                conn.setDoOutput(true);
                conn.setFixedLengthStreamingMode(data.length);
                conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                OutputStream os = conn.getOutputStream();
                os.write(data);
                os.flush();
                os.close();
            }

            code = conn.getResponseCode();
            String hEtag = conn.getHeaderField("ETag");
            if (hEtag != null) newEtag = hEtag;

            InputStream is = null;
            if (code >= 200 && code < 300) {
                is = conn.getInputStream();
            } else if (code != 304 && conn.getErrorStream() != null) {
                is = conn.getErrorStream();
            }
            if (is != null) {
                String enc = conn.getContentEncoding();
                if (enc != null && "gzip".equalsIgnoreCase(enc)) {
                    is = new GZIPInputStream(is);
                }
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n, total = 0;
                while ((n = is.read(buf)) > 0) {
                    total += n;
                    if (total > MAX_BODY) break;
                    bos.write(buf, 0, n);
                }
                is.close();
                resp = new String(bos.toByteArray(), StandardCharsets.UTF_8);
            }
        } catch (Exception e) {
            code = -1;
            errMsg = "连不上坚果云（" + e.getClass().getSimpleName() + "）";
        } finally {
            if (conn != null) conn.disconnect();
        }
        davCallback(id, code, resp, newEtag, errMsg);
    }

    /** Android 的 HttpURLConnection 不支持 MKCOL，走标准 SSLSocket 发一行 WebDAV MKCOL */
    private void doMkcol(int id, String relPath) {
        Socket socket = null;
        int code = -1;
        String errMsg = "";
        try {
            URL u = new URL(fullUrl(relPath));
            boolean tls = "https".equalsIgnoreCase(u.getProtocol());
            int port = u.getPort() > 0 ? u.getPort() : (tls ? 443 : 80);
            socket = tls
                    ? SSLSocketFactory.getDefault().createSocket(u.getHost(), port)
                    : new Socket(u.getHost(), port);
            socket.setSoTimeout(12000);
            if (socket instanceof SSLSocket) {
                ((SSLSocket) socket).startHandshake();
            }
            String path = u.getPath();
            if (path == null || path.isEmpty()) path = "/";
            if (!path.endsWith("/")) path += "/";
            String req = "MKCOL " + path + " HTTP/1.1\r\n" +
                    "Host: " + u.getHost() + "\r\n" +
                    "Authorization: " + authHeader() + "\r\n" +
                    "User-Agent: GangAndroid/2.0\r\n" +
                    "Content-Length: 0\r\n" +
                    "Connection: close\r\n\r\n";
            OutputStream os = socket.getOutputStream();
            os.write(req.getBytes(StandardCharsets.UTF_8));
            os.flush();
            BufferedReader br = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8));
            String line = br.readLine();
            if (line != null) {
                String[] parts = line.split(" ");
                if (parts.length >= 2) code = Integer.parseInt(parts[1]);
            }
        } catch (Exception e) {
            code = -1;
            errMsg = e.getClass().getSimpleName();
        } finally {
            if (socket != null) {
                try { socket.close(); } catch (Exception ignored) {}
            }
        }
        davCallback(id, code, "", "", errMsg);
    }

    private void davCallback(final int id, final int code, final String body,
                             final String etag, final String error) {
        final String js = "window.__gangDavCallback && window.__gangDavCallback("
                + id + "," + code + ","
                + JSONObject.quote(body == null ? "" : body) + ","
                + JSONObject.quote(etag == null ? "" : etag) + ","
                + JSONObject.quote(error == null ? "" : error) + ")";
        ui.post(new Runnable() {
            @Override
            public void run() {
                try { web.evaluateJavascript(js, null); } catch (Exception ignored) {}
            }
        });
    }

    /* ---------------- DeepSeek AI 转发 ---------------- */

    @JavascriptInterface
    public void aiRequest(final int id, final String urlStr, final String apiKey, final String body) {
        netPool.execute(new Runnable() {
            @Override
            public void run() {
                doAiHttp(id, urlStr, apiKey, body);
            }
        });
    }

    private void doAiHttp(int id, String urlStr, String apiKey, String body) {
        HttpURLConnection conn = null;
        int code = 0;
        String resp = "";
        String errMsg = "";
        try {
            String target = (urlStr != null && !urlStr.trim().isEmpty()) ? urlStr.trim() : AI_DEFAULT_URL;
            String key = (apiKey != null && !apiKey.trim().isEmpty()) ? apiKey.trim() : AI_DEFAULT_KEY;
            boolean isOpenCode = target.toLowerCase().contains("opencode.ai");

            URL url = new URL(target);
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(60000);
            conn.setRequestMethod("POST");
            conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            conn.setRequestProperty("Authorization", "Bearer " + key);
            conn.setRequestProperty("Accept-Encoding", "gzip");
            conn.setRequestProperty("User-Agent", "GangAndroid/2.0");
            if (isOpenCode) {
                conn.setRequestProperty("x-opencode-session", AI_DEFAULT_SESSION);
            }
            byte[] data = (body == null ? "{}" : body).getBytes(StandardCharsets.UTF_8);
            conn.setDoOutput(true);
            conn.setFixedLengthStreamingMode(data.length);
            OutputStream os = conn.getOutputStream();
            os.write(data);
            os.flush();
            os.close();

            code = conn.getResponseCode();
            InputStream is = (code >= 200 && code < 300) ? conn.getInputStream() : conn.getErrorStream();
            if (is != null) {
                String enc = conn.getContentEncoding();
                if (enc != null && "gzip".equalsIgnoreCase(enc)) {
                    is = new GZIPInputStream(is);
                }
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n, total = 0;
                while ((n = is.read(buf)) > 0) {
                    total += n;
                    if (total > MAX_BODY) break;
                    bos.write(buf, 0, n);
                }
                is.close();
                resp = new String(bos.toByteArray(), StandardCharsets.UTF_8);
            }
        } catch (Exception e) {
            code = -1;
            errMsg = "连不上 AI 服务（" + e.getClass().getSimpleName() + "）";
        } finally {
            if (conn != null) conn.disconnect();
        }
        aiCallback(id, code, resp, errMsg);
    }

    private void aiCallback(final int id, final int code, final String body, final String error) {
        final String js = "window.__gangAiCallback && window.__gangAiCallback("
                + id + "," + code + ","
                + JSONObject.quote(body == null ? "" : body) + ","
                + JSONObject.quote(error == null ? "" : error) + ")";
        ui.post(new Runnable() {
            @Override
            public void run() {
                try { web.evaluateJavascript(js, null); } catch (Exception ignored) {}
            }
        });
    }
}
