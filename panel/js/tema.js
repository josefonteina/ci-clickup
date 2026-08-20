// panel/js/tema.js
// Tema del panel en tres estados: "sistema" (sigue prefers-color-scheme, el comportamiento que
// tenia el panel antes de este cambio), "claro" y "oscuro" explicitos.
//
// "sistema" NO estampa data-theme a proposito: asi el bloque
// @media (prefers-color-scheme: dark) de styles.css sigue funcionando tal cual, y la eleccion
// explicita gana via :root[data-theme="..."], que tiene mas especificidad.
export const PREFERENCIAS = ["sistema", "claro", "oscuro"];
const CLAVE = "panel:tema";

export function resolverTema(preferencia, sistemaEsOscuro) {
  if (preferencia === "claro" || preferencia === "oscuro") return preferencia;
  return sistemaEsOscuro ? "oscuro" : "claro";
}

export function siguientePreferencia(preferencia) {
  const i = PREFERENCIAS.indexOf(preferencia);
  return PREFERENCIAS[(i + 1) % PREFERENCIAS.length];
}

export function leerPreferencia(almacenamiento) {
  try {
    const valor = almacenamiento.getItem(CLAVE);
    return PREFERENCIAS.includes(valor) ? valor : "sistema";
  } catch {
    // localStorage puede lanzar (modo privado con cuota cero): el tema no es critico.
    return "sistema";
  }
}

export function guardarPreferencia(preferencia, almacenamiento) {
  try {
    almacenamiento.setItem(CLAVE, preferencia);
  } catch { /* sin persistencia, el tema dura la sesion */ }
}

export function aplicarTema(preferencia, { raiz, mediaQuery, almacenamiento }) {
  if (preferencia === "sistema") raiz.removeAttribute("data-theme");
  else raiz.setAttribute("data-theme", preferencia);
  guardarPreferencia(preferencia, almacenamiento);
  return resolverTema(preferencia, mediaQuery.matches);
}
