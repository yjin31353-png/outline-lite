package com.jinyuchen.gang;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;

/** 读取「纲」里的带标题日记（journal=true）并同步桌面图标长按快捷方式。 */
public class JournalStore {

    public static class JournalItem {
        public final String id;
        public final String title;
        public final String preview;
        public final long updatedAt;

        public JournalItem(String id, String title, String preview, long updatedAt) {
            this.id = id;
            this.title = title;
            this.preview = preview;
            this.updatedAt = updatedAt;
        }
    }

    public static List<JournalItem> loadJournals(Context c) {
        List<JournalItem> list = new ArrayList<>();
        try {
            File f = new File(c.getFilesDir(), "docs.json");
            if (!f.exists()) return list;
            FileInputStream in = new FileInputStream(f);
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
            in.close();
            String raw = new String(bos.toByteArray(), StandardCharsets.UTF_8).trim();
            if (raw.isEmpty()) return list;

            JSONArray arr;
            if (raw.startsWith("[")) {
                arr = new JSONArray(raw);
            } else {
                JSONObject obj = new JSONObject(raw);
                arr = obj.optJSONArray("docs");
                if (arr == null) return list;
            }

            for (int i = 0; i < arr.length(); i++) {
                JSONObject d = arr.optJSONObject(i);
                if (d == null) continue;
                if (d.optBoolean("deleted", false)) continue;
                if (!d.optBoolean("journal", false)) continue;
                String id = d.optString("id", "").trim();
                if (id.isEmpty()) continue;
                String title = d.optString("title", "").trim();
                if (title.isEmpty()) title = "无标题日记";
                long ts = d.optLong("updatedAt", d.optLong("createdAt", 0L));
                String preview = extractPreview(d.optJSONArray("nodes"));
                list.add(new JournalItem(id, title, preview, ts));
            }

            Collections.sort(list, new Comparator<JournalItem>() {
                @Override
                public int compare(JournalItem a, JournalItem b) {
                    return Long.compare(b.updatedAt, a.updatedAt);
                }
            });
        } catch (Exception ignored) {
        }
        return list;
    }

    public static JournalItem findById(Context c, String id) {
        if (id == null || id.isEmpty()) return null;
        for (JournalItem item : loadJournals(c)) {
            if (id.equals(item.id)) return item;
        }
        return null;
    }

    private static String extractPreview(JSONArray nodes) {
        if (nodes == null) return "";
        for (int i = 0; i < nodes.length(); i++) {
            JSONObject n = nodes.optJSONObject(i);
            if (n == null) continue;
            String t = cleanText(n.optString("text", ""));
            if (!t.isEmpty()) {
                return t.length() > 60 ? t.substring(0, 60) + "…" : t;
            }
            String sub = extractPreview(n.optJSONArray("children"));
            if (!sub.isEmpty()) return sub;
        }
        return "";
    }

    private static String cleanText(String s) {
        if (s == null) return "";
        String cleaned = s.replaceAll("<[^>]+>", " ").replaceAll("\\s+", " ").trim();
        return cleaned;
    }

    /** 同步桌面图标长按快捷方式：配合静态「例行日记」，动态追加最近修改的 3 篇带标题日记。 */
    public static void syncAppShortcuts(Context c) {
        if (Build.VERSION.SDK_INT < 25) return;
        try {
            ShortcutManager sm = c.getSystemService(ShortcutManager.class);
            if (sm == null) return;
            ComponentName mainCmp = new ComponentName(c, MainActivity.class);
            List<ShortcutInfo> shortcuts = new ArrayList<>();

            List<JournalItem> journals = loadJournals(c);
            int max = Math.min(journals.size(), 3);
            for (int i = 0; i < max; i++) {
                JournalItem j = journals.get(i);
                Intent ji = new Intent(c, MainActivity.class);
                ji.setAction("com.jinyuchen.gang.OPEN_DOC_" + j.id);
                ji.putExtra("doc_id", j.id);
                String shortLabel = j.title.length() > 10 ? j.title.substring(0, 10) + "…" : j.title;
                shortcuts.add(new ShortcutInfo.Builder(c, "sc_j_" + j.id)
                        .setActivity(mainCmp)
                        .setShortLabel(shortLabel)
                        .setLongLabel(j.title)
                        .setIcon(Icon.createWithResource(c, R.drawable.ic_sc_journal))
                        .setIntent(ji)
                        .setRank(i + 1)
                        .build());
            }

            boolean ok = sm.setDynamicShortcuts(shortcuts);
            Log.d("GangShortcut", "syncAppShortcuts ok=" + ok + " journals=" + journals.size() + " dynamic=" + shortcuts.size());
        } catch (Exception e) {
            Log.e("GangShortcut", "syncAppShortcuts failed", e);
        }
    }
}
