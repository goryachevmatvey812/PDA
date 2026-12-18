// Готовит карту для работы без интернета. Запускается в GitHub Actions перед сборкой приложения.
// Читает map-config.json, вырезает нужную территорию из ежедневной сборки Protomaps (pmtiles extract)
// и складывает файлы в папку mapdata/. Дальше prepare-app.js кладёт их внутрь APK.
const fs = require("fs");
const cp = require("child_process");
const cfg = JSON.parse(fs.readFileSync("map-config.json", "utf8"));
const MAXMB = cfg.maxTotalMB || 450;
const run = (c) => cp.execSync(c, { stdio: "inherit" });

async function head(url) {
  try {
    const r = await fetch(url, { method: "HEAD" });
    if (r.ok) return true;
    const g = await fetch(url, { headers: { Range: "bytes=0-1" } });
    return g.ok;
  } catch (e) { return false; }
}
async function sourceUrl() {
  if (cfg.source) return cfg.source;
  for (let i = 0; i < 8; i++) {
    const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10).replace(/-/g, "");
    const u = "https://build.protomaps.com/" + d + ".pmtiles";
    if (await head(u)) { console.log("Сборка Protomaps:", u); return u; }
  }
  throw new Error("Не нашли свежую сборку Protomaps. Укажите свой файл в map-config.json (source).");
}
async function getCli() {
  const rel = await (await fetch("https://api.github.com/repos/protomaps/go-pmtiles/releases/latest", { headers: { "User-Agent": "pda-build" } })).json();
  const a = (rel.assets || []).find((x) => /Linux_x86_64\.tar\.gz$/.test(x.name));
  if (!a) throw new Error("Не нашли pmtiles для Linux");
  const buf = Buffer.from(await (await fetch(a.browser_download_url)).arrayBuffer());
  fs.writeFileSync("pmtiles.tgz", buf);
  fs.mkdirSync("pmtools", { recursive: true });
  run("tar -xzf pmtiles.tgz -C pmtools");
  return "./pmtools/pmtiles";
}
const mb = (f) => fs.statSync(f).size / 1048576;

(async () => {
  fs.rmSync("mapdata", { recursive: true, force: true });
  fs.mkdirSync("mapdata", { recursive: true });
  const src = await sourceUrl();
  const cli = await getCli();
  const ext = (out, bbox, maxzoom) => run(`${cli} extract "${src}" "${out}" --bbox=${bbox} --maxzoom=${maxzoom} --download-threads=8`);

  // основа: страна целиком; если файл получился слишком большим, уменьшаем подробность
  let z = cfg.country.maxzoom, out = "mapdata/base.pmtiles";
  for (;;) {
    ext(out, cfg.country.bbox, z);
    const s = mb(out);
    console.log(`Основа: maxzoom ${z}, ${s.toFixed(1)} МБ`);
    if (s <= MAXMB * 0.8 || z <= 5) break;
    z--;
  }
  let total = mb(out);
  for (const c of cfg.cities || []) {
    const f = `mapdata/city-${String(c.name).replace(/[^A-Za-z0-9_-]/g, "_")}.pmtiles`;
    ext(f, c.bbox, c.maxzoom || 15);
    const s = mb(f);
    console.log(`${c.name}: ${s.toFixed(1)} МБ`);
    if (total + s > MAXMB) { console.warn("Превышен общий предел, участок пропущен:", c.name); fs.rmSync(f); continue; }
    total += s;
  }
  console.log(`Карта готова: ${total.toFixed(1)} МБ`);
})().catch((e) => { console.error("Карта не собрана:", e.message); fs.rmSync("mapdata", { recursive: true, force: true }); process.exit(1); });
