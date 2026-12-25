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

// Send multiple pushes to ONE device on a single HTTP/2 connection
async function sendPushesToDevice(pushToken, cert, key, payloads) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (r) => { if (!done) { done = true; resolve(r); } };
    setTimeout(() => finish(payloads.map(() => ({ error: "timeout" }))), 9000);

    try {
      const client = http2.connect("https://api.push.apple.com", { cert, key });
      client.on("error", (e) => { client.destroy(); finish(payloads.map(() => ({ error: e.message }))); });

      const results = new Array(payloads.length).fill(null);
      let pending = payloads.length;

      const expiration = String(Math.floor(Date.now() / 1000) + 86400); // store 24h, retry on reconnect
      payloads.forEach(({ payload, pushType, priority }, i) => {
        const req = client.request({
          ":method": "POST",
          ":path": `/3/device/${pushToken}`,
          "apns-topic": process.env.APPLE_PASS_TYPE_ID || "pass.com.borgers.loyalty",
          "apns-push-type": pushType,
          "apns-priority": priority,
          "apns-expiration": expiration,
          "content-type": "application/json",
          "content-length": Buffer.byteLength(payload)
        });

        let status = 0, body = "";
        req.on("response", (h) => { status = h[":status"]; });
        req.setEncoding("utf8");
        req.on("data", (d) => { body += d; });
        req.on("end", () => {
          results[i] = { status, body };
          if (--pending === 0) { client.close(); finish(results); }
        });
        req.on("error", (e) => {
          results[i] = { error: e.message };
          if (--pending === 0) { client.close(); finish(results); }
        });
        req.write(payload);
        req.end();
      });
    } catch (e) {
      finish(payloads.map(() => ({ error: e.message })));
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

  const { serialNumber, message, notificationMessage } = req.body || {};

  console.log("[push] serialNumber:", serialNumber, "hasNotif:", !!notificationMessage);

  // Marketing push: update promo_message on all programs
  if (message && !serialNumber) {
    await fetch(`${SUPA_URL}/rest/v1/loyalty_programs?id=not.is.null`, {
      method: "PATCH",
      headers: { ...H, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ promo_message: message })
    });
  }

  // Get registrations
  const regsQs = serialNumber
    ? `?serial_number=eq.${serialNumber}&select=device_library_id,serial_number`
    : `?select=device_library_id,serial_number`;

  const regs = await fetch(`${SUPA_URL}/rest/v1/wallet_registrations${regsQs}`, { headers: H }).then(r => r.json());
  console.log("[push] registrations found:", regs.length, JSON.stringify(regs));

  if (!regs.length) return res.json({ pushed: 0, debug: "sin_registro" });

  // Mark updated BEFORE push to avoid race condition
  const updatedAt = new Date().toISOString();
  if (serialNumber) {
    const patchRes = await fetch(`${SUPA_URL}/rest/v1/wallet_registrations?serial_number=eq.${serialNumber}`, {
      method: "PATCH",
      headers: { ...H, "Content-Type": "application/json" },
      body: JSON.stringify({ updated_at: updatedAt })
    });
    console.log("[push] updated_at PATCH status:", patchRes.status);
  } else {
    // Mass push: mark ALL registrations as updated so list endpoint returns them
    const serialNumbers = [...new Set(regs.map(r => r.serial_number))];
    await fetch(`${SUPA_URL}/rest/v1/wallet_registrations?serial_number=in.(${serialNumbers.join(",")})`, {
      method: "PATCH",
      headers: { ...H, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ updated_at: updatedAt })
    });
    console.log("[push] mass updated_at for", serialNumbers.length, "passes");
  }

  // Get push tokens
  const deviceIds = [...new Set(regs.map(r => r.device_library_id))];
  const devicesQs = `?device_library_id=in.(${deviceIds.join(",")})&select=device_library_id,push_token`;
  const devices = await fetch(`${SUPA_URL}/rest/v1/wallet_devices${devicesQs}`, { headers: H }).then(r => r.json());
  console.log("[push] devices found:", devices.length);

  if (!devices.length) return res.json({ pushed: 0, debug: "sin_tokens" });

  const { cert, key } = getCredentials();

  // Wallet pass update: empty payload {} is the correct format per Apple PassKit docs
  const bgPayload = { payload: "{}", pushType: "background", priority: "5" };
  const alertPayload = notificationMessage ? {
    payload: JSON.stringify({ aps: { alert: { title: "BORGERS", body: notificationMessage }, sound: "default" } }),
    pushType: "alert",
    priority: "10"
  } : null;

  const payloads = alertPayload ? [bgPayload, alertPayload] : [bgPayload];

  const allResults = await Promise.allSettled(
    devices.map(d => sendPushesToDevice(d.push_token, cert, key, payloads))
  );

  console.log("[push] results:", JSON.stringify(allResults.map(r => r.value)));

  // Remove invalid tokens
  const invalid = devices
    .filter((d, i) => allResults[i]?.value?.[0]?.status === 410)
    .map(d => d.device_library_id);
  if (invalid.length) {
    await fetch(`${SUPA_URL}/rest/v1/wallet_devices?device_library_id=in.(${invalid.join(",")})`, {
      method: "DELETE", headers: H
    });
  }

  const pushed = allResults.filter(r => r.value?.[0]?.status === 200).length;
  const debug = allResults.map(r => r.value);
  return res.json({ pushed, total: devices.length, debug });
};
