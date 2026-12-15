package com.jinyuchen.gang;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.List;

/** 小部件长按「编辑/设置」弹窗：选择当前小部件绑定的内容（例行日记 / 带标题的日记），或直接打开某篇带标题的日记。 */
public class WidgetConfigActivity extends Activity {

    private int appWidgetId = AppWidgetManager.INVALID_APPWIDGET_ID;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setResult(RESULT_CANCELED);

        Intent intent = getIntent();
        if (intent != null && intent.getExtras() != null) {
            appWidgetId = intent.getExtras().getInt(
                    AppWidgetManager.EXTRA_APPWIDGET_ID,
                    AppWidgetManager.INVALID_APPWIDGET_ID);
        }

        SharedPreferences sp = getSharedPreferences(Bridge.PREFS, Context.MODE_PRIVATE);
        String mode = sp.getString("theme_mode", "auto");
        boolean dark = "auto".equals(mode)
                ? ((getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES)
                : ("on".equals(mode) || sp.getBoolean("dark", false));

        int bg = dark ? 0xFF1A1A22 : 0xFFFFFDF8;
        int cardBg = dark ? 0xFF24242E : 0xFFFFFFFF;
        int border = dark ? 0xFF343444 : 0xFFE8E8F0;
        int textMain = dark ? 0xFFF0F0F6 : 0xFF17171C;
        int textSub = dark ? 0xFF9898AA : 0xFF7A7A8C;
        int accent = dark ? 0xFF8FA9F5 : 0xFF5B5BF5;

        Window w = getWindow();
        w.setStatusBarColor(bg);
        w.setNavigationBarColor(bg);
        if (!dark) {
            int flags = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            if (Build.VERSION.SDK_INT >= 27) flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            w.getDecorView().setSystemUiVisibility(flags);
        }

        String currentTarget = appWidgetId != AppWidgetManager.INVALID_APPWIDGET_ID
                ? WidgetProvider.getBoundDocId(this, appWidgetId) : "";

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(bg);
        int pad = dp(18);
        root.setPadding(pad, dp(42), pad, dp(24));

        TextView title = new TextView(this);
        title.setText("选择小部件打开的日记");
        title.setTextColor(textMain);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        root.addView(title);

        TextView sub = new TextView(this);
        sub.setText("点一下绑定到小部件；点右侧「打开」直接进入该日记");
        sub.setTextColor(textSub);
        sub.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        LinearLayout.LayoutParams subLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        subLp.topMargin = dp(4);
        subLp.bottomMargin = dp(16);
        root.addView(sub, subLp);

        ScrollView scroll = new ScrollView(this);
        LinearLayout listBox = new LinearLayout(this);
        listBox.setOrientation(LinearLayout.VERTICAL);
        scroll.addView(listBox);

        // 1. 默认项：例行日记（每日文档）
        addOptionCard(listBox, "例行日记（今日每日文档）", "点一下默认进入今天的例行日记",
                currentTarget.isEmpty(), cardBg, border, textMain, textSub, accent,
                new View.OnClickListener() {
                    @Override
                    public void onClick(View v) {
                        bindAndFinish("");
                    }
                },
                new View.OnClickListener() {
                    @Override
                    public void onClick(View v) {
                        openInApp(null);
                    }
                });

        // 2. 分组标题：带标题的日记
        TextView sec = new TextView(this);
        sec.setText("带标题的日记");
        sec.setTextColor(textSub);
        sec.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        sec.setTypeface(Typeface.DEFAULT_BOLD);
        LinearLayout.LayoutParams secLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        secLp.topMargin = dp(14);
        secLp.bottomMargin = dp(8);
        listBox.addView(sec, secLp);

        List<JournalStore.JournalItem> journals = JournalStore.loadJournals(this);
        if (journals.isEmpty()) {
            TextView empty = new TextView(this);
            empty.setText("还没有带标题的日记，先去「纲」里新建一篇日记本吧");
            empty.setTextColor(textSub);
            empty.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
            empty.setPadding(dp(4), dp(8), dp(4), dp(8));
            listBox.addView(empty);
        } else {
            for (final JournalStore.JournalItem j : journals) {
                String hint = j.preview.isEmpty() ? "暂无正文，点一下开始写" : j.preview;
                addOptionCard(listBox, j.title, hint,
                        j.id.equals(currentTarget), cardBg, border, textMain, textSub, accent,
                        new View.OnClickListener() {
                            @Override
                            public void onClick(View v) {
                                bindAndFinish(j.id);
                            }
                        },
                        new View.OnClickListener() {
                            @Override
                            public void onClick(View v) {
                                openInApp(j.id);
                            }
                        });
            }
        }

        LinearLayout.LayoutParams scrollLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f);
        root.addView(scroll, scrollLp);
        setContentView(root);
    }

    private void addOptionCard(LinearLayout parent, String titleText, String descText, boolean selected,
                               int cardBg, int borderColor, int textMain, int textSub, int accent,
                               View.OnClickListener onBind, View.OnClickListener onOpen) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(dp(14), dp(12), dp(12), dp(12));

        GradientDrawable gd = new GradientDrawable();
        gd.setColor(cardBg);
        gd.setCornerRadius(dp(14));
        gd.setStroke(dp(selected ? 2 : 1), selected ? accent : borderColor);
        row.setBackground(gd);

        LinearLayout left = new LinearLayout(this);
        left.setOrientation(LinearLayout.VERTICAL);
        left.setOnClickListener(onBind);

        TextView tvTitle = new TextView(this);
        tvTitle.setText(selected ? "✓ " + titleText : titleText);
        tvTitle.setTextColor(selected ? accent : textMain);
        tvTitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        tvTitle.setTypeface(Typeface.DEFAULT_BOLD);
        tvTitle.setMaxLines(1);
        left.addView(tvTitle);

        TextView tvDesc = new TextView(this);
        tvDesc.setText(descText);
        tvDesc.setTextColor(textSub);
        tvDesc.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        tvDesc.setMaxLines(1);
        LinearLayout.LayoutParams descLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        descLp.topMargin = dp(3);
        left.addView(tvDesc, descLp);

        row.addView(left, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        TextView openBtn = new TextView(this);
        openBtn.setText("打开");
        openBtn.setTextColor(accent);
        openBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        openBtn.setTypeface(Typeface.DEFAULT_BOLD);
        openBtn.setPadding(dp(12), dp(6), dp(12), dp(6));
        GradientDrawable btnBg = new GradientDrawable();
        btnBg.setColor(Color.argb(28, Color.red(accent), Color.green(accent), Color.blue(accent)));
        btnBg.setCornerRadius(dp(10));
        openBtn.setBackground(btnBg);
        openBtn.setOnClickListener(onOpen);
        LinearLayout.LayoutParams btnLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        btnLp.leftMargin = dp(10);
        row.addView(openBtn, btnLp);

        LinearLayout.LayoutParams rowLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        rowLp.bottomMargin = dp(10);
        parent.addView(row, rowLp);
    }

    private void bindAndFinish(String docId) {
        if (appWidgetId != AppWidgetManager.INVALID_APPWIDGET_ID) {
            WidgetProvider.setBoundDocId(this, appWidgetId, docId);
            AppWidgetManager m = AppWidgetManager.getInstance(this);
            WidgetProvider.update(this, m, appWidgetId, null);
            Intent result = new Intent();
            result.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
            setResult(RESULT_OK, result);
        }
        finish();
    }

    private void openInApp(String docId) {
        Intent i = new Intent(this, MainActivity.class);
        if (docId == null || docId.isEmpty()) {
            i.setAction("com.jinyuchen.gang.OPEN_DAILY");
            i.putExtra("daily", true);
        } else {
            i.setAction("com.jinyuchen.gang.OPEN_DOC_" + docId);
            i.putExtra("doc_id", docId);
        }
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        startActivity(i);
        finish();
    }

    private int dp(int v) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }
}
