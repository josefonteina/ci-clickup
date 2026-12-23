// panel/js/vivo.js
// Helpers del auto-refresh del panel. Puros a proposito: lo que toca red y DOM vive en app.js.
//
// El cron de GitHub Actions (panel_snapshot.yml) publica el snapshot cada 3 horas y NO cambia
// con esto. Lo unico que hace el auto-refresh es que un panel ya abierto se entere de esa
// publicacion sin recargar a mano: /api/snapshot lee la clave de Upstash, nunca toca ClickUp.

export const INTERVALO_REVALIDACION_MS = 5 * 60 * 1000;
export const INTERVALO_FRESCURA_MS = 60 * 1000;
const MINIMO_ENTRE_REVALIDACIONES_MS = 60 * 1000;

// URL del snapshot. Con el generated_at que el panel ya tiene, /api/snapshot contesta
// {"sin_cambios": true} en vez de los ~9 MB del snapshot si no hubo publicacion nueva: sin esto
// cada pestaña abierta bajaba el snapshot entero cada 5 min y agotaba el bandwidth de Upstash.
export function urlSnapshot(generatedAt) {
  return generatedAt ? `/api/snapshot?desde=${encodeURIComponent(generatedAt)}` : "/api/snapshot";
}

export function debeRevalidar({ ultimaCargaMs, ahoraMs, minimoMs = MINIMO_ENTRE_REVALIDACIONES_MS }) {
  if (ultimaCargaMs === null || ultimaCargaMs === undefined) return true;
  return ahoraMs - ultimaCargaMs >= minimoMs;
}

// Antigüedad del snapshot en texto, mas un estado semantico para el punto de color.
//
// El umbral de "bajo" es 3 horas porque es el intervalo del cron: pasado eso, o el cron fallo o
// el panel perdio conexion, y en los dos casos el usuario tiene que saberlo.
export function textoFrescura(generatedAt, ahora) {
  if (!generatedAt) return { texto: "Última actualización: desconocida", estado: "bajo" };

  const minutos = Math.floor((ahora.getTime() - new Date(generatedAt).getTime()) / 60000);
  const estado = minutos < 60 ? "alto" : minutos <= 180 ? "medio" : "bajo";

  if (minutos < 1) return { texto: "Última actualización: hace menos de 1 min", estado };
  if (minutos < 60) return { texto: `Última actualización: hace ${minutos} min`, estado };

  const horas = Math.floor(minutos / 60);
  if (horas >= 48) return { texto: `Última actualización: hace ${Math.floor(horas / 24)} días`, estado };
  const resto = minutos % 60;
  return {
    texto: `Última actualización: hace ${horas} h${resto > 0 ? ` ${resto} min` : ""}`,
    estado,
  };
}
