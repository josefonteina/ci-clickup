export function isResuelta(instance, now = new Date()) {
  if (instance.date_closed) return true;
  if (!instance.due_date) return false;
  return new Date(instance.due_date) <= now;
}

export function isCumplida(instance) {
  return instance.status_type === "closed";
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

const VENTANA_FRECUENCIAS = {
  mes: ["Diario", "Semanal", "Quincenal", "Mensual"],
  anio: ["Diario", "Semanal", "Quincenal", "Mensual", "Trimestral", "Semestral", "Anual"],
};

export function frecuenciasParaVentana(ventana) {
  return VENTANA_FRECUENCIAS[ventana];
}

export function filtrarInstanciasParaVentana(instances, { ventana, anio, mes }) {
  const frecuencias = new Set(frecuenciasParaVentana(ventana));
  return instances.filter((inst) => {
    if (!frecuencias.has(inst.frecuencia)) return false;
    if (!inst.start_date) return false;
    const start = new Date(inst.start_date);
    if (start.getUTCFullYear() !== anio) return false;
    if (ventana === "mes" && start.getUTCMonth() + 1 !== mes) return false;
    return true;
  });
}
