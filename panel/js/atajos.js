// panel/js/atajos.js
// Indice y matching de la paleta de comandos (Ctrl+K). Puro: el overlay y los atajos de teclado
// los cablea app.js.

const PESTANAS = [
  { valor: "ejecutivo", etiqueta: "Ejecutivo" },
  { valor: "resumen", etiqueta: "Resumen" },
  { valor: "desglose", etiqueta: "Desglose" },
  { valor: "evolucion", etiqueta: "Evolución" },
  { valor: "anomalias", etiqueta: "Anomalías" },
  { valor: "historico", etiqueta: "Histórico" },
  { valor: "calidad", etiqueta: "Calidad" },
];

// NFD separa cada letra acentuada en letra + marca diacritica, y la propiedad Unicode {M}
// matchea justamente esas marcas. Se usa la propiedad y no un rango de caracteres literales
// porque ese rango es invisible en el editor y cualquier re-encodeo del archivo lo rompe en
// silencio.
const MARCAS_DIACRITICAS = /\p{M}/gu;

export function normalizar(texto) {
  return String(texto ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(MARCAS_DIACRITICAS, "");
}

export function construirIndicePaleta(instances, vistas = []) {
  const items = PESTANAS.map((p) => ({ tipo: "pestana", etiqueta: p.etiqueta, valor: p.valor }));

  // Las vistas guardadas van primero despues de las pestañas: son atajos que el usuario creo a
  // proposito, asi que pesan mas que una empresa cualquiera del indice.
  for (const v of vistas) items.push({ tipo: "vista", etiqueta: v.nombre, valor: v.hash });
  items.push({ tipo: "accion", etiqueta: "Guardar esta vista…", valor: "guardar-vista" });

  const empresas = [...new Set(instances.map((i) => i.empresa))].sort();
  for (const empresa of empresas) items.push({ tipo: "empresa", etiqueta: empresa, valor: empresa });

  // Clave empresa+sucursal, no solo sucursal: el mismo nombre lo comparten muchas empresas
  // (MATRIZ la tienen 14 en el Excel real), asi que hay que poder elegir la de cual.
  const sucursalesVistas = new Set();
  for (const i of instances) {
    const clave = `${i.empresa}::${i.sucursal}`;
    if (sucursalesVistas.has(clave)) continue;
    sucursalesVistas.add(clave);
    items.push({ tipo: "sucursal", etiqueta: `${i.sucursal} · ${i.empresa}`, valor: i.sucursal, extra: i.empresa });
  }

  const tareasVistas = new Set();
  for (const i of instances) {
    if (tareasVistas.has(i.cod)) continue;
    tareasVistas.add(i.cod);
    items.push({ tipo: "tarea", etiqueta: `Tarea ${i.cod}: ${i.nombre}`, valor: i.cod });
  }

  return items;
}

// Prefijo antes que substring: escribir "mon" tiene que ofrecer "MONTA SA" antes que
// "SANTA MONICA SA". Dentro de cada nivel se conserva el orden del indice (estable).
export function buscarEnPaleta(indice, consulta, limite = 12) {
  const q = normalizar(consulta).trim();
  if (q === "") return indice.slice(0, limite);

  const prefijo = [];
  const contiene = [];
  for (const item of indice) {
    const texto = normalizar(item.etiqueta);
    if (texto.startsWith(q)) prefijo.push(item);
    else if (texto.includes(q)) contiene.push(item);
  }
  return [...prefijo, ...contiene].slice(0, limite);
}
