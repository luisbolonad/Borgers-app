const { enviarPush } = require("./_comunicados");

module.exports = async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  if (req.headers["x-cron-secret"] !== process.env.CRON_SECRET) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const { sucursal, titulo, autor } = req.body || {};

  try {
    return res.json(await enviarPush({ sucursal, titulo, autor }));
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
