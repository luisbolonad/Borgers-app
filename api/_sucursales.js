// Locales con coordenadas, para los avisos de cercanía de Apple y Google Wallet.
// El "_" del nombre evita que Vercel lo cuente como una función más.
const SUPA_URL = "https://paqgselmbbtndgmbtbym.supabase.co";
const SUPA_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InBhcWdzZWxtYmJ0bmRnbWJ0YnltIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU0MjMxODEsImV4cCI6MjA5MDk5OTE4MX0.l_T4xe-Q85kIWblq9OM3mudQftyaD3tzONFZ35q34Zs";
const MAX_LOCALES = 10; // tope de Apple y de Google por pase

async function fetchSucursales() {
  try {
    const r = await fetch(`${SUPA_URL}/rest/v1/sucursales?select=nombre,lat,lng,wallet_radio_metros,wallet_message&order=nombre`, {
      headers: { apikey: SUPA_KEY, Authorization: `Bearer ${SUPA_KEY}` }
    });
    const sucs = await r.json();
    if (!Array.isArray(sucs)) return [];
    return sucs.filter(s => s.lat && s.lng).slice(0, MAX_LOCALES);
  } catch { return []; }
}

// Claves "locations" y "maxDistance" de pass.json. maxDistance va en la raíz del pase y
// Apple usa el menor entre ese valor y su propio límite (unos 100 m en tarjetas de tienda).
function appleRelevance(sucs, textFor) {
  if (!sucs.length) return {};
  return {
    maxDistance: Math.max(...sucs.map(s => s.wallet_radio_metros || 150)),
    locations: sucs.map(s => ({
      latitude: parseFloat(s.lat),
      longitude: parseFloat(s.lng),
      relevantText: textFor(s)
    }))
  };
}

// En Google el texto y la distancia los decide Google; solo se mandan las coordenadas.
function googleMerchantLocations(sucs) {
  return sucs.map(s => ({ latitude: parseFloat(s.lat), longitude: parseFloat(s.lng) }));
}

function sameLocations(a, b) {
  const key = l => (l || []).map(x => `${Number(x.latitude).toFixed(5)},${Number(x.longitude).toFixed(5)}`).sort().join("|");
  return key(a) === key(b);
}

// Pone los locales en la clase de Google; así también llegan a las tarjetas ya guardadas.
// Un fallo aquí no debe impedir que el cliente guarde su tarjeta.
async function syncGoogleClassLocations(url, tok, current, extraBody = {}) {
  try {
    const merchantLocations = googleMerchantLocations(await fetchSucursales());
    if (!merchantLocations.length || sameLocations(current?.merchantLocations, merchantLocations)) return;
    const r = await fetch(url, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json" },
      body: JSON.stringify({ merchantLocations, ...extraBody })
    });
    if (!r.ok) console.error("[wallet] merchantLocations no guardado:", r.status, await r.text());
  } catch (e) { console.error("[wallet] merchantLocations:", e.message); }
}

module.exports = { fetchSucursales, appleRelevance, syncGoogleClassLocations };
