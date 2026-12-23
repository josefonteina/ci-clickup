import {
  filtrarPorVentana,
  filtrarPorVentanaSinFrecuencia,
  anioMesDe,
  calcularCumplimiento,
  resumenEstados,
  agruparYCalcular,
  agruparYCalcularAtraso,
  anomaliasDe,
  rankingAnomaliasConTasa,
  isCumplida,
  claveNatural,
  tendenciaMensualComparativa,
  estadoPeriodo,
  diasAtraso,
  sucursalesDeEmpresa,
  inconsistenciasDeCarga,
  resumenInconsistencias,
  compararConPeriodoAnterior,
  serieTendencia,
  desplazarAncla,
  rankingEmpresasConDelta,
  rankingSucursalesConDelta,
  requiereAtencion,
  bajaFrecuenciaVencida,
  proximosVencimientos,
  ritmoPeriodo,
  matrizSucursalArea,
  tareasBajaFrecuencia,
  histogramaCierre,
  atrasoAgregadoPorEstado,
  conteoMensualPorEntidad,
  conSucursalClave,
} from "./metrics.js";
import { escapeHtml } from "./charts.js";
import { medicionesDe, resumenMagnitud, magnitudPorGrupo, promedioPorEjecucion, eventosTop, porCriterio, origenGs } from "./magnitud.js";
import { etiquetaPeriodo } from "./render.js";

const DIACRITICOS = new RegExp(`[${String.fromCharCode(0x0300)}-${String.fromCharCode(0x036f)}]`, "g");

function normalizar(str) {
  return String(str ?? "").trim().toLowerCase().normalize("NFD").replace(DIACRITICOS, "");
}

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;

function requerirFecha(fecha, motivo) {
  if (!fecha || !FECHA_RE.test(fecha)) {
    throw new Error(`Se necesita el parametro 'fecha' en formato YYYY-MM-DD para ${motivo} (recibido: ${JSON.stringify(fecha ?? null)}).`);
  }
}

// Varias empresas comparten nombre de sucursal (ej. "MATRIZ" lo tienen 14 empresas distintas,
// "CDE" y "VE" varias mas -- confirmado contra ci_clickup.xlsx). Filtrar solo por sucursal sin
// empresa mezclaria en silencio los datos de esas empresas bajo un mismo nombre, dando un
// numero que no corresponde a ninguna empresa real. Se detecta contra los datos reales (no una
// lista hardcodeada) para no quedar desactualizado si el Excel cambia.
function empresasConEsaSucursal(instances, sucursal) {
  return new Set(
    instances.filter((i) => normalizar(i.sucursal) === normalizar(sucursal)).map((i) => i.empresa)
  );
}

// Mismo riesgo que arriba pero para agrupar TODAS las sucursales de una sola vez (get_desglose/
// get_evolucion con campo="sucursal") -- agrupa por el valor crudo del campo (igual que
// agruparYCalcular/tendenciaMensualComparativa) y devuelve los valores que aparecen en mas de
// una empresa.
function clavesConVariasEmpresas(instances, campo) {
  const mapa = new Map();
  for (const i of instances) {
    if (!mapa.has(i[campo])) mapa.set(i[campo], new Set());
    mapa.get(i[campo]).add(i.empresa);
  }
  return [...mapa.entries()].filter(([, empresas]) => empresas.size > 1).map(([clave]) => clave);
}

// Antes, filtrar por "empresa"/"sucursal"/"area"/"responsable" exigia coincidencia EXACTA
// (normalizada) -- un nombre corto/abreviado (ej. "Neomarket" en vez de "NEOMARKET SA") no
// matcheaba nada y devolvia 0 filas en silencio, sin ningun error, haciendo que el chat
// reportara "no hay tareas" como si fuera un dato real. Prueba match exacto primero; si no hay,
// intenta un match parcial (contains, normalizado) -- con una sola candidata la resuelve sola,
// con 0 o 2+ candidatas lanza un error explicito en vez de devolver un resultado vacio.
function resolverNombre(instances, campo, valorPedido) {
  if (!valorPedido) return null;
  if (instances.some((i) => normalizar(i[campo]) === normalizar(valorPedido))) return valorPedido;

  const candidatos = [...new Set(
    instances.map((i) => i[campo]).filter((v) => v && normalizar(v).includes(normalizar(valorPedido)))
  )];
  if (candidatos.length === 1) return candidatos[0];
  if (candidatos.length === 0) {
    const disponibles = valoresUnicos(instances, campo);
    throw new Error(`No encontre "${valorPedido}" en "${campo}". Valores reales disponibles: ${disponibles.join(", ")}.`);
  }
  throw new Error(`"${valorPedido}" es ambiguo para "${campo}" -- podria ser: ${candidatos.join(", ")}.`);
}

// El filtro de sucursal puede llegar como string (lo que manda el modelo) o como array (lo que
// inyecta aplicarVista cuando el panel tiene varias elegidas, desde 2026-09-02). resolverNombre
// corre por CADA valor: un nombre inexistente sigue lanzando el error explicito con los valores
// reales disponibles, en vez de devolver cero filas en silencio. Lo usan los tres sitios que
// resuelven una sucursal (porEmpresaSucursalArea, get_evolucion por sector), cada uno contra
// su propio universo de nombres.
function resolverSucursales(universo, valor) {
  return (Array.isArray(valor) ? valor : [valor])
    .map((s) => resolverNombre(universo, "sucursal", s))
    .filter(Boolean);
}

// El campo `responsable` del snapshot es la lista de asignados unida por coma (responsables_str
// de exportar_tareas.py): una tarea de equipo trae "Cesar Gamarra, Maria Baez, Angela De
// Villasantti". Tratarlo como un solo valor rompia todas las preguntas por auditor (2026-12-03):
// agrupar daba filas de "equipos mixtos" aparte de cada persona, listar_valores devolvia las
// combinaciones, y filtrar por "Maria Baez" no veia sus tareas de equipo -- o peor, el match
// parcial encontraba varias combinaciones y devolvia un error de ambiguedad, y el modelo agotaba
// las vueltas. Ahora cada persona es una unidad: una tarea de equipo cuenta para cada integrante.
export const SIN_RESPONSABLE = "(sin responsable)";

