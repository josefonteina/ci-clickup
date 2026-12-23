import { medicionesDe } from "./magnitud.js";

export function isResuelta(instance, now = new Date()) {
  if (instance.date_closed) return true;
  if (!instance.due_date) return false;
  return new Date(instance.due_date) <= now;
}

export function isCumplida(instance) {
  return instance.status_type === "closed" &&
    String(instance.status ?? "").trim().toLowerCase() !== "no ejecutado";
}

export function calcularCumplimiento(instances, now = new Date()) {
  const resueltas = instances.filter((i) => isResuelta(i, now));
  const cumplidas = resueltas.filter(isCumplida);
  return {
    esperadas: resueltas.length,
    cumplidas: cumplidas.length,
    porcentaje: resueltas.length === 0 ? null : Math.round((cumplidas.length / resueltas.length) * 100),
  };
}

export function agruparYCalcular(instances, campo, now = new Date()) {
  const grupos = new Map();
  for (const inst of instances) {
    const key = inst[campo];
    if (!grupos.has(key)) grupos.set(key, []);
    grupos.get(key).push(inst);
  }
  return Array.from(grupos.entries()).map(([key, group]) => ({
    [campo]: key,
    ...calcularCumplimiento(group, now),
  }));
}

export function clasificar(porcentaje) {
  if (porcentaje === null) return "sin_datos";
  if (porcentaje < 50) return "bajo";
  if (porcentaje < 80) return "medio";
  return "alto";
}

// Regla: una frecuencia entra al % de una ventana solo si su periodo COMPLETO cabe dentro de
// la ventana. Sin esto, la ventana "semana" contaria una tarea Mensual como incumplida por no
// haberse cerrado dentro de esa semana. S/necesidad nunca entra al % (no tiene periodo fijo).
const TODAS_CON_PERIODO = ["Diario", "Semanal", "Quincenal", "Mensual", "Trimestral", "Cuatrimestral", "Semestral", "Anual"];

const VENTANA_FRECUENCIAS = {
  dia: ["Diario"],
  semana: ["Diario", "Semanal"],
  quincena: ["Diario", "Semanal", "Quincenal"],
  mes: ["Diario", "Semanal", "Quincenal", "Mensual"],
  trimestre: ["Diario", "Semanal", "Quincenal", "Mensual", "Trimestral"],
  anio: TODAS_CON_PERIODO,
};

export function frecuenciasParaVentana(ventana) {
  return VENTANA_FRECUENCIAS[ventana];
}

export function filtrarInstanciasPorFecha(instances, { ventana, anio, mes }) {
  return instances.filter((inst) => {
    if (!inst.start_date) return false;
    const start = new Date(inst.start_date);
    if (start.getUTCFullYear() !== anio) return false;
    if (ventana === "mes" && start.getUTCMonth() + 1 !== mes) return false;
    return true;
  });
}

export function filtrarInstanciasParaVentana(instances, { ventana, anio, mes }) {
  const frecuencias = new Set(frecuenciasParaVentana(ventana));
  return filtrarInstanciasPorFecha(instances, { ventana, anio, mes })
    .filter((inst) => frecuencias.has(inst.frecuencia));
}

// Filtra por un dia puntual (ej. "hoy") en vez de mes/anio -- usa due_date, no start_date,
// porque el resto del panel (isResuelta/isCumplida) ya trata due_date como el limite de "cuenta
// hoy": para Diario due_date == start_date, y para las demas frecuencias esto captura las que
// justo vencen ese dia, que es la lectura natural de "como van las tareas de hoy".
function isoDate(d) {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

// Deriva anio/mes de la fecha ancla. La fecha ancla es la unica fuente de verdad del periodo
// en el estado (ver state.js); anio y mes se derivan aca para que las funciones de render
// sigan recibiendo la misma forma de opciones que antes de este cambio.
export function anioMesDe(fecha) {
  const d = new Date(`${fecha}T00:00:00Z`);
  return { anio: d.getUTCFullYear(), mes: d.getUTCMonth() + 1 };
}

export function filtrarInstanciasPorDia(instances, fecha) {
  return instances.filter((inst) => inst.due_date && isoDate(new Date(inst.due_date)) === fecha);
}

// Filtra por un rango de dias inclusive [desde, hasta] (YYYY-MM-DD) segun el due_date. Lo usan
// TODAS las ventanas del panel via rangoDeVentana.
//
// Cae de vuelta al start_date cuando la instancia no tiene due_date, que es el caso de las
// S/necesidad (no tienen periodo fijo, renovar_tareas.py las crea solo con start_date). Sin ese
// fallback desaparecerian de cualquier ventana, y sus anomalias son lo unico que el panel muestra
// de esa frecuencia (ver el bug del 2026-07-20 en CLAUDE.md).
export function filtrarInstanciasPorRango(instances, desde, hasta) {
  return instances.filter((inst) => {
    const referencia = inst.due_date ?? inst.start_date;
    if (!referencia) return false;
    const fecha = isoDate(new Date(referencia));
    return fecha >= desde && fecha <= hasta;
  });
}

// Semana ISO (lunes a domingo) que contiene "fecha" -- mismo criterio que period_label()
// en renovar_tareas.py (isocalendar()[1]), asi el rango coincide con como ClickUp ya agrupa
// las tareas Semanales en su periodo "Semana N AAAA".
export function rangoSemana(fecha) {
  const d = new Date(`${fecha}T00:00:00Z`);
  const dow = d.getUTCDay() || 7; // lunes=1 ... domingo=7
  const inicio = new Date(d);
  inicio.setUTCDate(d.getUTCDate() - (dow - 1));
  const fin = new Date(inicio);
  fin.setUTCDate(inicio.getUTCDate() + 6);
  return { desde: isoDate(inicio), hasta: isoDate(fin) };
}

// Quincena (dia 1-15 o 16-fin de mes) que contiene "fecha" -- mismo criterio que
// period_label()/generate_periods() en renovar_tareas.py.
export function rangoQuincena(fecha) {
  const d = new Date(`${fecha}T00:00:00Z`);
  const anio = d.getUTCFullYear();
  const mes = d.getUTCMonth();
  const ultimoDiaMes = new Date(Date.UTC(anio, mes + 1, 0)).getUTCDate();
  const [desdeDia, hastaDia] = d.getUTCDate() <= 15 ? [1, 15] : [16, ultimoDiaMes];
  return {
    desde: isoDate(new Date(Date.UTC(anio, mes, desdeDia))),
    hasta: isoDate(new Date(Date.UTC(anio, mes, hastaDia))),
  };
}

// Trimestre calendario (ene-mar, abr-jun, jul-sep, oct-dic) que contiene "fecha" -- mismo
// criterio que period_label() en renovar_tareas.py para el periodo "Ner Trimestre AAAA".
export function rangoTrimestre(fecha) {
  const d = new Date(`${fecha}T00:00:00Z`);
  const anio = d.getUTCFullYear();
  const mesInicio = Math.floor(d.getUTCMonth() / 3) * 3;
  const ultimoDiaMes = new Date(Date.UTC(anio, mesInicio + 3, 0)).getUTCDate();
  return {
    desde: isoDate(new Date(Date.UTC(anio, mesInicio, 1))),
    hasta: isoDate(new Date(Date.UTC(anio, mesInicio + 2, ultimoDiaMes))),
  };
}

// Rango de dias [desde, hasta] del periodo de calendario de una ventana, o null sin fecha ancla.
//
// Las SEIS ventanas devuelven rango, y por lo tanto las seis filtran por due_date (2026-09-07).
// Antes mes y anio devolvian null y se filtraban por start_date, para no mover ningun numero ya
// publicado cuando se agregaron las ventanas dia/semana/quincena/trimestre. El costo de ese
// filtro mixto: una instancia cuyo periodo cruza el fin de mes caia en un mes por su arranque y
// en la quincena del otro por su vencimiento, asi que la quincena NO era un subconjunto de su
// mes -- la 1ra quincena de septiembre 2026 mostraba 169 vencidas sin cerrar contra 106 del mes
// entero, por las 118 instancias de la Semana 36 (31/08 al 06/09). Con due_date cada instancia
// pertenece a la ventana donde vence, igual criterio que isResuelta/diasAtraso, y las ventanas
// anidan por construccion.
//
// Excepcion aceptada a la regla de "el periodo completo cabe en la ventana" (ver
// VENTANA_FRECUENCIAS): una Semanal a caballo entre dos meses entra al % del mes en que vence
// aunque uno de sus dias sea del mes anterior. Tiene que caer en alguno de los dos, y el mes del
// vencimiento es donde su atraso se vuelve real.
export function rangoDeVentana(ventana, fecha) {
  if (!fecha) return null;
  if (ventana === "dia") return { desde: fecha, hasta: fecha };
  if (ventana === "semana") return rangoSemana(fecha);
  if (ventana === "quincena") return rangoQuincena(fecha);
  if (ventana === "trimestre") return rangoTrimestre(fecha);
  const d = new Date(`${fecha}T00:00:00Z`);
  const anio = d.getUTCFullYear();
  if (ventana === "mes") {
    const mes = d.getUTCMonth();
    return {
      desde: isoDate(new Date(Date.UTC(anio, mes, 1))),
      hasta: isoDate(new Date(Date.UTC(anio, mes + 1, 0))),
    };
  }
  if (ventana === "anio") {
    return { desde: isoDate(new Date(Date.UTC(anio, 0, 1))), hasta: isoDate(new Date(Date.UTC(anio, 11, 31))) };
  }
  return null;
}

// Alias historico de rangoDeVentana: existia porque rangoDeVentana devolvia null para mes/anio y
// hacia falta una funcion que cubriera las seis ventanas para razonar sobre periodos
// (anclaAlCambiarVentana, rangoPeriodoTexto en render.js). Desde que las seis filtran por rango
// son la misma cosa; se conserva el nombre para no tocar a sus llamadores.
export function rangoCalendario(ventana, fecha) {
  return rangoDeVentana(ventana, fecha);
}

// Que fecha ancla usar cuando el usuario cambia de ventana.
//
// El problema que resuelve: el ancla se arrastra entre ventanas, y mes/trimestre/anio la
// normalizan al dia 1. Sin esto, estando en "Mes = agosto" (con el ancla en 2026-08-01 tras
// cualquier navegacion) y pasando a "Hoy" o "Semana", el panel mostraba el 1 de agosto y la
// semana del 1 -- no el dia ni la semana en curso.
//
// Reglas:
//   - "Hoy" siempre lleva a hoy. Es una etiqueta absoluta: mostrar otro dia es incorrecto.
//   - Para el resto, si el periodo que se esta viendo CONTIENE hoy, se re-ancla en hoy (el
//     usuario esta mirando el presente y espera el periodo en curso de la nueva granularidad).
//   - Si no lo contiene, se conserva el ancla: alguien revisando julio no pierde su lugar al
//     cambiar de granularidad.
export function anclaAlCambiarVentana({ ventanaAnterior, ventanaNueva, fecha, hoy }) {
  if (ventanaNueva === "dia") return hoy;
  const { desde, hasta } = rangoCalendario(ventanaAnterior, fecha);
  return hoy >= desde && hoy <= hasta ? hoy : fecha;
}

// Mueve la fecha ancla un periodo hacia atras (direccion -1) o adelante (1), segun la ventana.
// Lo usan los botones de navegacion de periodo y las comparativas contra el periodo anterior.
//
// mes/trimestre/anio anclan siempre en el dia 1 del periodo destino: sumar meses sobre un dia
// 31 saltea los meses cortos (31/01 + 1 mes da 03/03 en JS, no febrero).
export function desplazarAncla(fecha, ventana, direccion) {
  const d = new Date(`${fecha}T00:00:00Z`);
  const paso = direccion >= 0 ? 1 : -1;

  if (ventana === "dia" || ventana === "semana") {
    d.setUTCDate(d.getUTCDate() + (ventana === "semana" ? 7 : 1) * paso);
    return isoDate(d);
  }

  if (ventana === "quincena") {
    // Se sale del borde de la quincena actual y se toma el inicio de la quincena en la que cae
    // el dia contiguo: asi el salto es a la quincena vecina, no a 15 dias corridos.
    const actual = rangoQuincena(fecha);
    const borde = new Date(`${paso > 0 ? actual.hasta : actual.desde}T00:00:00Z`);
    borde.setUTCDate(borde.getUTCDate() + paso);
    return rangoQuincena(isoDate(borde)).desde;
  }

  if (ventana === "mes") return isoDate(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + paso, 1)));
  if (ventana === "trimestre") return isoDate(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 3 * paso, 1)));
  return isoDate(new Date(Date.UTC(d.getUTCFullYear() + paso, 0, 1)));
}

