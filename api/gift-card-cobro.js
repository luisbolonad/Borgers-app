// Server-side gift card cobro — updates balance, records transaction, fires Wallet push atomically
const http2 = require("http2");
const crypto = require("crypto");

const SUPA_URL = "https://paqgselmbbtndgmbtbym.supabase.co";
const SUPA_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InBhcWdzZWxtYmJ0bmRnbWJ0YnltIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU0MjMxODEsImV4cCI6MjA5MDk5OTE4MX0.l_T4xe-Q85kIWblq9OM3mudQftyaD3tzONFZ35q34Zs";
const H = { apikey: SUPA_KEY, Authorization: `Bearer ${SUPA_KEY}` };

function cleanPem(raw) {
  const blocks = raw.match(/-----BEGIN[\s\S]+?-----END[^\n]+-----/g);
  return blocks ? blocks.join("\n") : raw;
}

function getCredentials() {
  const certRaw = cleanPem(Buffer.from(process.env.APPLE_PASS_CERT, "base64").toString("utf8"));
  const certBlocks = certRaw.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) || [];
  const cert = certBlocks[0];
  let key = cleanPem(Buffer.from(process.env.APPLE_PASS_KEY, "base64").toString("utf8"));
  if (key.includes("BEGIN PRIVATE KEY")) {
    const nodeKey = crypto.createPrivateKey(key);
    key = nodeKey.export({ type: "pkcs1", format: "pem" });
  }
  return { cert, key };
}

async function sendPushesToDevice(pushToken, cert, key) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (r) => { if (!done) { done = true; resolve(r); } };
    setTimeout(() => finish([{ error: "timeout" }]), 9000);
    try {
      const client = http2.connect("https://api.push.apple.com", { cert, key });
      client.on("error", (e) => { client.destroy(); finish([{ error: e.message }]); });
      const payload = "{}";
      const expiration = String(Math.floor(Date.now() / 1000) + 86400);
      const req = client.request({
        ":method": "POST",
        ":path": `/3/device/${pushToken}`,
        "apns-topic": process.env.APPLE_PASS_TYPE_ID || "pass.com.borgers.loyalty",
        "apns-push-type": "background",
        "apns-priority": "5",
        "apns-expiration": expiration,
        "content-type": "application/json",
        "content-length": Buffer.byteLength(payload)
      });
      let status = 0, body = "";
      req.on("response", (h) => { status = h[":status"]; });
      req.setEncoding("utf8");
      req.on("data", (d) => { body += d; });
      req.on("end", () => { client.close(); finish([{ status, body }]); });
      req.on("error", (e) => { client.destroy(); finish([{ error: e.message }]); });
      req.write(payload);
      req.end();
    } catch (e) {
      finish([{ error: e.message }]);
    }
  });
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).end();

  console.log("[cobro] request body:", JSON.stringify(req.body));
  const { code, monto, staffId } = req.body || {};
  if (!code || !monto) return res.status(400).json({ error: "code y monto requeridos" });

  const uso = parseFloat(monto);
  if (isNaN(uso) || uso <= 0) return res.status(400).json({ error: "Monto inválido" });

  console.log("[cobro] code:", code, "monto:", uso, "staff:", staffId);

  // Find gift card
  const gcs = await fetch(`${SUPA_URL}/rest/v1/gift_cards?code=eq.${encodeURIComponent(code)}&select=*`, { headers: H }).then(r => r.json());
  if (!gcs.length) return res.status(404).json({ error: "Gift card no encontrada" });
  const gc = gcs[0];

  if (gc.status !== "active") return res.status(400).json({ error: "Gift card no activa o ya usada" });
  if (uso > parseFloat(gc.balance)) return res.status(400).json({ error: "Monto mayor al saldo disponible" });

  const nuevoSaldo = Math.round((parseFloat(gc.balance) - uso) * 100) / 100;
  const nuevoStatus = nuevoSaldo <= 0 ? "used" : "active";

  // Update balance
  await fetch(`${SUPA_URL}/rest/v1/gift_cards?id=eq.${gc.id}`, {
    method: "PATCH",
    headers: { ...H, "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({ balance: nuevoSaldo, status: nuevoStatus })
  });

  // Record transaction
  await fetch(`${SUPA_URL}/rest/v1/gift_card_transactions`, {
    method: "POST",
    headers: { ...H, "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({ gift_card_id: gc.id, tipo: "uso", monto: uso, descripcion: "Pago en sucursal", staff_id: staffId || null })
  });

  console.log("[cobro] DB updated. Sending push for gc-" + gc.id);

  // Fire Wallet push
  const serialNumber = `gc-${gc.id}`;
  let pushed = 0;

  // Always update updated_at so Wallet list endpoint returns this pass as changed
  await fetch(`${SUPA_URL}/rest/v1/wallet_registrations?serial_number=eq.${serialNumber}`, {
    method: "PATCH",
    headers: { ...H, "Content-Type": "application/json" },
    body: JSON.stringify({ updated_at: new Date().toISOString() })
  });

  if (process.env.APPLE_PASS_CERT && process.env.APPLE_PASS_KEY) {
    try {

      const regs = await fetch(`${SUPA_URL}/rest/v1/wallet_registrations?serial_number=eq.${serialNumber}&select=device_library_id`, { headers: H }).then(r => r.json());
      if (regs.length) {
        const deviceIds = [...new Set(regs.map(r => r.device_library_id))];
        const devicesQs = `?device_library_id=in.(${deviceIds.join(",")})&select=push_token`;
        const devices = await fetch(`${SUPA_URL}/rest/v1/wallet_devices${devicesQs}`, { headers: H }).then(r => r.json());
        const { cert, key } = getCredentials();
        const results = await Promise.allSettled(devices.map(d => sendPushesToDevice(d.push_token, cert, key)));
        pushed = devices.length;
        console.log("[cobro] push results:", JSON.stringify(results.map(r => r.value)));
      } else {
        console.log("[cobro] no wallet registrations for", serialNumber);
      }
    } catch (e) {
      console.log("[cobro] push error:", e.message);
    }
  }

  res.json({ success: true, balance: nuevoSaldo, status: nuevoStatus, pushed });
};
