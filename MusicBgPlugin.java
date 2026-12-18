package com.pda.contact;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Мост между музыкой в приложении и фоновой службой MusicService (уведомление-плеер). */
@CapacitorPlugin(name = "MusicBg")
public class MusicBgPlugin extends Plugin {

    private BroadcastReceiver rcv;

    @Override
    public void load() {
        rcv = new BroadcastReceiver() {
            @Override
            public void onReceive(Context c, Intent i) {
                JSObject o = new JSObject();
                o.put("cmd", i.getStringExtra("cmd"));
                notifyListeners("cmd", o);
            }
        };
        IntentFilter f = new IntentFilter(MusicService.ACT_CMD);
        if (Build.VERSION.SDK_INT >= 33) getContext().registerReceiver(rcv, f, Context.RECEIVER_NOT_EXPORTED);
        else getContext().registerReceiver(rcv, f);
    }

    @PluginMethod
    public void update(PluginCall call) {
        String title = call.getString("title", "");
        String artist = call.getString("artist", "");
        boolean playing = Boolean.TRUE.equals(call.getBoolean("playing", false));
        MusicService s = MusicService.inst;
        if (s != null) {
            s.apply(title, artist, playing);
            call.resolve();
            return;
        }
        Intent i = new Intent(getContext(), MusicService.class);
        i.putExtra("title", title);
        i.putExtra("artist", artist);
        i.putExtra("playing", playing);
        try {
            if (Build.VERSION.SDK_INT >= 26) getContext().startForegroundService(i);
            else getContext().startService(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("service: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        MusicService s = MusicService.inst;
        if (s != null) s.shutdown();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        try { if (rcv != null) getContext().unregisterReceiver(rcv); } catch (Exception e) { }
        super.handleOnDestroy();
    }
}
