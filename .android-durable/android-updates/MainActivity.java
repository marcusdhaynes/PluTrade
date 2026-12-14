package com.somniel.plutrade.android;

import android.os.Build;
import android.widget.Toast;
import com.getcapacitor.BridgeActivity;

/** An open diary always wins over an APK restart, including after pressing Home. */
public class MainActivity extends BridgeActivity {
    private boolean protectedDiary;

    @Override protected void load() {
        if (Build.VERSION.SDK_INT >= 31 && AndroidUpdatePolicy.configured()) {
            if (UpdateDistribution.FIXTURE) android.webkit.WebView.setWebContentsDebuggingEnabled(true);
            protectedDiary = AndroidUpdateGuard.enterBrowser(this);
            if (!protectedDiary) {
                Toast.makeText(this, "PluTrade is finishing an update. Open it again shortly.", Toast.LENGTH_SHORT).show();
                finish();
                return;
            }
            AndroidUpdateJob.schedule(this, false);
        }
        registerPlugin(AndroidUpdatesPlugin.class);
        super.load();
        // targetSdk 35 enforces edge-to-edge: keep web content clear of the status/navigation bars.
        android.view.View root = (android.view.View) getBridge().getWebView().getParent();
        if (root != null) {
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                int left, top, right, bottom;
                if (Build.VERSION.SDK_INT >= 30) {
                    android.graphics.Insets bars = insets.getInsets(android.view.WindowInsets.Type.systemBars());
                    left = bars.left; top = bars.top; right = bars.right; bottom = bars.bottom;
                } else {
                    left = insets.getSystemWindowInsetLeft(); top = insets.getSystemWindowInsetTop();
                    right = insets.getSystemWindowInsetRight(); bottom = insets.getSystemWindowInsetBottom();
                }
                v.setPadding(left, top, right, bottom);
                return insets;
            });
        }
    }

    @Override public void onDestroy() {
        // The diary WebView closes before its updater lease is released.
        super.onDestroy();
        if (protectedDiary && AndroidUpdateGuard.exitBrowser()) AndroidUpdateJob.schedule(this, true);
        protectedDiary = false;
    }
}
