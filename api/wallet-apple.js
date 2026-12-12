const crypto = require("crypto");
const JSZip = require("jszip");
const forge = require("node-forge");

const PASS_TYPE_ID = process.env.APPLE_PASS_TYPE_ID;
const TEAM_ID = process.env.APPLE_TEAM_ID;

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

async function buildPass(card, customer, program) {
  const pts = program.tipo === "puntos" ? Math.floor(card.puntos || 0) : (card.sellos || 0);
  const maxPts = program.tipo === "puntos" ? null : (program.meta_sellos || 10);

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
          value: maxPts ? `${pts} / ${maxPts}` : pts
        }
      ],
      auxiliaryFields: [
        { key: "name", label: "Cliente", value: customer.nombre || "Cliente" },
        { key: "prog", label: "Programa", value: program.nombre }
      ]
    },
    barcodes: [
      {
        message: customer.token,
        format: "PKBarcodeFormatQR",
        messageEncoding: "iso-8859-1",
        altText: customer.token
      }
    ]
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
  const certDecoded = Buffer.from(process.env.APPLE_PASS_CERT, "base64").toString("utf8");
  const keyDecoded = Buffer.from(process.env.APPLE_PASS_KEY, "base64").toString("utf8");
  const wwdrDecoded = Buffer.from(process.env.APPLE_PASS_WWDR, "base64").toString("utf8");

  console.log("[wallet-apple] CERT first50:", certDecoded.substring(0, 50).replace(/\n/g, "\\n"));
  console.log("[wallet-apple] KEY first50:", keyDecoded.substring(0, 50).replace(/\n/g, "\\n"));
  console.log("[wallet-apple] WWDR first50:", wwdrDecoded.substring(0, 50).replace(/\n/g, "\\n"));

  const certRaw = cleanPem(certDecoded);
  let keyRaw = cleanPem(keyDecoded);
  const wwdrRaw = cleanPem(wwdrDecoded);

  console.log("[wallet-apple] CERT clean first50:", certRaw.substring(0, 50).replace(/\n/g, "\\n"));
  console.log("[wallet-apple] KEY clean first50:", keyRaw.substring(0, 50).replace(/\n/g, "\\n"));
  console.log("[wallet-apple] WWDR clean first50:", wwdrRaw.substring(0, 50).replace(/\n/g, "\\n"));

  // If PKCS8 (BEGIN PRIVATE KEY), convert to PKCS1 (RSA PRIVATE KEY) for node-forge
  if (keyRaw.includes("BEGIN PRIVATE KEY")) {
    const nodeKey = crypto.createPrivateKey(keyRaw);
    keyRaw = nodeKey.export({ type: "pkcs1", format: "pem" });
    console.log("[wallet-apple] converted PKCS8 → PKCS1");
  }

  const certBlocks = certRaw.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) || [];
  console.log("[wallet-apple] certBlocks count:", certBlocks.length);

  let cert, key, wwdr;
  try { cert = forge.pki.certificateFromPem(certBlocks[0]); console.log("[wallet-apple] cert OK"); }
  catch(e) { throw new Error("CERT parse failed: " + e.message); }
  try { key = forge.pki.privateKeyFromPem(keyRaw); console.log("[wallet-apple] key OK"); }
  catch(e) { throw new Error("KEY parse failed: " + e.message); }
  try { wwdr = forge.pki.certificateFromPem(wwdrRaw); console.log("[wallet-apple] wwdr OK"); }
  catch(e) { throw new Error("WWDR parse failed: " + e.message); }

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

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();

  if (!PASS_TYPE_ID || !TEAM_ID || !process.env.APPLE_PASS_CERT) {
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
};