// Punto de entrada unico para el filtro de periodo del panel: rango de dias por due_date, mas el
// filtro de frecuencia de la ventana. La rama sin rango solo se alcanza sin fecha ancla (el
// estado del panel siempre la tiene); filtrarInstanciasParaVentana/PorFecha quedan como ese
// respaldo por anio/mes, ya sin ser el camino de mes/anio.
// Que fecha ancla usar para calcular el rango. En el panel es siempre `fecha` (la unica fuente de
// verdad del periodo, ver state.js), del que anio/mes ya se derivan. El chat es el unico que puede
// pedir un mes/anio que NO coincida con su fecha ancla -- get_cumplimiento(ventana='mes',
// anio=2026, mes=7, fecha=<hoy>) -- y ahi el mes/anio explicito manda: se sintetiza el ancla en el
// dia 1 de ese periodo, que da exactamente el rango pedido.
function anclaDeVentana(ventana, { anio, mes, fecha }) {
  if (ventana !== "mes" && ventana !== "anio") return fecha;
  if (anio == null) return fecha;
  if (ventana === "mes" && mes == null) return fecha;
  return `${anio}-${String(ventana === "mes" ? mes : 1).padStart(2, "0")}-01`;
}

export function filtrarPorVentana(instances, { ventana, anio, mes, fecha }) {
  const rango = rangoDeVentana(ventana, anclaDeVentana(ventana, { anio, mes, fecha }));
  if (!rango) return filtrarInstanciasParaVentana(instances, { ventana, anio, mes });
  const frecuencias = new Set(frecuenciasParaVentana(ventana));
  return filtrarInstanciasPorRango(instances, rango.desde, rango.hasta)
    .filter((inst) => frecuencias.has(inst.frecuencia));
}

// Igual que filtrarPorVentana pero sin filtrar por frecuencia: lo usa la pestaña Anomalias,
// donde una anomalia de una tarea S/necesidad tambien tiene que verse (bug corregido el
// 2026-07-20; ver CLAUDE.md).
export function filtrarPorVentanaSinFrecuencia(instances, { ventana, anio, mes, fecha }) {
  const rango = rangoDeVentana(ventana, anclaDeVentana(ventana, { anio, mes, fecha }));
  if (!rango) return filtrarInstanciasPorFecha(instances, { ventana, anio, mes });
  return filtrarInstanciasPorRango(instances, rango.desde, rango.hasta);
}

// Cumplimiento de un periodo puntual, identificado por su fecha ancla. Helper interno de las
// dos funciones de abajo: arma las opciones que espera filtrarPorVentana desde una sola fecha.
function cumplimientoDeAncla(instances, ventana, ancla, now) {
  return calcularCumplimiento(
    filtrarPorVentana(instances, { ventana, fecha: ancla, ...anioMesDe(ancla) }),
    now,
  );
}

// Las instancias tal como estaban en `corte`: lo que se cerró después todavía estaba abierto.
export function instanciasAlCorte(instances, corte) {
  return instances.map((i) => (i.date_closed && new Date(i.date_closed) > corte
    ? { ...i, date_closed: null, status_type: "open", status: "pendiente" }
    : i));
}

// Momento del período anterior equivalente a `now` en el período de `fecha`, o null si `now` cae
// fuera de él (un período terminado se compara entero contra entero). Nunca pasa del final del
// período anterior: el 31 de un mes contra uno de 30 días es el mes completo.
export function corteAnterior({ ventana, fecha }, now = new Date()) {
  const actual = rangoDeVentana(ventana, fecha);
  const hoy = isoDate(now);
  if (!actual || hoy < actual.desde || hoy > actual.hasta) return null;
  const anterior = rangoDeVentana(ventana, desplazarAncla(fecha, ventana, -1));
  const transcurrido = now.getTime() - Date.parse(`${actual.desde}T00:00:00Z`);
  return new Date(Math.min(
    Date.parse(`${anterior.desde}T00:00:00Z`) + transcurrido,
    Date.parse(`${anterior.hasta}T23:59:59.999Z`),
  ));
}

