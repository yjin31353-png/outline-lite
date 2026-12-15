package com.jinyuchen.gang;

import android.app.Activity;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;

public class MainActivity extends Activity {

    private static final int LIGHT_BG = 0xFFFFFDF8;
    private static final int DARK_BG = 0xFF1E1E25;

    private WebView web;
    private String pendingOpenTarget = "";

    String consumePendingOpenTarget() {
        String t = pendingOpenTarget;
        pendingOpenTarget = "";
        return t == null ? "" : t;
    }

    private void recordLaunchTarget(Intent intent) {
        if (intent == null) return;
        String docId = intent.getStringExtra("doc_id");
        if (docId != null && !docId.trim().isEmpty()) {
            pendingOpenTarget = docId.trim();
        } else if (intent.getBooleanExtra("daily", false)) {
            pendingOpenTarget = "__DAILY__";
        }
    }

    /** 系统现在是不是深色（和 App 自己选的深浅是两回事，这里只读系统） */
    static boolean isNight(Configuration c) {
        return (c.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        boolean dark = isNight(getResources().getConfiguration());

        web = new WebView(this);
        web.setBackgroundColor(dark ? DARK_BG : LIGHT_BG);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setVerticalScrollBarEnabled(false);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setTextZoom(100);
        s.setUseWideViewPort(false);
        s.setLoadWithOverviewMode(false);

        web.addJavascriptInterface(new Bridge(this, web), "Native");
        web.setWebChromeClient(new WebChromeClient());

        setContentView(web);
        applyTheme(dark ? "#1E1E25" : "#FFFDF8", dark);
        recordLaunchTarget(getIntent());
        JournalStore.syncAppShortcuts(this);
        web.loadUrl("file:///android_asset/www/index.html");
    }

    /** 网页每次切深浅都调这里：状态栏、导航栏、WebView 底色一起变 */
    void applyTheme(String bg, boolean dark) {
        int c = dark ? DARK_BG : LIGHT_BG;
        try {
            if (bg != null && bg.length() > 0) c = Color.parseColor(bg);
        } catch (Exception ignored) {
        }

        Window w = getWindow();
        w.setStatusBarColor(c);
        w.setNavigationBarColor(c);

        // 深色用浅色的图标；浅色用深色图标
        int flags = 0;
        if (!dark) {
            flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            if (Build.VERSION.SDK_INT >= 27) flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        }
        w.getDecorView().setSystemUiVisibility(flags);

        if (web != null) web.setBackgroundColor(c);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        boolean dark = isNight(newConfig);
        if (web != null) {
            web.evaluateJavascript(
                "window.__gangSystemChanged && window.__gangSystemChanged(" + dark + ")", null);
        }
        // 小部件也跟着系统深浅换一套底色
        WidgetProvider.refreshAll(this);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent == null) return;
        String docId = intent.getStringExtra("doc_id");
        if (docId != null && !docId.trim().isEmpty()) {
            pendingOpenTarget = docId.trim();
            if (web != null) {
                web.evaluateJavascript(
                        "window.__gangOpenDoc && window.__gangOpenDoc(" + org.json.JSONObject.quote(docId.trim()) + ")", null);
            }
        } else if (intent.getBooleanExtra("daily", false)) {
            pendingOpenTarget = "__DAILY__";
            if (web != null) {
                web.evaluateJavascript("window.__gangOpenDaily && window.__gangOpenDaily()", null);
            }
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        JournalStore.syncAppShortcuts(this);
        if (web != null) {
            web.evaluateJavascript("window.__gangResume && window.__gangResume()", null);
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (web != null) {
            web.evaluateJavascript("window.__gangPause && window.__gangPause()", null);
        }
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.__gangBack ? window.__gangBack() : false",
            new android.webkit.ValueCallback<String>() {
                @Override
                public void onReceiveValue(String value) {
                    if (!"true".equals(value)) MainActivity.this.finish();
                }
            });
    }
}
