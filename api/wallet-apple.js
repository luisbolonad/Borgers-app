const crypto = require("crypto");
const JSZip = require("jszip");
const forge = require("node-forge");

const PASS_TYPE_ID = process.env.APPLE_PASS_TYPE_ID;
const TEAM_ID = process.env.APPLE_TEAM_ID;
const SUPA_URL = "https://paqgselmbbtndgmbtbym.supabase.co";
const SUPA_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InBhcWdzZWxtYmJ0bmRnbWJ0YnltIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU0MjMxODEsImV4cCI6MjA5MDk5OTE4MX0.l_T4xe-Q85kIWblq9OM3mudQftyaD3tzONFZ35q34Zs";

// Apple WWDR G4 — public cert, embedded to avoid env var issues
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

// 100x100 amber PNG (#F5A623 - BORGERS brand color) embedded as base64
const ICON_B64 = "iVBORw0KGgoAAAANSUhEUgAAAGQAAABkCAIAAAD/gAIDAAAAtUlEQVR4nO3QQQkAIADAQLvY3Yb+reBHhnCwAOPGXlOXjfzgo2DBgpUHCxasPFiwYOXBggUrDxYsWHmwYMHKgwULVh4sWLDyYMGClQcLFqw8WLBg5cGCBSsPFixYebBgwcqDBQtWHixYsPJgwYKVBwsWrDxYsGDlwYIFKw8WLFh5sGDByoMFC1YeLFiw8mDBgpUHCxasPFiwYOXBggUrDxYsWHmwYMHKgwULVh4sWLDyYMF60wGvshHdcNTlQAAAAABJRU5ErkJggg==";

function sha1(buf) {
  return crypto.createHash("sha1").update(buf).digest("hex");
}

// Strip OpenSSL "Bag Attributes" headers, keep only PEM blocks
function cleanPem(raw) {
  const blocks = raw.match(/-----BEGIN[\s\S]+?-----END[^\n]+-----/g);
  return blocks ? blocks.join("\n") : raw;
}

async function fetchLocations() {
  try {
    const r = await fetch(`${SUPA_URL}/rest/v1/sucursales?select=lat,lng,radio_metros,wallet_message,nombre&order=nombre`, {
      headers: { apikey: SUPA_KEY, Authorization: `Bearer ${SUPA_KEY}` }
    });
    const sucs = await r.json();
    if (!Array.isArray(sucs)) return [];
    return sucs.filter(s => s.lat && s.lng).map(s => ({
      latitude: parseFloat(s.lat),
      longitude: parseFloat(s.lng),
      maxDistance: s.radio_metros || 200,
      relevantText: s.wallet_message || `¡Estás cerca de BORGERS ${s.nombre}! Muestra tu tarjeta.`
    }));
  } catch { return []; }
}

async function buildPass(card, customer, program, { showPromoNotification = false, showBalanceNotification = true } = {}) {
  const pts = program.tipo === "puntos" ? Math.floor(card.puntos || 0) : (card.sellos || 0);
  const maxPts = program.tipo === "puntos" ? null : (program.meta_sellos || 10);
  const locations = await fetchLocations();

  const passJson = {
    formatVersion: 1,
    passTypeIdentifier: PASS_TYPE_ID,
    serialNumber: card.id,
    teamIdentifier: TEAM_ID,
    organizationName: "BORGERS",
    description: `${program.nombre} - Fidelización`,
    backgroundColor: "rgb(30, 26, 14)",
    foregroundColor: "rgb(255, 255, 255)",
    labelColor: "rgb(255, 200, 0)",
    logoText: "BORGERS",
    storeCard: {
      primaryFields: [
        {
          key: "balance",
          label: program.tipo === "puntos" ? "Puntos" : "Sellos",
          value: maxPts ? `${pts} / ${maxPts}` : String(pts),
          ...(showBalanceNotification ? {
            changeMessage: program.tipo === "puntos"
              ? "¡Acumulaste %@ puntos en BORGERS! 🔥"
              : "¡Nuevo sello! Tienes %@ 🔥"
          } : {})
        }
      ],
      auxiliaryFields: [
        { key: "name", label: "Cliente", value: customer.nombre || "Cliente" },
        { key: "prog", label: "Programa", value: program.nombre }
      ],
      backFields: [
        {
          key: "promo",
          label: "Promoción",
          value: program.promo_message || " ",
          ...(showPromoNotification && program.promo_message ? { changeMessage: "%@" } : {})
        }
      ]
    },
    webServiceURL: "https://borgers-app.vercel.app/wws",
    authenticationToken: card.id,
    barcodes: [
      {
        message: customer.token,
        format: "PKBarcodeFormatQR",
        messageEncoding: "iso-8859-1",
        altText: customer.token
      }
    ],
    locations: locations
  };

  const passJsonBuf = Buffer.from(JSON.stringify(passJson));

  const logoBuf = Buffer.from(ICON_B64, "base64");

  const manifest = {
    "pass.json": sha1(passJsonBuf),
    "icon.png": sha1(logoBuf),
    "logo.png": sha1(logoBuf)
  };
  const manifestBuf = Buffer.from(JSON.stringify(manifest));

  // Sign with PKCS7
  const certRaw = cleanPem(Buffer.from(process.env.APPLE_PASS_CERT, "base64").toString("utf8"));
  let keyRaw = cleanPem(Buffer.from(process.env.APPLE_PASS_KEY, "base64").toString("utf8"));

  // If PKCS8 (BEGIN PRIVATE KEY), convert to PKCS1 for node-forge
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
    key,
    certificate: cert,
    digestAlgorithm: forge.pki.oids.sha1,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      { type: forge.pki.oids.signingTime, value: new Date() }
    ]
  });
  p7.sign({ detached: true });

  const sigBuf = Buffer.from(forge.asn1.toDer(p7.toAsn1()).getBytes(), "binary");

  // Build .pkpass zip
  const zip = new JSZip();
  zip.file("pass.json", passJsonBuf);
  zip.file("manifest.json", manifestBuf);
  zip.file("signature", sigBuf);
  zip.file("icon.png", logoBuf);
  zip.file("logo.png", logoBuf);

  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();

  if (!PASS_TYPE_ID || !TEAM_ID || !process.env.APPLE_PASS_CERT || !process.env.APPLE_PASS_KEY) {
    return res.status(503).json({ error: "Apple Wallet no configurado" });
  }

  const { card, customer, program } = req.body || {};
  if (!card || !customer || !program) {
    return res.status(400).json({ error: "Faltan datos" });
  }

  try {
    const pkpassBuf = await buildPass(card, customer, program);
    res.setHeader("Content-Type", "application/vnd.apple.pkpass");
    res.setHeader("Content-Disposition", 'attachment; filename="borgers.pkpass"');
    return res.send(pkpassBuf);
  } catch (e) {
    console.error("[wallet-apple]", e.message);
    return res.status(500).json({ error: e.message });
  }
}

module.exports = handler;
module.exports.buildPass = buildPass;
