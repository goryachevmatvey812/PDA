package com.pda.contact;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.PowerManager;
import android.provider.Settings;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.android.gms.nearby.Nearby;
import com.google.android.gms.nearby.connection.AdvertisingOptions;
import com.google.android.gms.nearby.connection.ConnectionInfo;
import com.google.android.gms.nearby.connection.ConnectionLifecycleCallback;
import com.google.android.gms.nearby.connection.ConnectionResolution;
import com.google.android.gms.nearby.connection.ConnectionsClient;
import com.google.android.gms.nearby.connection.DiscoveredEndpointInfo;
import com.google.android.gms.nearby.connection.DiscoveryOptions;
import com.google.android.gms.nearby.connection.EndpointDiscoveryCallback;
import com.google.android.gms.nearby.connection.Payload;
import com.google.android.gms.nearby.connection.PayloadCallback;
import com.google.android.gms.nearby.connection.PayloadTransferUpdate;
import com.google.android.gms.nearby.connection.Strategy;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Рация PDA-Contact: связь телефон-телефон без интернета (Bluetooth / Wi-Fi Direct)
 * через Google Nearby Connections, стратегия P2P_CLUSTER (сеть-«облако»).
 * Пересылку по цепочке (ретрансляцию) делает JavaScript (mesh.js).
 */
@CapacitorPlugin(
    name = "Mesh",
    permissions = {
        @Permission(alias = "loc", strings = { Manifest.permission.ACCESS_FINE_LOCATION }),
        @Permission(alias = "bt", strings = {
            "android.permission.BLUETOOTH_ADVERTISE",
            "android.permission.BLUETOOTH_CONNECT",
            "android.permission.BLUETOOTH_SCAN"
        }),
        @Permission(alias = "wifi", strings = { "android.permission.NEARBY_WIFI_DEVICES" })
    }
)
public class MeshPlugin extends Plugin {

    private static final String SERVICE = "com.pda.contact.mesh";
    private static final long PENDING_TTL = 30000;
    private static final long TICK = 10000;

    private ConnectionsClient client;
    private String myName = "";
    private volatile boolean running = false;
    private final Set<String> peers = ConcurrentHashMap.newKeySet();
    private final Map<String, Long> pending = new ConcurrentHashMap<>();
    private final Map<String, String> found = new ConcurrentHashMap<>();
    private final Handler handler = new Handler(Looper.getMainLooper());

    private boolean has(String p) {
        return ContextCompat.checkSelfPermission(getContext(), p) == PackageManager.PERMISSION_GRANTED;
    }

    private List<String> missingAliases() {
        List<String> need = new ArrayList<>();
        int sdk = Build.VERSION.SDK_INT;
        if (sdk <= 32 && !has(Manifest.permission.ACCESS_FINE_LOCATION)) need.add("loc");
        if (sdk >= 31 && !(has("android.permission.BLUETOOTH_ADVERTISE")
            && has("android.permission.BLUETOOTH_CONNECT")
            && has("android.permission.BLUETOOTH_SCAN"))) need.add("bt");
        if (sdk >= 33 && !has("android.permission.NEARBY_WIFI_DEVICES")) need.add("wifi");
        return need;
    }

    private JSObject status() {
        JSObject o = new JSObject();
        o.put("running", running);
        o.put("peers", peers.size());
        return o;
    }

    @PluginMethod
    public void start(PluginCall call) {
        List<String> need = missingAliases();
        if (need.isEmpty()) {
            begin(call);
        } else {
            requestPermissionForAliases(need.toArray(new String[0]), call, "permsDone");
        }
    }

    @PermissionCallback
    private void permsDone(PluginCall call) {
        if (missingAliases().isEmpty()) begin(call);
        else call.reject("Нет разрешений для рации");
    }

    private void begin(PluginCall call) {
        if (running) {
            call.resolve(status());
            return;
        }
        try {
            client = Nearby.getConnectionsClient(getContext());
        } catch (Throwable t) {
            call.reject("Нужны сервисы Google Play");
            return;
        }
        myName = Long.toString(Math.abs(new Random().nextLong()), 36);
        running = true;
        peers.clear();
        pending.clear();
        found.clear();

        client.startAdvertising(
            myName, SERVICE, lifecycle,
            new AdvertisingOptions.Builder().setStrategy(Strategy.P2P_CLUSTER).build()
        ).addOnFailureListener(e -> emitError("advertise: " + e.getMessage()));

        client.startDiscovery(
            SERVICE, discovery,
            new DiscoveryOptions.Builder().setStrategy(Strategy.P2P_CLUSTER).build()
        ).addOnFailureListener(e -> emitError("discover: " + e.getMessage()));

        handler.removeCallbacks(tick);
        handler.postDelayed(tick, TICK);
        call.resolve(status());
    }

