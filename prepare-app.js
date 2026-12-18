// Готовит файлы приложения. Запускается из GitHub Actions:
//   node prepare-app.js web      - собирает папку www (локальные копии библиотек)
//   node prepare-app.js android  - добавляет разрешения и иконку в Android-проект
const fs = require("fs");
const path = require("path");
const phase = process.argv[2];
const rm = (p) => fs.rmSync(p, { recursive: true, force: true });

if (phase === "web") {
  rm("www");
  fs.mkdirSync("www/lib", { recursive: true });
  for (const f of ["index.html", "firebase-config.js", "mesh.js", "extras.js", "rep.js", "lock.js", "tube.js", "music.js", "pg.js", "offlinemap.js", "manifest.json", "icon-192.png", "icon-512.png"]) {
    fs.copyFileSync(f, path.join("www", f));
  }
  for (const f of ["firebase-app-compat.js", "firebase-auth-compat.js", "firebase-firestore-compat.js"]) {
    fs.copyFileSync("node_modules/firebase/" + f, "www/lib/" + f);
  }
  fs.copyFileSync("node_modules/leaflet/dist/leaflet.js", "www/lib/leaflet.js");
  fs.copyFileSync("node_modules/pmtiles/dist/pmtiles.js", "www/lib/pmtiles.js");
  fs.copyFileSync("node_modules/protomaps-leaflet/dist/protomaps-leaflet.js", "www/lib/protomaps-leaflet.js");
  fs.copyFileSync("node_modules/leaflet/dist/leaflet.css", "www/lib/leaflet.css");
  let h = fs.readFileSync("www/index.html", "utf8");
  h = h
    .replace("https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css", "lib/leaflet.css")
    .replace("https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js", "lib/leaflet.js")
    .replace("https://cdn.jsdelivr.net/npm/pmtiles@4.5.0/dist/pmtiles.js", "lib/pmtiles.js")
    .replace("https://cdn.jsdelivr.net/npm/protomaps-leaflet@5.1.0/dist/protomaps-leaflet.js", "lib/protomaps-leaflet.js")
    .replace(/https:\/\/www\.gstatic\.com\/firebasejs\/10\.12\.2\//g, "lib/");
  fs.writeFileSync("www/index.html", h);
  console.log("www готова");
} else if (phase === "android") {
  // Файл Firebase для push-уведомлений (по желанию)
  if (fs.existsSync("google-services.json")) fs.copyFileSync("google-services.json", "android/app/google-services.json");
  const mf = "android/app/src/main/AndroidManifest.xml";
  let m = fs.readFileSync(mf, "utf8");
  let add = "";
  // Разрешения приложения и рации (Bluetooth / Wi-Fi Direct без интернета)
  for (const p of ["ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION", "FOREGROUND_SERVICE", "FOREGROUND_SERVICE_LOCATION", "FOREGROUND_SERVICE_MEDIA_PLAYBACK", "WAKE_LOCK", "RECORD_AUDIO", "MODIFY_AUDIO_SETTINGS", "REQUEST_IGNORE_BATTERY_OPTIMIZATIONS", "POST_NOTIFICATIONS", "CAMERA", "VIBRATE",
    "BLUETOOTH_ADVERTISE", "BLUETOOTH_CONNECT", "BLUETOOTH_SCAN", "NEARBY_WIFI_DEVICES", "ACCESS_WIFI_STATE", "CHANGE_WIFI_STATE", "ACCESS_NETWORK_STATE", "CHANGE_NETWORK_STATE"]) {
    if (!m.includes('android.permission.' + p + '"')) add += '    <uses-permission android:name="android.permission.' + p + '" />\n';
  }
  for (const p of ["BLUETOOTH", "BLUETOOTH_ADMIN"]) {
    if (!m.includes('android.permission.' + p + '"')) add += '    <uses-permission android:name="android.permission.' + p + '" android:maxSdkVersion="30" />\n';
  }
  m = m.replace("</manifest>", add + "</manifest>");
  if (!m.includes("screenOrientation")) m = m.replace("<activity", '<activity android:screenOrientation="sensorLandscape"');
  // Музыка в фоне: служба переднего плана с уведомлением-плеером
  if (!m.includes("MusicService")) m = m.replace("</application>", '    <service android:name=".MusicService" android:exported="false" android:foregroundServiceType="mediaPlayback" />\n    </application>');
  fs.writeFileSync(mf, m);
  // Рация: нативный плагин, регистрация в MainActivity и зависимость Google Nearby
  const javaDir = "android/app/src/main/java/com/pda/contact/";
  fs.mkdirSync(javaDir, { recursive: true });
  fs.copyFileSync("MeshPlugin.java", javaDir + "MeshPlugin.java");
  fs.copyFileSync("MapPlugin.java", javaDir + "MapPlugin.java");
  fs.copyFileSync("MusicService.java", javaDir + "MusicService.java");
  fs.copyFileSync("MusicBgPlugin.java", javaDir + "MusicBgPlugin.java");
  fs.writeFileSync(javaDir + "MainActivity.java",
    "package com.pda.contact;\n\n" +
    "import android.os.Bundle;\n" +
    "import com.getcapacitor.BridgeActivity;\n\n" +
    "public class MainActivity extends BridgeActivity {\n" +
    "    @Override\n" +
    "    public void onCreate(Bundle savedInstanceState) {\n" +
    "        registerPlugin(MeshPlugin.class);\n" +
    "        registerPlugin(MapPlugin.class);\n" +
    "        registerPlugin(MusicBgPlugin.class);\n" +
    "        super.onCreate(savedInstanceState);\n" +
    "    }\n" +
    "}\n");
  const gf = "android/app/build.gradle";
  let g = fs.readFileSync(gf, "utf8");
  // Офлайн-карта: файлы кладём в assets без сжатия, чтобы читать их кусками
  if (fs.existsSync("mapdata")) {
    const ad = "android/app/src/main/assets/maps/";
    fs.mkdirSync(ad, { recursive: true });
    let n = 0;
    for (const f of fs.readdirSync("mapdata").filter((x) => x.endsWith(".pmtiles"))) { fs.copyFileSync("mapdata/" + f, ad + f); n++; }
    console.log("Файлов карты в приложении:", n);
    if (n && !g.includes("noCompress")) g = g.replace(/^android\s*\{/m, "android {\n    androidResources { noCompress 'pmtiles' }");
  } else console.log("Офлайн-карты нет: приложение будет использовать онлайн-карту");
  if (!g.includes("play-services-nearby")) {
    if (!/^dependencies\s*\{/m.test(g)) { console.error("В build.gradle не найден блок dependencies"); process.exit(1); }
    g = g.replace(/^dependencies\s*\{/m, "dependencies {\n    implementation 'com.google.android.gms:play-services-nearby:19.3.0'");
    fs.writeFileSync(gf, g);
  }
  // Значок и канал уведомлений (иначе в строке состояния виден белый квадрат)
  const res = "android/app/src/main/res/";
  fs.mkdirSync(res + "drawable", { recursive: true });
  fs.writeFileSync(res + "drawable/ic_stat_pda.xml",
    '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">\n' +
    '  <path android:fillColor="#FFFFFFFF" android:pathData="M20,2H4C2.9,2 2,2.9 2,4v18l4,-4h14c1.1,0 2,-0.9 2,-2V4C22,2.9 21.1,2 20,2z"/>\n</vector>\n');
  fs.mkdirSync(res + "values", { recursive: true });
  fs.writeFileSync(res + "values/pda_colors.xml", '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n  <color name="pda_accent">#C4A032</color>\n</resources>\n');
  let mf2 = fs.readFileSync(mf, "utf8");
  if (!mf2.includes("default_notification_icon")) {
    mf2 = mf2.replace("</application>",
      '    <meta-data android:name="com.google.firebase.messaging.default_notification_icon" android:resource="@drawable/ic_stat_pda" />\n' +
      '    <meta-data android:name="com.google.firebase.messaging.default_notification_color" android:resource="@color/pda_accent" />\n' +
      '    <meta-data android:name="com.google.firebase.messaging.default_notification_channel_id" android:value="pda" />\n  </application>');
    fs.writeFileSync(mf, mf2);
  }
  // иконка приложения
  rm(res + "mipmap-anydpi-v26");
  for (const d of fs.readdirSync(res).filter((x) => x.startsWith("mipmap-"))) {
    for (const n of ["ic_launcher.png", "ic_launcher_round.png", "ic_launcher_foreground.png"]) {
      fs.copyFileSync("icon-192.png", res + d + "/" + n);
    }
  }
  console.log("Android-проект подготовлен");
} else {
  console.error("Укажите web или android");
  process.exit(1);
}