// Compara el periodo de `fecha` contra el inmediatamente anterior de la misma ventana.
//
// Con el período en curso, el anterior se mide a la misma altura (corteAnterior): comparar 23 días
// contra un mes completo, con sus cierres tardíos incluidos, no dice si se viene mejor o peor.
//
// deltaPuntos queda en null si CUALQUIERA de los dos periodos no tiene instancias resueltas: un
// periodo sin datos no es una caida a 0, y mostrarlo como -100 seria mentir sobre el desempeño
// (el caso real: los primeros meses de una empresa recien cargada).
export function compararConPeriodoAnterior(instances, { ventana, fecha }, now = new Date()) {
  const actual = cumplimientoDeAncla(instances, ventana, fecha, now);
  const corte = corteAnterior({ ventana, fecha }, now);
  const anclaAnterior = desplazarAncla(fecha, ventana, -1);
  const anterior = corte
    ? cumplimientoDeAncla(instanciasAlCorte(instances, corte), ventana, anclaAnterior, corte)
    : cumplimientoDeAncla(instances, ventana, anclaAnterior, now);
  const deltaPuntos = actual.porcentaje === null || anterior.porcentaje === null
    ? null
    : actual.porcentaje - anterior.porcentaje;
  return { actual, anterior, deltaPuntos, anclaAnterior, corte: corte ? isoDate(corte) : null };
}

// Los ultimos `cantidad` periodos de la ventana, del mas viejo al mas nuevo (el ultimo es el de
// `fecha`). Alimenta el sparkline del KPI: porcentaje null = hueco, no cero.
export function serieDePeriodos(instances, { ventana, fecha, cantidad = 12 }, now = new Date()) {
  const anclas = [];
  // Normaliza el ancla inicial al inicio de su periodo para que toda la serie sea homogenea: sin
  // esto el ultimo elemento traeria la fecha exacta y los anteriores el dia 1 del periodo.
  let ancla = desplazarAncla(desplazarAncla(fecha, ventana, -1), ventana, 1);
  for (let i = 0; i < cantidad; i++) {
    anclas.unshift(ancla);
    ancla = desplazarAncla(ancla, ventana, -1);
  }
  return anclas.map((a) => ({ ancla: a, ...cumplimientoDeAncla(instances, ventana, a, now) }));
}

// Serie de la sparkline de "tendencia" (hero del Ejecutivo y columna Tendencia de Desglose).
// Para casi todas las ventanas son los últimos 12 períodos de esa misma ventana. La excepción es
// "anio": los 11 años anteriores no tienen datos, así que la serie quedaba en UN solo punto y la
// columna no decía nada. En "anio" la tendencia son los 12 meses de ese año (enero → diciembre);
// los meses futuros salen sin datos y la sparkline los saltea, no los dibuja como 0.
// Cada punto lleva `ventana` para que el caller pueda nombrarlo (tooltip) sin repetir esta regla.
export function serieTendencia(instances, { ventana, fecha }, now = new Date()) {
  if (ventana === "anio") {
    const finDeAnio = `${fecha.slice(0, 4)}-12-01`;
    return serieDePeriodos(instances, { ventana: "mes", fecha: finDeAnio, cantidad: 12 }, now)
      .map((p) => ({ ...p, ventana: "mes" }));
  }
  return serieDePeriodos(instances, { ventana, fecha, cantidad: 12 }, now).map((p) => ({ ...p, ventana }));
}

export function estadoBajaFrecuencia(instance, now = new Date()) {
  if (instance.status_type === "closed") return "cumplida";
  if (instance.due_date && new Date(instance.due_date) <= now) return "vencida";
  return "en_plazo";
}

const FRECUENCIAS_BAJA_MES = new Set(["Trimestral", "Cuatrimestral", "Semestral", "Anual"]);
const FRECUENCIAS_BAJA_ANIO = new Set();

export function tareasBajaFrecuencia(instances, ventana, now = new Date()) {
  const frecuenciasIncluidas = ventana === "anio" ? FRECUENCIAS_BAJA_ANIO : FRECUENCIAS_BAJA_MES;
  const relevantes = instances.filter((inst) => frecuenciasIncluidas.has(inst.frecuencia));

  const porCodSucursal = new Map();
  for (const inst of relevantes) {
    // Con empresa y sector: MATRIZ la comparten 14 empresas, y sin ellos una tapaba a las demás.
    const clave = `${inst.empresa}::${inst.cod}::${inst.sucursal}::${inst.sector_lista}`;
    const actual = porCodSucursal.get(clave);
    if (!actual || new Date(inst.start_date) > new Date(actual.start_date)) {
      porCodSucursal.set(clave, inst);
    }
  }

  const porCod = new Map();
  for (const inst of porCodSucursal.values()) {
    if (!porCod.has(inst.cod)) porCod.set(inst.cod, { cod: inst.cod, nombre: inst.nombre, sucursales: [] });
    porCod.get(inst.cod).sucursales.push({
      empresa: inst.empresa,
      sucursal: inst.sucursal,
      sector: inst.sector_lista,
      estado: estadoBajaFrecuencia(inst, now),
      due_date: inst.due_date,
    });
  }

  return Array.from(porCod.values());
}

// Clave natural de una instancia: el mismo (empresa, sucursal, cod, periodo, sector_lista) con el
// que purgar_instancias_antiguas.py deduplica lo que ya persistio en Upstash y con el que
// merge_instancias combina vivas y archivadas. El snapshot no trae el task_id de ClickUp, asi que
// esta es la unica identidad estable que tiene el panel.
//
// El sector_lista es parte de la clave desde el 05/09/2026: en NEOMARKET la contenedora es el
// SECTOR, asi que un mismo cod corre en varios sectores de la misma sucursal en el mismo periodo
// (LJ JACARANDA / cod 76 / Semana 30 2026 corre en 4). Sin el, la clave junta instancias distintas.
export function claveNatural(inst) {
  return `${inst.empresa}::${inst.sucursal}::${inst.cod}::${inst.periodo}::${inst.sector_lista}`;
}

const FRECUENCIAS_BAJA = new Set(["Trimestral", "Cuatrimestral", "Semestral", "Anual"]);

// Baja frecuencia vencida sin cerrar, de CUALQUIER periodo del año.
//
// Existe porque estas cuatro frecuencias son las unicas que NO mueren al cerrar el mes: una
// Semestral de H1 sigue siendo ejecutable (o al menos reclamable) en septiembre, y
// archivar_no_ejecutadas.py no las toca (su alcance son las cuatro frecuencias cortas), asi que
// quedan abiertas indefinidamente. Pero la ventana "mes" del panel filtra por start_date, asi que
// esa Semestral vive en el balde de enero todo el semestre: no aparece ni en junio (el mes en que
// vencio) ni en julio. Sin esta funcion no la ve nadie.
//
// Dos diferencias deliberadas con tareasBajaFrecuencia (el kanban del Resumen), que responde otra
// pregunta y por eso queda sin tocar:
//
//  - Una fila POR INSTANCIA, no por tarea+sucursal quedandose con la de start_date mas reciente.
//    Esa regla esconde una vencida detras de un periodo posterior en plazo -- un Trimestral nunca
//    ejecutado en Q1 tapado por el Q3 vigente. Medido contra el fixture: el tile decia 0 con 10
//    instancias vencidas.
//  - El periodo va en la fila: es el dato que explica de donde sale una tarea que no pertenece al
//    periodo en pantalla.
//
// `excluir` son las claves naturales ya listadas en el bloque del periodo. En la ventana "anio"
// toda instancia de baja frecuencia ya entra ahi, asi que esto deja el bloque vacio solo -- sin
// tener que tratar esa ventana como un caso especial.
export function bajaFrecuenciaVencida(instances, { limite = 10, excluir = new Set() } = {}, now = new Date()) {
  return instances
    .filter((i) => FRECUENCIAS_BAJA.has(i.frecuencia)
      && estadoPeriodo(i, now) === "vencida_abierta"
      && !excluir.has(claveNatural(i)))
    .map((i) => ({
      empresa: i.empresa, sucursal: i.sucursal, cod: i.cod, nombre: i.nombre,
      frecuencia: i.frecuencia, periodo: i.periodo, diasAtraso: diasAtraso(i, now),
    }))
    .sort((a, b) => b.diasAtraso - a.diasAtraso)
    .slice(0, limite);
}

