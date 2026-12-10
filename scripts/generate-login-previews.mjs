import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

const OUTPUT_DIR = path.resolve(process.cwd(), "public", "login-previews");

const PLACEHOLDER_PAGES = [
  {
    id: "studio.atelier.dev",
    html: `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Atelier — Spatial Architecture &amp; Identity</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: ui-sans-serif, system-ui, sans-serif; background: #faf8f5; color: #1a1917; padding: 48px 64px; height: 800px; display: flex; flex-direction: column; justify-content: space-between; }
  header { display: flex; justify-content: space-between; align-items: center; font-size: 14px; color: #706b63; }
  .brand { font-family: Georgia, serif; font-size: 22px; color: #1a1917; letter-spacing: -0.02em; }
  nav { display: flex; gap: 28px; }
  .hero { display: grid; grid-template-columns: 1.2fr 1fr; gap: 48px; align-items: center; }
  h1 { font-family: Georgia, serif; font-size: 62px; line-height: 1.04; letter-spacing: -0.03em; font-weight: 400; }
  p { margin-top: 20px; font-size: 18px; line-height: 1.55; color: #5c574f; max-width: 440px; }
  .cta { display: inline-block; margin-top: 28px; background: #1a1917; color: #faf8f5; padding: 14px 26px; border-radius: 999px; font-size: 14px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
  .tile { border-radius: 20px; height: 190px; padding: 20px; display: flex; align-items: flex-end; font-size: 13px; font-weight: 500; }
  .t1 { background: linear-gradient(145deg, #ddd6fe, #ede9fe); color: #4c1d95; grid-column: span 2; height: 220px; }
  .t2 { background: linear-gradient(145deg, #e7e5e4, #f5f5f4); color: #292524; }
  .t3 { background: linear-gradient(145deg, #fde68a, #fef3c7); color: #78350f; }
  footer { display: flex; justify-content: space-between; font-size: 13px; color: #8c857b; border-top: 1px solid #e7e2da; padding-top: 20px; }
</style></head>
<body>
  <header><span class="brand">Atelier Nord</span><nav><span>Projects</span><span>Monographs</span><span>Practice</span></nav></header>
  <main class="hero">
    <div>
      <h1>Quiet forms for modern architecture.</h1>
      <p>Spatial design, exhibition architecture, and tactile digital monographs built in Zurich and Kyoto.</p>
      <span class="cta">Explore Archive 2026</span>
    </div>
    <div class="grid">
      <div class="tile t1">01 / Pavilion Lumiere · Kyoto</div>
      <div class="tile t2">02 / Kunsthalle Wing</div>
      <div class="tile t3">03 / Timber Monograph</div>
    </div>
  </main>
  <footer><span>studio.atelier.dev</span><span>Updated 2026</span></footer>
</body></html>`,
  },
  {
    id: "docs.franken.io",
    html: `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>FrankenPHP Documentation</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: ui-sans-serif, system-ui, sans-serif; background: #ffffff; color: #18181b; height: 800px; display: grid; grid-template-columns: 270px 1fr; }
  aside { background: #fafafa; border-right: 1px solid #e4e4e7; padding: 36px 28px; display: flex; flex-direction: column; gap: 28px; }
  .logo { font-weight: 700; font-size: 17px; display: flex; align-items: center; gap: 10px; }
  .dot { width: 10px; height: 10px; border-radius: 99px; background: #8b5cf6; }
  .section-title { font-size: 11px; text-transform: uppercase; letter-spacing: 0.1em; color: #71717a; margin-bottom: 10px; }
  ul { list-style: none; display: flex; flex-direction: column; gap: 8px; font-size: 14px; color: #52525b; }
  .active { color: #6d28d9; font-weight: 600; background: #f5f3ff; padding: 7px 12px; border-radius: 8px; margin-left: -12px; }
  main { padding: 48px 72px; }
  .crumb { font-size: 13px; color: #7c3aed; font-weight: 500; margin-bottom: 12px; }
  h1 { font-size: 42px; letter-spacing: -0.03em; margin-bottom: 16px; }
  .lead { font-size: 18px; line-height: 1.6; color: #52525b; max-width: 680px; margin-bottom: 32px; }
  pre { background: #18181b; color: #e4e4e7; border-radius: 16px; padding: 26px 28px; font-family: ui-monospace, Menlo, monospace; font-size: 15px; line-height: 1.7; }
  .kw { color: #c4b5fd; }
  .str { color: #86efac; }
  .cards { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; margin-top: 28px; }
  .card { border: 1px solid #e4e4e7; border-radius: 14px; padding: 20px; }
  .card h3 { font-size: 15px; margin-bottom: 6px; }
  .card p { font-size: 13px; color: #71717a; line-height: 1.5; }
</style></head>
<body>
  <aside>
    <div class="logo"><span class="dot"></span><span>FrankenDocs</span></div>
    <div><div class="section-title">Getting Started</div><ul><li class="active">Worker Mode</li><li>Caddyfile Syntax</li><li>Early Hints 103</li><li>Mercure Real-time</li></ul></div>
    <div><div class="section-title">Deployment</div><ul><li>Docker Sidecar</li><li>TLS Automation</li><li>Production Tuning</li></ul></div>
  </aside>
  <main>
    <div class="crumb">Core Concepts / Worker Mode</div>
    <h1>Persistent PHP Workers</h1>
    <p class="lead">Boot your PHP application once and keep dependencies warm in memory across thousands of concurrent HTTP/3 requests.</p>
    <pre><span class="kw">frankenphp</span> {\n  worker {\n    file <span class="str">/app/public/index.php</span>\n    num 8\n  }\n}</pre>
    <div class="cards">
      <div class="card"><h3>Sub-millisecond dispatch</h3><p>Zero framework re-initialization between requests on Caddy's Go runtime.</p></div>
      <div class="card"><h3>Automatic HTTPS</h3><p>Built-in ACME certificate issuance, OCSP stapling, and HTTP/3 QUIC.</p></div>
    </div>
  </main>
</body></html>`,
  },
  {
    id: "shop.verve.co",
    html: `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Verve Objects — Ceramic &amp; Deskware</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: ui-sans-serif, system-ui, sans-serif; background: #ffffff; color: #141416; padding: 42px 64px; height: 800px; display: flex; flex-direction: column; justify-content: space-between; }
  header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #e4e4e7; padding-bottom: 20px; }
  .wordmark { font-size: 20px; font-weight: 600; letter-spacing: 0.14em; text-transform: uppercase; }
  .nav { display: flex; gap: 28px; font-size: 13px; color: #52525b; }
  .top { display: flex; justify-content: space-between; align-items: flex-end; margin-bottom: 26px; }
  h1 { font-family: Georgia, serif; font-size: 46px; font-weight: 400; letter-spacing: -0.02em; }
  .sub { font-size: 14px; color: #71717a; }
  .products { display: grid; grid-template-columns: repeat(3, 1fr); gap: 24px; }
  .prod { border: 1px solid #e4e4e7; border-radius: 18px; overflow: hidden; background: #fafafa; }
  .thumb { height: 290px; display: flex; align-items: center; justify-content: center; }
  .p1 { background: linear-gradient(160deg, #f5f3ff, #e9d5ff); }
  .p2 { background: linear-gradient(160deg, #fef3c7, #fde68a); }
  .p3 { background: linear-gradient(160deg, #e0f2fe, #bae6fd); }
  .shape { width: 120px; height: 150px; border-radius: 60px 60px 18px 18px; background: rgba(255,255,255,0.75); box-shadow: 0 24px 40px -20px rgba(0,0,0,0.2); }
  .meta { padding: 18px 20px; background: #ffffff; display: flex; justify-content: space-between; align-items: center; font-size: 14px; }
  .price { font-family: ui-monospace, monospace; color: #52525b; }
</style></head>
<body>
  <header><span class="wordmark">Verve</span><div class="nav"><span>Deskware</span><span>Stoneware</span><span>Bag (2)</span></div></header>
  <main>
    <div class="top"><h1>Autumn Tactile Series</h1><span class="sub">Small-batch stoneware · Ships worldwide</span></div>
    <div class="products">
      <div class="prod"><div class="thumb p1"><div class="shape"></div></div><div class="meta"><span>Carafe No. 04</span><span class="price">$84</span></div></div>
      <div class="prod"><div class="thumb p2"><div class="shape"></div></div><div class="meta"><span>Ochre Valet Tray</span><span class="price">$62</span></div></div>
      <div class="prod"><div class="thumb p3"><div class="shape"></div></div><div class="meta"><span>Fluted Pen Cup</span><span class="price">$48</span></div></div>
    </div>
  </main>
  <div style="font-size:12px;color:#a1a1aa;">shop.verve.co · Curated Everyday Objects</div>
</body></html>`,
  },
  {
    id: "api.pulse.dev",
    html: `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Pulse API Telemetry</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: ui-sans-serif, system-ui, sans-serif; background: #0d0d12; color: #f4f4f5; padding: 48px 64px; height: 800px; display: flex; flex-direction: column; justify-content: space-between; }
  header { display: flex; justify-content: space-between; align-items: center; }
  .title { font-family: ui-monospace, Menlo, monospace; font-size: 16px; color: #c4b5fd; }
  .status { display: inline-flex; align-items: center; gap: 8px; background: rgba(16, 185, 129, 0.12); border: 1px solid rgba(16, 185, 129, 0.35); color: #6ee7b7; padding: 6px 14px; border-radius: 999px; font-size: 13px; }
  .metrics { display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px; }
  .card { background: #16161f; border: 1px solid #272736; border-radius: 18px; padding: 26px; }
  .lbl { font-size: 12px; color: #9ca3af; text-transform: uppercase; letter-spacing: 0.08em; }
  .val { font-size: 44px; font-weight: 600; margin-top: 12px; letter-spacing: -0.03em; }
  .chart { background: #16161f; border: 1px solid #272736; border-radius: 20px; padding: 28px; height: 290px; display: flex; flex-direction: column; justify-content: space-between; }
  .bars { display: flex; align-items: flex-end; gap: 10px; height: 185px; }
  .bar { flex: 1; border-radius: 6px 6px 2px 2px; background: linear-gradient(180deg, #a78bfa, #6d28d9); }
</style></head>
<body>
  <header><span class="title">api.pulse.dev / v2</span><span class="status">99.99% Operational</span></header>
  <div class="metrics">
    <div class="card"><div class="lbl">Requests / sec</div><div class="val">14,820</div></div>
    <div class="card"><div class="lbl">P95 Latency</div><div class="val">11.4 ms</div></div>
    <div class="card"><div class="lbl">Error Rate</div><div class="val">0.002%</div></div>
  </div>
  <div class="chart">
    <div style="display:flex;justify-content:space-between;font-size:13px;color:#9ca3af;"><span>Edge Throughput (24h)</span><span style="font-family:monospace;color:#c4b5fd;">upstream pulse-api:8080</span></div>
    <div class="bars">
      <div class="bar" style="height:45%"></div><div class="bar" style="height:58%"></div><div class="bar" style="height:52%"></div><div class="bar" style="height:68%"></div><div class="bar" style="height:76%"></div><div class="bar" style="height:64%"></div><div class="bar" style="height:82%"></div><div class="bar" style="height:94%"></div><div class="bar" style="height:88%"></div><div class="bar" style="height:74%"></div><div class="bar" style="height:79%"></div><div class="bar" style="height:91%"></div><div class="bar" style="height:85%"></div><div class="bar" style="height:96%"></div><div class="bar" style="height:89%"></div><div class="bar" style="height:78%"></div>
    </div>
  </div>
  <div style="font-family:monospace;font-size:12px;color:#71717a;">TLS 1.3 · HTTP/3 Enabled · Zero-downtime upstream pool</div>
</body></html>`,
  },
  {
    id: "journal.north.press",
    html: `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>North Press — Issue 14</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: Georgia, serif; background: #f5f2eb; color: #1c1917; padding: 52px 72px; height: 800px; display: flex; flex-direction: column; justify-content: space-between; }
  header { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 2px solid #1c1917; padding-bottom: 16px; }
  .mast { font-size: 26px; letter-spacing: 0.06em; text-transform: uppercase; }
  .issue { font-family: ui-sans-serif, sans-serif; font-size: 12px; letter-spacing: 0.14em; text-transform: uppercase; color: #57534e; }
  .cols { display: grid; grid-template-columns: 1.5fr 1fr; gap: 52px; align-items: start; }
  h1 { font-size: 56px; line-height: 1.05; letter-spacing: -0.02em; font-weight: 400; }
  .deck { margin-top: 22px; font-size: 20px; line-height: 1.5; color: #44403c; }
  .aside { border-left: 1px solid #d6d0c4; padding-left: 32px; display: flex; flex-direction: column; gap: 22px; }
  .art { height: 220px; border-radius: 12px; background: linear-gradient(135deg, #312e81, #7c3aed 65%, #ddd6fe); }
  .note h3 { font-size: 19px; font-weight: 400; margin-bottom: 6px; }
  .note p { font-family: ui-sans-serif, sans-serif; font-size: 13px; line-height: 1.55; color: #57534e; }
  footer { border-top: 1px solid #d6d0c4; padding-top: 16px; display: flex; justify-content: space-between; font-family: ui-sans-serif, sans-serif; font-size: 12px; color: #78716c; }
</style></head>
<body>
  <header><span class="mast">North Press</span><span class="issue">Issue No. 14 · Winter Dispatch</span></header>
  <main class="cols">
    <div>
      <h1>Essays on craft, resilient servers, and calm software.</h1>
      <p class="deck">How small independent teams build fast, stateless web tools without heavyweight infrastructure.</p>
    </div>
    <div class="aside">
      <div class="art"></div>
      <div class="note"><h3>In This Edition</h3><p>Field notes from five independent studios running single-binary application servers in production.</p></div>
    </div>
  </main>
  <footer><span>journal.north.press</span><span>Read time · 8 min</span></footer>
</body></html>`,
  },
];