export function personasDe(valor) {
  return String(valor ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

// Una copia de la instancia por cada persona asignada (o una con SIN_RESPONSABLE). Solo para
// AGRUPAR por responsable: los totales por persona suman mas que el total general a proposito
// (la tarea de equipo es de cada uno de ellos).
export function porPersona(instances) {
  return instances.flatMap((i) => {
    const personas = personasDe(i.responsable);
    return personas.length === 0
      ? [{ ...i, responsable: SIN_RESPONSABLE }]
      : personas.map((p) => ({ ...i, responsable: p }));
  });
}

function personasUnicas(instances) {
  return [...new Set(instances.flatMap((i) => personasDe(i.responsable)))].sort();
}

function resolverResponsable(universo, valor) {
  if (!valor) return null;
  return resolverNombre(personasUnicas(universo).map((p) => ({ responsable: p })), "responsable", valor);
}

// "instances" aca ya viene recortado por ventana/fecha (instanciasFiltradas filtra por
// periodo ANTES de llamar a esta funcion) -- resolver nombres contra ese subconjunto haria que
// una empresa real sin ninguna tarea en la ventana pedida (ej. cualquier consulta de un domingo)
// pareciera "no existir", el mismo bug de fondo que resolverNombre vino a arreglar. "universo"
// (default: el propio "instances", para no romper llamadas que ya pasan el dataset completo)
// es donde se resuelven los nombres; el filtro final sigue aplicandose sobre "instances".
function porEmpresaSucursalArea(instances, args, universo = instances) {
  const empresa = resolverNombre(universo, "empresa", args.empresa);
  const sucursales = resolverSucursales(universo, args.sucursal);
  const area = resolverNombre(universo, "area", args.area);
  const responsable = resolverResponsable(universo, args.responsable);
  const sector = resolverNombre(universo, "sector_lista", args.sector);
  const cod = args.cod == null || args.cod === "" ? null : Number(args.cod);

  if (sucursales.length && !empresa) {
    for (const sucursal of sucursales) {
      const empresas = empresasConEsaSucursal(instances, sucursal);
      if (empresas.size > 1) {
        throw new Error(
          `Hay ${empresas.size} empresas con una sucursal llamada "${sucursal}" (${[...empresas].join(", ")}) -- especifica tambien la empresa para no mezclarlas.`
        );
      }
    }
  }

  const elegidas = new Set(sucursales.map(normalizar));
  return instances.filter((i) => {
    if (empresa && normalizar(i.empresa) !== normalizar(empresa)) return false;
    if (elegidas.size && !elegidas.has(normalizar(i.sucursal))) return false;
    if (area && normalizar(i.area) !== normalizar(area)) return false;
    if (responsable && !personasDe(i.responsable).some((p) => normalizar(p) === normalizar(responsable))) return false;
    if (sector && normalizar(i.sector_lista) !== normalizar(sector)) return false;
    if (cod != null && Number(i.cod) !== cod) return false;
    return true;
  });
}

// Ventana efectiva de una consulta del chat. El modelo no siempre manda "ventana" (en varias
// tools es opcional), asi que se infiere con el mismo criterio de siempre: una "fecha" suelta es
// un dia puntual, y sin fecha se asume el anio salvo que venga "mes".
export function ventanaEfectiva(args) {
  if (args.ventana) return args.ventana;
  if (args.fecha) return "dia";
  return args.mes != null ? "mes" : "anio";
}

// Estas cuatro ventanas se resuelven como un rango de dias alrededor de una fecha ancla
// (rangoDeVentana en metrics.js), asi que sin "fecha" no hay periodo que calcular.
const VENTANAS_CON_ANCLA = new Set(["dia", "semana", "quincena", "trimestre"]);

// Punto unico de filtrado por periodo de TODAS las tools. Delega en filtrarPorVentana, la misma
// funcion con la que el panel decide que instancias entran en cada ventana -- antes el chat tenia
// su propia copia (el rango de semana/quincena calculado a mano y un filtro por dia, ninguno con
// el filtro de frecuencia por ventana) y quedo desincronizada cuando el panel paso a 6 ventanas:
// medido contra el snapshot real del 2026-08-21, la quincena daba 60% en el panel y 67% en el
// chat, y "trimestre" no existia aca. Cualquier ventana nueva del panel llega ahora sola.
//
// fnVentana permite pedir la variante sin filtro de frecuencia (filtrarPorVentanaSinFrecuencia):
// la usan las anomalias y listar_instancias, donde una tarea S/necesidad o una Mensual que vence
// justo hoy tienen que aparecer igual (son preguntas operativas, no un % de cumplimiento).
export function instanciasFiltradas(instances, args, fnVentana = filtrarPorVentana) {
  const ventana = ventanaEfectiva(args);
  const ancla = args.fecha && FECHA_RE.test(args.fecha) ? anioMesDe(args.fecha) : null;

  if (VENTANAS_CON_ANCLA.has(ventana)) {
    requerirFecha(args.fecha, `ventana='${ventana}'`);
  }
  // Un "mes"/"anio" al que le falta su propio parametro devolvia CERO filas en silencio (el
  // filtro compara el mes/anio de la instancia contra undefined, que nunca matchea), y el modelo
  // lo reportaba como si fuera un dato real. Si vino la fecha ancla se deriva de ahi -- igual que
  // en el panel, donde la fecha es la unica fuente de verdad del periodo; si no, es un error
  // explicito para que el modelo pida la aclaracion.
  const anio = args.anio ?? ancla?.anio;
  const mes = args.mes ?? (ventana === "mes" ? ancla?.mes : undefined);
  if (!VENTANAS_CON_ANCLA.has(ventana)) {
    if (anio == null) {
      throw new Error(`Se necesita el parametro 'anio' (o 'fecha' en formato YYYY-MM-DD) para ventana='${ventana}'.`);
    }
    if (ventana === "mes" && mes == null) {
      throw new Error("Se necesita el parametro 'mes' (1-12), o 'fecha' en formato YYYY-MM-DD, para ventana='mes'.");
    }
  }

  const base = fnVentana(instances, { ventana, anio, mes, fecha: args.fecha });
  return porEmpresaSucursalArea(base, args, instances);
}

// "todas" es el centinela de sin-filtro del panel (state.empresa arranca en "todas", ver
// crearEstadoInicial en state.js), no un nombre de empresa: buscarlo con resolverNombre daria
// un error de "no encontre todas". Tambien es el opt-out con el que el modelo pide
// explicitamente ignorar el filtro del panel ("y las demas empresas?").
const SENTINELA_TODAS = /^tod[oa]s$/i;

// El filtro de sucursal del panel es multiple desde 2026-09-02, asi que la vista puede traer
// una lista. Devuelve null si no queda nada utilizable, un STRING si queda una sola (asi los
// mensajes de error y el filtros_aplicados quedan identicos al caso de siempre) y el array si
// quedan varias. Tolera tambien un string suelto, para el campo empresa.
function filtroListaDeVista(valor) {
  const lista = (Array.isArray(valor) ? valor : [valor])
    .map((v) => (typeof v === "string" ? v.trim() : ""))
    .filter((v) => v && !SENTINELA_TODAS.test(v));
  if (lista.length === 0) return null;
  return lista.length === 1 ? lista[0] : lista;
}

// Si la consulta ya trae el parametro que define su propio periodo, meterle el ancla del panel
// solo puede hacer dano: "ventana='mes' + mes=7" queda completa sin fecha, y agregarle la del
// panel (ej. 2026-09-02) hace que la etiqueta del chip diga "Septiembre 2026" sobre datos de
// julio -- encontrado en QA de produccion el 2026-09-02. El ancla SI hace falta cuando el
// parametro propio falta: ventana='anio' sin 'anio' (o 'mes' sin 'mes') deriva el periodo de la
// fecha, y las cuatro ventanas de rango no tienen otro parametro del que derivarlo.
function traePeriodoPropio(args) {
  return (args.ventana === "mes" && args.mes != null)
    || (args.ventana === "anio" && args.anio != null);
}

// Aplica la vista activa del panel a los argumentos que mando el modelo, rellenando solo los
// huecos: lo que el modelo pide explicitamente siempre gana.
//
// Por que en codigo y no en el prompt: con la vista SOLO en el system prompt (primer intento del
// 2026-08-21), el modelo la recitaba bien pero igual llamaba get_cumplimiento sin 'empresa' --
// respondia 62% (todas las empresas) mientras el panel mostraba 54% (NEOMARKET SA, 657/1211) y
// despues especulaba que el 54% "debia ser de una sucursal". Copiar los filtros es mecanico, asi
// que lo hace el codigo; el prompt queda para lo que si es criterio del modelo.
export function aplicarVista(args, vista) {
  const efectivos = { ...args };

  // Un "todas" explicito del modelo no es solo "sin valor": es "ignora el filtro del panel", asi
  // que se anota para no volver a rellenarlo con el de la vista mas abajo.
  const optOut = new Set();
  for (const campo of ["empresa", "sucursal"]) {
    const pedido = efectivos[campo];
    if (typeof pedido === "string" && SENTINELA_TODAS.test(pedido.trim())) {
      delete efectivos[campo];
      optOut.add(campo);
    }
  }
  if (!vista || typeof vista !== "object") return efectivos;

  // campo="empresa" es justamente comparar empresas entre si (el ranking del Ejecutivo y el modo
  // "Por Empresa" de Evolucion tampoco respetan estos filtros): inyectarlos dejaria una sola fila.
  if (args.campo !== "empresa") {
    // El argumento de la tool es singular ("sucursal", lo que manda el modelo); el campo de la
    // vista es plural ("sucursales", la seleccion multiple del panel).
    for (const [argumento, campoVista] of [["empresa", "empresa"], ["sucursal", "sucursales"]]) {
      if (efectivos[argumento] != null || optOut.has(argumento)) continue;
      const deVista = filtroListaDeVista(vista[campoVista]);
      if (deVista) efectivos[argumento] = deVista;
    }
  }

  const anclaVista = typeof vista.fecha === "string" && FECHA_RE.test(vista.fecha) ? vista.fecha : null;

  // Un 'mes' SIN 'ventana' cuando el panel no esta en 'mes' se trata como arrastre del
  // historial, no como intencion: gana el panel. Encontrado en QA de produccion el 2026-09-02
  // -- el modelo manda mes+anio (la unica forma que tenian las tools de pedir un mes), y al
  // cambiar la ventana en pantalla repetia el mes de los turnos anteriores, asi que los args
  // quedaban identicos y la ventana del panel no tenia NINGUN efecto. Misma familia que el bug
  // del 2026-08-21: el chat respondiendo sobre otro periodo que el que se ve en pantalla.
  //
  // La regla es "ante la duda, el numero coincide con la pantalla": los args solos no permiten
  // distinguir "el usuario pidio septiembre" de "copie el mes del turno anterior", y de las dos
  // lecturas posibles la menos enganosa es la que coincide con lo que el usuario esta mirando.
  // Para pedir a proposito un periodo distinto, el modelo manda 'ventana' explicita junto con
  // el mes (ventanaEfectiva ya la respeta) -- se lo indica el system prompt.
  //
  // Un 'anio' pelado no necesita nada de esto: sinPeriodo no lo mira, asi que ya toma la
  // ventana del panel. Y un 'fecha' pelada sigue siendo un dia puntual a proposito.
  const mesArrastrado = args.ventana == null && args.mes != null
    && typeof vista.ventana === "string" && vista.ventana !== "mes";
  if (mesArrastrado) delete efectivos.mes;

  const sinPeriodo = mesArrastrado
    || (args.ventana == null && args.fecha == null && args.mes == null);
  if (sinPeriodo) {
    // El modelo no acoto ningun periodo: se usa el que el panel tiene en pantalla en vez del
    // default historico de "anio", que respondia el acumulado del ano a una pregunta sobre el mes.
    if (typeof vista.ventana === "string") efectivos.ventana = vista.ventana;
    if (anclaVista) efectivos.fecha = anclaVista;
  } else if (args.ventana != null && args.fecha == null && anclaVista && !traePeriodoPropio(args)) {
    // Ventana de rango sin su ancla: se completa con la del panel en vez de fallar.
    efectivos.fecha = anclaVista;
  }
  // Si el modelo mando 'mes' o 'fecha' sin ventana, no se toca nada: agregarle una fecha ancla a
  // una consulta por mes la convertiria en una consulta de un dia (ver ventanaEfectiva).
  return efectivos;
}

export function valoresUnicos(instances, campo) {
  return [...new Set(instances.map((i) => i[campo]).filter(Boolean))].sort();
}

// Grupos agregados (get_desglose/get_evolucion) por sucursal necesitan el mismo resguardo que
// porEmpresaSucursalArea, pero contra TODAS las sucursales del subconjunto filtrado a la vez
// (no una sola pedida por nombre) -- lanza si alguna clave del agrupamiento resultante mezclaria
// mas de una empresa.
function requerirSucursalSinAmbiguedad(instances, empresaPedida, universo = instances) {
  const empresa = resolverNombre(universo, "empresa", empresaPedida);
  if (empresa) return instances.filter((i) => normalizar(i.empresa) === normalizar(empresa));
  const ambiguas = clavesConVariasEmpresas(instances, "sucursal");
  if (ambiguas.length > 0) {
    throw new Error(
      `Hay sucursales con el mismo nombre en mas de una empresa (${ambiguas.join(", ")}) -- especifica tambien la empresa para no mezclarlas.`
    );
  }
  return instances;
}

const ESTADOS_PERIODO = new Set(["cumplida_a_tiempo", "cumplida_tarde", "en_plazo", "vencida_abierta"]);

// Agrupar por responsable = por persona (ver porPersona); cualquier otro campo, tal cual.
function paraAgrupar(instances, campo) {
  return campo === "responsable" ? porPersona(instances) : instances;
}

// Fecha ancla de una consulta que compara periodos (compararConPeriodoAnterior y los rankings con
// delta trabajan con ventana + fecha, no con mes/anio sueltos). Misma precedencia que
// instanciasFiltradas: la fecha explicita manda; si no, el mes o el anio pedidos.
function anclaDe(args, ventana) {
  if (args.fecha && FECHA_RE.test(args.fecha)) return args.fecha;
  if (args.anio != null && ventana === "mes" && args.mes != null) {
    return `${args.anio}-${String(args.mes).padStart(2, "0")}-01`;
  }
  if (args.anio != null && !VENTANAS_CON_ANCLA.has(ventana)) return `${args.anio}-01-01`;
  throw new Error(`Se necesita 'fecha' (YYYY-MM-DD) o 'anio'/'mes' para comparar periodos con ventana='${ventana}'.`);
}

const SIGNIFICADO_PROBLEMAS = {
  declara_con_sin_criterio: "Cerrada declarando CON ANOMALIAS pero sin ningun criterio tildado: la anomalia no se ve en el panel.",
  anomalia_sin_evidencia: "Declara CON ANOMALIAS y el criterio tildado quedo con evidencia 0.",
  declara_sin_con_criterio: "Declara SIN ANOMALIAS pero tiene un criterio tildado: contradice al auditor.",
  sin_resultado: "Cerrada (EJECUTADO) sin cargar el campo 5 RESULTADO.",
  sin_responsable: "La tarea no tiene responsable asignado en ClickUp.",
  evidencia_atipica: "Un criterio tildado tiene una evidencia imposible para su unidad (ej. 462 mil millones de Gs): queda afuera de los totales de Gs/unidades y hay que corregir el numero en ClickUp.",
};
const PROBLEMAS_RESULTADO = new Set(Object.keys(SIGNIFICADO_PROBLEMAS).filter((p) => p !== "sin_responsable"));

// Ranking de la pestaña Calidad. `afectadas`/`tasa` miran solo los problemas de carga de
// RESULTADO/checklist, que existen solo en tareas cerradas: el denominador son las ejecuciones
// (cerradas) del grupo, asi que comparar auditores de distinto volumen es honesto. "Sin
// responsable" queda fuera de la tasa porque no es un error de quien ejecuto.
function rankingCalidad(base, filas, campo) {
  const ambiguas = new Set(conSucursalClave(base).filter((i) => i.sucursal_clave !== i.sucursal).map((i) => i.sucursal));
  const clavesDe = (x) => {
    if (campo === "responsable") {
      const personas = personasDe(x.responsable);
      return personas.length ? personas : [SIN_RESPONSABLE];
    }
    if (campo === "sucursal") return [ambiguas.has(x.sucursal) ? `${x.sucursal} · ${x.empresa}` : x.sucursal];
    return [x[campo]];
  };
  const grupos = new Map();
  const grupo = (k) => {
    if (!grupos.has(k)) grupos.set(k, { total: 0, por_problema: {}, afectadas: new Set(), ejecuciones: 0, nombre: null });
    return grupos.get(k);
  };
  for (const f of filas) {
    for (const k of clavesDe(f)) {
      const g = grupo(k);
      g.total++;
      g.por_problema[f.problema] = (g.por_problema[f.problema] ?? 0) + 1;
      if (PROBLEMAS_RESULTADO.has(f.problema)) g.afectadas.add(claveNatural(f));
      if (campo === "cod") g.nombre = f.nombre;
    }
  }
  if (campo !== "problema") {
    for (const i of base) {
      if (i.status_type !== "closed") continue;
      for (const k of clavesDe(i)) if (grupos.has(k)) grupos.get(k).ejecuciones++;
    }
  }
  return [...grupos.entries()]
    .map(([k, g]) => ({
      [campo]: k,
      ...(g.nombre ? { nombre: g.nombre } : {}),
      total: g.total,
      por_problema: g.por_problema,
      ...(campo === "problema" ? {} : {
        ejecuciones: g.ejecuciones,
        ejecuciones_con_error: g.afectadas.size,
        tasa: g.ejecuciones === 0 ? null : Math.round((g.afectadas.size / g.ejecuciones) * 100),
      }),
    }))
    .sort((a, b) => b.total - a.total);
}

const TOOL_DISPATCH = {
  get_cumplimiento: (instances, args) => {
    const filtradas = instanciasFiltradas(instances, args);
    return { ...calcularCumplimiento(filtradas), ...resumenEstados(filtradas) };
  },
  get_desglose: (instances, args) => {
    const filtradas = requerirSucursalSinAmbiguedad(
      instanciasFiltradas(instances, args),
      args.campo === "sucursal" ? args.empresa : undefined,
      instances
    );
    const filas = agruparYCalcular(paraAgrupar(filtradas, args.campo), args.campo);
    // El conteo por estado (para las tarjetas de resumen del chat) solo se agrega cuando se
    // agrupa por sucursal -- es el unico caso que la Parte 2 del diseño necesita; los demas
    // campos (area/frecuencia/cod/responsable) mantienen el shape original de agruparYCalcular.
    if (args.campo !== "sucursal") return filas;
    return filas.map((fila) => ({
      ...fila,
      ...resumenEstados(filtradas.filter((i) => i.sucursal === fila.sucursal)),
    }));
  },
  get_atraso: (instances, args) => {
    const filtradas = requerirSucursalSinAmbiguedad(
      instanciasFiltradas(instances, args),
      args.campo === "sucursal" ? args.empresa : undefined,
      instances
    );
    return agruparYCalcularAtraso(paraAgrupar(filtradas, args.campo), args.campo)
      .sort((a, b) => b.cantidad - a.cantidad);
  },
  get_anomalias: (instances, args) => {
    const anomalias = anomaliasDe(instanciasFiltradas(instances, args, filtrarPorVentanaSinFrecuencia));
    const resumidas = anomalias.slice(0, 30).map(
      ({ empresa, sucursal, cod, nombre, periodo, criterio, evidencia, responsable, comentario }) =>
        ({ empresa, sucursal, cod, nombre, periodo, criterio, evidencia, responsable, comentario })
    );
    // El total solo no se puede comparar entre periodos ni entre sucursales: 35 anomalias sobre
    // 40 ejecuciones y sobre 400 son dos realidades distintas. Mismo denominador que el panel.
    const ejecutadas = instanciasFiltradas(instances, args, filtrarPorVentanaSinFrecuencia).filter(isCumplida);
    return {
      total: anomalias.length,
      ejecuciones: ejecutadas.length,
      ejecuciones_con_anomalia: new Set(anomalias.filter(isCumplida).map(claveNatural)).size,
      anomalias: resumidas,
    };
  },
  get_ranking_anomalias: (instances, args) => {
    // `count` son criterios tildados (el conteo de siempre); `tasa` es el % de las ejecuciones
    // del grupo que tuvieron la anomalia, que es lo que muestra la pestaña Anomalias. Sin esto
    // el modelo ve un porcentaje en pantalla que ninguna tool le da y lo re-deriva a ojo.
    const delPeriodo = instanciasFiltradas(instances, args, filtrarPorVentanaSinFrecuencia);
    let base = paraAgrupar(delPeriodo, args.campo);
    let campo = args.campo;
    // Por sucursal agrupa por sucursal_clave, igual que el grafico de la pestaña: sin esto, con
    // todas las empresas, "CDE" juntaba las CDE de tres empresas en una sola fila sin avisar.
    if (campo === "sucursal") {
      base = conSucursalClave(base);
      campo = "sucursal_clave";
    }
    const filas = rankingAnomaliasConTasa(anomaliasDe(base), base.filter(isCumplida), campo, { orden: args.orden });
    const nombres = campo === "cod" ? new Map(delPeriodo.map((i) => [i.cod, i.nombre])) : null;
    return filas.map(({ sucursal_clave, ...f }) => ({
      ...(sucursal_clave !== undefined ? { sucursal: sucursal_clave } : {}),
      ...f,
      ...(nombres ? { nombre: nombres.get(f.cod) } : {}),
    }));
  },
  get_magnitud_anomalias: (instances, args, { tabla = null } = {}) => {
    // Vista Magnitud de Anomalias: CUANTO se detecto (Gs, casos, unidades), no cuantas anomalias.
    // Mismo subconjunto que la vista (periodo sin filtro de frecuencia) y mismas reglas: faltante
    // y sobrante por separado, valores imposibles excluidos (medianas sobre el año entero).
    if (!tabla?.unidades) {
      return { error: "El snapshot todavia no trae la unidad de cada criterio (unidades_evidencia): no se pueden sumar montos. Aparece con la proxima actualizacion de datos." };
    }
    const delPeriodo = instanciasFiltradas(instances, args, filtrarPorVentanaSinFrecuencia);
    let campo = args.campo;
    let base = paraAgrupar(delPeriodo, campo);
    // Igual que get_ranking_anomalias: por sucursal agrupa por sucursal_clave, o "CDE" sumaria las
    // CDE de tres empresas.
    base = conSucursalClave(base);
    if (campo === "sucursal") campo = "sucursal_clave";
    if (campo === "criterio") campo = "criterio_clave";
    const { validas, atipicas, sinUnidad } = medicionesDe(anomaliasDe(base), tabla, { referencia: anomaliasDe(instances) });
    const r = resumenMagnitud(validas);
    const resumen = Object.fromEntries(["gs_faltante", "gs_sobrante", "incumplimiento", "mercaderia", "vencidos"]
      .map((c) => [c, { total: r[c].total, registros: r[c].eventos }]));
    // Mismo corte que la vista: los inventarios suman ~37 veces más que los arqueos, y un total
    // único de Gs esconde los arqueos. Se cita por origen cuando la pregunta es de uno de los dos.
    // "otros": Gs de tareas que no son ni arqueo ni inventario (82 Aparceros).
    const gs_por_origen = Object.fromEntries([["arqueo", "arqueo"], ["inventario", "inventario"], ["otros", null]].map(([o, origen]) => {
      const ro = resumenMagnitud(validas.filter((m) => origenGs(m) === origen));
      return [o, {
        gs_faltante: { total: ro.gs_faltante.total, registros: ro.gs_faltante.eventos },
        gs_sobrante: { total: ro.gs_sobrante.total, registros: ro.gs_sobrante.eventos },
      }];
    }));
    const resultado = {
      resumen,
      gs_por_origen,
      significado: {
        gs_por_origen: "Los mismos Gs faltantes/sobrantes separados en arqueos y valores (cajas, tesoreria, fondos fijos, rendiciones) e inventarios y conteos de mercaderia, como en la vista Magnitud. 'otros' son tareas que no son ni arqueo ni inventario (ej. Aparceros): no sumarlas a ninguno de los dos.",
        gs_faltante: "Guaranies faltantes (arqueos, inventarios valorizados). Nunca se compensan con los sobrantes.",
        gs_sobrante: "Guaranies sobrantes. Tambien es una falla de control.",
        incumplimiento: "Cantidad de incumplimientos de procedimiento (casos).",
        mercaderia: "Unidades de mercaderia faltantes, sobrantes, averiadas o invertidas.",
        vencidos: "Productos vencidos o proximos a vencer detectados (unidades).",
        excluidos: "Valores imposibles para su unidad: no entran en ningun total y se corrigen en la pestaña Calidad.",
      },
      excluidos: atipicas.slice(0, 10).map((a) => ({
        empresa: a.empresa, sucursal: a.sucursal_clave, cod: a.cod, nombre: a.nombre, periodo: a.periodo,
        criterio: a.criterio, valor: a.valor,
      })),
      sin_unidad: sinUnidad,
      mayores_gs: eventosTop(validas, ["gs_faltante", "gs_sobrante"], 10).map((e) => ({
        empresa: e.empresa, sucursal: e.sucursal_clave, cod: e.cod, nombre: e.nombre, periodo: e.periodo,
        tipo: e.categoria === "gs_faltante" ? "faltante" : "sobrante", valor: e.valor,
        // El comentario recortado: entero, los 10 eventos inflaban la respuesta a ~16 KB.
        responsable: e.responsable, comentario: String(e.comentario ?? "").slice(0, 200),
      })),
      otras_mediciones: porCriterio(validas, ["gs_otro", "otro"]).slice(0, 20).map((f) => ({
        cod: f.cod, nombre: f.nombre, criterio: f.criterio, unidad: f.unidad, total: f.total, registros: f.eventos,
      })),
    };
    if (campo) {
      const categorias = args.categoria ? [args.categoria] : ["gs_faltante", "gs_sobrante"];
      const nombreCampo = { sucursal_clave: "sucursal", criterio_clave: "criterio" }[campo] ?? campo;
      const promedios = args.categoria
        ? new Map(promedioPorEjecucion(validas, base.filter(isCumplida), campo, args.categoria, tabla).map((f) => [f.clave, f]))
        : null;
      resultado.ranking = magnitudPorGrupo(validas, campo, categorias).slice(0, 25).map((g) => ({
        [nombreCampo]: campo === "criterio_clave" ? g.criterio : g.clave,
        ...(campo === "cod" ? { nombre: g.nombre } : {}),
        ...g.valores,
        registros: g.eventos,
        ...(promedios ? {
          ejecuciones: promedios.get(g.clave)?.ejecuciones ?? 0,
          promedio_por_ejecucion: promedios.get(g.clave)?.promedio ?? null,
        } : {}),
      }));
    }
    return resultado;
  },
  get_calidad: (instances, args, { tabla = null } = {}) => {
    // Pestaña Calidad: registros mal cargados (no anomalias). Mismo subconjunto que la pestaña:
    // periodo en pantalla y sin filtro de frecuencia. `instances` es el año entero: es la misma
    // referencia de medianas que usa la pestaña para evidencia_atipica.
    const base = instanciasFiltradas(instances, args, filtrarPorVentanaSinFrecuencia);
    const opcionesCalidad = { tabla, referencia: instances };
    let filas = inconsistenciasDeCarga(base, opcionesCalidad);
    if (args.problema) filas = filas.filter((f) => f.problema === args.problema);
    const resultado = {
      resumen: resumenInconsistencias(base, opcionesCalidad),
      ejecuciones: base.filter((i) => i.status_type === "closed").length,
      significado: SIGNIFICADO_PROBLEMAS,
    };
    if (args.campo) resultado.ranking = rankingCalidad(base, filas, args.campo).slice(0, 40);
    resultado.total_registros = filas.length;
    resultado.registros = filas.slice(0, 30).map((f) => ({
      empresa: f.empresa, sucursal: f.sucursal, sector: f.sector_lista, cod: f.cod, nombre: f.nombre,
      periodo: f.periodo, problema: f.problema, declarado: f.declarado,
      criterios: f.criteriosTildados, responsable: f.responsable,
    }));
    return resultado;
  },
  get_comparacion: (instances, args) => {
    // Hero del Ejecutivo (% contra el periodo anterior + tendencia) y sus dos rankings con delta.
    const ventana = ventanaEfectiva(args);
    const fecha = anclaDe(args, ventana);
    const alcance = porEmpresaSucursalArea(instances, args);
    const periodo = etiquetaPeriodo(ventana, fecha);
    const periodoAnterior = etiquetaPeriodo(ventana, desplazarAncla(fecha, ventana, -1));
    // Con el período en curso, el anterior va medido a la misma altura y no completo.
    const medidoAl = compararConPeriodoAnterior([], { ventana, fecha }).corte;
    const alcanceAnterior = medidoAl ? { periodo_anterior_medido_al: medidoAl } : {};
    if (args.campo === "empresa") {
      return { periodo, periodo_anterior: periodoAnterior, ...alcanceAnterior, ranking: rankingEmpresasConDelta(alcance, { ventana, fecha }) };
    }
    if (args.campo === "sucursal") {
      return { periodo, periodo_anterior: periodoAnterior, ...alcanceAnterior, ranking: rankingSucursalesConDelta(alcance, { ventana, fecha }) };
    }
    const { actual, anterior, deltaPuntos, anclaAnterior } = compararConPeriodoAnterior(alcance, { ventana, fecha });
    // El último punto de "Ritmo del período" y el del anterior en el mismo día.
    const ritmo = ritmoPeriodo(alcance, { ventana, fecha }).at(-1) ?? null;
    const ritmoAnterior = ritmo && ritmoPeriodo(alcance, { ventana, fecha: anclaAnterior }).find((p) => p.dia === ritmo.dia);
    // Los periodos sin datos se omiten: son huecos, no ceros, y solo gastan tokens.
    const tendencia = serieTendencia(alcance, { ventana, fecha })
      .filter((p) => p.esperadas > 0)
      .map((p) => ({ periodo: etiquetaPeriodo(p.ventana, p.ancla), porcentaje: p.porcentaje, cumplidas: p.cumplidas, esperadas: p.esperadas }));
    return {
      periodo, actual, periodo_anterior: periodoAnterior, ...alcanceAnterior, anterior, deltaPuntos, tendencia,
      ritmo: ritmo && { ...ritmo, periodo_anterior_mismo_dia: ritmoAnterior ?? null },
    };
  },
  get_requiere_atencion: (instances, args) => {
    // Seccion "Requiere atencion" del Ejecutivo, con sus dos bloques.
    const delPeriodo = instanciasFiltradas(instances, args, filtrarPorVentanaSinFrecuencia);
    const arrastradas = bajaFrecuenciaVencida(porEmpresaSucursalArea(instances, args), {
      limite: Infinity, excluir: new Set(delPeriodo.map(claveNatural)),
    });
    return {
      del_periodo: requiereAtencion(delPeriodo, { limite: 15 }),
      baja_frecuencia_vencida_total: arrastradas.length,
      baja_frecuencia_vencida_de_otros_periodos: arrastradas.slice(0, 15),
    };
  },
  get_proximos_vencimientos: (instances, args) => {
    // "Próximos vencimientos" del Ejecutivo: siempre desde hoy, sin mirar el período en pantalla.
    const { fechas, totales, total, filas } = proximosVencimientos(porEmpresaSucursalArea(instances, args));
    return {
      total,
      por_dia: fechas.map((fecha, d) => ({ fecha, cantidad: totales[d] })),
      por_responsable: filas.slice(0, 25).map((f) => ({ responsable: f.responsable, total: f.total })),
      tareas: filas.flatMap((f) => f.dias.flat())
        .sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)))
        .slice(0, 30)
        .map((i) => ({
          vence: i.due_date.slice(0, 10), empresa: i.empresa, sucursal: i.sucursal, sector: i.sector_lista,
          cod: i.cod, nombre: i.nombre, periodo: i.periodo, responsable: i.responsable || SIN_RESPONSABLE,
        })),
    };
  },
  get_matriz_sucursal_area: (instances, args) => {
    // Matriz del Resumen. Cada celda es "cumplidas/esperadas (%)"; las vacías se omiten.
    const { areas, filas, general } = matrizSucursalArea(instanciasFiltradas(instances, args));
    const celda = (c) => `${c.cumplidas}/${c.esperadas} (${c.porcentaje}%)`;
    return {
      general,
      sucursales: filas.map((f) => ({
        sucursal: f.sucursal_clave, total: f.porcentaje === null ? null : celda(f),
        por_area: Object.fromEntries(areas.map((a, i) => [a, f.celdas[i]])
          .filter(([, c]) => c.porcentaje !== null).map(([a, c]) => [a, celda(c)])),
      })),
    };
  },
  get_baja_frecuencia: (instances, args) => {
    // Kanban del Resumen: estado actual (la instancia mas reciente) de cada tarea Trimestral/
    // Cuatrimestral/Semestral/Anual por sucursal. Siempre con la regla de la ventana "mes": en
    // "anio" el panel no lo muestra porque esas tareas ya entran al %, pero la pregunta sigue
    // teniendo respuesta.
    const tareas = tareasBajaFrecuencia(porEmpresaSucursalArea(instances, args), "mes");
    const conteo = { cumplida: 0, en_plazo: 0, vencida: 0 };
    for (const t of tareas) for (const s of t.sucursales) conteo[s.estado]++;
    return { conteo, tareas: tareas.slice(0, 40) };
  },
  get_cierre: (instances, args) => {
    // "Cuando se cierra" + tiles de atraso del Ejecutivo, mismo subconjunto (con frecuencia).
    const delPeriodo = instanciasFiltradas(instances, args);
    return {
      histograma: histogramaCierre(delPeriodo).map(({ etiqueta, cantidad }) => ({ etiqueta, cantidad })),
      ...atrasoAgregadoPorEstado(delPeriodo),
    };
  },
  get_evolucion: (instances, args) => {
    // La matriz de Evolucion es anual: si la consulta dice de que año (anio, o la fecha ancla
    // que inyecta la vista), se acota a ese año igual que la pestaña.
    const anio = args.anio ?? (args.fecha && FECHA_RE.test(args.fecha) ? Number(args.fecha.slice(0, 4)) : null);
    const medida = args.medida ?? "cumplimiento";
    if (medida !== "cumplimiento") {
      // Los dos graficos de columnas de la pestaña: "instancias" cuenta periodos generados (una
      // Diaria suma ~25 por mes) y "tareas" cuenta controles distintos (empresa+sucursal+sector+
      // cod; una Diaria suma 1). Sin filtro de frecuencia, igual que la pestaña.
      const campo = args.campo === "sector_lista" ? "sector_lista" : args.campo;
      let base = porEmpresaSucursalArea(instances, { empresa: args.empresa, sucursal: args.sucursal });
      if (anio != null) base = filtrarPorVentanaSinFrecuencia(base, { ventana: "anio", anio });
      if (campo === "sucursal") base = conSucursalClave(base);
      const claveDe = campo === "cod" ? (i) => i.cod : campo === "sucursal" ? (i) => i.sucursal_clave : (i) => i[campo];
      const nombreDe = campo === "cod" ? (i) => `Tarea ${i.cod}: ${i.nombre}` : claveDe;
      const unidadDe = medida === "tareas" ? (i) => JSON.stringify([i.empresa, i.sucursal, i.sector_lista, i.cod]) : null;
      const { series, totalesMes } = conteoMensualPorEntidad(base, { claveDe, nombreDe, unidadDe, top: 40 });
      return {
        medida,
        anio,
        totales_por_mes: totalesMes,
        nota: medida === "tareas"
          ? "total de cada serie = tareas distintas del año (no la suma de los meses)"
          : "cada periodo generado cuenta una vez",
        series: series.map(({ nombre, total, meses }) => ({ nombre, total, meses })),
      };
    }
    if (anio != null) instances = filtrarPorVentana(instances, { ventana: "anio", anio });
    // campo="sucursal" agrupa por nombre de sucursal crudo -- sin acotar antes a una empresa,
    // mezclaria en una sola fila las sucursales de igual nombre de empresas distintas (mismo
    // riesgo que en porEmpresaSucursalArea; ej. "MATRIZ" existe en 14 empresas). El modo "Por
    // Sucursal" de la pestaña Evolucion tiene el mismo requisito: solo lista sucursales de la
    // empresa ya seleccionada, nunca mezcla entre empresas.
    if (args.campo === "sucursal") {
      return tendenciaMensualComparativa(requerirSucursalSinAmbiguedad(instances, args.empresa), args.campo);
    }
    // campo="sector_lista": el mismo nombre de sector se repite entre sucursales de una misma
    // empresa (ej. "SALA VENTA" existe en casi todas las sucursales de NEOMARKET SA) -- a
    // diferencia de sucursal, no alcanza con detectar ambiguedad, hace falta exigir empresa+
    // sucursal siempre, igual que el modo "Por Sector" de la pestaña Evolucion (solo lista los
    // sectores de UNA sucursal puntual, nunca los mezcla entre sucursales).
    if (args.campo === "sector_lista") {
      if (!args.empresa || !args.sucursal) {
        throw new Error("Para evolucion por sector hace falta indicar tambien 'empresa' y 'sucursal'.");
      }
      // El nivel "sector" es de UNA sucursal por definicion (el mismo nombre de sector se
      // repite entre sucursales). Si el panel tiene varias elegidas, aplicarVista inyecta la
      // lista completa: sin esta guarda, resolverSucursales devolveria varias y el filtro de
      // abajo tomaria una sola arbitrariamente, o el error saldria contra un nombre inventado.
      const pedidas = Array.isArray(args.sucursal) ? args.sucursal : [args.sucursal];
      if (pedidas.length > 1) {
        throw new Error(
          `La evolucion por sector es de una sola sucursal, y hay ${pedidas.length} elegidas (${pedidas.join(", ")}) -- indica cual.`
        );
      }
      const empresa = resolverNombre(instances, "empresa", args.empresa);
      const sucursal = resolverNombre(instances, "sucursal", pedidas[0]);
      const base = instances.filter(
        (i) => normalizar(i.empresa) === normalizar(empresa) && normalizar(i.sucursal) === normalizar(sucursal)
      );
      return tendenciaMensualComparativa(base, args.campo);
    }
    // campo="empresa": compara todas (aplicarVista no le inyecta filtros). "cod"/"frecuencia"/
    // "area"/"tipo": no exigen empresa ni sucursal, pero si vienen (del modelo o de la vista) se
    // respetan -- antes se ignoraban y la evolucion por tarea era la de todas las empresas juntas.
    const alcance = args.campo === "empresa" ? instances
      : porEmpresaSucursalArea(instances, { empresa: args.empresa, sucursal: args.sucursal });
    return tendenciaMensualComparativa(alcance, args.campo);
  },
  listar_instancias: (instances, args) => {
    // Sin filtro de frecuencia a proposito: "cuales tareas vencen hoy / estan vencidas" es una
    // pregunta operativa, y acotarla a las frecuencias de la ventana esconderia una Mensual que
    // vence justo ese dia o una S/necesidad atrasada. El % de cumplimiento (get_cumplimiento/
    // get_desglose/get_atraso) si usa el filtro de frecuencia, igual que el panel.
    const filtradas = instanciasFiltradas(instances, args, filtrarPorVentanaSinFrecuencia)
      .map((i) => ({
        empresa: i.empresa,
        sucursal: i.sucursal,
        sector: i.sector_lista,
        cod: i.cod,
        nombre: i.nombre,
        periodo: i.periodo,
        area: i.area,
        frecuencia: i.frecuencia,
        responsable: i.responsable,
        comentario: i.comentario,
        estado: estadoPeriodo(i),
        diasAtraso: diasAtraso(i),
      }))
      .filter((i) => !args.estado || i.estado === args.estado);
    return { total: filtradas.length, tareas: filtradas.slice(0, 30) };
  },
  listar_valores: (instances, args) => {
    if (args.campo === "sucursal" && args.empresa) {
      const empresa = resolverNombre(instances, "empresa", args.empresa);
      return sucursalesDeEmpresa(instances, empresa);
    }
    if (args.campo === "responsable") return personasUnicas(instances);
    if (args.campo === "sector_lista" && args.empresa) {
      const empresa = resolverNombre(instances, "empresa", args.empresa);
      return valoresUnicos(instances.filter((i) => normalizar(i.empresa) === normalizar(empresa)), "sector_lista");
    }
    return valoresUnicos(instances, args.campo);
  },
};