export function anomaliasDe(instances) {
  const anomalias = [];
  for (const inst of instances) {
    for (const c of inst.criterios || []) {
      if (c.resuelto && c.criterio !== "Sin anomalías") {
        anomalias.push({ ...inst, criterio: c.criterio, evidencia: c.evidencia });
      }
    }
  }
  return anomalias;
}

export function rankingAnomalias(anomalias, campo, labelField = null) {
  const conteo = new Map();
  const labels = new Map();
  for (const a of anomalias) {
    const key = a[campo];
    conteo.set(key, (conteo.get(key) || 0) + 1);
    if (labelField && !labels.has(key)) labels.set(key, a[labelField]);
  }
  return Array.from(conteo.entries())
    .map(([key, count]) => ({
      [campo]: key,
      ...(labelField ? { [labelField]: labels.get(key) } : {}),
      count,
    }))
    .sort((a, b) => b.count - a.count);
}

// Denominador de la tasa de anomalias: cuantas EJECUCIONES hay por grupo. "criterio" no es un
// campo de la instancia -- ahi el grupo son las ejecuciones cuyo checklist incluye ese criterio,
// tildado o no, que es el unico denominador honesto (un criterio que solo existe en una tarea
// se leeria siempre como rarisimo contra el total general).
export function ejecucionesPorGrupo(instancias, campo) {
  const conteo = new Map();
  for (const inst of instancias) {
    if (campo === "criterio") {
      const vistos = new Set();
      for (const c of inst.criterios || []) {
        if (c.criterio === CRITERIO_SIN_ANOMALIAS || vistos.has(c.criterio)) continue;
        vistos.add(c.criterio);
        conteo.set(c.criterio, (conteo.get(c.criterio) || 0) + 1);
      }
    } else {
      conteo.set(inst[campo], (conteo.get(inst[campo]) || 0) + 1);
    }
  }
  return conteo;
}

// Igual que rankingAnomalias (que sigue existiendo tal cual para el chat), mas el denominador:
// cuantas de las ejecuciones del grupo tuvieron al menos una anomalia.
//
// `count` sigue contando CRITERIOS tildados -- es el volumen de siempre -- pero el numerador de
// la tasa son INSTANCIAS distintas: en el snapshot real hay 571 criterios sobre 444 instancias,
// asi que con criterios en el numerador la tasa podria pasar de 100%. Por lo mismo, las
// anomalias cargadas en una instancia todavia abierta suman a `count` pero no a `afectadas`
// (12 de 571 el 2026-09-11): el denominador son ejecuciones.
export function rankingAnomaliasConTasa(anomalias, ejecutadas, campo, { orden = "cantidad" } = {}) {
  const denominadores = ejecucionesPorGrupo(ejecutadas, campo);
  const conteo = new Map();
  const afectadas = new Map();
  for (const a of anomalias) {
    const key = a[campo];
    if (!conteo.has(key)) { conteo.set(key, 0); afectadas.set(key, new Set()); }
    conteo.set(key, conteo.get(key) + 1);
    if (isCumplida(a)) afectadas.get(key).add(claveNatural(a));
  }
  const filas = Array.from(conteo.entries()).map(([key, count]) => {
    const ejecuciones = denominadores.get(key) ?? 0;
    const conAnomalia = afectadas.get(key).size;
    return {
      [campo]: key,
      count,
      afectadas: conAnomalia,
      ejecuciones,
      tasa: ejecuciones === 0 ? null : Math.round((conAnomalia / ejecuciones) * 100),
    };
  });
  if (orden !== "tasa") return filas.sort((a, b) => b.count - a.count);
  // Estrictamente por tasa, sin ninguna regla invisible. Hubo dos intentos de proteger al lector
  // de las muestras chicas y los dos se leyeron como bugs: relegarlas al final daba "30%, 9%, 7%,
  // 29%" (ranking roto) y atenuarlas daba filas grises sin motivo visible, porque el denominador
  // ya no esta en la barra. El aviso vive donde se puede explicar: el tooltip de cada barra, la
  // nota de la seccion y la columna Tasa de la tabla.
  return filas.sort((a, b) => (b.tasa ?? -1) - (a.tasa ?? -1) || b.ejecuciones - a.ejecuciones);
}

export function aplicarFiltros(anomalias, filtros) {
  return filtros.reduce((acc, f) => acc.filter((a) => String(a[f.campo]) === String(f.valor)), anomalias);
}

export function toggleFiltro(filtros, campo, valor) {
  const existente = filtros.find((f) => f.campo === campo);
  if (existente && existente.valor === valor) {
    return filtros.filter((f) => f.campo !== campo);
  }
  if (existente) {
    return filtros.map((f) => (f.campo === campo ? { campo, valor } : f));
  }
  return [...filtros, { campo, valor }];
}

export function diasAtraso(instance, now = new Date()) {
  if (!instance.due_date) return null;
  const due = new Date(instance.due_date);
  const referencia = instance.date_closed ? new Date(instance.date_closed) : now;
  const ms = referencia.getTime() - due.getTime();
  if (ms <= 0) return null;
  return Math.ceil(ms / 86400000);
}

export function atrasoAgregado(instances, now = new Date()) {
  const atrasos = instances.map((i) => diasAtraso(i, now)).filter((d) => d !== null);
  return {
    cantidad: atrasos.length,
    promedioDias: atrasos.length === 0 ? null : Math.round(atrasos.reduce((a, b) => a + b, 0) / atrasos.length),
  };
}

export function atrasoAgregadoPorEstado(instances, now = new Date()) {
  const conAtraso = instances.filter((i) => diasAtraso(i, now) !== null);
  const resumir = (grupo) => ({
    cantidad: grupo.length,
    promedioDias: grupo.length === 0 ? null : Math.round(grupo.reduce((a, i) => a + diasAtraso(i, now), 0) / grupo.length),
  });
  return {
    vencidas: resumir(conAtraso.filter((i) => !isCumplida(i))),
    cumplidasTarde: resumir(conAtraso.filter(isCumplida)),
    cumplidasATiempo: { cantidad: instances.filter((i) => isCumplida(i) && diasAtraso(i, now) === null).length },
  };
}

export function agruparYCalcularAtraso(instances, campo, now = new Date()) {
  const grupos = new Map();
  for (const inst of instances) {
    const key = inst[campo];
    if (!grupos.has(key)) grupos.set(key, []);
    grupos.get(key).push(inst);
  }
  return Array.from(grupos.entries()).map(([key, group]) => ({
    [campo]: key,
    ...atrasoAgregado(group, now),
  }));
}

export function desglosePorSucursal(instances, cod, now = new Date()) {
  const delCod = instances.filter((i) => i.cod === cod);
  const grupos = new Map();
  for (const inst of delCod) {
    const clave = `${inst.empresa}::${inst.sucursal}::${inst.sector_lista}`;
    if (!grupos.has(clave)) grupos.set(clave, []);
    grupos.get(clave).push(inst);
  }
  return Array.from(grupos.values())
    .map((group) => ({
      empresa: group[0].empresa,
      sucursal: group[0].sucursal,
      sector: group[0].sector_lista,
      frecuencia: group[0].frecuencia,
      ...calcularCumplimiento(group, now),
      atrasoPromedioDias: atrasoAgregado(group, now).promedioDias,
    }))
    .sort((a, b) => a.sucursal.localeCompare(b.sucursal)
      || String(a.empresa).localeCompare(String(b.empresa)) || a.sector.localeCompare(b.sector));
}

export function tendenciaMensual(instances, now = new Date()) {
  // Bucketing en una sola pasada (en vez de 12 filtros sobre el array completo, cada uno
  // con su propio new Date() por instancia) -- renderEvolucion llama esto sobre el dataset
  // completo en cada rerender(), que dispara con cualquier tecla en cualquier buscador del panel.
  const porMes = Array.from({ length: 12 }, () => []);
  for (const inst of instances) {
    // Por due_date, igual que rangoDeVentana/filtrarInstanciasPorRango (con el mismo fallback a
    // start_date para las S/necesidad). Si esta columna bucketeara por start_date, la columna de
    // septiembre de Evolucion no daria el mismo % que la ventana "Mes = septiembre" del resto del
    // panel: una Semanal a caballo entre dos meses caeria en columnas distintas segun la pestaña.
    const referencia = inst.due_date ?? inst.start_date;
    if (!referencia) continue;
    const mes = new Date(referencia).getUTCMonth();
    porMes[mes].push(inst);
  }
  return porMes.map((delMes, idx) => ({ mes: idx + 1, ...calcularCumplimiento(delMes, now) }));
}

