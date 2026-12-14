// Triggers APNs push to Apple Wallet devices — called by admin or after stamp changes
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

async function sendPush(pushToken, cert, key, message) {
  const payload = message
    ? JSON.stringify({ aps: { alert: { title: "BORGERS", body: message }, sound: "default" } })
    : "{}";
  const pushType = message ? "alert" : "background";
  const priority = message ? "10" : "5";

  return new Promise((resolve) => {
    let done = false;
    const finish = (r) => { if (!done) { done = true; resolve(r); } };
    setTimeout(() => finish({ error: "timeout" }), 12000);

    try {
      const client = http2.connect("https://api.push.apple.com", { cert, key });
      client.on("error", (e) => { client.destroy(); finish({ error: e.message }); });

      const req = client.request({
        ":method": "POST",
        ":path": `/3/device/${pushToken}`,
        "apns-topic": process.env.APPLE_PASS_TYPE_ID,
        "apns-push-type": pushType,
        "apns-priority": priority,
        "content-type": "application/json",
        "content-length": Buffer.byteLength(payload)
      });

      let status = 0;
      let body = "";
      req.on("response", (h) => { status = h[":status"]; });
      req.setEncoding("utf8");
      req.on("data", (d) => { body += d; });
      req.on("end", () => { client.close(); finish({ status, body }); });
      req.on("error", (e) => { client.destroy(); finish({ error: e.message }); });
      req.write(payload);
      req.end();
    } catch (e) {
      finish({ error: e.message });
    }
  });
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).end();

  if (!process.env.APPLE_PASS_CERT || !process.env.APPLE_PASS_KEY || !process.env.APPLE_PASS_TYPE_ID) {
    return res.status(503).json({ error: "APNs no configurado" });
  }

  const { serialNumber, message } = req.body || {};

  // For marketing pushes: update promo_message on programs so the pass regenerates with the new text
  // Then send a BACKGROUND push — Wallet downloads the updated pass and shows the changeMessage notification
  if (message && !serialNumber) {
    await fetch(`${SUPA_URL}/rest/v1/loyalty_programs?id=not.is.null`, {
      method: "PATCH",
      headers: { ...H, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ promo_message: message })
    });
  }

  // For mass push: send background push so Wallet downloads the updated pass and uses changeMessage
  const pushMessage = serialNumber ? null : null; // always background — notification text comes from changeMessage in pass

  // Get registrations — either for one card or all
  const regsQs = serialNumber
    ? `?serial_number=eq.${serialNumber}&select=device_library_id,serial_number`
    : `?select=device_library_id,serial_number`;

  const regs = await fetch(`${SUPA_URL}/rest/v1/wallet_registrations${regsQs}`, { headers: H }).then(r => r.json());
  if (!regs.length) return res.json({ pushed: 0, message: "Sin dispositivos registrados" });

  // Mark registrations as updated BEFORE sending push — avoids race condition where
  // Apple calls the list endpoint before we've written the updated_at timestamp
  if (serialNumber) {
    await fetch(`${SUPA_URL}/rest/v1/wallet_registrations?serial_number=eq.${serialNumber}`, {
      method: "PATCH",
      headers: { ...H, "Content-Type": "application/json" },
      body: JSON.stringify({ updated_at: new Date().toISOString() })
    });
  }

  // Get push tokens
  const deviceIds = [...new Set(regs.map(r => r.device_library_id))];
  const devicesQs = `?device_library_id=in.(${deviceIds.join(",")})&select=device_library_id,push_token`;
  const devices = await fetch(`${SUPA_URL}/rest/v1/wallet_devices${devicesQs}`, { headers: H }).then(r => r.json());

  if (!devices.length) return res.json({ pushed: 0 });

  let { cert, key } = getCredentials();

  // Send background push (triggers Wallet to fetch updated pass) + optional alert notification
  const { notificationMessage } = req.body || {};
  const results = await Promise.allSettled(
    devices.flatMap(d => {
      const calls = [sendPush(d.push_token, cert, key, null)]; // background push for pass update
      if (notificationMessage) calls.push(sendPush(d.push_token, cert, key, notificationMessage)); // alert notification
      return calls;
    })
  );

  // Remove invalid tokens (410 = device unregistered)
  const invalid = devices
    .filter((d, i) => results[i * (notificationMessage ? 2 : 1)]?.value?.status === 410)
    .map(d => d.device_library_id);

  if (invalid.length) {
    await fetch(`${SUPA_URL}/rest/v1/wallet_devices?device_library_id=in.(${invalid.join(",")})`, {
      method: "DELETE", headers: H
    });
  }

  const pushed = results.filter(r => r.value?.status === 200).length;
  return res.json({ pushed, total: devices.length });
};
