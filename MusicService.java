package com.pda.contact;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.drawable.Icon;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

/**
 * Фоновая работа музыки: служба переднего плана с уведомлением-плеером (кнопки назад / пауза / вперёд / закрыть),
 * медиа-сессией для экрана блокировки и наушников и блокировкой сна процессора, пока играет музыка.
 * Сам звук играет в приложении (WebView), служба не даёт Android его усыпить или закрыть.
 */
public class MusicService extends Service {
    static final String CH = "pda_music";
    static final int ID = 7711;
    static final String ACT_CMD = "com.pda.contact.MUSIC_CMD";
    static volatile MusicService inst;

    private MediaSession session;
    private PowerManager.WakeLock wl;
    private String title = "S.T.A.L.K.music";
    private String artist = "";
    private boolean playing = false;
    private boolean fg = false;

    @Override
    public void onCreate() {
        super.onCreate();
        inst = this;
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel c = new NotificationChannel(CH, "Музыка", NotificationManager.IMPORTANCE_LOW);
            c.setShowBadge(false);
            c.setSound(null, null);
            ((NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE)).createNotificationChannel(c);
        }
        session = new MediaSession(this, "pda-music");
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { send("play"); }
            @Override public void onPause() { send("pause"); }
            @Override public void onSkipToNext() { send("next"); }
            @Override public void onSkipToPrevious() { send("prev"); }
            @Override public void onStop() { send("stop"); }
        });
        session.setActive(true);
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "pda:music");
        wl.setReferenceCounted(false);
    }

    @Override
    public int onStartCommand(Intent i, int flags, int startId) {
        if (i != null && "stop".equals(i.getStringExtra("op"))) {
            shutdown();
            return START_NOT_STICKY;
        }
        if (i != null) {
            apply(i.getStringExtra("title"), i.getStringExtra("artist"), i.getBooleanExtra("playing", false));
        } else {
            apply(title, artist, playing);
        }
        return START_NOT_STICKY;
    }

    private void send(String cmd) {
        Intent b = new Intent(ACT_CMD);
        b.setPackage(getPackageName());
        b.putExtra("cmd", cmd);
        sendBroadcast(b);
    }

    private PendingIntent act(String cmd, int code) {
        Intent b = new Intent(ACT_CMD);
        b.setPackage(getPackageName());
        b.putExtra("cmd", cmd);
        int fl = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        return PendingIntent.getBroadcast(this, code, b, fl);
    }

    private Notification.Action action(int icon, String label, String cmd, int code) {
        return new Notification.Action.Builder(Icon.createWithResource(this, icon), label, act(cmd, code)).build();
    }

    public synchronized void apply(String t, String a, boolean p) {
        if (t != null && t.length() > 0) title = t;
        if (a != null) artist = a;
        playing = p;
        try {
            if (playing) { if (!wl.isHeld()) wl.acquire(6 * 60 * 60 * 1000L); }
            else if (wl.isHeld()) wl.release();
        } catch (Exception e) { }
        session.setMetadata(new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, title)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, artist).build());
        session.setPlaybackState(new PlaybackState.Builder()
                .setActions(PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE
                        | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS | PlaybackState.ACTION_STOP)
                .setState(playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED, PlaybackState.PLAYBACK_POSITION_UNKNOWN, 1f)
                .build());

        Notification.Builder nb = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CH) : new Notification.Builder(this);
        int small = getResources().getIdentifier("ic_stat_pda", "drawable", getPackageName());
        nb.setSmallIcon(small != 0 ? small : android.R.drawable.ic_media_play)
                .setContentTitle(title).setContentText(artist.length() > 0 ? artist : "S.T.A.L.K.music")
                .setOngoing(playing).setOnlyAlertOnce(true).setShowWhen(false)
                .setVisibility(Notification.VISIBILITY_PUBLIC).setCategory(Notification.CATEGORY_TRANSPORT)
                .addAction(action(android.R.drawable.ic_media_previous, "Назад", "prev", 1))
                .addAction(playing ? action(android.R.drawable.ic_media_pause, "Пауза", "pause", 2) : action(android.R.drawable.ic_media_play, "Играть", "play", 3))
                .addAction(action(android.R.drawable.ic_media_next, "Вперёд", "next", 4))
                .addAction(action(android.R.drawable.ic_menu_close_clear_cancel, "Закрыть", "stop", 5))
                .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0, 1, 2));
        Intent open = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (open != null) {
            nb.setContentIntent(PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0)));
        }
        Notification n = nb.build();
        if (!fg) {
            if (Build.VERSION.SDK_INT >= 29) startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            else startForeground(ID, n);
            fg = true;
        } else {
            ((NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE)).notify(ID, n);
        }
    }

    public synchronized void shutdown() {
        try { if (wl != null && wl.isHeld()) wl.release(); } catch (Exception e) { }
        try { stopForeground(true); } catch (Exception e) { }
        fg = false;
        stopSelf();
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // приложение смахнули из недавних — звук в WebView всё равно остановится, убираем уведомление
        shutdown();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        try { if (wl != null && wl.isHeld()) wl.release(); } catch (Exception e) { }
        if (session != null) { session.setActive(false); session.release(); }
        inst = null;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