export function tendenciaMensualComparativa(instances, campo, now = new Date()) {
  const grupos = new Map();
  for (const inst of instances) {
    const key = inst[campo];
    if (!grupos.has(key)) grupos.set(key, []);
    grupos.get(key).push(inst);
  }
  return Array.from(grupos.entries())
    .map(([key, group]) => ({
      [campo]: key,
      meses: tendenciaMensual(group, now),
      ...calcularCumplimiento(group, now),
    }))
    .sort((a, b) => (b.porcentaje ?? -1) - (a.porcentaje ?? -1));
}

// Nivel "tarea" de la pestaña Evolución: a diferencia de empresa/sucursal/sector (un solo campo
// de texto por instancia), una tarea se identifica por `cod` pero se muestra como "Tarea N: nombre"
// -- por eso no reusa tendenciaMensualComparativa(campo) tal cual, agrupa por cod y arrastra el
// nombre del primer elemento del grupo (mismo cod = mismo nombre siempre, es la definición del Excel).
export function tendenciaMensualComparativaTarea(instances, now = new Date()) {
  const grupos = new Map();
  for (const inst of instances) {
    const key = inst.cod;
    if (!grupos.has(key)) grupos.set(key, []);
    grupos.get(key).push(inst);
  }
  return Array.from(grupos.entries())
    .map(([cod, group]) => ({
      cod,
      nombre: group[0].nombre,
      meses: tendenciaMensual(group, now),
      ...calcularCumplimiento(group, now),
    }))
    .sort((a, b) => (b.porcentaje ?? -1) - (a.porcentaje ?? -1));
}

// Cantidad de instancias por mes, desglosada por entidad (gráfico de columnas apiladas de la
// pestaña Evolución). `claveDe(inst)` devuelve la clave del grupo y `nombreDe(inst)` cómo se
// muestra -- así el nivel "tarea" (clave = cod, nombre = "Tarea N: ...") entra sin caso aparte.
//
// Bucketea por `due_date ?? start_date`, IGUAL que tendenciaMensual: si no, la columna de
// septiembre del gráfico contaría otras instancias que la columna de septiembre del heatmap
// que tiene arriba (una Semanal a caballo entre dos meses caería en columnas distintas).
//
// Las `top` entidades con más instancias en el año van como serie propia; el resto se suma en
// `otras` (null si no sobra ninguna). Con 27 sucursales en NEOMARKET, 27 colores apilados no se
// distinguen entre sí. `top` = 5 porque es lo que da la paleta categórica validada (ver --serie-*
// en styles.css): un sexto color repetiría uno de los cinco. El orden es por total desc con desempate por nombre, para que dos renders
// del mismo dataset asignen siempre el mismo color a la misma entidad.
//
// `unidadDe(inst)`, si viene, cambia QUÉ se cuenta: en vez de cada instancia, las unidades
// distintas (ej. "tarea" = empresa+sucursal+sector+cod: una Diaria cuenta 1 en el mes, no ~25).
// Por mes son las distintas de ese mes, y el `total` del año las distintas del año -- NO la suma
// de los meses (una tarea mensual vigente todo el año es 1 tarea, no 12). La unidad tiene que
// incluir la clave de la entidad, así ninguna unidad cae en dos entidades y los tramos de una
// columna (y "Otras") se pueden sumar.
//
// `orden`, si viene, fija qué entidades son serie y en qué orden (las claves del gráfico de
// instancias): así una empresa conserva su color en los dos gráficos de Evolución aunque por
// tareas quede en otro puesto. El color sigue a la entidad, nunca al ranking.
export function conteoMensualPorEntidad(instances, { claveDe, nombreDe = claveDe, top = 5, unidadDe = null, orden = null }) {
  const grupos = new Map();
  for (const inst of instances) {
    const referencia = inst.due_date ?? inst.start_date;
    if (!referencia) continue;
    const mes = new Date(referencia).getUTCMonth();
    const clave = claveDe(inst);
    if (!grupos.has(clave)) {
      grupos.set(clave, {
        clave, nombre: String(nombreDe(inst)), total: 0, meses: Array(12).fill(0),
        unidadesMes: Array.from({ length: 12 }, () => new Set()), unidadesAnio: new Set(),
      });
    }
    const g = grupos.get(clave);
    if (unidadDe) {
      const u = unidadDe(inst);
      g.unidadesMes[mes].add(u);
      g.unidadesAnio.add(u);
    } else {
      g.meses[mes]++;
      g.total++;
    }
  }
  const todas = [...grupos.values()].map(({ unidadesMes, unidadesAnio, ...g }) => (unidadDe
    ? { ...g, meses: unidadesMes.map((s) => s.size), total: unidadesAnio.size }
    : g));
  const porTotal = (a, b) => b.total - a.total || a.nombre.localeCompare(b.nombre);
  let series, resto;
  if (orden) {
    const porClave = new Map(todas.map((g) => [g.clave, g]));
    series = orden.filter((c) => porClave.has(c)).map((c) => porClave.get(c));
    const elegidas = new Set(orden);
    resto = todas.filter((g) => !elegidas.has(g.clave)).sort(porTotal);
  } else {
    const ordenadas = todas.sort(porTotal);
    series = ordenadas.slice(0, top);
    resto = ordenadas.slice(top);
  }
  const ordenadas = [...series, ...resto];
  const otras = resto.length === 0 ? null : {
    cantidad: resto.length,
    total: resto.reduce((s, g) => s + g.total, 0),
    meses: Array.from({ length: 12 }, (_, m) => resto.reduce((s, g) => s + g.meses[m], 0)),
  };
  const totalesMes = Array.from({ length: 12 }, (_, m) => ordenadas.reduce((s, g) => s + g.meses[m], 0));
  return { series, otras, totalesMes };
}

// Sucursales homónimas: `MATRIZ` la tienen 14 empresas del Excel real, `CDE` 3 y `VE` 2. Un
// gráfico "por sucursal" que agrupe solo por nombre junta esas 14 MATRIZ en una sola barra cuando
// el panel muestra todas las empresas -- un número que no es de ninguna sucursal real.
//
// `sucursal_clave` es el nombre solo cuando no hay ambigüedad (`BOX MATRIZ`) y `MATRIZ · APOLO
// IMPORT SA` cuando ese nombre aparece en más de una empresa de `universo`. Es un campo más de la
// fila, así que agrupar, filtrar por clic y mostrar el chip usan el mismo valor y no pueden
// desalinearse. La ambigüedad se decide contra `universo` (default: las mismas filas), no contra
// el Excel: con una empresa elegida no hay colisión y la etiqueta queda corta.
export function sucursalesAmbiguas(universo) {
  const empresasPorSucursal = new Map();
  for (const i of universo) {
    if (!empresasPorSucursal.has(i.sucursal)) empresasPorSucursal.set(i.sucursal, new Set());
    empresasPorSucursal.get(i.sucursal).add(i.empresa);
  }
  return new Set([...empresasPorSucursal].filter(([, empresas]) => empresas.size > 1).map(([s]) => s));
}

export function conSucursalClave(filas, universo = filas) {
  const ambiguas = sucursalesAmbiguas(universo);
  return filas.map((f) => ({
    ...f,
    sucursal_clave: ambiguas.has(f.sucursal) ? `${f.sucursal} · ${f.empresa}` : f.sucursal,
  }));
}

// Un filtro por sucursal_clave puede llegar con la forma larga aunque el nombre no sea ambiguo
// donde se aplica (el ranking de sucursales del Ejecutivo siempre manda `SUCURSAL · EMPRESA`,
// porque no sabe qué colisiones va a ver la pestaña destino). Las dos formas identifican la
// misma sucursal, así que las dos matchean.
export function coincideSucursalClave(fila, valor) {
  return fila.sucursal_clave === valor || `${fila.sucursal} · ${fila.empresa}` === valor;
}

export function sucursalesDeEmpresa(instances, empresa) {
  const relevantes = empresa === "todas" ? instances : instances.filter((i) => i.empresa === empresa);
  return [...new Set(relevantes.map((i) => i.sucursal))].sort();
}

