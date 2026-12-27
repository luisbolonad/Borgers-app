const crypto = require("crypto");
const JSZip = require("jszip");
const forge = require("node-forge");
const sharp = require("sharp");
const { fetchSucursales, appleRelevance, syncGoogleClassLocations } = require("./_sucursales");

const PASS_TYPE_ID = process.env.APPLE_PASS_TYPE_ID || "pass.com.borgers.loyalty";
const TEAM_ID = process.env.APPLE_TEAM_ID || "P8LZQGN8PP";
const ISSUER_ID = process.env.GOOGLE_WALLET_ISSUER_ID;
const SA = JSON.parse(process.env.GOOGLE_WALLET_SERVICE_ACCOUNT || "{}");
const SA_EMAIL = SA.client_email || "";
const SA_KEY = SA.private_key || "";

// Apple WWDR G4 — must match wallet-apple.js exactly
const WWDR_PEM = `-----BEGIN CERTIFICATE-----
MIIEVTCCAz2gAwIBAgIUE9x3lVJx5T3GMujM/+Uh88zFztIwDQYJKoZIhvcNAQEL
BQAwYjELMAkGA1UEBhMCVVMxEzARBgNVBAoTCkFwcGxlIEluYy4xJjAkBgNVBAsT
HUFwcGxlIENlcnRpZmljYXRpb24gQXV0aG9yaXR5MRYwFAYDVQQDEw1BcHBsZSBS
b290IENBMB4XDTIwMTIxNjE5MzYwNFoXDTMwMTIxMDAwMDAwMFowdTFEMEIGA1UE
Aww7QXBwbGUgV29ybGR3aWRlIERldmVsb3BlciBSZWxhdGlvbnMgQ2VydGlmaWNh
dGlvbiBBdXRob3JpdHkxCzAJBgNVBAsMAkc0MRMwEQYDVQQKDApBcHBsZSBJbmMu
MQswCQYDVQQGEwJVUzCCASIwDQYJKoZIhvcNAQEBBQADggEPADCCAQoCggEBANAf
eKp6JzKwRl/nF3bYoJ0OKY6tPTKlxGs3yeRBkWq3eXFdDDQEYHX3rkOPR8SGHgjo
v9Y5Ui8eZ/xx8YJtPH4GUnadLLzVQ+mxtLxAOnhRXVGhJeG+bJGdayFZGEHVD41t
QSo5SiHgkJ9OE0/QjJoyuNdqkh4laqQyziIZhQVg3AJK8lrrd3kCfcCXVGySjnYB
5kaP5eYq+6KwrRitbTOFOCOL6oqW7Z+uZk+jDEAnbZXQYojZQykn/e2kv1MukBVl
PNkuYmQzHWxq3Y4hqqRfFcYw7V/mjDaSlLfcOQIA+2SM1AyB8j/VNJeHdSbCb64D
YyEMe9QbsWLFApy9/a8CAwEAAaOB7zCB7DASBgNVHRMBAf8ECDAGAQH/AgEAMB8G
A1UdIwQYMBaAFCvQaUeUdgn+9GuNLkCm90dNfwheMEQGCCsGAQUFBwEBBDgwNjA0
BggrBgEFBQcwAYYoaHR0cDovL29jc3AuYXBwbGUuY29tL29jc3AwMy1hcHBsZXJv
b3RjYTAuBgNVHR8EJzAlMCOgIaAfhh1odHRwOi8vY3JsLmFwcGxlLmNvbS9yb290
LmNybDAdBgNVHQ4EFgQUW9n6HeeaGgujmXYiUIY+kchbd6gwDgYDVR0PAQH/BAQD
AgEGMBAGCiqGSIb3Y2QGAgEEAgUAMA0GCSqGSIb3DQEBCwUAA4IBAQA/Vj2e5bbD
eeZFIGi9v3OLLBKeAuOugCKMBB7DUshwgKj7zqew1UJEggOCTwb8O0kU+9h0UoWv
p50h5wESA5/NQFjQAde/MoMrU1goPO6cn1R2PWQnxn6NHThNLa6B5rmluJyJlPef
x4elUWY0GzlxOSTjh2fvpbFoe4zuPfeutnvi0v/fYcZqdUmVIkSoBPyUuAsuORFJ
EtHlgepZAE9bPFo22noicwkJac3AfOriJP6YRLj477JxPxpd1F1+M02cHSS+APCQ
A1iZQT0xWmJArzmoUUOSqwSonMJNsUvSq3xKX+udO7xPiEAGE/+QF4oIRynoYpgp
pU8RBWk6z/Kf
-----END CERTIFICATE-----`;

