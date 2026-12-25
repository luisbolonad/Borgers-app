// Apple Wallet Web Service — handles device registration and pass updates
// Reached via vercel.json rewrite: /wws/* → /api/wallet-apple-ws
// req.url retains the original path so we can parse it
const walletApple = require("./wallet-apple");
const buildPass = walletApple.buildPass;
const buildGiftCardPass = require("./wallet-giftcard").buildAppleGiftCardPass;

const SUPA_URL = "https://paqgselmbbtndgmbtbym.supabase.co";
const SUPA_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InBhcWdzZWxtYmJ0bmRnbWJ0YnltIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU0MjMxODEsImV4cCI6MjA5MDk5OTE4MX0.l_T4xe-Q85kIWblq9OM3mudQftyaD3tzONFZ35q34Zs";

const H = { apikey: SUPA_KEY, Authorization: `Bearer ${SUPA_KEY}`, "Content-Type": "application/json" };

async function supaGet(table, qs) {
  const r = await fetch(`${SUPA_URL}/rest/v1/${table}${qs}`, { headers: H });
  return r.json();
}

async function supaUpsert(table, data) {
  await fetch(`${SUPA_URL}/rest/v1/${table}`, {
    method: "POST",
    headers: { ...H, Prefer: "resolution=merge-duplicates" },
    body: JSON.stringify(data)
  });
}

async function supaDelete(table, qs) {
  await fetch(`${SUPA_URL}/rest/v1/${table}${qs}`, { method: "DELETE", headers: H });
}

function authToken(req) {
  return (req.headers.authorization || "").replace("ApplePass ", "").trim();
}

module.exports = async function handler(req, res) {
  console.log("[wws]", req.method, req.url);
  // Parse path from original URL: /wws/v1/devices/... → ['v1','devices',...]
  const urlPath = req.url.split("?")[0].replace(/^\/wws\//, "").replace(/^\/api\/wallet-apple-ws\/?/, "");
  const parts = urlPath.split("/").filter(Boolean);
  // parts: ['v1', resource, ...]

  const resource = parts[1];

  // POST /v1/log — Apple Wallet sends error details here
  if (resource === "log") {
    try { const body = req.body; console.log("[wws/log] Apple Wallet error:", JSON.stringify(body)); } catch(e){}
    return res.status(200).end();
  }

  if (resource === "devices") {
    const deviceId = parts[2];
    const serialNumber = parts[5]; // present for register/unregister, absent for list
    const passTypeId = parts[4];
    const token = authToken(req);

    // POST — register device
    if (req.method === "POST" && serialNumber) {
      const { pushToken } = req.body || {};
      if (!pushToken) return res.status(400).end();

      // Validate card or gift card exists
      const isGc = serialNumber.startsWith("gc-");
      if (isGc) {
        const gcId = serialNumber.slice(3);
        const gcs = await supaGet("gift_cards", `?id=eq.${gcId}&select=id`);
        if (!gcs[0]) return res.status(401).end();
      } else {
        const cards = await supaGet("loyalty_cards", `?id=eq.${serialNumber}&select=id`);
        if (!cards[0]) return res.status(401).end();
      }

      await supaUpsert("wallet_devices", { device_library_id: deviceId, push_token: pushToken });
      await supaUpsert("wallet_registrations", {
        device_library_id: deviceId,
        serial_number: serialNumber,
        authentication_token: token,
        updated_at: new Date().toISOString()
      });
      return res.status(201).end();
    }

    // DELETE — unregister device
    if (req.method === "DELETE" && serialNumber) {
      await supaDelete("wallet_registrations",
        `?device_library_id=eq.${deviceId}&serial_number=eq.${serialNumber}`);
      const remaining = await supaGet("wallet_registrations", `?device_library_id=eq.${deviceId}&select=id`);
      if (!remaining.length) await supaDelete("wallet_devices", `?device_library_id=eq.${deviceId}`);
      return res.status(200).end();
    }

    // GET — list updated passes for device
    if (req.method === "GET" && passTypeId && !serialNumber) {
      const since = req.query.passesUpdatedSince;

      // Find all device_library_ids with same push token (handles Wallet re-registration)
      const deviceInfo = await supaGet("wallet_devices", `?device_library_id=eq.${deviceId}&select=push_token`);
      const pushToken = deviceInfo[0]?.push_token;
      let deviceIds = [deviceId];
      if (pushToken) {
        const sameToken = await supaGet("wallet_devices", `?push_token=eq.${pushToken}&select=device_library_id`);
        deviceIds = sameToken.map(d => d.device_library_id);
      }
      const inClause = deviceIds.length === 1
        ? `eq.${deviceIds[0]}`
        : `in.(${deviceIds.join(",")})`;

      let qs = `?device_library_id=${inClause}&select=serial_number,updated_at`;
      if (since) {
        const sinceDate = new Date(parseInt(since, 10) * 1000).toISOString();
        qs += `&updated_at=gt.${sinceDate}`;
      }
      const regs = await supaGet("wallet_registrations", qs);
      if (!regs.length) return res.status(204).end();
      return res.json({
        serialNumbers: regs.map(r => r.serial_number),
        lastUpdated: String(Math.floor(Date.now() / 1000))
      });
    }
  }

  // GET /v1/passes/{passTypeId}/{serialNumber}
  if (resource === "passes" && req.method === "GET") {
    const serialNumber = parts[3];
    const token = authToken(req);

    if (!serialNumber || !token) return res.status(401).end();

    // Get updated_at for If-Modified-Since handling
    const regs = await supaGet("wallet_registrations", `?serial_number=eq.${serialNumber}&select=updated_at&limit=1`);
    const updatedAt = regs[0]?.updated_at ? new Date(regs[0].updated_at) : new Date();
    const ifModifiedSince = req.headers["if-modified-since"];
    if (ifModifiedSince && new Date(ifModifiedSince) >= updatedAt) {
      return res.status(304).end();
    }

    // Gift card pass
    if (serialNumber.startsWith("gc-")) {
      const gcId = serialNumber.slice(3);
      const gcs = await supaGet("gift_cards", `?id=eq.${gcId}&select=*`);
      const gc = gcs[0];
      if (!gc || gc.id !== token) return res.status(401).end();
      try {
        const pkpass = await buildGiftCardPass(gc);
        res.setHeader("Content-Type", "application/vnd.apple.pkpass");
        res.setHeader("Last-Modified", updatedAt.toUTCString());
        return res.send(pkpass);
      } catch (e) {
        console.error("[wws/gc-passes]", e.message);
        return res.status(500).end();
      }
    }

    // Loyalty card pass
    const cards = await supaGet("loyalty_cards", `?id=eq.${serialNumber}&select=*`);
    const card = cards[0];
    if (!card || card.id !== token) return res.status(401).end();

    const [customers, programs] = await Promise.all([
      supaGet("loyalty_customers", `?id=eq.${card.customer_id}&select=*`),
      supaGet("loyalty_programs", `?id=eq.${card.program_id}&select=*`)
    ]);

    if (!customers[0] || !programs[0]) return res.status(404).end();

    try {
      const pkpass = await buildPass(card, customers[0], programs[0]);
      res.setHeader("Content-Type", "application/vnd.apple.pkpass");
      res.setHeader("Last-Modified", updatedAt.toUTCString());
      return res.send(pkpass);
    } catch (e) {
      console.error("[wws/passes]", e.message);
      return res.status(500).end();
    }
  }

  res.status(404).end();
};