// Sectores de una sucursal puntual -- usado por el nivel "sector" de Evolución para saber si hay
// datos antes de renderizar la matriz (mismo criterio que sucursalesDeEmpresa arriba).
export function sectoresDeSucursal(instances, empresa, sucursal) {
  const relevantes = instances.filter((i) => i.empresa === empresa && i.sucursal === sucursal);
  return [...new Set(relevantes.map((i) => i.sector_lista))].sort();
}

export function estadoPeriodo(instance, now = new Date()) {
  const atraso = diasAtraso(instance, now);
  if (isCumplida(instance)) {
    return atraso === null ? "cumplida_a_tiempo" : "cumplida_tarde";
  }
  return atraso === null ? "en_plazo" : "vencida_abierta";
}

export function resumenEstados(instances, now = new Date()) {
  const conteo = { cumplida_a_tiempo: 0, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 0 };
  for (const i of instances) conteo[estadoPeriodo(i, now)]++;
  return { ...conteo, total: instances.length };
}

// Lo que vence en los próximos `dias` (hoy incluido) y sigue abierto, por responsable y por día. No
// depende del período en pantalla: la pregunta es siempre desde hoy. `responsable` va sin separar
// por persona, igual que en Desglose, así los totales por día suman.
export function proximosVencimientos(instances, { dias = 7 } = {}, now = new Date()) {
  const inicio = Date.parse(`${isoDate(now)}T00:00:00Z`);
  const fechas = Array.from({ length: dias }, (_, k) => isoDate(new Date(inicio + k * 86400000)));
  const porResponsable = new Map();
  const totales = fechas.map(() => 0);
  for (const i of instances) {
    if (!i.due_date || estadoPeriodo(i, now) !== "en_plazo") continue;
    const d = fechas.indexOf(isoDate(new Date(i.due_date)));
    if (d === -1) continue;
    const responsable = i.responsable || "Sin responsable";
    if (!porResponsable.has(responsable)) {
      porResponsable.set(responsable, { responsable, total: 0, dias: fechas.map(() => []) });
    }
    const fila = porResponsable.get(responsable);
    fila.dias[d].push(i);
    fila.total++;
    totales[d]++;
  }
  const filas = [...porResponsable.values()]
    .sort((a, b) => b.total - a.total || a.responsable.localeCompare(b.responsable));
  return { fechas, totales, total: totales.reduce((a, b) => a + b, 0), filas };
}

// Acumulado día a día del período: esperadas y cumplidas tal como estaban al final de cada día, con
// las mismas definiciones que el %. En un período en curso el último punto es `now`, así que
// coincide con la cifra grande del Ejecutivo. Con más de 62 días va por semana. [] si es un solo día.
export function ritmoPeriodo(instances, { ventana, fecha }, now = new Date()) {
  const rango = rangoDeVentana(ventana, fecha);
  if (!rango || rango.desde === rango.hasta) return [];
  const base = filtrarPorVentana(instances, { ventana, fecha, ...anioMesDe(fecha) });
  const inicio = Date.parse(`${rango.desde}T00:00:00Z`);
  const total = Math.round((Date.parse(`${rango.hasta}T00:00:00Z`) - inicio) / 86400000) + 1;
  const paso = total > 62 ? 7 : 1;
  const puntos = [];
  for (let dia = paso; ; dia = Math.min(dia + paso, total)) {
    const finDelDia = new Date(inicio + dia * 86400000 - 1);
    const corte = finDelDia > now ? now : finDelDia;
    if (corte.getTime() < inicio) break;
    // El punto de "ahora" usa las instancias tal cual, sin pasar por el corte: es la cifra grande.
    const { esperadas, cumplidas } = calcularCumplimiento(corte === now ? base : instanciasAlCorte(base, corte), corte);
    puntos.push({ dia, fecha: isoDate(corte), esperadas, cumplidas });
    if (corte === now || dia === total) break;
  }
  return puntos;
}

// % de cumplimiento por sucursal (filas, de peor a mejor) y área de control (columnas).
export function matrizSucursalArea(instances, now = new Date()) {
  const filas = agruparYCalcular(conSucursalClave(instances), "sucursal_clave", now);
  const areas = [...new Set(instances.map((i) => i.area))].sort((a, b) => String(a).localeCompare(String(b)));
  const porClave = new Map();
  for (const i of conSucursalClave(instances)) {
    if (!porClave.has(i.sucursal_clave)) porClave.set(i.sucursal_clave, []);
    porClave.get(i.sucursal_clave).push(i);
  }
  return {
    areas,
    filas: filas
      .map((f) => {
        const grupo = porClave.get(f.sucursal_clave);
        return { ...f, celdas: areas.map((a) => calcularCumplimiento(grupo.filter((i) => i.area === a), now)) };
      })
      .sort((a, b) => (a.porcentaje ?? 101) - (b.porcentaje ?? 101)
        || a.sucursal_clave.localeCompare(b.sucursal_clave)),
    totales: areas.map((a) => calcularCumplimiento(instances.filter((i) => i.area === a), now)),
    general: calcularCumplimiento(instances, now),
  };
}

export function periodosDeSucursal(instances, cod, { empresa, sucursal, sector }, now = new Date()) {
  return instances
    .filter((i) => i.cod === cod && i.empresa === empresa && i.sucursal === sucursal && i.sector_lista === sector)
    .slice()
    .sort((a, b) => new Date(b.start_date ?? 0) - new Date(a.start_date ?? 0))
    .map((i) => ({
      periodo: i.periodo,
      estado: estadoPeriodo(i, now),
      diasAtraso: diasAtraso(i, now),
    }));
}

// Top de pares (sucursal, tarea) que merecen atencion, para la vista Ejecutiva.
//
// Dos niveles a proposito, en este orden:
//   1. Grupos CON instancias vencidas y sin cerrar, ordenados por el mayor atraso -- es lo
//      accionable hoy: alguien tiene que ejecutar esa tarea.
//   2. Grupos sin vencidas pero con peor % historico, solo si tienen al menos `minEsperadas`
//      instancias resueltas -- sin ese piso, cualquier tarea con una sola instancia fallada
//      aparece como 0% y desplaza problemas sistematicos reales.
export function requiereAtencion(instances, { limite = 10, minEsperadas = 3 } = {}, now = new Date()) {
  const grupos = new Map();
  for (const i of instances) {
    const clave = `${i.empresa}::${i.sucursal}::${i.cod}`;
    if (!grupos.has(clave)) grupos.set(clave, []);
    grupos.get(clave).push(i);
  }

  const filas = Array.from(grupos.values()).map((grupo) => {
    const vencidas = grupo.filter((i) => estadoPeriodo(i, now) === "vencida_abierta");
    const atrasos = vencidas.map((i) => diasAtraso(i, now)).filter((d) => d !== null);
    return {
      empresa: grupo[0].empresa,
      sucursal: grupo[0].sucursal,
      sector_lista: grupo[0].sector_lista,
      cod: grupo[0].cod,
      nombre: grupo[0].nombre,
      vencidasAbiertas: vencidas.length,
      maxDiasAtraso: atrasos.length === 0 ? null : Math.max(...atrasos),
      ...calcularCumplimiento(grupo, now),
    };
  });

  const conVencidas = filas
    .filter((f) => f.vencidasAbiertas > 0)
    .sort((a, b) => (b.maxDiasAtraso ?? 0) - (a.maxDiasAtraso ?? 0));

  const sinVencidas = filas
    .filter((f) => f.vencidasAbiertas === 0 && f.esperadas >= minEsperadas && f.porcentaje !== null)
    .sort((a, b) => a.porcentaje - b.porcentaje);

  return [...conVencidas, ...sinVencidas].slice(0, limite);
}