// `contexto` lleva lo que viaja en el snapshot fuera de las instancias (hoy, la tabla de unidades
// de la evidencia). Opcional: las tools que no lo usan lo ignoran.
export function ejecutarTool(instances, name, args, contexto = {}) {
  const fn = TOOL_DISPATCH[name];
  if (!fn) return { error: `Tool desconocida: ${name}` };
  try {
    return fn(instances, args ?? {}, contexto);
  } catch (e) {
    return { error: `No se pudo ejecutar ${name}: ${e.message}` };
  }
}

const MAX_VUELTAS = 6;
let chatHistory = [];
let getInstances = () => [];
// Vista activa del panel (pestana/ventana/fecha/filtros). El chat la manda en cada pregunta
// para que el modelo pueda responder sobre lo que el usuario tiene en pantalla en vez de caer
// en su default del anio completo (ver _describir_vista en api/chat.py).
let getVista = () => null;
// Tabla de unidades de la evidencia (snapshot.unidades_evidencia), para get_calidad.
let getTablaUnidades = () => null;

function aplicarNegrita(texto) {
  return texto.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
}

// Renderer de Markdown minimo y seguro: escapa TODO el texto primero (nunca al reves), y
// solo despues envuelve el resultado ya escapado en las etiquetas que controlamos (<strong>,
// <li>, <p>, <br>) -- sin libreria nueva, alcanza con lo que el system prompt ya genera
// (negrita, listas, parrafos). Sin soporte de links/tablas/codigo a proposito (CLAUDE.md).
export function markdownLiteAHtml(texto) {
  const escapado = escapeHtml(texto);
  return escapado
    .split(/\n{2,}/)
    .map((bloque) => {
      const lineas = bloque.split("\n");
      if (lineas.every((l) => /^\d+\.\s/.test(l.trim()))) {
        return `<ol>${lineas.map((l) => {
          const trimmed = l.trim();
          return `<li>${aplicarNegrita(trimmed.replace(/^\d+\.\s/, ""))}</li>`;
        }).join("")}</ol>`;
      }
      if (lineas.every((l) => /^[-*]\s/.test(l.trim()))) {
        return `<ul>${lineas.map((l) => {
          const trimmed = l.trim();
          return `<li>${aplicarNegrita(trimmed.replace(/^[-*]\s/, ""))}</li>`;
        }).join("")}</ul>`;
      }
      return `<p>${lineas.map(aplicarNegrita).join("<br>")}</p>`;
    })
    .join("");
}

