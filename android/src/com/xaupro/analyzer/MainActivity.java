package com.xaupro.analyzer;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.Settings;
import android.util.Log;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

/**
 * Hosts the phone web app (assets/www, copied from mobile/) in a WebView and gives it what a
 * browser tab cannot have: system notifications, vibration, keep-screen-on and a foreground
 * service so the page keeps running and alerting with the screen off.
 */
public class MainActivity extends Activity {
    private static final String TAG = "XauPro";
    // Served from assets through shouldInterceptRequest, so the page has a real https origin
    // (CORS to Binance / gold-api / Gemini works, localStorage persists).
    static final String HOST = "appassets.androidplatform.net";
    private static final String START_URL = "https://" + HOST + "/index.html";
    private static final int REQ_FILE = 1;
    private static final int REQ_NOTIFY = 2;

    private KeepAliveWebView web;
    private ValueCallback<Uri[]> fileCallback;
    private volatile boolean backgroundMode = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Notifier.ensureChannels(this);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xFF0F1218);
        // Debug builds (node android/build.mjs --debug) can be inspected from chrome://inspect
        if ((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }
        web = new KeepAliveWebView(this);
        web.setBackgroundColor(0xFF0F1218);
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);

        // targetSdk 35 draws edge-to-edge on Android 15+: keep content clear of the bars and keyboard
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime());
                v.setPadding(i.left, i.top, i.right, i.bottom);
            }
            return insets;
        });

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setSupportMultipleWindows(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        if (Build.VERSION.SDK_INT >= 26) {
            // Keep the renderer important while hidden, otherwise background mode gets throttled hard
            web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        }

        // Known before the page has loaded and told us, in case the app is paused that early
        backgroundMode = prefs().getBoolean("background", false);
        web.keepAlive = backgroundMode;
        web.addJavascriptInterface(new Bridge(), "XauNative");
        web.setWebViewClient(new AssetClient());
        web.setWebChromeClient(new Chrome());

        if (savedInstanceState != null) web.restoreState(savedInstanceState);
        else web.loadUrl(START_URL);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        web.evaluateJavascript("window.dispatchEvent(new Event('xau-native-perm'))", null);
    }

    @Override
    protected void onPause() {
        super.onPause();
        // In background mode the page must keep running to watch the price. Otherwise Chromium
        // freezes the hidden page by itself; no pauseTimers(), which is process-wide and, hit
        // during the first page load, could leave the page stuck after onResume.
        if (!backgroundMode) web.onPause();
    }

    @Override
    protected void onDestroy() {
        // The page dies with the activity, so the watch service would only be an empty promise
        stopService(new Intent(this, WatchService.class));
        if (web != null) {
            web.removeJavascriptInterface("XauNative");
            web.destroy();
        }
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.__xauBack ? window.__xauBack() : false", value -> {
            if (!"true".equals(value)) moveTaskToBack(true); // keep the page alive instead of finishing
        });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE) {
            if (fileCallback != null) {
                fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
                fileCallback = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        if (requestCode == REQ_NOTIFY) {
            prefs().edit().putBoolean("notifyAsked", true).apply();
            web.evaluateJavascript("window.dispatchEvent(new Event('xau-native-perm'))", null);
        }
    }

    private SharedPreferences prefs() {
        return getSharedPreferences("xau", Context.MODE_PRIVATE);
    }

    private String notifyPermission() {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 33) {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
                return nm.areNotificationsEnabled() ? "granted" : "denied";
            }
            boolean asked = prefs().getBoolean("notifyAsked", false);
            return asked && !shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS) ? "denied" : "default";
        }
        return nm.areNotificationsEnabled() ? "granted" : "denied";
    }

    private void openAppNotificationSettings() {
        Intent i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
        startActivity(i);
    }

    /** Methods callable from app.js as window.XauNative.* (run on a binder thread). */
    private class Bridge {
        @JavascriptInterface
        public void notify(String title, String body) {
            Notifier.alert(MainActivity.this, title, body);
        }

        @JavascriptInterface
        public void vibrate(String patternJson) {
            try {
                JSONArray a = new JSONArray(patternJson);
                long[] timings = new long[a.length() + 1];
                timings[0] = 0;
                for (int i = 0; i < a.length(); i++) timings[i + 1] = a.getLong(i);
                Vibrator v = getSystemService(Vibrator.class);
                if (v != null && v.hasVibrator()) v.vibrate(VibrationEffect.createWaveform(timings, -1));
            } catch (Exception e) {
                Log.w(TAG, "vibrate", e);
            }
        }

        @JavascriptInterface
        public void keepScreenOn(boolean on) {
            runOnUiThread(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }

        @JavascriptInterface
        public void setBackground(boolean on) {
            backgroundMode = on;
            web.keepAlive = on;
            prefs().edit().putBoolean("background", on).apply();
            runOnUiThread(() -> {
                Intent svc = new Intent(MainActivity.this, WatchService.class);
                try {
                    if (on) startForegroundService(svc);
                    else stopService(svc);
                } catch (Exception e) {
                    Log.w(TAG, "watch service", e);
                }
            });
        }

        @JavascriptInterface
        public String notifyPermission() {
            return MainActivity.this.notifyPermission();
        }

        @JavascriptInterface
        public void requestNotifyPermission() {
            runOnUiThread(() -> {
                String st = MainActivity.this.notifyPermission();
                if (Build.VERSION.SDK_INT >= 33 && "default".equals(st)) {
                    requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIFY);
                } else if (!"granted".equals(st)) {
                    openAppNotificationSettings();
                }
            });
        }

        @JavascriptInterface
        public boolean isBatteryExempt() {
            PowerManager pm = getSystemService(PowerManager.class);
            return pm != null && pm.isIgnoringBatteryOptimizations(getPackageName());
        }

        @JavascriptInterface
        public void openBatterySettings() {
            runOnUiThread(() -> {
                PowerManager pm = getSystemService(PowerManager.class);
                try {
                    if (pm != null && !pm.isIgnoringBatteryOptimizations(getPackageName())) {
                        startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                                Uri.parse("package:" + getPackageName())));
                    } else {
                        startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
                    }
                } catch (Exception e) {
                    startActivity(new Intent(Settings.ACTION_SETTINGS));
                }
            });
        }

        /** Share text straight into the Zalo app; falls back to the system share sheet. */
        @JavascriptInterface
        public void shareText(String text) {
            runOnUiThread(() -> {
                Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text);
                try {
                    startActivity(new Intent(send).setPackage("com.zing.zalo"));
                } catch (Exception notInstalled) {
                    startActivity(Intent.createChooser(send, "Gửi kèo qua"));
                }
            });
        }

        /**
         * Zalo Bot API call (it sends no CORS headers, so the page cannot fetch it). Runs off the
         * UI thread and answers through window.__xauZaloCb(id, httpStatus, body).
         */
        @JavascriptInterface
        public void zaloApi(String id, String token, String method, String jsonBody) {
            if (!method.matches("sendMessage|getUpdates|getMe") || !token.matches("\\d+:[\\w-]+")) {
                deliverZalo(id, 0, "{\"ok\":false,\"description\":\"bad request\"}");
                return;
            }
            new Thread(() -> {
                int status = 0;
                String body;
                HttpURLConnection c = null;
                try {
                    c = (HttpURLConnection) new URL("https://bot-api.zaloplatforms.com/bot" + token + "/" + method).openConnection();
                    c.setRequestMethod("POST");
                    c.setConnectTimeout(15000);
                    c.setReadTimeout(40000);
                    c.setDoOutput(true);
                    c.setRequestProperty("Content-Type", "application/json");
                    try (OutputStream os = c.getOutputStream()) {
                        os.write(jsonBody.getBytes(StandardCharsets.UTF_8));
                    }
                    status = c.getResponseCode();
                    InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
                    ByteArrayOutputStream buf = new ByteArrayOutputStream();
                    if (in != null) {
                        byte[] b = new byte[8192];
                        for (int n; (n = in.read(b)) > 0; ) buf.write(b, 0, n);
                        in.close();
                    }
                    body = buf.toString("UTF-8");
                } catch (Exception e) {
                    body = "{\"ok\":false,\"description\":" + JSONObject.quote("Mạng lỗi: " + e.getMessage()) + "}";
                } finally {
                    if (c != null) c.disconnect();
                }
                deliverZalo(id, status, body);
            }).start();
        }

        /**
         * XAU/USD spot quote used to calibrate the price (no CORS headers, so the page cannot fetch
         * it). Fixed public URL; answers through window.__xauSpotCb(id, httpStatus, body).
         */
        @JavascriptInterface
        public void spotQuote(String id) {
            new Thread(() -> {
                int status = 0;
                String body = "";
                HttpURLConnection c = null;
                try {
                    c = (HttpURLConnection) new URL("https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/XAU/USD").openConnection();
                    c.setConnectTimeout(6000);
                    c.setReadTimeout(6000);
                    c.setUseCaches(false);
                    status = c.getResponseCode();
                    if (status == 200) {
                        ByteArrayOutputStream buf = new ByteArrayOutputStream();
                        try (InputStream in = c.getInputStream()) {
                            byte[] b = new byte[8192];
                            for (int n; (n = in.read(b)) > 0 && buf.size() < 262144; ) buf.write(b, 0, n);
                        }
                        body = buf.toString("UTF-8");
                    }
                } catch (Exception e) {
                    status = 0;
                } finally {
                    if (c != null) c.disconnect();
                }
                String js = "window.__xauSpotCb&&window.__xauSpotCb(" + JSONObject.quote(id) + "," + status + "," + JSONObject.quote(body) + ")";
                runOnUiThread(() -> web.evaluateJavascript(js, null));
            }).start();
        }

        private void deliverZalo(String id, int status, String body) {
            String js = "window.__xauZaloCb&&window.__xauZaloCb(" + JSONObject.quote(id) + "," + status + "," + JSONObject.quote(body) + ")";
            runOnUiThread(() -> web.evaluateJavascript(js, null));
        }
    }

    /**
     * Chromium freezes a hidden page (timers, WebSocket and fetch stop) some 20-40 s after its
     * window goes invisible, foreground service or not. In background mode the WebView is simply
     * not told that its window was hidden, so the page keeps running as if on screen.
     */
    static class KeepAliveWebView extends WebView {
        volatile boolean keepAlive = false;

        KeepAliveWebView(Context ctx) {
            super(ctx);
        }

        @Override
        protected void onWindowVisibilityChanged(int visibility) {
            if (keepAlive && visibility != VISIBLE) return;
            super.onWindowVisibilityChanged(visibility);
        }
    }

    private static final Map<String, String> MIME = new HashMap<>();

    static {
        MIME.put("html", "text/html");
        MIME.put("js", "text/javascript");
        MIME.put("css", "text/css");
        MIME.put("json", "application/json");
        MIME.put("webmanifest", "application/manifest+json");
        MIME.put("png", "image/png");
        MIME.put("svg", "image/svg+xml");
        MIME.put("ico", "image/x-icon");
    }

    private class AssetClient extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
            Uri u = req.getUrl();
            if (!HOST.equals(u.getHost())) return null;
            String path = u.getPath();
            if (path == null || path.equals("/") || path.isEmpty()) path = "/index.html";
            String ext = path.substring(path.lastIndexOf('.') + 1).toLowerCase();
            String mime = MIME.containsKey(ext) ? MIME.get(ext) : "application/octet-stream";
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-cache");
            try {
                InputStream in = getAssets().open("www" + path);
                return new WebResourceResponse(mime, "utf-8", 200, "OK", headers, in);
            } catch (IOException e) {
                return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", headers, null);
            }
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
            Uri u = req.getUrl();
            if ("xaupro".equals(u.getScheme())) {
                if ("xaupro://open-mt5".equals(u.toString()) && req.isForMainFrame() && req.hasGesture() && (START_URL.equals(view.getUrl()) || ("https://" + HOST + "/btc.html").equals(view.getUrl()))) {
                    openMetaTrader(view);
                }
                return true;
            }
            if (HOST.equals(u.getHost()) || !req.isForMainFrame()) return false;
            // Links leaving the app (ForexFactory, TradingView) open in the phone's browser
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, u));
            } catch (Exception e) {
                Log.w(TAG, "open link", e);
            }
            return true;
        }
    }

    private void openMetaTrader(WebView view) {
        final String pkg = "net.metaquotes.metatrader5";
        Intent launch = getPackageManager().getLaunchIntentForPackage(pkg);
        if (launch == null) {
            new android.app.AlertDialog.Builder(this).setMessage("Cài MetaTrader 5 chính thức để mở từ XAU Pro.")
                .setNegativeButton("Để sau", null)
                .setPositiveButton("Google Play", (dialog, which) -> {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=" + pkg)));
                    } catch (android.content.ActivityNotFoundException e) {
                        android.widget.Toast.makeText(this, "Mở Google Play và tìm MetaTrader 5.", android.widget.Toast.LENGTH_LONG).show();
                    }
                }).show();
            return;
        }
        view.evaluateJavascript("window.__xauMt5Levels ? window.__xauMt5Levels() : ''", result -> {
            if (isFinishing() || isDestroyed()) return;
            try {
                Object text = new org.json.JSONTokener(result == null ? "null" : result).nextValue();
                if (text instanceof String && !((String) text).isEmpty()) {
                    getSystemService(android.content.ClipboardManager.class).setPrimaryClip(
                        android.content.ClipData.newPlainText("Trade setup", (String) text));
                } else {
                    android.widget.Toast.makeText(this, "Mở MT5 · chưa có tín hiệu mới để sao chép.", android.widget.Toast.LENGTH_SHORT).show();
                }
            } catch (org.json.JSONException | SecurityException e) {
                android.widget.Toast.makeText(this, "Không sao chép được tín hiệu.", android.widget.Toast.LENGTH_SHORT).show();
            }
            try { startActivity(launch); }
            catch (android.content.ActivityNotFoundException e) {
                android.widget.Toast.makeText(this, "Không mở được MetaTrader 5.", android.widget.Toast.LENGTH_SHORT).show();
            }
        });
    }

    private class Chrome extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (fileCallback != null) fileCallback.onReceiveValue(null);
            fileCallback = callback;
            try {
                startActivityForResult(params.createIntent(), REQ_FILE);
            } catch (Exception e) {
                fileCallback = null;
                return false;
            }
            return true;
        }

        @Override
        public boolean onConsoleMessage(ConsoleMessage m) {
            Log.d(TAG, m.message() + " @" + m.sourceId() + ":" + m.lineNumber());
            return true;
        }
    }
}