// Ranking comparativo de empresas con su delta contra el periodo anterior.
//
// Recibe el dataset SIN filtrar por empresa a proposito: la vista Ejecutiva compara empresas
// entre si, asi que aplicarle el filtro global de empresa la dejaria con una sola fila. Es la
// misma asimetria (y por la misma razon) que el modo "Por Empresa" de la pestaña Evolucion.
// Ranking de sucursales, el nivel de abajo del de empresas. Dos diferencias con el de empresas,
// las dos por los datos reales (ci_clickup.xlsx: 51 pares empresa+sucursal, 27 de ellos de
// NEOMARKET SA sola):
//
//  - Agrupa por empresa+sucursal, NUNCA por nombre de sucursal: hay 51 pares pero solo 35 nombres
//    unicos -- "MATRIZ" la comparten 14 empresas. Agrupar por nombre fusionaria sucursales de
//    empresas distintas en una sola fila con un porcentaje que no significa nada.
//  - Ordena de PEOR a mejor y acepta un limite: 51 barras no son una vista ejecutiva. Al revés
//    del de empresas, que son 15 y se muestran todas de mejor a peor.
export function rankingSucursalesConDelta(instances, { ventana, fecha, empresa, limite }, now = new Date()) {
  const alcance = empresa ? instances.filter((i) => i.empresa === empresa) : instances;
  const porSucursal = new Map();
  for (const i of alcance) {
    const clave = `${i.empresa} ${i.sucursal}`;
    if (!porSucursal.has(clave)) porSucursal.set(clave, { empresa: i.empresa, sucursal: i.sucursal, grupo: [] });
    porSucursal.get(clave).grupo.push(i);
  }
  const filas = Array.from(porSucursal.values())
    .map(({ empresa: emp, sucursal, grupo }) => {
      const { actual, anterior, deltaPuntos } = compararConPeriodoAnterior(grupo, { ventana, fecha }, now);
      return { empresa: emp, sucursal, ...actual, porcentajeAnterior: anterior.porcentaje, deltaPuntos };
    });

  // Seleccionar y mostrar son dos ordenes distintos, y confundirlos invierte el sentido de la
  // seccion: el limite se queda con las PEORES (lo que la vista ejecutiva necesita), pero la
  // lista se devuelve de MEJOR a peor, igual que el ranking de empresas. Cortar las primeras de
  // una lista ya ordenada mejor-primero daria las 10 mejores.
  //
  // Una sucursal sin datos (porcentaje null) queda ultima en los dos ordenes: no es un 0% real,
  // asi que no compite por entrar al limite ni encabeza la lista.
  const peoresPrimero = [...filas].sort((a, b) => (a.porcentaje ?? 101) - (b.porcentaje ?? 101));
  const seleccion = limite ? peoresPrimero.slice(0, limite) : filas;
  return seleccion.sort((a, b) => (b.porcentaje ?? -1) - (a.porcentaje ?? -1));
}

export function rankingEmpresasConDelta(instances, { ventana, fecha }, now = new Date()) {
  const porEmpresa = new Map();
  for (const i of instances) {
    if (!porEmpresa.has(i.empresa)) porEmpresa.set(i.empresa, []);
    porEmpresa.get(i.empresa).push(i);
  }
  return Array.from(porEmpresa.entries())
    .map(([empresa, grupo]) => {
      const { actual, anterior, deltaPuntos } = compararConPeriodoAnterior(grupo, { ventana, fecha }, now);
      return { empresa, ...actual, porcentajeAnterior: anterior.porcentaje, deltaPuntos };
    })
    .sort((a, b) => (b.porcentaje ?? -1) - (a.porcentaje ?? -1));
}

// Modelo "issue" de anomalias (patron Sentry: no se listan eventos, se listan problemas con
// primera vez / ultima vez / ocurrencias). Un issue es la clave (empresa, sucursal, cod,
// criterio): en el snapshot real las 463 filas de anomalia son 319 problemas distintos, y 79 de
// ellos se repiten -- eso es lo que una tabla plana no deja ver.
//
// NO modifica anomaliasDe: sigue siendo la fuente de las filas y del conteo publicado.
export function agruparAnomalias(instancias, { topeTira = 24 } = {}) {
  // Todas las instancias por tarea+sucursal, ordenadas: la tira necesita las ejecuciones LIMPIAS
  // tambien, porque sin ellas no se distingue "fallo 3 de 3" de "fallo 3 de 40". Limpias, no sin
  // ejecutar -- ver el filtro por isCumplida mas abajo.
  const porTarea = new Map();
  for (const i of instancias) {
    const clave = `${i.empresa}|${i.sucursal}|${i.cod}`;
    if (!porTarea.has(clave)) porTarea.set(clave, []);
    porTarea.get(clave).push(i);
  }
  for (const lista of porTarea.values()) {
    lista.sort((a, b) => String(a.start_date).localeCompare(String(b.start_date)));
  }

  const issues = new Map();
  for (const a of anomaliasDe(instancias)) {
    const clave = `${a.empresa}|${a.sucursal}|${a.cod}|${a.criterio}`;
    if (!issues.has(clave)) {
      issues.set(clave, {
        empresa: a.empresa, sucursal: a.sucursal, sector_lista: a.sector_lista ?? "",
        cod: a.cod, nombre: a.nombre, area: a.area ?? "", frecuencia: a.frecuencia ?? "",
        criterio: a.criterio, responsable: a.responsable ?? "",
        ocurrencias: 0, ejecuciones: 0, ejecucionesConAnomalia: 0, tasa: null, primera: null, ultima: null,
        ultimaEvidencia: null, ultimoComentario: "", tira: [], racha: 0,
      });
    }
    const iss = issues.get(clave);
    iss.ocurrencias++;
    if (iss.primera === null || String(a.start_date) < String(iss.primera)) iss.primera = a.start_date;
    if (iss.ultima === null || String(a.start_date) > String(iss.ultima)) {
      iss.ultima = a.start_date;
      iss.ultimaEvidencia = a.evidencia ?? null;
      iss.ultimoComentario = a.comentario ?? "";
      iss.responsable = a.responsable ?? "";
    }
  }

  for (const iss of issues.values()) {
    const todas = porTarea.get(`${iss.empresa}|${iss.sucursal}|${iss.cod}`) ?? [];
    // La tasa pone en numero lo que la tira insinua: "fallo 3 de 3" y "fallo 3 de 40" ocupan el
    // mismo lugar en la columna Ocurrencias. Mismo denominador que rankingAnomaliasConTasa --
    // solo ejecuciones, nunca los periodos que nadie hizo.
    const ejecutadas = todas.filter(isCumplida);
    const tuvoElCriterio = (i) => (i.criterios || []).some((c) => c.resuelto && c.criterio === iss.criterio);
    iss.ejecuciones = ejecutadas.length;
    // El numerador NO es `ocurrencias`: esa cuenta tambien las veces que se tildo el criterio en
    // una instancia que nunca se ejecuto, y el denominador son solo ejecuciones. Son 11 de 365
    // issues en produccion (ventana año) -- se expone aparte para que la celda no muestre un
    // "8 de 16" que no da el 44% que tiene al lado.
    iss.ejecucionesConAnomalia = ejecutadas.filter(tuvoElCriterio).length;
    iss.tasa = ejecutadas.length === 0
      ? null
      : Math.round((iss.ejecucionesConAnomalia / ejecutadas.length) * 100);
    // Solo ejecuciones: la columna se llama "Últimas ejecuciones" y un periodo que nadie ejecuto
    // no es una ejecucion limpia. Pintarlo gris decia "salio bien" de algo que no se hizo (BOX
    // AHO AHO, Tarea 115, septiembre 2026: 10 celdas para 3 ejecuciones) y cortaba la racha con
    // el periodo del dia todavia pendiente. Ademas asi la tira mide siempre lo mismo que el
    // denominador de `tasa`, que esta en la celda de al lado.
    const completa = ejecutadas.map((i) => ({
      periodo: i.periodo,
      start_date: i.start_date,
      tuvo: (i.criterios || []).some((c) => c.resuelto && c.criterio === iss.criterio),
    }));
    // La racha se calcula sobre la tira COMPLETA, antes de recortarla: es el numero, no el dibujo.
    let racha = 0;
    for (let n = completa.length - 1; n >= 0 && completa[n].tuvo; n--) racha++;
    iss.racha = racha;
    iss.tira = completa.slice(-topeTira);
  }

  return [...issues.values()].sort((a, b) =>
    b.ocurrencias - a.ocurrencias || String(b.ultima).localeCompare(String(a.ultima)));
}

// Inconsistencias entre el campo "5 RESULTADO" (dropdown) y el checklist CRITERIOS. El panel
// deriva las anomalias EXCLUSIVAMENTE del checklist (anomaliasDe), asi que un registro donde los
// dos no coinciden es una anomalia invisible o una anomalia que contradice al auditor. En el
// snapshot real de 2026-09-03: 53 del primer caso, 73 del segundo, 38 cerradas sin RESULTADO y
// 17 instancias sin ningun asignado.
//
// Esto NO cambia el conteo de anomalias del panel: son dos preguntas distintas (que se detecto /
// que esta mal cargado), mismo criterio que tareasBajaFrecuencia vs bajaFrecuenciaVencida.
const CRITERIO_SIN_ANOMALIAS = "Sin anomalías";
const DECLARA_CON = "CON ANOMALÍAS";
const DECLARA_SIN = "SIN ANOMALÍAS";