function etiquetaResumen(args) {
  // args.sucursal puede ser un array (la seleccion multiple del panel, inyectada por
  // aplicarVista): sin esto el chip lo dibujaba como "CDE,VE" por el toString del array.
  const sucursal = Array.isArray(args.sucursal) ? args.sucursal.join(", ") : args.sucursal;
  const partes = [args.empresa, sucursal].filter(Boolean);

  // Delega en etiquetaPeriodo, la misma funcion con la que el encabezado del panel nombra el
  // periodo activo, para que el chip del chat no pueda decir un periodo distinto del que se ve
  // en pantalla (mismo criterio que rangoPeriodoTexto delegando en rangoCalendario).
  //
  // Antes tenia su propia tabla de etiquetas, que solo cubria semana/quincena/trimestre: en las
  // demas ventanas caia a mostrar la fecha ancla CRUDA, asi que una consulta por todo agosto
  // decia "2026-08-01" y una por todo el año tambien -- se leia como un solo dia.
  // El modelo casi siempre manda mes+anio en vez de ventana+fecha, asi que este es el camino
  // real, no el de borde: se arma una fecha ancla dentro de ese mes (o del año) para poder usar
  // la misma funcion. Sin esto el chip decia "9/2026" en vez de "Septiembre 2026".
  if (args.ventana && args.fecha) partes.push(etiquetaPeriodo(args.ventana, args.fecha));
  else if (args.fecha) partes.push(args.fecha);
  else if (args.mes != null && args.anio != null) {
    partes.push(etiquetaPeriodo("mes", `${args.anio}-${String(args.mes).padStart(2, "0")}-01`));
  } else if (args.anio != null) partes.push(etiquetaPeriodo("anio", `${args.anio}-01-01`));
  return partes.length ? partes.join(" — ") : "Resultado";
}