const ICON_B64 = "iVBORw0KGgoAAAANSUhEUgAAAGQAAABkCAIAAAD/gAIDAAAAtUlEQVR4nO3QQQkAIADAQLvY3Yb+reBHhnCwAOPGXlOXjfzgo2DBgpUHCxasPFiwYOXBggUrDxYsWHmwYMHKgwULVh4sWLDyYMGClQcLFqw8WLBg5cGCBSsPFixYebBgwcqDBQtWHixYsPJgwYKVBwsWrDxYsGDlwYIFKw8WLFh5sGDByoMFC1YeLFiw8mDBgpUHCxasPFiwYOXBggUrDxYsWHmwYMHKgwULVh4sWLDyYMF60wGvshHdcNTlQAAAAABJRU5ErkJggg==";

function sha1(buf) {
  return crypto.createHash("sha1").update(buf).digest("hex");
}

function cleanPem(raw) {
  const blocks = raw.match(/-----BEGIN[\s\S]+?-----END[^\n]+-----/g);
  return blocks ? blocks.join("\n") : raw;
}

function signRS256(payload, privateKey) {
  const hdr = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
  const bod = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sign = crypto.createSign("RSA-SHA256");
  sign.update(`${hdr}.${bod}`);
  return `${hdr}.${bod}.${sign.sign(privateKey, "base64url")}`;
}

async function getGoogleToken() {
  const now = Math.floor(Date.now() / 1000);
  const signed = signRS256({
    iss: SA_EMAIL,
    scope: "https://www.googleapis.com/auth/wallet_object.issuer",
    aud: "https://oauth2.googleapis.com/token",
    iat: now, exp: now + 3600
  }, SA_KEY);
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${signed}`
  });
  const d = await r.json();
  if (!d.access_token) throw new Error("Token error: " + JSON.stringify(d));
  return d.access_token;
}

async function ensureGiftCardClass(tok, logoUrl) {
  const classId = `${ISSUER_ID}.borgers_giftcards_v3`;
  const base = "https://walletobjects.googleapis.com/walletobjects/v1/genericClass";
  const classBody = {
    id: classId,
    issuerName: "BORGERS",
    ...(logoUrl ? { logo: {
      sourceUri: { uri: logoUrl },
      contentDescription: { defaultValue: { language: "es", value: "BORGERS" } }
    }} : {})
  };
  const chk = await fetch(`${base}/${encodeURIComponent(classId)}`, {
    headers: { Authorization: `Bearer ${tok}` }
  });
  if (chk.ok) {
    await syncGoogleClassLocations(`${base}/${encodeURIComponent(classId)}`, tok, await chk.json().catch(() => ({})));
    // PATCH to keep logo up to date
    await fetch(`${base}/${encodeURIComponent(classId)}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json" },
      body: JSON.stringify(classBody)
    });
    return classId;
  }
  const cr = await fetch(base, {
    method: "POST",
    headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json" },
    body: JSON.stringify(classBody)
  });
  if (!cr.ok) {
    const err = await cr.json().catch(() => ({}));
    throw new Error("GC class create failed: " + JSON.stringify(err));
  }
  await syncGoogleClassLocations(`${base}/${encodeURIComponent(classId)}`, tok);
  return classId;
}

const SUPA_URL = "https://paqgselmbbtndgmbtbym.supabase.co";
const SUPA_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InBhcWdzZWxtYmJ0bmRnbWJ0YnltIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU0MjMxODEsImV4cCI6MjA5MDk5OTE4MX0.l_T4xe-Q85kIWblq9OM3mudQftyaD3tzONFZ35q34Zs";
const H = { apikey: SUPA_KEY, Authorization: `Bearer ${SUPA_KEY}` };