    // Просит снять ограничение батареи, чтобы уведомления и определение места не «засыпали»
    @PluginMethod
    public void batteryOpt(PluginCall call) {
        JSObject r = new JSObject();
        try {
            Context c = getContext();
            PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
            boolean ignoring = pm != null && pm.isIgnoringBatteryOptimizations(c.getPackageName());
            r.put("ignoring", ignoring);
            if (!ignoring) {
                Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                i.setData(Uri.parse("package:" + c.getPackageName()));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                c.startActivity(i);
            }
        } catch (Throwable t) {
            try {
                Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                i.setData(Uri.parse("package:" + getContext().getPackageName()));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i);
            } catch (Throwable ignored) {}
        }
        call.resolve(r);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        stopAll();
        call.resolve(status());
    }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(status());
    }

    @PluginMethod
    public void send(PluginCall call) {
        String data = call.getString("data");
        String target = call.getString("target");
        String except = call.getString("except");
        JSObject r = new JSObject();
        if (!running || client == null || data == null) {
            r.put("sent", 0);
            call.resolve(r);
            return;
        }
        List<String> to = new ArrayList<>();
        if (target != null) {
            if (peers.contains(target)) to.add(target);
        } else {
            for (String p : peers) if (!p.equals(except)) to.add(p);
        }
        if (!to.isEmpty()) {
            client.sendPayload(to, Payload.fromBytes(data.getBytes(StandardCharsets.UTF_8)));
        }
        r.put("sent", to.size());
        call.resolve(r);
    }

    private void stopAll() {
        running = false;
        handler.removeCallbacks(tick);
        if (client != null) {
            try { client.stopAdvertising(); } catch (Throwable ignored) {}
            try { client.stopDiscovery(); } catch (Throwable ignored) {}
            try { client.stopAllEndpoints(); } catch (Throwable ignored) {}
        }
        peers.clear();
        pending.clear();
        found.clear();
    }

    @Override
    protected void handleOnDestroy() {
        stopAll();
        super.handleOnDestroy();
    }

    private void emitError(String m) {
        JSObject o = new JSObject();
        o.put("message", m);
        notifyListeners("error", o);
    }

    private void emitPeer(String id, boolean up) {
        JSObject o = new JSObject();
        o.put("id", id);
        o.put("up", up);
        o.put("count", peers.size());
        notifyListeners("peer", o);
    }

    // Периодически повторяем попытки соединиться с найденными, но не подключёнными устройствами.
    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            if (!running) return;
            long now = System.currentTimeMillis();
            for (Map.Entry<String, Long> e : pending.entrySet()) {
                if (now - e.getValue() > PENDING_TTL) pending.remove(e.getKey());
            }
            for (Map.Entry<String, String> e : found.entrySet()) tryConnect(e.getKey(), e.getValue());
            handler.postDelayed(this, TICK);
        }
    };

    // Соединение начинает устройство с меньшим именем: так два телефона не запрашивают друг друга одновременно.
    private void tryConnect(String id, String name) {
        if (!running || client == null) return;
        if (peers.contains(id) || pending.containsKey(id)) return;
        if (myName.compareTo(name) >= 0) return;
        pending.put(id, System.currentTimeMillis());
        client.requestConnection(myName, id, lifecycle)
            .addOnFailureListener(e -> pending.remove(id));
    }

    private final EndpointDiscoveryCallback discovery = new EndpointDiscoveryCallback() {
        @Override
        public void onEndpointFound(String id, DiscoveredEndpointInfo info) {
            found.put(id, info.getEndpointName());
            tryConnect(id, info.getEndpointName());
        }

        @Override
        public void onEndpointLost(String id) {
            found.remove(id);
        }
    };

    private final ConnectionLifecycleCallback lifecycle = new ConnectionLifecycleCallback() {
        @Override
        public void onConnectionInitiated(String id, ConnectionInfo info) {
            pending.put(id, System.currentTimeMillis());
            if (client != null) client.acceptConnection(id, payloads);
        }

        @Override
        public void onConnectionResult(String id, ConnectionResolution result) {
            pending.remove(id);
            if (result.getStatus().isSuccess()) {
                peers.add(id);
                emitPeer(id, true);
            }
        }

        @Override
        public void onDisconnected(String id) {
            pending.remove(id);
            if (peers.remove(id)) emitPeer(id, false);
        }
    };

    private final PayloadCallback payloads = new PayloadCallback() {
        @Override
        public void onPayloadReceived(String id, Payload payload) {
            if (payload.getType() != Payload.Type.BYTES) return;
            byte[] b = payload.asBytes();
            if (b == null) return;
            JSObject o = new JSObject();
            o.put("data", new String(b, StandardCharsets.UTF_8));
            o.put("from", id);
            notifyListeners("message", o);
        }

        @Override
        public void onPayloadTransferUpdate(String id, PayloadTransferUpdate update) {}
    };
}