function criteriosTildadosDe(inst) {
  return (inst.criterios || [])
    .filter((c) => c.resuelto && c.criterio !== CRITERIO_SIN_ANOMALIAS)
    .map((c) => c.criterio);
}

// Un criterio tildado dice QUE hubo anomalia; la evidencia dice CUANTA se reviso, asi que una
// anomalia sin evidencia es un registro incompleto. El 0 no es una medicion: es el valor con el
// que nace el item del checklist ("{CRITERIO} — Evidencia: 0", ver checklist_item_text en
// renovar_tareas.py), o sea el default que el auditor no toco. El null es el mismo agujero por
// otra via -- el item quedo sin el sufijo y parse_checklist_item no encontro ningun numero.
// Medido contra el snapshot de produccion (2026-09-04): de 473 criterios tildados, 210 tienen
// evidencia 0 y 5 null.
function criteriosSinEvidenciaDe(inst) {
  return (inst.criterios || [])
    .filter((c) => c.resuelto && c.criterio !== CRITERIO_SIN_ANOMALIAS &&
      !(typeof c.evidencia === "number" && c.evidencia > 0))
    .map((c) => c.criterio);
}

// Valor de evidencia imposible para su unidad (tope fijo o 1000x la mediana anual de su grupo,
// ver magnitud.js): Magnitud lo excluye de sus totales, y aca se lista para que alguien lo corrija
// en ClickUp -- si no, el total excluiria algo que no figura en ninguna parte. Solo con la tabla de
// unidades del snapshot: sin ella no se sabe si 462 mil millones son Gs o cajas.
// `referencia` son las instancias de donde salen las medianas (el año entero, no el recorte).
function atipicasPorInstancia(instancias, tabla, referencia) {
  if (!tabla) return new Map();
  const { atipicas } = medicionesDe(anomaliasDe(instancias), tabla, { referencia: anomaliasDe(referencia) });
  const porInstancia = new Map();
  for (const a of atipicas) {
    const k = claveNatural(a);
    if (!porInstancia.has(k)) porInstancia.set(k, []);
    porInstancia.get(k).push(`${a.criterio}: ${Math.round(a.valor).toLocaleString("es-PY")}`);
  }
  return porInstancia;
}

export function inconsistenciasDeCarga(instancias, { tabla = null, referencia = instancias } = {}) {
  const filas = [];
  const atipicas = atipicasPorInstancia(instancias, tabla, referencia);
  const armar = (i, problema, declarado, tildados) => ({
    empresa: i.empresa, sucursal: i.sucursal, sector_lista: i.sector_lista ?? "",
    cod: i.cod, nombre: i.nombre, periodo: i.periodo, frecuencia: i.frecuencia ?? "",
    responsable: i.responsable ?? "", due_date: i.due_date ?? null,
    problema, declarado, criteriosTildados: tildados,
  });

  for (const i of instancias) {
    const tildados = criteriosTildadosDe(i);
    const sinEvidencia = criteriosSinEvidenciaDe(i);
    const declarado = String(i.resultado ?? "").trim();

    // Solo las EJECUTADO: una NO EJECUTADO (type "done") no tiene RESULTADO cargado por
    // definicion, y una abierta todavia no tiene por que tenerlo. Incluirlas daria ~500 falsos
    // positivos que ahogarian los 164 reales.
    if (i.status_type === "closed") {
      if (declarado === DECLARA_CON && tildados.length === 0) {
        filas.push(armar(i, "declara_con_sin_criterio", declarado, tildados));
      // Solo sobre las que declaran CON ANOMALIAS, no sobre cualquiera con un criterio tildado:
      // las 59 que declaran SIN y tienen un tildado sin evidencia ya salen arriba como
      // declara_sin_con_criterio, y ahi el arreglo es destildar, no cargar un numero -- listarlas
      // de nuevo con el consejo contrario seria ruido. Las ramas son excluyentes entre si:
      // esta exige tildados.length > 0, que es justo lo que la primera descarta.
      } else if (declarado === DECLARA_CON && sinEvidencia.length > 0) {
        // La fila lleva SOLO los criterios sin evidencia, no todos los tildados: 8 de los 82
        // registros reales tienen un criterio con evidencia y otro sin, y listar los dos juntos
        // no dice cual hay que ir a corregir.
        filas.push(armar(i, "anomalia_sin_evidencia", declarado, sinEvidencia));
      } else if (declarado === DECLARA_SIN && tildados.length > 0) {
        filas.push(armar(i, "declara_sin_con_criterio", declarado, tildados));
      } else if (declarado === "") {
        filas.push(armar(i, "sin_resultado", "", tildados));
      }
    }

    // Este si aplica a TODAS: una tarea abierta sin asignado es justo el caso accionable, y es el
    // sintoma del fallo silencioso de asignacion (assignees: [] sin error) que documenta CLAUDE.md.
    if (String(i.responsable ?? "").trim() === "") {
      filas.push(armar(i, "sin_responsable", declarado, tildados));
    }

    // Independiente de los problemas de RESULTADO (es otro arreglo: corregir el numero) y sobre
    // cualquier estado, porque Magnitud excluye el valor de sus totales sea cual sea el estado.
    const valoresAtipicos = atipicas.get(claveNatural(i));
    if (valoresAtipicos) filas.push(armar(i, "evidencia_atipica", declarado, valoresAtipicos));
  }
  return filas;
}

export function resumenInconsistencias(instancias, opciones = {}) {
  const filas = inconsistenciasDeCarga(instancias, opciones);
  const cuenta = (p) => filas.reduce((n, f) => n + (f.problema === p ? 1 : 0), 0);
  return {
    declaraConSinCriterio: cuenta("declara_con_sin_criterio"),
    anomaliaSinEvidencia: cuenta("anomalia_sin_evidencia"),
    declaraSinConCriterio: cuenta("declara_sin_con_criterio"),
    sinResultado: cuenta("sin_resultado"),
    sinResponsable: cuenta("sin_responsable"),
    evidenciaAtipica: cuenta("evidencia_atipica"),
    total: filas.length,
  };
}

// Distribucion de cierres respecto del vencimiento. Bins FIJOS, no derivados de los datos: con
// bins automaticos el mismo dibujo significaria cosas distintas en dos meses y dejarian de ser
// comparables. En el snapshot real 859 de 2.122 cierres caen exactamente el dia del
// vencimiento -- eso el promedio de atraso lo esconde por completo.
const BINS_CIERRE = [
  { etiqueta: "8+ d antes", desde: -Infinity, hasta: -8 },
  { etiqueta: "1 a 7 d antes", desde: -7, hasta: -1 },
  { etiqueta: "El día del vencimiento", desde: 0, hasta: 0 },
  { etiqueta: "1 a 7 d tarde", desde: 1, hasta: 7 },
  { etiqueta: "8 a 30 d tarde", desde: 8, hasta: 30 },
  { etiqueta: "Más de 30 d tarde", desde: 31, hasta: Infinity },
];

export function histogramaCierre(instancias) {
  const bins = BINS_CIERRE.map((b) => ({ ...b, cantidad: 0 }));
  for (const i of instancias) {
    if (i.status_type !== "closed" || !i.date_closed || !i.due_date) continue;
    const ms = new Date(i.date_closed) - new Date(i.due_date);
    // El lado tarde redondea para ARRIBA, igual que diasAtraso: cualquier milisegundo despues del
    // vencimiento ya es 1 dia de atraso. Con Math.round tambien para las tarde, un cierre de menos
    // de 12h despues del vencimiento caia en "El dia del vencimiento" y este histograma contaba
    // menos cumplidas-tarde que el tile del Ejecutivo, que sale de diasAtraso (15 de 28 en
    // septiembre 2026). El lado "antes" sigue redondeando: cerrar unas horas antes del vencimiento
    // es del dia del vencimiento, no "1 d antes".
    const dias = ms > 0 ? Math.ceil(ms / 86400000) : Math.round(ms / 86400000);
    const bin = bins.find((b) => dias >= b.desde && dias <= b.hasta);
    if (bin) bin.cantidad++;
  }
  return bins;
}