// Las tarjetas de resumen las construye el codigo, nunca el modelo de IA -- un LLM no puede
// garantizar un formato visual exacto en texto libre (la primera version de este chat mandaba
// una lista cruda en vez de un resumen). Solo get_cumplimiento y get_desglose(sucursal) mapean
// limpio a "conteo por estado agrupado"; el resto de las tools sigue mostrandose como texto.
export function construirTarjetaResumen(nombreTool, args, resultado) {
  if (!resultado || resultado.error) return null;
  if (nombreTool === "get_cumplimiento") {
    return { filas: [{ etiqueta: etiquetaResumen(args), counts: resultado }] };
  }
  if (nombreTool === "get_desglose" && args?.campo === "sucursal") {
    if (!resultado.length) return null;
    return { filas: resultado.map((r) => ({ etiqueta: r.sucursal, counts: r })) };
  }
  return null;
}

const ESTADO_ORDEN = ["cumplida_a_tiempo", "cumplida_tarde", "en_plazo", "vencida_abierta"];
const ESTADO_LABEL = {
  cumplida_a_tiempo: "cumplida a tiempo",
  cumplida_tarde: "cumplida tarde",
  en_plazo: "en plazo",
  vencida_abierta: "vencida",
};

export function tarjetaResumenAHtml(tarjeta) {
  if (!tarjeta || !tarjeta.filas.length) return "";
  const filasHtml = tarjeta.filas.map((fila) => {
    const chips = ESTADO_ORDEN
      .filter((estado) => (fila.counts[estado] ?? 0) > 0)
      .map((estado) => `<span class="chat-chip-estado badge-${estado}">${fila.counts[estado]} ${ESTADO_LABEL[estado]}</span>`)
      .join("");
    const contenidoChips = chips || `<span class="chat-chip-estado badge-sin_datos">sin tareas</span>`;
    return `<div class="chat-tarjeta-fila"><span class="chat-tarjeta-etiqueta">${escapeHtml(fila.etiqueta)}</span>${contenidoChips}</div>`;
  }).join("");
  return `<div class="chat-tarjeta-resumen">${filasHtml}</div>`;
}