function findChromiumExecutable() {
  const candidates = [
    process.env.CHROMIUM_PATH?.trim(),
    "/usr/bin/chromium-browser",
    "/usr/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      if (fsSync.existsSync(candidate)) {
        return candidate;
      }
    } catch {
      // Ignore
    }
  }
  return null;
}

function allPreviewsExist() {
  return PLACEHOLDER_PAGES.every((p) =>
    fsSync.existsSync(path.join(OUTPUT_DIR, `${p.id}.png`))
  );
}

async function main() {
  await fs.mkdir(OUTPUT_DIR, { recursive: true });
  const chromiumPath = findChromiumExecutable();

  if (!chromiumPath) {
    if (allPreviewsExist()) {
      console.log("[generate-login-previews] No Chromium binary found; reusing existing PNGs.");
      return;
    }
    console.warn("[generate-login-previews] No Chromium binary found; skipping PNG generation.");
    return;
  }

  let browser;
  try {
    const { chromium } = await import("playwright-core");
    browser = await chromium.launch({
      executablePath: chromiumPath,
      headless: true,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu",
      ],
    });
  } catch (err) {
    if (allPreviewsExist()) {
      console.log(
        "[generate-login-previews] Chromium could not launch in this environment; reusing existing PNGs."
      );
      return;
    }
    console.warn(
      "[generate-login-previews] Chromium launch skipped:",
      err instanceof Error ? err.message : String(err)
    );
    return;
  }

  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const page = await context.newPage();

    for (const item of PLACEHOLDER_PAGES) {
      await page.setContent(item.html, { waitUntil: "load" });
      const targetPath = path.join(OUTPUT_DIR, `${item.id}.png`);
      await page.screenshot({ path: targetPath, type: "png" });
      console.log(`[generate-login-previews] Generated ${targetPath}`);
    }
  } finally {
    await browser.close().catch(() => {});
  }
}

await main();
