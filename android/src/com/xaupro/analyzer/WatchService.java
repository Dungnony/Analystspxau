package com.xaupro.analyzer;

import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.Log;

/**
 * Background mode: a foreground service plus a partial wake lock keep the app process (and the
 * WebView running app.js in MainActivity) alive with the screen off, so the price stream,
 * analysis and TP/SL tracking continue and alerts still fire.
 */
public class WatchService extends Service {
    private PowerManager.WakeLock wakeLock;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        try {
            if (Build.VERSION.SDK_INT >= 34) {
                startForeground(Notifier.WATCH_ID, Notifier.watching(this), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            } else {
                startForeground(Notifier.WATCH_ID, Notifier.watching(this));
            }
        } catch (Exception e) {
            Log.w("XauPro", "startForeground", e);
            stopSelf();
            return START_NOT_STICKY;
        }
        if (wakeLock == null) {
            PowerManager pm = getSystemService(PowerManager.class);
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "XauPro:watch");
            wakeLock.setReferenceCounted(false);
            wakeLock.acquire();
        }
        // Not sticky: without the activity's WebView there is nothing to run
        return START_NOT_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        stopSelf();
    }

    @Override
    public void onDestroy() {
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        wakeLock = null;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