async function buildAppleGiftCardPass(gc) {
  const balance = parseFloat(gc.balance || 0).toFixed(2);
  const original = parseFloat(gc.amount || 0).toFixed(2);
  const expiry = gc.expires_at ? gc.expires_at.split("T")[0] : "";

  // Fetch gift card design config
  const cfgRows = await fetch(`${SUPA_URL}/rest/v1/global_config?key=eq.giftcard_design`, { headers: H }).then(r => r.json()).catch(() => []);
  const gcDesign = (cfgRows[0] || {}).value || {};
  const logoUrl = gcDesign.logo_url || "";
  const bgColor = gcDesign.color_bg || "#000000";
  const accentColor = gcDesign.color_accent || "#FFC800";

  // Convert hex to rgb
  const hex = bgColor.replace("#", "");
  const r = parseInt(hex.slice(0,2),16), g = parseInt(hex.slice(2,4),16), b = parseInt(hex.slice(4,6),16);
  const bgRgb = `rgb(${r}, ${g}, ${b})`;

  // Fetch and resize logo
  let logoBuf = Buffer.from(ICON_B64, "base64");
  if (logoUrl) {
    try {
      const raw = await fetch(logoUrl).then(r => r.arrayBuffer()).then(a => Buffer.from(a));
      logoBuf = await sharp(raw).resize(320, 100, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
      console.log("[giftcard] logo fetched OK, size:", logoBuf.length);
    } catch (e) {
      console.log("[giftcard] logo fetch failed:", e.message);
    }
  }

  const passJson = {
    formatVersion: 1,
    passTypeIdentifier: PASS_TYPE_ID,
    serialNumber: `gc-${gc.id}`,
    teamIdentifier: TEAM_ID,
    organizationName: "BORGERS",
    description: "Gift Card BORGERS",
    backgroundColor: bgRgb,
    foregroundColor: "rgb(255, 255, 255)",
    labelColor: `rgb(${parseInt(accentColor.slice(1,3),16)}, ${parseInt(accentColor.slice(3,5),16)}, ${parseInt(accentColor.slice(5,7),16)})`,
    webServiceURL: "https://borgers-app.vercel.app/wws",
    authenticationToken: gc.id,
    // Sin relevantDate: Apple no lo admite en storeCard y podría limitar el aviso de cercanía a ese día
    ...appleRelevance(await fetchSucursales(), s => `¡Estás cerca de BORGERS ${s.nombre}! Disfruta una buena Borgers con tu gift card.`),
    storeCard: {
      primaryFields: [
        { key: "balance", label: "Saldo disponible", value: `$${balance}`, changeMessage: "Tu saldo BORGERS es ahora %@" }
      ],
      secondaryFields: [
        { key: "original", label: "Valor original", value: `$${original}` },
        { key: "expires", label: "Válida hasta", value: expiry }
      ],
      auxiliaryFields: [
        ...(gc.sold_to_name ? [{ key: "owner", label: "Para", value: gc.sold_to_name }] : [])
      ],
      backFields: [
        { key: "info", label: "¿Cómo usar?", value: "Presenta este pase en caja. El cajero escaneará el QR o ingresará el código." },
        {
          key: "notification",
          label: "Notificación",
          value: gc.notification || " ",
          ...(gc.notification ? { changeMessage: "%@" } : {})
        }
      ]
    },
    barcodes: [
      { message: gc.code, format: "PKBarcodeFormatQR", messageEncoding: "iso-8859-1", altText: gc.code }
    ]
  };

  const passJsonBuf = Buffer.from(JSON.stringify(passJson));
  const iconBuf = Buffer.from(ICON_B64, "base64");

  const manifest = {
    "pass.json": sha1(passJsonBuf),
    "icon.png": sha1(iconBuf),
    "icon@2x.png": sha1(iconBuf),
    "logo.png": sha1(logoBuf),
    "logo@2x.png": sha1(logoBuf)
  };
  const manifestBuf = Buffer.from(JSON.stringify(manifest));

  const certRaw = cleanPem(Buffer.from(process.env.APPLE_PASS_CERT, "base64").toString("utf8"));
  let keyRaw = cleanPem(Buffer.from(process.env.APPLE_PASS_KEY, "base64").toString("utf8"));
  if (keyRaw.includes("BEGIN PRIVATE KEY")) {
    const nodeKey = crypto.createPrivateKey(keyRaw);
    keyRaw = nodeKey.export({ type: "pkcs1", format: "pem" });
  }

  const certBlocks = certRaw.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) || [];
  const cert = forge.pki.certificateFromPem(certBlocks[0]);
  const key = forge.pki.privateKeyFromPem(keyRaw);
  const wwdr = forge.pki.certificateFromPem(WWDR_PEM);

  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(manifestBuf.toString("binary"));
  p7.addCertificate(cert);
  p7.addCertificate(wwdr);
  p7.addSigner({
    key, certificate: cert,
    digestAlgorithm: forge.pki.oids.sha1,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      { type: forge.pki.oids.signingTime, value: new Date() }
    ]
  });
  p7.sign({ detached: true });
  const sigBuf = Buffer.from(forge.asn1.toDer(p7.toAsn1()).getBytes(), "binary");

  const zip = new JSZip();
  zip.file("pass.json", passJsonBuf);
  zip.file("manifest.json", manifestBuf);
  zip.file("signature", sigBuf);
  zip.file("icon.png", iconBuf);
  zip.file("icon@2x.png", iconBuf);
  zip.file("logo.png", logoBuf);
  zip.file("logo@2x.png", logoBuf);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();

  const { action, gc } = req.body || {};
  if (!gc) return res.status(400).json({ error: "Faltan datos de gift card" });

  try {
    if (action === "apple") {
      if (!process.env.APPLE_PASS_CERT || !process.env.APPLE_PASS_KEY)
        return res.status(503).json({ error: "Apple Wallet no configurado" });
      const pkpass = await buildAppleGiftCardPass(gc);
      res.setHeader("Content-Type", "application/vnd.apple.pkpass");
      res.setHeader("Content-Disposition", `attachment; filename="borgers-giftcard.pkpass"`);
      return res.send(pkpass);
    }

    if (action === "google") {
      if (!ISSUER_ID || !SA_KEY)
        return res.status(503).json({ error: "Google Wallet no configurado" });

      // Fetch gift card design for logo URL
      const cfgRows = await fetch(`${SUPA_URL}/rest/v1/global_config?key=eq.giftcard_design`, { headers: H }).then(r => r.json()).catch(() => []);
      const gcDesign = (cfgRows[0] || {}).value || {};
      const logoUrl = "https://borgers-app.vercel.app/borgers-logo-square.png";
      const bgColor = gcDesign.color_bg || "#000000";

      const tok = await getGoogleToken();
      const classId = await ensureGiftCardClass(tok, logoUrl);
      const objectId = `${ISSUER_ID}.borgers_gc4_${gc.id}`;
      const balance = parseFloat(gc.balance || 0);

      const LOGO_URL = "https://borgers-app.vercel.app/borgers-logo-square.png";
      const gcObject = {
        id: objectId, classId, state: "ACTIVE",
        cardTitle: { defaultValue: { language: "es", value: "Gift Card BORGERS" } },
        subheader: { defaultValue: { language: "es", value: gc.sold_to_name || "BORGERS" } },
        header: { defaultValue: { language: "es", value: `$${balance.toFixed(2)}` } },
        logo: {
          sourceUri: { uri: LOGO_URL },
          contentDescription: { defaultValue: { language: "es", value: "BORGERS" } }
        },
        heroImage: {
          sourceUri: { uri: logoUrl || LOGO_URL },
          contentDescription: { defaultValue: { language: "es", value: "BORGERS" } }
        },
        textModulesData: [
          { header: "Saldo disponible", body: `$${balance.toFixed(2)}`, id: "balance" },
          { header: "Valor original", body: `$${parseFloat(gc.amount || 0).toFixed(2)}`, id: "original" },
          ...(gc.sold_to_name ? [{ header: "Para", body: gc.sold_to_name, id: "owner" }] : []),
          ...(gc.expires_at ? [{ header: "Válida hasta", body: gc.expires_at.split("T")[0], id: "expiry" }] : []),
          { header: "Código", body: gc.code, id: "code" }
        ],
        barcode: { type: "QR_CODE", value: gc.code, alternateText: gc.code },
        hexBackgroundColor: bgColor
      };

      const jwt = signRS256({
        iss: SA_EMAIL, aud: "google", typ: "savetowallet",
        iat: Math.floor(Date.now() / 1000),
        payload: { genericObjects: [gcObject] }
      }, SA_KEY);

      return res.json({ url: `https://pay.google.com/gp/v/save/${jwt}` });
    }

    return res.status(400).json({ error: "Acción inválida" });
  } catch (e) {
    console.error("[wallet-giftcard]", e.message);
    return res.status(500).json({ error: e.message });
  }
}

handler.buildAppleGiftCardPass = buildAppleGiftCardPass;
module.exports = handler;