// Preguntas de ejemplo del mensaje de bienvenida. Sin periodo ni sucursal a proposito: la vista
// activa se inyecta en codigo (aplicarVista), asi que cada una responde sobre lo que hay en pantalla.
export const PREGUNTAS_EJEMPLO = [
  "¿Qué sucursal tiene el cumplimiento más bajo?",
  "¿Dónde hubo más anomalías?",
  "¿Qué tareas están atrasadas?",
];

function widgetEls() {
  return {
    burbuja: document.getElementById("chat-burbuja"),
    panel: document.getElementById("chat-panel"),
    cerrar: document.getElementById("chat-cerrar"),
    mensajes: document.getElementById("chat-mensajes"),
    form: document.getElementById("chat-form"),
    input: document.getElementById("chat-input"),
  };
}

function renderMensaje(rol, texto) {
  const { mensajes } = widgetEls();
  const div = document.createElement("div");
  div.className = `chat-mensaje chat-mensaje--${rol}`;
  div.innerHTML = markdownLiteAHtml(texto);
  mensajes.appendChild(div);
  mensajes.scrollTop = mensajes.scrollHeight;
  return div;
}

function renderTarjeta(tarjeta) {
  const { mensajes } = widgetEls();
  const div = document.createElement("div");
  div.className = "chat-mensaje chat-mensaje--asistente chat-mensaje--tarjeta";
  div.innerHTML = tarjetaResumenAHtml(tarjeta);
  mensajes.appendChild(div);
  mensajes.scrollTop = mensajes.scrollHeight;
}

