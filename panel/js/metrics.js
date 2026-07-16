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
