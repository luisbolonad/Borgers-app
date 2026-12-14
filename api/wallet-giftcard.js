const crypto = require("crypto");
const JSZip = require("jszip");
const forge = require("node-forge");

const PASS_TYPE_ID = process.env.APPLE_PASS_TYPE_ID || "pass.com.borgers.loyalty";
const TEAM_ID = process.env.APPLE_TEAM_ID || "P8LZQGN8PP";
const ISSUER_ID = process.env.GOOGLE_WALLET_ISSUER_ID;
const SA = JSON.parse(process.env.GOOGLE_WALLET_SERVICE_ACCOUNT || "{}");
const SA_EMAIL = SA.client_email || "";
const SA_KEY = SA.private_key || "";

// WWDR G4 cert (same as wallet-apple.js)
const WWDR_PEM = `-----BEGIN CERTIFICATE-----
MIIEVTCCAj2gAwIBAgIUBc+uyFYlxwJV1TaGkzNVfRMHlcswDQYJKoZIhvcNAQEL
BQAwYjELMAkGA1UEBhMCVVMxEzARBgNVBAoTCkFwcGxlIEluYy4xJjAkBgNVBAsT
HUFwcGxlIENlcnRpZmljYXRpb24gQXV0aG9yaXR5MRYwFAYDVQQDEw1BcHBsZSBS
b290IENBMB4XDTIxMTAxMzE5MTYzMVoXDTI5MTAxMzE5MTYzMVowTzELMAkGA1UE
BhMCVVMxEzARBgNVBAoTCkFwcGxlIEluYy4xKzApBgNVBAMTIkFwcGxlIFdvcmxk
d2lkZSBEZXZlbG9wZXIgUmVsYXRpb25zMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcD
QgAEW3jL3FqeQXMR7bOFBuDVZLrFzJU/0x1lNIAERTEXXJRuXbxGtaOOBijQMj1f
8D5D0mWBioYYMy8gf0h+8f2saqOBozCBoDAfBgNVHSMEGDAWgBQr0GlHlHYJ/vRr
jS5ApvdHTX8IXjAdBgNVHQ4EFgQUNkOwBPM2DO/7KDekuGh0xEBiMzAwDgYDVR0P
AQH/BAQDAgGGMBIGA1UdEwEB/wQIMAYBAf8CAQAwOgYDVR0fBDMwMTAvoC2gK4Yp
aHR0cDovL2NybC5hcHBsZS5jb20vYXBwbGVyb290Y2EvY3JsLmNybDANBgkqhkiG
9w0BAQsFAAOCAgEABROjlK7q1NQM7HfmG7eHG9jR/pCfBHNDzjPFMCBNBRGm/FHr
yIJG5v9TSCymEJ4Xf6pNzq/H8cVlKYHJH5y4mq+HK5T7G9WEEj7L5PD/DgPbxqIz
jMFKf5bBNAaJiPWqY8yKLvnFYilW0+MmpRQr6J3cxIxz1Wd4VHxovgFpQWCAnA3n
c0UcHMzPJpQ7T5bI9QSlKYi6p+5gOMfD0jV1vFMWC1A/B8fMaTFJ1+6U6Yn4MVGT
7wPAFSjliqjlLWTHvxCJVH6xDxVMzMNxFKFJoIMh2VrUHG0r2XLcN3ZYLDOFq2l4
I6tHGSmb7i1OiD7cMTwc1PVHFVJl/QIDAQAB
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

async function ensureGiftCardClass(tok) {
  const classId = `${ISSUER_ID}.borgers_giftcards`;
  const base = "https://walletobjects.googleapis.com/walletobjects/v1/giftCardClass";
  const chk = await fetch(`${base}/${encodeURIComponent(classId)}`, {
    headers: { Authorization: `Bearer ${tok}` }
  });
  if (chk.ok) return classId;
  await fetch(base, {
    method: "POST",
    headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      id: classId,
      issuerName: "BORGERS",
      programLogo: {
        sourceUri: { uri: "https://i.imgur.com/1QhMXqX.png" },
        contentDescription: { defaultValue: { language: "es-EC", value: "BORGERS" } }
      },
      reviewStatus: "UNDER_REVIEW",
      hexBackgroundColor: "#000000"
    })
  });
  return classId;
}

async function buildAppleGiftCardPass(gc) {
  const balance = parseFloat(gc.balance || 0).toFixed(2);
  const original = parseFloat(gc.amount || 0).toFixed(2);
  const expiry = gc.expires_at ? gc.expires_at.split("T")[0] : "";

  const passJson = {
    formatVersion: 1,
    passTypeIdentifier: PASS_TYPE_ID,
    serialNumber: `gc-${gc.id}`,
    teamIdentifier: TEAM_ID,
    organizationName: "BORGERS",
    description: "Gift Card BORGERS",
    backgroundColor: "rgb(0, 0, 0)",
    foregroundColor: "rgb(255, 255, 255)",
    labelColor: "rgb(255, 200, 0)",
    generic: {
      primaryFields: [
        { key: "balance", label: "Saldo disponible", value: `$${balance}` }
      ],
      secondaryFields: [
        { key: "original", label: "Valor original", value: `$${original}` },
        { key: "expires", label: "Válida hasta", value: expiry }
      ],
      auxiliaryFields: [
        { key: "code", label: "Código", value: gc.code },
        ...(gc.sold_to_name ? [{ key: "owner", label: "Para", value: gc.sold_to_name }] : [])
      ],
      backFields: [
        { key: "info", label: "¿Cómo usar?", value: "Presenta este pase en caja. El cajero escaneará el QR o ingresará el código." }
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
    "logo.png": sha1(iconBuf)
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
  zip.file("logo.png", iconBuf);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

module.exports = async function handler(req, res) {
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
      const tok = await getGoogleToken();
      const classId = await ensureGiftCardClass(tok);
      const objectId = `${ISSUER_ID}.borgers_gc_${gc.id}`;
      const balance = parseFloat(gc.balance || 0);

      const gcObject = {
        id: objectId, classId, state: "ACTIVE",
        cardNumber: gc.code,
        pin: gc.code,
        balance: { micros: Math.round(balance * 1000000), currencyCode: "USD" },
        balanceUpdateTime: { date: new Date().toISOString().split("T")[0] },
        textModulesData: [
          { header: "Valor original", body: `$${parseFloat(gc.amount || 0).toFixed(2)}`, id: "original" },
          ...(gc.sold_to_name ? [{ header: "Para", body: gc.sold_to_name, id: "owner" }] : []),
          ...(gc.expires_at ? [{ header: "Válida hasta", body: gc.expires_at.split("T")[0], id: "expiry" }] : [])
        ],
        barcode: { type: "QR_CODE", value: gc.code, alternateText: gc.code },
        hexBackgroundColor: "#000000"
      };

      const jwt = signRS256({
        iss: SA_EMAIL, aud: "google", typ: "savetowallet",
        iat: Math.floor(Date.now() / 1000),
        payload: { giftCardObjects: [gcObject] }
      }, SA_KEY);

      return res.json({ url: `https://pay.google.com/gp/v/save/${jwt}` });
    }

    return res.status(400).json({ error: "Acción inválida" });
  } catch (e) {
    console.error("[wallet-giftcard]", e.message);
    return res.status(500).json({ error: e.message });
  }
};
