package com.xaupro.analyzer;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;

import java.util.concurrent.atomic.AtomicInteger;

final class Notifier {
    static final String CH_SIGNALS = "signals";
    static final String CH_WATCH = "watch";
    static final int WATCH_ID = 1;
    private static final AtomicInteger NEXT_ID = new AtomicInteger(100);

    private Notifier() {}

    static void ensureChannels(Context ctx) {
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        NotificationChannel signals = new NotificationChannel(CH_SIGNALS, "Kèo & TP/SL", NotificationManager.IMPORTANCE_HIGH);
        signals.setDescription("Tín hiệu mới, khớp lệnh, chạm TP hoặc SL");
        signals.enableVibration(true);
        signals.setVibrationPattern(new long[]{0, 150, 80, 150});
        nm.createNotificationChannel(signals);
        NotificationChannel watch = new NotificationChannel(CH_WATCH, "Đang theo dõi (chạy nền)", NotificationManager.IMPORTANCE_LOW);
        watch.setDescription("Thông báo cố định khi bật chế độ chạy nền");
        watch.setShowBadge(false);
        nm.createNotificationChannel(watch);
    }

    static PendingIntent openApp(Context ctx) {
        Intent i = new Intent(ctx, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(ctx, 0, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    static void alert(Context ctx, String title, String body) {
        Notification n = new Notification.Builder(ctx, CH_SIGNALS)
                .setSmallIcon(R.drawable.ic_stat)
                .setColor(0xFFF5B400)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setCategory(Notification.CATEGORY_ALARM)
                .setAutoCancel(true)
                .setContentIntent(openApp(ctx))
                .build();
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        int id = NEXT_ID.getAndIncrement();
        if (id > 140) NEXT_ID.set(100); // keep at most ~40 alerts in the shade
        nm.notify(id, n);
    }

    static Notification watching(Context ctx) {
        return new Notification.Builder(ctx, CH_WATCH)
                .setSmallIcon(R.drawable.ic_stat)
                .setColor(0xFFF5B400)
                .setContentTitle("Đang theo dõi XAUUSD")
                .setContentText("Sẽ báo khi có kèo mới hoặc lệnh chạm TP/SL")
                .setOngoing(true)
                .setContentIntent(openApp(ctx))
                .build();
    }
}