function extraerTexto(parts) {
  return parts.filter((p) => p.text).map((p) => p.text).join("\n");
}

// Estado vacio del chat: que hace, y tres preguntas que se envian con un clic. Se va con la
// primera pregunta (el aviso de IA no, vive fijo debajo del input).
function renderBienvenida() {
  const { mensajes } = widgetEls();
  const div = document.createElement("div");
  div.className = "chat-bienvenida";
  div.innerHTML =
    `<p>Hola, soy el asistente IA del panel. Respondo preguntas sobre los datos, con los filtros y el período que tengas aplicados.</p>` +
    `<p class="chat-bienvenida-titulo">Probá con:</p>` +
    PREGUNTAS_EJEMPLO.map((p) => `<button type="button" class="chat-sugerencia">${escapeHtml(p)}</button>`).join("");
  div.querySelectorAll(".chat-sugerencia").forEach((btn) => {
    btn.addEventListener("click", () => enviarPregunta(btn.textContent));
  });
  mensajes.appendChild(div);
}

async function enviarPregunta(textoUsuario) {
  document.querySelector(".chat-bienvenida")?.remove();
  const largoPrevio = chatHistory.length;
  // Una pregunta que falló sale entera del historial: si no, el aviso de error quedaría como algo
  // que dijo el modelo y la pregunta siguiente partiría de ahí.
  const fallar = (mensaje) => {
    chatHistory.length = largoPrevio;
    cargando.remove();
    renderMensaje("asistente", mensaje);
  };
  chatHistory.push({ role: "user", parts: [{ text: textoUsuario }] });
  renderMensaje("usuario", textoUsuario);
  const cargando = renderMensaje("cargando", "Pensando…");

  let ultimaTarjeta = null;
  // La ultima vuelta se pide SIN tools (forzarRespuesta -> toolConfig NONE en chat.py): antes, al
  // agotar las vueltas, el usuario recibia "No pude completar la respuesta" aunque el modelo ya
  // tuviera en el historial resultados suficientes para contestar (pregunta real del
  // 2026-12-03: "en noviembre, quien fue el auditor con mas errores?").
  for (let vueltas = 0; vueltas <= MAX_VUELTAS; vueltas++) {
    const forzarRespuesta = vueltas === MAX_VUELTAS;
    let data;
    try {
      const resp = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: chatHistory, vista: getVista(), forzarRespuesta }),
      });
      data = await resp.json();
      if (resp.status === 401) return fallar("Tu sesión venció. Recargá la página y volvé a entrar.");
    } catch {
      return fallar("No pude conectarme. Revisá la conexión y probá de nuevo.");
    }

    const parts = data.parts || [];
    if (data.error || parts.length === 0) {
      return fallar(extraerTexto(parts) || "No pude responder, probá de nuevo en un momento.");
    }
    chatHistory.push({ role: "model", parts });
    const functionCall = parts.find((p) => p.functionCall)?.functionCall;

    if (!functionCall || forzarRespuesta) {
      // Un functionCall sin su functionResponse deja el historial invalido para Gemini y rompe la
      // pregunta siguiente: si aun forzado vino uno, se descarta ese turno.
      if (functionCall) chatHistory.pop();
      cargando.remove();
      if (ultimaTarjeta) renderTarjeta(ultimaTarjeta);
      renderMensaje("asistente", extraerTexto(parts) || "No pude responder, proba reformular la pregunta.");
      return;
    }

    // Los filtros y el periodo de la vista activa se aplican aca, no en el prompt (ver
    // aplicarVista). "filtros_aplicados" viaja fuera de "result" para que el modelo pueda decir
    // con que se consulto de verdad sin cambiarle el shape a ninguna tool.
    const args = aplicarVista(functionCall.args || {}, getVista());
    const resultado = ejecutarTool(getInstances(), functionCall.name, args, { tabla: getTablaUnidades() });
    const tarjeta = construirTarjetaResumen(functionCall.name, args, resultado);
    if (tarjeta) ultimaTarjeta = tarjeta;
    chatHistory.push({
      role: "user",
      parts: [{
        functionResponse: {
          name: functionCall.name,
          response: { result: resultado, filtros_aplicados: args },
        },
      }],
    });
  }
}

