const nodemailer = require("nodemailer");

const SUPA_URL = "https://paqgselmbbtndgmbtbym.supabase.co";
const SUPA_KEY = process.env.SUPABASE_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InBhcWdzZWxtYmJ0bmRnbWJ0YnltIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU0MjMxODEsImV4cCI6MjA5MDk5OTE4MX0.l_T4xe-Q85kIWblq9OM3mudQftyaD3tzONFZ35q34Zs";
const APP_URL = "https://borgers-app.vercel.app";
const PROG_ID = "87b01f34-34f1-42f2-9b05-8245d64083bc";

async function supaGet(table, query) {
  const r = await fetch(`${SUPA_URL}/rest/v1/${table}${query}`, {
    headers: { apikey: SUPA_KEY, Authorization: "Bearer " + SUPA_KEY }
  });
  return r.json();
}

function buildEmail(nombre, sellos, link) {
  const primerNombre = nombre.split(" ")[0];
  const sellosTexto = sellos === 1 ? "1 sello" : `${sellos} sellos`;

  return `
<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f5f5f5;font-family:Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f5f5f5;padding:30px 0;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;overflow:hidden;max-width:600px;width:100%;">

        <!-- Header -->
        <tr><td style="background:#000000;padding:28px;text-align:center;">
          <img src="https://i.imgur.com/O0RYheN.png" alt="BORGERS" style="height:50px;" onerror="this.style.display='none'"/>
          <div style="color:#ffffff;font-size:22px;font-weight:bold;letter-spacing:3px;margin-top:8px;">BORGERS</div>
        </td></tr>

        <!-- Body -->
        <tr><td style="padding:36px 40px;">
          <p style="font-size:16px;color:#333;margin:0 0 16px;">Estimado/a <strong>${primerNombre}</strong>,</p>
          <p style="font-size:15px;color:#555;line-height:1.6;margin:0 0 20px;">
            Hemos migrado nuestro sistema de tarjetas de fidelización a una nueva plataforma para brindarte una mejor experiencia.
          </p>

          <div style="background:#fff8e1;border-left:4px solid #FFC107;border-radius:6px;padding:16px 20px;margin-bottom:24px;">
            <p style="margin:0;font-size:15px;color:#333;font-weight:bold;">¿Qué significa esto para ti?</p>
            <p style="margin:8px 0 0;font-size:14px;color:#555;line-height:1.5;">
              Tus sellos acumulados <strong>no se pierden</strong> — los hemos transferido a tu nueva tarjeta.
              Actualmente tienes <strong style="color:#E65100;">${sellosTexto}</strong> guardados y los encontrarás tal como los dejaste.
            </p>
          </div>

          <p style="font-size:15px;color:#333;font-weight:bold;margin:0 0 12px;">Para continuar acumulando sellos, solo debes hacer dos cosas:</p>
          <ol style="font-size:14px;color:#555;line-height:2;padding-left:20px;margin:0 0 28px;">
            <li><strong>Elimina</strong> tu tarjeta anterior de tu wallet</li>
            <li><strong>Agrega tu nueva tarjeta</strong> haciendo clic en el botón de abajo</li>
          </ol>

          <!-- CTA Button -->
          <div style="text-align:center;margin:0 0 32px;">
            <a href="${link}" style="display:inline-block;background:#000000;color:#ffffff;text-decoration:none;padding:16px 36px;border-radius:8px;font-size:16px;font-weight:bold;letter-spacing:1px;">
              👉 Ver mi nueva tarjeta BORGERS
            </a>
          </div>

          <hr style="border:none;border-top:1px solid #eee;margin:0 0 24px;"/>

          <p style="font-size:14px;color:#888;margin:0 0 10px;">¿Tienes alguna duda? Contáctanos:</p>
          <p style="font-size:14px;color:#555;margin:0 0 6px;">
            📱 <strong>WhatsApp Cuenca:</strong> <a href="https://wa.me/593983003529" style="color:#25D366;text-decoration:none;">+593 98 300 3529</a>
          </p>
          <p style="font-size:14px;color:#555;margin:0 0 6px;">
            📱 <strong>WhatsApp Entre Ríos:</strong> <a href="https://wa.me/593958703858" style="color:#25D366;text-decoration:none;">+593 95 870 3858</a>
          </p>
          <p style="font-size:14px;color:#555;margin:0 0 24px;">
            📸 <strong>Instagram:</strong> <a href="https://instagram.com/borgers_ec" style="color:#E1306C;text-decoration:none;">@borgers_ec</a>
          </p>

          <p style="font-size:15px;color:#333;margin:0;">¡Gracias por ser parte de la familia BORGERS! 🍔</p>
          <p style="font-size:14px;color:#888;margin:8px 0 0;"><strong>El equipo BORGERS</strong></p>
        </td></tr>

        <!-- Footer -->
        <tr><td style="background:#f0f0f0;padding:16px;text-align:center;">
          <p style="margin:0;font-size:11px;color:#aaa;">Este correo fue enviado porque eres cliente de BORGERS.</p>
        </td></tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  // Apagado: este endpoint no pide autenticación y cualquiera podría enviar
  // el email a todos los clientes. No reactivar sin validar al usuario en el servidor.
  return res.status(403).json({ error: "El envío de emails está desactivado por seguridad." });

  const { preview_email } = req.body || {};

  try {
    // Fetch all customers with loyalty cards for program 2027
    const cards = await supaGet("loyalty_cards", `?program_id=eq.${PROG_ID}&select=customer_id,sellos`);
    const customerIds = cards.map(c => c.customer_id);
    const cardMap = Object.fromEntries(cards.map(c => [c.customer_id, c.sellos || 0]));

    const customers = await supaGet("loyalty_customers", `?id=in.(${customerIds.join(",")})&select=id,nombre,email,token`);
    const withEmail = customers.filter(c => c.email && c.token);

    // If preview mode, only send to one email
    const targets = preview_email
      ? [{ ...withEmail[0], email: preview_email }]
      : withEmail;

    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: {
        user: process.env.GMAIL_USER,
        pass: process.env.GMAIL_APP_PASSWORD
      }
    });

    let sent = 0, failed = 0, errors = [];

    for (const customer of targets) {
      const sellos = cardMap[customer.id] || 0;
      const link = `${APP_URL}/c/${customer.token}`;
      const html = buildEmail(customer.nombre, sellos, link);

      try {
        await transporter.sendMail({
          from: `"BORGERS" <${process.env.GMAIL_USER}>`,
          to: customer.email,
          subject: "Tu nueva tarjeta de sellos BORGERS está lista 🎟️",
          html
        });
        sent++;
      } catch (e) {
        failed++;
        errors.push(`${customer.email}: ${e.message}`);
      }
    }

    res.json({ ok: true, sent, failed, total: targets.length, errors: errors.slice(0, 5) });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
};
