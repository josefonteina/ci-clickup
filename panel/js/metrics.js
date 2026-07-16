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

export function estadoBajaFrecuencia(instance, now = new Date()) {
  if (instance.status_type === "closed") return "cumplida";
  if (instance.due_date && new Date(instance.due_date) <= now) return "vencida";
  return "en_plazo";
}

const FRECUENCIAS_BAJA_MES = new Set(["Trimestral", "Semestral", "Anual", "S/necesidad"]);
const FRECUENCIAS_BAJA_ANIO = new Set(["S/necesidad"]);

export function tareasBajaFrecuencia(instances, ventana, now = new Date()) {
  const frecuenciasIncluidas = ventana === "anio" ? FRECUENCIAS_BAJA_ANIO : FRECUENCIAS_BAJA_MES;
  const relevantes = instances.filter((inst) => frecuenciasIncluidas.has(inst.frecuencia));

  const porCodigo = new Map();
  for (const inst of relevantes) {
    const actual = porCodigo.get(inst.cod);
    if (!actual || new Date(inst.start_date) > new Date(actual.start_date)) {
      porCodigo.set(inst.cod, inst);
    }
  }

  return Array.from(porCodigo.values()).map((inst) => ({
    cod: inst.cod,
    nombre: inst.nombre,
    due_date: inst.due_date,
    estado: estadoBajaFrecuencia(inst, now),
  }));
}
