const http2 = require("http2");
const crypto = require("crypto");

const SUPA_URL = "https://paqgselmbbtndgmbtbym.supabase.co";
const SUPA_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InBhcWdzZWxtYmJ0bmRnbWJ0YnltIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU0MjMxODEsImV4cCI6MjA5MDk5OTE4MX0.l_T4xe-Q85kIWblq9OM3mudQftyaD3tzONFZ35q34Zs";
const H = { apikey: SUPA_KEY, Authorization: `Bearer ${SUPA_KEY}` };

function getCredentials() {
  const cert = Buffer.from(process.env.APPLE_PASS_CERT, "base64").toString("utf8");
  const key = Buffer.from(process.env.APPLE_PASS_KEY, "base64").toString("utf8");
  return { cert, key };
}

function sendBackgroundPush(pushToken, cert, key) {
  return new Promise((finish) => {
    try {
      const client = http2.connect("https://api.push.apple.com", { cert, key });
      client.on("error", (e) => finish({ error: e.message }));
      const expiration = Math.floor(Date.now() / 1000) + 3600;
      const buf = Buffer.from("{}");
      const req = client.request({
        ":method": "POST",
        ":path": `/3/device/${pushToken}`,
        "apns-topic": "pass.com.borgers.loyalty",
        "apns-push-type": "background",
        "apns-priority": "5",
        "apns-expiration": expiration,
        "content-type": "application/json",
        "content-length": buf.byteLength
      });
      let status = 0;
      req.on("response", (h) => { status = h[":status"]; });
      req.on("end", () => { client.close(); finish({ status }); });
      req.on("error", (e) => { client.destroy(); finish({ error: e.message }); });
      req.write(buf);
      req.end();
    } catch (e) {
      finish({ error: e.message });
    }
  });
}

module.exports = async function handler(req, res) {
  // Allow manual trigger via POST with optional secret, or Vercel cron (GET)
  if (req.method !== "GET" && req.method !== "POST") return res.status(405).end();

  if (!process.env.APPLE_PASS_CERT || !process.env.APPLE_PASS_KEY) {
    return res.status(503).json({ error: "Apple push no configurado" });
  }

  // Get today's month and day in Ecuador time (UTC-5)
  const now = new Date(Date.now() - 5 * 3600 * 1000);
  const month = now.getUTCMonth() + 1;
  const day = now.getUTCDate();
  console.log(`[birthday] checking birthdays for month=${month} day=${day}`);

  // Get birthday message
  const cfgRows = await fetch(`${SUPA_URL}/rest/v1/global_config?key=eq.birthday_message`, { headers: H }).then(r => r.json()).catch(() => []);
  const message = (cfgRows[0] || {}).value || "¡Feliz cumpleaños! Celebralo en BORGERS con tus amigos y Borgers invita al cumpleañero!!!! 🍔";

  const { cert, key } = getCredentials();
  let pushed = 0;

  // --- Sello holders ---
  const customers = await fetch(
    `${SUPA_URL}/rest/v1/loyalty_customers?select=id,nombre,fecha_nacimiento&fecha_nacimiento=not.is.null`,
    { headers: H }
  ).then(r => r.json()).catch(() => []);

  const todayCustomers = customers.filter(c => {
    if (!c.fecha_nacimiento) return false;
    const [, cm, cd] = c.fecha_nacimiento.split("-").map(Number);
    return cm === month && cd === day;
  });

  console.log(`[birthday] sello customers today: ${todayCustomers.length}`);

  for (const customer of todayCustomers) {
    const cards = await fetch(
      `${SUPA_URL}/rest/v1/loyalty_cards?customer_id=eq.${customer.id}&select=id`,
      { headers: H }
    ).then(r => r.json()).catch(() => []);

    for (const card of cards) {
      const regs = await fetch(
        `${SUPA_URL}/rest/v1/wallet_registrations?serial_number=eq.${card.id}&select=device_library_id`,
        { headers: H }
      ).then(r => r.json()).catch(() => []);

      if (!regs.length) continue;

      // Set notification on the card and update updated_at so Wallet downloads fresh pass
      await fetch(`${SUPA_URL}/rest/v1/loyalty_cards?id=eq.${card.id}`, {
        method: "PATCH",
        headers: { ...H, "Content-Type": "application/json" },
        body: JSON.stringify({ notification: message })
      });
      await fetch(`${SUPA_URL}/rest/v1/wallet_registrations?serial_number=eq.${card.id}`, {
        method: "PATCH",
        headers: { ...H, "Content-Type": "application/json" },
        body: JSON.stringify({ updated_at: new Date().toISOString() })
      });

      const deviceIds = [...new Set(regs.map(r => r.device_library_id))];
      const devices = await fetch(
        `${SUPA_URL}/rest/v1/wallet_devices?device_library_id=in.(${deviceIds.join(",")})&select=push_token`,
        { headers: H }
      ).then(r => r.json()).catch(() => []);

      for (const d of devices) {
        const result = await sendBackgroundPush(d.push_token, cert, key);
        console.log(`[birthday] sello push to ${customer.nombre}:`, result);
        if (result.status === 200) pushed++;
      }
    }
  }

  // --- Gift card holders with birthday ---
  const giftCards = await fetch(
    `${SUPA_URL}/rest/v1/gift_cards?fecha_nacimiento=not.is.null&status=eq.active&select=id,sold_to_name,fecha_nacimiento`,
    { headers: H }
  ).then(r => r.json()).catch(() => []);

  const todayGCs = giftCards.filter(gc => {
    const [, cm, cd] = gc.fecha_nacimiento.split("-").map(Number);
    return cm === month && cd === day;
  });

  console.log(`[birthday] gift cards today: ${todayGCs.length}`);

  for (const gc of todayGCs) {
    const serialNumber = `gc-${gc.id}`;
    const regs = await fetch(
      `${SUPA_URL}/rest/v1/wallet_registrations?serial_number=eq.${serialNumber}&select=device_library_id`,
      { headers: H }
    ).then(r => r.json()).catch(() => []);

    if (!regs.length) continue;

    // Set notification on gift card and update updated_at so Wallet downloads fresh pass
    await fetch(`${SUPA_URL}/rest/v1/gift_cards?id=eq.${gc.id}`, {
      method: "PATCH",
      headers: { ...H, "Content-Type": "application/json" },
      body: JSON.stringify({ notification: message })
    });
    await fetch(`${SUPA_URL}/rest/v1/wallet_registrations?serial_number=eq.${serialNumber}`, {
      method: "PATCH",
      headers: { ...H, "Content-Type": "application/json" },
      body: JSON.stringify({ updated_at: new Date().toISOString() })
    });

    const deviceIds = [...new Set(regs.map(r => r.device_library_id))];
    const devices = await fetch(
      `${SUPA_URL}/rest/v1/wallet_devices?device_library_id=in.(${deviceIds.join(",")})&select=push_token`,
      { headers: H }
    ).then(r => r.json()).catch(() => []);

    for (const d of devices) {
      const result = await sendBackgroundPush(d.push_token, cert, key);
      console.log(`[birthday] gc push to ${gc.sold_to_name}:`, result);
      if (result.status === 200) pushed++;
    }
  }

  console.log(`[birthday] done. pushed=${pushed}`);
  res.json({ ok: true, pushed, sellos: todayCustomers.length, giftCards: todayGCs.length, message });
};
