// panel/js/vistas.js
// Vistas guardadas: un nombre + el hash de la URL que reproduce esa vista. Como todo el estado
// de vista ya se serializa al hash (state.js), guardar una vista es guardar un string.
//
// Viven SOLO en la paleta Ctrl+K, sin control nuevo en el encabezado: el encabezado es sticky y
// #tabs se cuelga de --header-height, asi que cada control le come alto util a la tabla en todo
// el scroll (misma razon por la que tiene dos filas y no tres).
//
// Las funciones son puras; el storage se inyecta para poder testear el caso de una ventana
// privada, donde el accesor mismo tira excepcion.
const CLAVE = "panel:vistas";

export function guardarVista(vistas, { nombre, hash }) {
  const limpio = String(nombre ?? "").trim();
  if (limpio === "") return vistas;
  return [...vistas.filter((v) => v.nombre !== limpio), { nombre: limpio, hash: String(hash ?? "") }]
    .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
}

export function borrarVista(vistas, nombre) {
  return vistas.filter((v) => v.nombre !== nombre);
}

export function leerVistas(storage) {
  try {
    const crudo = storage.getItem(CLAVE);
    if (!crudo) return [];
    const datos = JSON.parse(crudo);
    if (!Array.isArray(datos)) return [];
    return datos.filter((v) => v && typeof v.nombre === "string" && typeof v.hash === "string");
  } catch {
    return [];
  }
}

export function escribirVistas(storage, vistas) {
  try {
    storage.setItem(CLAVE, JSON.stringify(vistas));
    return true;
  } catch {
    return false;
  }
}
