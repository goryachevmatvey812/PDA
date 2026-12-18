package com.pda.contact;

import android.content.res.AssetFileDescriptor;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.FileInputStream;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

/**
 * Офлайн-карта: файлы *.pmtiles лежат внутри приложения (assets/maps).
 * Плагин отдаёт JavaScript любой кусок файла по смещению. Встроенный веб-сервер Capacitor так не умеет,
 * а карте нужен произвольный доступ к файлу, чтобы читать только нужные плитки.
 */
@CapacitorPlugin(name = "OfflineMap")
public class MapPlugin extends Plugin {

    private static final Pattern NAME = Pattern.compile("^[A-Za-z0-9._-]{1,64}\\.pmtiles$");
    private static final int MAX_READ = 8 * 1024 * 1024;

    private static class F {
        AssetFileDescriptor afd;
        FileInputStream in;
        FileChannel ch;
        long start;
        long len;
    }

    private final Map<String, F> files = new ConcurrentHashMap<>();

    private synchronized F open(String name) throws Exception {
        F f = files.get(name);
        if (f != null) return f;
        if (name == null || !NAME.matcher(name).matches()) throw new IllegalArgumentException("name");
        f = new F();
        f.afd = getContext().getAssets().openFd("maps/" + name);
        f.in = f.afd.createInputStream();
        f.ch = f.in.getChannel();
        f.start = f.afd.getStartOffset();
        f.len = f.afd.getLength();
        files.put(name, f);
        return f;
    }

    @PluginMethod
    public void list(PluginCall call) {
        JSObject r = new JSObject();
        JSArray arr = new JSArray();
        try {
            String[] names = getContext().getAssets().list("maps");
            if (names != null) {
                for (String n : names) {
                    if (!NAME.matcher(n).matches()) continue;
                    try {
                        F f = open(n);
                        JSObject o = new JSObject();
                        o.put("name", n);
                        o.put("size", f.len);
                        arr.put(o);
                    } catch (Exception ignored) {
                    }
                }
            }
        } catch (Exception ignored) {
        }
        r.put("files", arr);
        call.resolve(r);
    }

    @PluginMethod
    public void read(PluginCall call) {
        try {
            String name = call.getString("file");
            long off = call.getData().getLong("offset");
            int len = call.getData().getInt("length");
            if (off < 0 || len <= 0 || len > MAX_READ) {
                call.reject("range");
                return;
            }
            F f = open(name);
            JSObject r = new JSObject();
            if (off >= f.len) {
                r.put("data", "");
                call.resolve(r);
                return;
            }
            int n = (int) Math.min((long) len, f.len - off);
            ByteBuffer bb = ByteBuffer.allocate(n);
            long pos = f.start + off;
            while (bb.hasRemaining()) {
                int k = f.ch.read(bb, pos + bb.position());
                if (k < 0) break;
            }
            r.put("data", Base64.encodeToString(bb.array(), 0, bb.position(), Base64.NO_WRAP));
            call.resolve(r);
        } catch (Exception e) {
            call.reject("read: " + e.getMessage());
        }
    }
}
