import {
  filtrarInstanciasParaVentana,
  filtrarInstanciasPorFecha,
  calcularCumplimiento,
  agruparYCalcular,
  anomaliasDe,
  tendenciaMensualComparativa,
} from "./metrics.js";

export function instanciasFiltradas(instances, args, fnFiltro = filtrarInstanciasParaVentana) {
  const base = fnFiltro(instances, {
    ventana: args.ventana ?? "mes",
    anio: args.anio,
    mes: args.mes,
  });
  return base.filter((i) => {
    if (args.empresa && i.empresa !== args.empresa) return false;
    if (args.sucursal && i.sucursal !== args.sucursal) return false;
    if (args.area && i.area !== args.area) return false;
    return true;
  });
}

export function valoresUnicos(instances, campo) {
  return [...new Set(instances.map((i) => i[campo]).filter(Boolean))].sort();
}

const TOOL_DISPATCH = {
  get_cumplimiento: (instances, args) => calcularCumplimiento(instanciasFiltradas(instances, args)),
  get_desglose: (instances, args) => agruparYCalcular(instanciasFiltradas(instances, args), args.campo),
  get_anomalias: (instances, args) => {
    const anomalias = anomaliasDe(instanciasFiltradas(instances, args, filtrarInstanciasPorFecha));
    const resumidas = anomalias.slice(0, 30).map(
      ({ empresa, sucursal, cod, nombre, periodo, criterio, evidencia }) =>
        ({ empresa, sucursal, cod, nombre, periodo, criterio, evidencia })
    );
    return { total: anomalias.length, anomalias: resumidas };
  },
  get_evolucion: (instances, args) => tendenciaMensualComparativa(instances, args.campo),
  listar_valores: (instances, args) => valoresUnicos(instances, args.campo),
};

export function ejecutarTool(instances, name, args) {
  const fn = TOOL_DISPATCH[name];
  if (!fn) return { error: `Tool desconocida: ${name}` };
  try {
    return fn(instances, args ?? {});
  } catch (e) {
    return { error: `No se pudo ejecutar ${name}: ${e.message}` };
  }
}
