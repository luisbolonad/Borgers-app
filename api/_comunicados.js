// Envío de comunicados: lo usan push-comunicado (al instante) y notify (programados)
const { getAccessToken, sendFCM, getServiceAccount } = require("./fcm");

const SUPA_URL = process.env.SUPABASE_URL;
const SUPA_KEY = process.env.SUPABASE_SERVICE_KEY;
const H = { "apikey": SUPA_KEY, "Authorization": `Bearer ${SUPA_KEY}` };

async function supaGet(table, query) {
  const r = await fetch(`${SUPA_URL}/rest/v1/${table}${query}`, { headers: H });
  return r.json();
}

async function buscarCelulares(sucursal) {
  const tokenRows = [];
  if (sucursal) {
    // Send to specific sucursal
    const rows = await supaGet("push_tokens", `?sucursal=eq.${encodeURIComponent(sucursal)}`);
    if (Array.isArray(rows)) tokenRows.push(...rows);

    // Also users from that sucursal who registered by user_id
    const users = await supaGet("users", `?sucursal=eq.${encodeURIComponent(sucursal)}&activo=eq.true&select=id`);
    if (Array.isArray(users) && users.length) {
      const rows3 = await supaGet("push_tokens", `?user_id=in.(${users.map(u => u.id).join(",")})`);
      if (Array.isArray(rows3)) tokenRows.push(...rows3);
    }
  } else {
    // Send to all
    const rows = await supaGet("push_tokens", "?select=*");
    if (Array.isArray(rows)) tokenRows.push(...rows);
  }
  return [...new Map(tokenRows.map(r => [r.token, r])).values()];
}

async function enviarPush({ sucursal, titulo, autor }, acceso) {
  const celulares = await buscarCelulares(sucursal);
  if (!celulares.length) return { sent: 0, total: 0, errores: [] };

  const sa = getServiceAccount();
  const accessToken = acceso || await getAccessToken(sa);

  let sent = 0;
  const errores = [];
  for (const { token } of celulares) {
    try {
      const result = await sendFCM(accessToken, sa.project_id, token,
        `📢 ${autor || "Borgers"}`,
        titulo || "Tienes un nuevo comunicado"
      );
      if (result.name) sent++;
      else errores.push(result.error?.details?.find(d => d.errorCode)?.errorCode || result.error?.status || "DESCONOCIDO");
    } catch (e) {
      errores.push(e.message);
    }
  }
  const res = { sent, total: celulares.length, errores };
  console.log("[comunicados] push", JSON.stringify(res));
  return res;
}

// Envía los comunicados programados cuya hora ya llegó.
// created_at es la fecha de publicación; push_enviado=false marca los que faltan avisar.
async function enviarProgramados() {
  const vencidos = `push_enviado=eq.false&created_at=lte.${new Date().toISOString()}`;
  const pendientes = await supaGet("comunicados", `?${vencidos}&select=id&order=created_at`);
  if (!Array.isArray(pendientes)) throw new Error(pendientes?.message || "Supabase no entregó los comunicados");
  if (!pendientes.length) return { comunicados: 0 };

  // Primero el acceso a Firebase: si falla, quedan pendientes para el próximo minuto
  const acceso = await getAccessToken(getServiceAccount());
  if (!acceso) throw new Error("Firebase no entregó acceso: revisar FIREBASE_SERVICE_ACCOUNT");

  let comunicados = 0, sent = 0, total = 0;
  const errores = [];
  for (const { id } of pendientes) {
    // Se marca antes de enviar y solo si sigue pendiente, para no avisar dos veces
    const r = await fetch(`${SUPA_URL}/rest/v1/comunicados?id=eq.${id}&${vencidos}`, {
      method: "PATCH",
      headers: { ...H, "Content-Type": "application/json", "Prefer": "return=representation" },
      body: JSON.stringify({ push_enviado: true })
    });
    const filas = await r.json();
    if (!r.ok || !filas.length) continue;
    const c = filas[0];
    const res = await enviarPush({ sucursal: c.sucursal, titulo: c.titulo, autor: c.autor_nombre }, acceso);
    comunicados++;
    sent += res.sent;
    total += res.total;
    errores.push(...res.errores);
  }
  return { comunicados, sent, total, errores };
}

module.exports = { enviarPush, enviarProgramados };