// En pantallas anchas el cajón le hace lugar al costado en vez de tapar el panel (ver styles.css):
// el mapa solo recalcula su tamaño si se entera de un resize.
function avisarCambioDeAncho() {
  requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
}

function abrirPanel(panel, burbuja, input) {
  panel.hidden = false;
  // Leer el layout hace que la transición arranque desde el estado cerrado. Con
  // requestAnimationFrame, cerrarlo antes del cuadro siguiente lo dejaba visible.
  void panel.offsetWidth;
  panel.classList.add("chat-panel--visible");
  burbuja.setAttribute("aria-expanded", "true");
  input.focus();
  avisarCambioDeAncho();
}

function cerrarPanel(panel, burbuja) {
  // Si no se devuelve el foco, queda en un campo oculto y el teclado arranca de cero.
  if (panel.contains(document.activeElement)) burbuja.focus();
  panel.classList.remove("chat-panel--visible");
  burbuja.setAttribute("aria-expanded", "false");
  avisarCambioDeAncho();
  // Por tiempo y no por "transitionend", que no dispara con prefers-reduced-motion. El chequeo
  // cubre a quien lo reabre antes de que termine de cerrarse.
  setTimeout(() => {
    if (burbuja.getAttribute("aria-expanded") === "false") panel.hidden = true;
  }, 200);
}

export function initChat(obtenerInstances, obtenerVista = () => null, obtenerTablaUnidades = () => null) {
  getInstances = obtenerInstances;
  getVista = obtenerVista;
  getTablaUnidades = obtenerTablaUnidades;
  const { burbuja, panel, cerrar, form, input } = widgetEls();
  burbuja.addEventListener("click", () => {
    if (burbuja.getAttribute("aria-expanded") === "true") cerrarPanel(panel, burbuja);
    else abrirPanel(panel, burbuja, input);
  });
  renderBienvenida();
  cerrar.addEventListener("click", () => cerrarPanel(panel, burbuja));
  // Sin frenar el evento, el atajo global de Esc borraría además los filtros.
  panel.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    cerrarPanel(panel, burbuja);
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const texto = input.value.trim();
    if (!texto) return;
    input.value = "";
    enviarPregunta(texto);
  });
}
