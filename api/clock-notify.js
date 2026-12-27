const { getAccessToken, sendFCM, getServiceAccount } = require("./fcm");

const SUPA_URL = process.env.SUPABASE_URL;
const SUPA_KEY = process.env.SUPABASE_SERVICE_KEY;

async function supaGet(table, query) {
  const r = await fetch(`${SUPA_URL}/rest/v1/${table}${query}`, {
    headers: { "apikey": SUPA_KEY, "Authorization": `Bearer ${SUPA_KEY}` }
  });
  return r.json();
}

async function supaDelete(table, query) {
  await fetch(`${SUPA_URL}/rest/v1/${table}${query}`, {
    method: "DELETE",
    headers: { "apikey": SUPA_KEY, "Authorization": `Bearer ${SUPA_KEY}` }
  });
}

// Envía a todos los celulares de un empleado y devuelve cuántos lo recibieron
async function enviar(accessToken, projectId, tokens, titulo, texto, errores) {
  let ok = 0;
  for (const { token } of tokens) {
    try {
      const r = await sendFCM(accessToken, projectId, token, titulo, texto);
      if (r.name) { ok++; continue; }
      const codigo = r.error?.details?.find(d => d.errorCode)?.errorCode || r.error?.status || "DESCONOCIDO";
      errores.push(codigo);
      // El celular ya no existe para Firebase: se borra para que la app vuelva a pedir activarlo
      if (codigo === "UNREGISTERED") await supaDelete("push_tokens", `?token=eq.${encodeURIComponent(token)}`);
    } catch (e) {
      errores.push(e.message);
    }
  }
  return ok;
}

module.exports = async function handler(req, res) {
  if (req.headers["x-cron-secret"] !== process.env.CRON_SECRET) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  try {
    // Hora actual Ecuador (UTC-5)
    const now = new Date(Date.now() - 5 * 60 * 60 * 1000);
    const ahoraMins = now.getUTCHours() * 60 + now.getUTCMinutes();
    const hoyNum = now.getUTCDay() === 0 ? 7 : now.getUTCDay(); // 1=Lunes..7=Domingo
    const hoyFecha = now.toISOString().slice(0, 10);

    // Cargar horarios activos para hoy
    const horarios = await supaGet("horarios_sucursal", `?dia_semana=eq.${hoyNum}&activo=eq.true`);
    if (!Array.isArray(horarios) || !horarios.length) return res.json({ sent: 0, reason: "no horarios" });

    // Cargar usuarios y tokens
    const [usuarios, tokens] = await Promise.all([
      supaGet("users", "?activo=eq.true&select=id,nombre,sucursal"),
      supaGet("push_tokens", "?select=*"),
    ]);

    const sa = getServiceAccount();
    const accessToken = await getAccessToken(sa);
    if (!accessToken) throw new Error("Firebase no entregó acceso: revisar FIREBASE_SERVICE_ACCOUNT");
    if (!Array.isArray(usuarios) || !Array.isArray(tokens)) throw new Error("Supabase no entregó usuarios o celulares");

    let sent = 0;
    const errores = [];
    const sinCelular = new Set(); // empleados que debían recibir aviso y no tienen notificaciones activas
    const notificados = new Set();

    for (const h of horarios) {
      const [heH, heM] = h.hora_entrada.slice(0, 5).split(":").map(Number);
      const [hsH, hsM] = h.hora_salida.slice(0, 5).split(":").map(Number);
      const entradaMins = heH * 60 + heM;
      const salidaMins = hsH * 60 + hsM;

      // Empleados de esta sucursal
      const empsSuc = usuarios.filter(u => u.sucursal === h.sucursal);
      if (!empsSuc.length) continue;

      // Registros de asistencia de hoy para esta sucursal
      const userIds = empsSuc.map(u => u.id).join(",");
      const registros = await supaGet("clock_registros",
        `?user_id=in.(${userIds})&fecha=eq.${hoyFecha}&select=user_id,tipo`
      );

      for (const emp of empsSuc) {
        const key = `${emp.id}`;
        if (notificados.has(key + "_entrada") && notificados.has(key + "_salida")) continue;

        const empRecs = registros.filter(r => r.user_id === emp.id);
        const tieneEntrada = empRecs.some(r => r.tipo === "entrada");
        const tieneSalida = empRecs.some(r => r.tipo === "salida");

        const empTokens = tokens.filter(t => String(t.user_id) === String(emp.id));
        // Notificación entrada: 15 min después si no marcó
        const avisarEntrada = !tieneEntrada && ahoraMins >= entradaMins + 15 && ahoraMins <= entradaMins + 20;
        // Recordatorio salida: 15 min antes de la hora de salida
        const avisarSalida = !tieneSalida && ahoraMins >= salidaMins - 15 && ahoraMins <= salidaMins - 10;
        if (!avisarEntrada && !avisarSalida) continue;
        if (!empTokens.length) { sinCelular.add(emp.id); continue; }

        if (avisarEntrada) {
          if (await enviar(accessToken, sa.project_id, empTokens,
            "⚠️ No registraste tu entrada",
            `Debías ingresar a las ${h.hora_entrada.slice(0,5)}. El no registro puede generar multas o sanciones.`,
            errores)) sent++;
          notificados.add(key + "_entrada");
        }
        if (avisarSalida) {
          if (await enviar(accessToken, sa.project_id, empTokens,
            "🔔 Recuerda marcar tu salida",
            `Tu hora de salida es a las ${h.hora_salida.slice(0,5)}. Recuerda registrarla en el app.`,
            errores)) sent++;
          notificados.add(key + "_salida");
        }
      }
    }

    if (errores.length || sinCelular.size) {
      console.log("[clock-notify]", JSON.stringify({ sent, errores, sinCelular: [...sinCelular] }));
    }
    return res.json({ sent, errores: errores.length, sin_celular: sinCelular.size, hora_ec: `${now.getUTCHours()}:${String(now.getUTCMinutes()).padStart(2,"0")}` });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
