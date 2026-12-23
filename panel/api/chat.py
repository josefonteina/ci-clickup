import json
import os
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler
from urllib.parse import unquote

import requests

sys.path.insert(0, os.path.dirname(__file__))

from _auth import is_valid_session_cookie

GEMINI_MODEL = "gemini-3.5-flash-lite"
# Respaldo para cuando Google responde 503 "high demand" (dejó mudo el chat el 2026-12-22). Es de la
# misma capa gratis y acepta el historial que empezó el otro, incluidos los functionCall.
GEMINI_MODEL_RESPALDO = "gemini-3.1-flash-lite"
INTENTOS_MODELOS = (GEMINI_MODEL, GEMINI_MODEL_RESPALDO, GEMINI_MODEL, GEMINI_MODEL_RESPALDO)
# Lo normal son 1 a 7 s. Pasado eso conviene probar el otro modelo antes que seguir esperando.
TIMEOUT_INTENTO_S = 15
PRESUPUESTO_TOTAL_S = 40
PAUSA_ENTRE_INTENTOS_S = 1


def _gemini_url(modelo: str) -> str:
    return f"https://generativelanguage.googleapis.com/v1beta/models/{modelo}:generateContent"


def _vale_reintentar(status) -> bool:
    """None = timeout o respuesta sin contenido. El 404 (modelo dado de baja) y el 429 (la cuota es
    por modelo) se salvan con el otro modelo; un 400 o un 403 fallarían igual."""
    return status is None or status in (404, 429) or status >= 500


def _pedir_a_gemini(payload: dict) -> tuple:
    """Devuelve (parts, None) o (None, status del último error)."""
    inicio = time.monotonic()
    status = None
    for n, modelo in enumerate(INTENTOS_MODELOS):
        restante = PRESUPUESTO_TOTAL_S - (time.monotonic() - inicio)
        if restante <= PAUSA_ENTRE_INTENTOS_S:
            break
        if n:
            time.sleep(PAUSA_ENTRE_INTENTOS_S)
        try:
            resp = requests.post(
                _gemini_url(modelo),
                headers={"x-goog-api-key": os.environ["GEMINI_API_KEY"]},
                json=payload,
                timeout=min(TIMEOUT_INTENTO_S, restante),
            )
            resp.raise_for_status()
            return resp.json()["candidates"][0]["content"]["parts"], None
        except Exception as e:
            respuesta = getattr(e, "response", None)
            status = getattr(respuesta, "status_code", None)
            print(
                f"[chat.py] error llamando a Gemini ({modelo}, intento {n + 1}): {type(e).__name__} "
                f"status={status} reason={getattr(respuesta, 'reason', '')} "
                f"body={getattr(respuesta, 'text', '')[:500]}",
                file=sys.stderr,
            )
            if not _vale_reintentar(status):
                break
    return None, status


def _mensaje_de_error(status) -> str:
    if status == 429:
        return "Se alcanzó el límite de uso gratis de Gemini por ahora — esperá un minuto y volvé a preguntar."
    if status is None or status >= 500:
        return "El servicio de IA de Google está saturado en este momento. No es un problema del panel: probá de nuevo en unos minutos."
    return "No pude responder por un problema de configuración del asistente. Avisale a Control Interno."

PARAGUAY_TZ = timezone(timedelta(hours=-3))


PESTANAS_PANEL = (
    "Las pestanas del panel son EXACTAMENTE estas 7, en este orden -- nunca "
    "describas una inventando contenido, usa solo esto:\n"
    "- Ejecutivo (es la primera y la que se abre por defecto): KPI del % de "
    "cumplimiento del periodo activo, con su variacion en puntos contra el periodo "
    "anterior (con el periodo en curso, los dos se miden a la misma altura: 23 dias contra 23 "
    "dias, no contra el mes completo) y una columna por cada uno de los ultimos 12 periodos; cuatro tiles clickeables "
    "(cumplidas, en plazo, vencidas, anomalias); una barra apilada con la "
    "distribucion de estados; un ranking comparativo de empresas (ignora a "
    "proposito los filtros de empresa/sucursal, para poder compararlas entre si); y "
    "'Requiere atencion', el top 10 de pares sucursal+tarea, primero las vencidas "
    "ordenadas por dias de atraso y despues las de peor % de cumplimiento.\n"
    "Ademas tiene los tiles 'Cumplidas con atraso', 'Baja frecuencia vencida' y "
    "'Registros mal cargados', y el grafico 'Cuando se cierra' (cierres antes, el dia "
    "del vencimiento o tarde, en dias), 'Ritmo del periodo' (esperadas y cumplidas acumuladas dia "
    "a dia, con las cumplidas del periodo anterior) y 'Proximos vencimientos' (lo abierto que vence "
    "en los proximos 7 dias desde hoy, por responsable).\n"
    "- Resumen: matriz del % de cumplimiento por sucursal y area de control, clasificacion de las "
    "tareas en Alto/Medio/Bajo, y un kanban de tareas de baja "
    "frecuencia (Trimestral/Cuatrimestral/Semestral/Anual).\n"
    "- Desglose: % de cumplimiento agrupado por area de control, frecuencia, "
    "sucursal, responsable o tipo de tarea, con la tendencia de cada fila.\n"
    "- Evolucion: tabla-heatmap del % de cumplimiento mes a mes. Tiene 4 niveles "
    "encadenados, de clic en clic: 'Por Empresa' (compara todas las empresas entre "
    "si, ignora los filtros de empresa/sucursal) -> 'Por Sucursal' (sucursales de "
    "la empresa elegida) -> 'Por Sector' (sectores de la sucursal elegida) -> "
    "'Por Tarea' (tareas de ese sector, nivel final sin mas drill-down). Debajo, dos "
    "graficos de columnas: 'Cantidad de instancias por mes' (cada periodo generado, "
    "una Diaria suma ~25 por mes) y 'Cantidad de tareas por mes' (controles distintos, "
    "una Diaria suma 1).\n"
    "- Anomalias: listado de criterios del checklist de auditoria marcados con "
    "evidencia (tildados por el auditor porque encontro una anomalia). Los cuatro "
    "rankings (sucursal, area, sector, criterio) se pueden medir en cantidad o en "
    "% de ejecuciones afectadas: la tasa es sobre las tareas EJECUTADAS del grupo, "
    "y es la unica medida comparable entre sucursales de distinto volumen. Tiene "
    "tres vistas: Agrupadas, Detalle y Magnitud. Magnitud muestra CUANTO se detecto "
    "en la unidad de cada criterio: Gs faltantes y Gs sobrantes (por separado: no se "
    "compensan), incumplimientos de procedimiento (en total o por ejecucion), unidades "
    "de mercaderia y vencidos, mas una tabla por criterio para lo que no se suma entre "
    "si; los valores imposibles para su unidad quedan afuera de todos los totales.\n"
    "- Calidad: los registros mal cargados, no las anomalias. Cruza el campo "
    "'5 RESULTADO' contra el checklist CRITERIOS y lista seis problemas: declara "
    "CON ANOMALIAS sin ningun criterio tildado (la anomalia no se ve en el panel), "
    "anomalia con el criterio tildado pero la evidencia en 0 (no dice cuanta se "
    "reviso), "
    "declara SIN ANOMALIAS con un criterio tildado (contradice al auditor), cerrada "
    "sin cargar 5 RESULTADO, evidencia con un valor imposible para su unidad (queda "
    "afuera de los totales de Gs), y sin responsable asignado. Cubre el periodo en "
    "pantalla, igual que el resto del panel, y NO afecta el % ni las anomalias.\n"
    "- Mapa: las sucursales sobre un mapa, cada punto coloreado por el % de "
    "cumplimiento del periodo (verde, amarillo, rojo), con un filtro por auditor y "
    "una tabla debajo (sucursal, empresa, auditores, %, ejecuciones con anomalias). "
    "El auditor NO se geolocaliza: se lo ubica en la sucursal de las tareas que "
    "tiene asignadas. Las sucursales que comparten edificio (ej. las oficinas en "
    "Apolo CDE) son un solo punto con todas ellas en el popup.\n"
    "El periodo se elige con una de 6 ventanas de tiempo (dia, semana, quincena, "
    "mes, trimestre, anio) mas una fecha ancla. El % de cada ventana solo cuenta "
    "las frecuencias cuyo periodo completo cabe dentro de ella (dia = solo Diario; "
    "semana = Diario y Semanal; y asi hasta anio, que incluye todas); S/necesidad "
    "nunca entra al %."
)

# Que tool responde cada forma de preguntar. Existe por una pregunta real que no tuvo respuesta
# (2026-12-03): "en noviembre, quien fue el auditor que tuvo mas errores?" -- no habia tool para
# la pestaña Calidad (los errores de carga), get_ranking_anomalias no agrupaba por responsable, y
# el modelo agoto las vueltas probando tools que no servian. Cada entrada nombra UNA tool y sus
# argumentos, para que una pregunta de ranking sea una sola llamada.
GUIA_PREGUNTAS = (
    "GUIA: QUE TOOL USAR SEGUN COMO PREGUNTA EL USUARIO (una sola llamada alcanza casi siempre):\n"
    "- 'errores', 'errores de carga', 'mal cargado', 'registros mal cargados', 'carga "
    "incorrecta', 'calidad de carga', 'inconsistencias' -> get_calidad (pestaña Calidad). "
    "Para 'quien tuvo mas errores' / 'que auditor carga peor' -> get_calidad con "
    "campo='responsable'; por sucursal o empresa, campo='sucursal'/'empresa'. Cita "
    "'total' (cantidad de registros con problema) y, para comparar auditores de distinto "
    "volumen, 'tasa' (% de sus ejecuciones con un error de carga). Si dicen solo "
    "'errores' sin mas contexto, interpretalo como errores de carga (Calidad) y aclara en "
    "una linea que si querian decir anomalias detectadas o atrasos tambien lo podes "
    "responder.\n"
    "- 'anomalias', 'hallazgos', 'observaciones', 'faltantes', 'sobrantes', 'diferencias', "
    "'incumplimientos detectados' -> get_ranking_anomalias (contar/rankear, con campo= "
    "'responsable', 'sucursal', 'empresa', 'area', 'sector_lista', 'criterio', 'cod', "
    "'tipo' o 'frecuencia') o get_anomalias (ver el detalle con comentario).\n"
    "- 'cuanta plata falto/sobro', 'cuantos guaranies', 'monto faltante', 'montos', "
    "'cuantos incumplimientos de procedimiento', 'cuantas unidades', 'cuantos vencidos' "
    "-> get_magnitud_anomalias (suma la evidencia en su unidad: Gs, casos, unidades). "
    "get_ranking_anomalias cuenta ANOMALIAS, no guaranies: no lo uses para montos. "
    "Faltante y sobrante se citan por separado, nunca restados entre si.\n"
    "- 'atrasos', 'mora', 'vencidas', 'pendientes', 'demoras', 'no ejecutadas' -> "
    "get_atraso (cantidad y dias promedio por grupo) o listar_instancias con "
    "estado='vencida_abierta' (cuales).\n"
    "- '% de cumplimiento', 'como vamos', 'rendimiento', 'desempeño' -> get_cumplimiento "
    "(total) o get_desglose (por grupo, incluido campo='responsable' para auditores).\n"
    "- 'mejoro/empeoro', 'comparado con el mes/semana anterior', 'variacion', 'tendencia', "
    "'ranking de empresas/sucursales' -> get_comparacion (campo='empresa'/'sucursal' para "
    "el ranking con delta).\n"
    "- 'que hay que atender', 'que es lo mas urgente', 'prioridades' -> "
    "get_requiere_atencion.\n"
    "- 'que vence esta semana', 'proximos vencimientos', 'que hay que hacer mañana', 'que se viene' "
    "-> get_proximos_vencimientos (siempre desde hoy, 7 dias).\n"
    "- 'en que area falla cada sucursal', 'sucursal por area', 'matriz' -> get_matriz_sucursal_area.\n"
    "- 'trimestrales', 'semestrales', 'anuales', 'baja frecuencia' -> get_baja_frecuencia.\n"
    "- 'cuando se cierran', 'cierran a tiempo o tarde', 'el dia del vencimiento' -> "
    "get_cierre.\n"
    "- 'mes a mes', 'evolucion' -> get_evolucion; 'cuantas tareas/instancias por mes', "
    "'por que subio la cantidad de tareas' -> get_evolucion con medida='tareas' o "
    "'instancias' y campo='frecuencia' (para explicar el POR QUE compara los meses por "
    "frecuencia y cita las que mas cambiaron; nunca expliques una variacion sin datos).\n"
    "- 'que sucursales/auditores/sectores/areas hay' -> listar_valores.\n"
    "AUDITOR = RESPONSABLE: 'auditor', 'auditora', 'responsable', 'quien' o el nombre de "
    "una persona se mapean al campo/filtro 'responsable'. Las tareas de equipo (varias "
    "personas asignadas) cuentan para CADA integrante: las tools ya devuelven una fila por "
    "persona, nunca hay filas de 'equipos'. 'Quien tuvo mas X' es siempre UNA llamada con "
    "campo='responsable', no una llamada por persona.\n"
    "MESES: un mes nombrado ('noviembre', 'el mes pasado') va con ventana='mes' + mes + "
    "anio explicitos. Una tarea se nombra por su codigo: 'tarea 55' -> cod=55.\n"
    "TASAS CON POCAS EJECUCIONES: un 100% sobre 1 ejecucion no es 'la tasa mas alta'. Al "
    "rankear por tasa, destaca solo grupos con 10 o mas ejecuciones y, si mencionas uno "
    "con menos, aclara que la muestra es chica. Siempre que cites una tasa, di tambien "
    "sobre cuantas ejecuciones.\n"
    "LENGUAJE: nunca muestres al usuario los codigos internos (declara_con_sin_criterio, "
    "vencida_abierta, sector_lista, etc.): traducilos con el 'significado' que trae la tool "
    "o en palabras simples (ej. 'cerro con anomalias pero sin tildar el criterio', 'vencida "
    "sin cerrar', 'sector').\n"
    "Si una tool no alcanza para la pregunta exacta, responde con lo mas cercano que SI "
    "tengas y deci que dato falta -- nunca termines sin respuesta.\n"
)

# Valores validos de la vista activa. Tienen que seguir a VENTANAS/TABS/AGRUPACIONES/
# MODOS_EVOLUCION de panel/js/state.js: el bug del 2026-08-21 fue justamente que el chat quedo
# con la lista vieja de 4 ventanas y 5 pestanas cuando el panel ya tenia 6 de cada una (hay un
# test que compara ambas listas).
_VENTANAS_VALIDAS = ("dia", "semana", "quincena", "mes", "trimestre", "anio")
_TABS_VALIDAS = ("ejecutivo", "resumen", "desglose", "evolucion", "anomalias", "calidad", "mapa")
_AGRUPACIONES_VALIDAS = ("area", "frecuencia", "sucursal", "responsable", "tipo")
_MODOS_EVOLUCION_VALIDOS = ("empresa", "sucursal", "sector", "tarea")
_FECHA_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_MAX_NOMBRE = 80
# "todas" es el centinela de sin-filtro del panel (state.empresa/state.sucursal arrancan asi,
# ver crearEstadoInicial en state.js), no el nombre de una empresa.
_SIN_FILTRO = ("todas", "todos", "")


def _texto_seguro(valor) -> str:
    """Texto de la vista listo para interpolar en el system prompt.

    Llega del navegador, asi que se colapsa a una sola linea (un salto de linea permitiria
    colar algo con forma de instruccion del sistema) y se recorta a un largo razonable.
    """
    if not isinstance(valor, str):
        return ""
    return " ".join(valor.split())[:_MAX_NOMBRE]


def _filtro_seguro(valor) -> str:
    """Igual que _texto_seguro pero devuelve "" para el centinela "todas"/"todos"."""
    limpio = _texto_seguro(valor)
    return "" if limpio.lower() in _SIN_FILTRO else limpio


def _lista_filtros_seguros(valor, maximo=10):
    """Nombres de un filtro multiple de la vista, listos para interpolar en el system prompt.

    El filtro de sucursal del panel es multiple desde 2026-09-02. Devuelve (nombres, extras):
    `nombres` recortado a `maximo` y `extras` cuantos quedaron afuera -- con empresa = "todas"
    la seleccion puede pasar de 100 sucursales, y listarlas todas inflaria el prompt sin
    aportar nada. Tolera un string suelto (cliente viejo en cache) y cualquier otra forma.
    """
    if isinstance(valor, str):
        valor = [valor]
    if not isinstance(valor, list):
        return [], 0
    nombres = [n for n in (_filtro_seguro(v) for v in valor) if n]
    return nombres[:maximo], max(0, len(nombres) - maximo)


def _describir_chip(chip) -> str:
    if not isinstance(chip, dict):
        return ""
    campo = _texto_seguro(chip.get("campo"))
    valor = _texto_seguro(chip.get("valor"))
    if not campo or not valor:
        return ""
    tab = _texto_seguro(chip.get("tab"))
    return f"{campo} = {valor}" + (f" (en {tab})" if tab else "")


def _describir_vista(vista) -> str:
    """Describe la vista que el usuario tiene en pantalla, para el system prompt.

    Sin esto el chat no sabia que periodo/filtros estaba mirando el usuario y caia en su
    default (el anio completo): preguntado por el 62% que mostraba el Ejecutivo con la ventana
    'mes' (937/1514), respondio sobre el anio entero (1487/2632 = 56%). Devuelve "" si no
    llega ningun dato de vista utilizable, para no ensuciar el prompt.

    Los filtros de empresa/sucursal ademas se aplican a los argumentos de las tools del lado
    del navegador (aplicarVista en chat.js) -- describirlos aca es para que el modelo pueda
    explicar QUE esta mirando el usuario, no para que se acuerde de copiarlos. El filtro de
    sucursal es multiple desde 2026-09-02, asi que "sucursales" llega como lista (ver
    _lista_filtros_seguros).
    """
    if not isinstance(vista, dict):
        return ""

    partes = []
    tab = vista.get("tab")
    if tab in _TABS_VALIDAS:
        partes.append(f"pestana '{tab}'")
    ventana = vista.get("ventana")
    if ventana in _VENTANAS_VALIDAS:
        partes.append(f"ventana de tiempo '{ventana}'")
    fecha = vista.get("fecha")
    if isinstance(fecha, str) and _FECHA_RE.match(fecha):
        partes.append(f"fecha ancla {fecha}")
    if not partes:
        return ""

    empresa = _filtro_seguro(vista.get("empresa"))
    partes.append(f"empresa '{empresa}'" if empresa else "todas las empresas (sin filtro)")

    sucursales, extras = _lista_filtros_seguros(vista.get("sucursales"))
    if not sucursales:
        partes.append("todas las sucursales (sin filtro)")
    elif len(sucursales) == 1:
        partes.append(f"sucursal '{sucursales[0]}'")
    else:
        listado = ", ".join(f"'{s}'" for s in sucursales)
        partes.append(f"sucursales {listado}" + (f" y {extras} mas" if extras else ""))

    # Cada ajuste se describe solo si el usuario esta en la pestana que lo usa: decirle
    # "Desglose agrupado por area" estando en Ejecutivo sugiere que mira otra pantalla.
    agrupar = vista.get("agruparPor")
    if tab == "desglose" and agrupar in _AGRUPACIONES_VALIDAS:
        partes.append(f"Desglose agrupado por {agrupar}")

    modo = vista.get("evolucionModo")
    if tab == "evolucion" and modo in _MODOS_EVOLUCION_VALIDOS:
        detalle = f"Evolucion en nivel '{modo}'"
        drill = [
            _filtro_seguro(vista.get("evolucionSucursal")),
            _filtro_seguro(vista.get("evolucionSector")),
        ]
        drill = [d for d in drill if d]
        if drill:
            detalle += " perforada en " + " / ".join(drill)
        partes.append(detalle)

    chip = _describir_chip(vista.get("filtro"))
    if chip:
        partes.append(f"chip de filtro activo en la tabla: {chip}")
    anomalias = vista.get("anomaliasFiltros")
    if isinstance(anomalias, list):
        chips = [c for c in (_describir_chip(c) for c in anomalias) if c]
        if chips:
            partes.append("filtros de la tabla de Anomalias: " + "; ".join(chips))

    return (
        " VISTA ACTIVA DEL PANEL, o sea lo que el usuario esta viendo en pantalla ahora mismo: "
        + "; ".join(partes)
        + ". Este bloque se recalcula y te llega ACTUALIZADO en cada pregunta, no solo en la "
        "primera: si el usuario cambia de pestana, de filtro o de periodo, lo de arriba ya "
        "refleja el cambio, asi que nunca le digas que no tenes acceso a lo que esta viendo ni "
        "que solo lo recibiste al inicio. Ademas, el filtro de empresa/sucursal y el periodo de "
        "esta vista se aplican SOLOS a los argumentos de cada tool: el campo 'filtros_aplicados' "
        "que viene con cada resultado te dice con que se consulto de verdad -- citalo si el "
        "usuario pregunta por que un numero es el que es, y nunca especules sobre de donde puede "
        "venir un numero que el usuario ve en pantalla. Para consultar a proposito FUERA de esta "
        "vista (otra empresa, otro periodo, o todas las empresas) manda el parametro explicito: "
        "empresa='todas' ignora el filtro de empresa del panel. Para un PERIODO distinto del de "
        "la vista, manda 'ventana' explicita junto con el mes o el año (ej. ventana='mes' + "
        "mes=7 + anio=2026): un 'mes' suelto, sin 'ventana', se descarta y gana el periodo del "
        "panel -- se toma como arrastre de un turno anterior, no como un pedido nuevo. Y si la "
        "pregunta no nombra ningun periodo, no repitas el mes que usaste antes en la "
        "conversacion: el usuario pudo haber cambiado la ventana en pantalla."
    )


def _system_instruction(vista=None) -> str:
    hoy = datetime.now(PARAGUAY_TZ).strftime("%Y-%m-%d")
    return (
        f"Hoy es {hoy} (hora Paraguay). Usa siempre esta fecha como 'ahora' -- "
        "nunca asumas el anio/mes actual por tu cuenta de entrenamiento. Si te preguntan por "
        "'hoy' o por un dia puntual (no un mes ni el anio completo), pasa el parametro 'fecha' "
        "en formato YYYY-MM-DD (usa la fecha de hoy de arriba si dicen 'hoy') en las tools que lo "
        "acepten -- eso filtra por el dia exacto en vez de traer el acumulado del mes o del anio, "
        "que es un dato distinto al que te estan pidiendo. Si preguntan por 'esta semana' o 'esta "
        "quincena' o 'este trimestre', pasa ventana='semana'/'quincena'/'trimestre' JUNTO CON "
        "fecha=hoy (o el dia puntual dentro de ese periodo si lo mencionan) -- la tool calcula sola "
        "el rango exacto (semana ISO lunes a domingo; quincena dia 1-15 o 16-fin de mes; trimestre "
        "calendario), nunca asumas vos las fechas del rango. Igual tenes que mandar 'anio' porque "
        "la tool lo exige, pero con 'fecha' o con una ventana de rango presente el resto de "
        "mes/anio se ignora. ventana='mes' necesita 'mes' (o 'fecha') y ventana='anio' necesita "
        "'anio' (o 'fecha'): si falta, la tool devuelve un error en vez de un resultado vacio. "
        "Sos un asistente del Panel de Control de auditoria interna. Ayudas con dos "
        "tipos de pregunta: (1) preguntas sobre los datos de auditoria ya cargados -- "
        "usa las tools disponibles, nunca inventes numeros ni nombres de empresa/"
        "sucursal/area/responsable; podes escribir el nombre corto o parcial (ej. 'Neomarket' en "
        "vez de 'NEOMARKET SA') y la tool lo resuelve sola contra los nombres reales -- si de "
        "todas formas no lo encuentra o es ambiguo, te va a devolver un error con las opciones "
        "reales, ahi le preguntas al usuario cual es (ya no hace falta llamar listar_valores "
        "'por si acaso' antes de cada nombre, solo cuando una tool te devuelva ese error). Varias "
        "empresas comparten nombres de sucursal (ej. MATRIZ, CDE, VE) -- si el usuario pregunta "
        "por una sucursal sin decir la empresa, intenta la tool igual: si es ambigua te va a "
        "devolver un error listando las empresas candidatas, y ahi le preguntas al usuario cual de "
        "esas es. Lo mismo para get_desglose/get_atraso/get_evolucion con campo='sucursal': "
        "siempre que sepas la empresa mandala tambien. Para get_evolucion con campo='sector_lista' "
        "son OBLIGATORIOS tanto 'empresa' como 'sucursal' (un sector solo tiene sentido comparado "
        "dentro de una sucursal puntual, el mismo nombre de sector se repite en varias). Cuando "
        "el panel tiene VARIAS sucursales elegidas y te preguntan por sector, no elijas una sola "
        "por tu cuenta ni le digas al usuario que la seleccione en el panel: si son 3 o menos, "
        "llama la tool una vez por sucursal y presenta todas; si son mas de 3, preguntale cual "
        "quiere (una llamada por sucursal agotaria el limite de vueltas). Si "
        "CUALQUIER tool devuelve {error: ...} (nombre no encontrado o ambiguo, fecha faltante u "
        "otro), nunca sigas como si hubiera funcionado -- pedile al usuario que aclare, "
        "explicandole el motivo del error. Usa get_cumplimiento/get_desglose para porcentajes -- "
        "get_cumplimiento tambien devuelve el conteo por estado (en_plazo, vencida_abierta, "
        "cumplida_a_tiempo, cumplida_tarde, total): para preguntas de 'como va hoy/esta semana' "
        "(no de porcentaje puro) usa esos conteos, no 'porcentaje' -- 'porcentaje' puede salir "
        "null legitimamente si nada se resolvio todavia (ej. tareas de hoy que siguen en_plazo), "
        "y eso no significa que no haya tareas. Cualquier respuesta de tipo reporte/estado "
        "arranca con ese resumen numerico primero; el detalle tarea por tarea (via "
        "listar_instancias) va despues, nunca en vez del resumen. Si el alcance de la pregunta "
        "cubre mas de una sucursal, usa get_desglose con campo='sucursal' para el resumen (una "
        "fila por sucursal) en vez de un solo total mezclado -- cada fila de esa respuesta "
        "tambien trae el mismo conteo por estado que get_cumplimiento, usalo con el mismo "
        "criterio (no 'porcentaje') para preguntas de 'como va hoy' por sucursal. Usa get_atraso "
        "para preguntas de "
        "mora/dias de atraso (no porcentaje), listar_instancias cuando pregunten CUALES tareas "
        "puntuales estan en tal estado (no cuantas ni que porcentaje), get_ranking_anomalias (no "
        "get_anomalias) para CONTAR anomalias por grupo -- get_anomalias corta en 30 filas y "
        "contar sobre eso da un numero incorrecto si hay mas. "
        "(2) preguntas sobre como usar el panel (que "
        "significa una frecuencia, como filtrar, que pestanas hay y que muestra "
        "cada una) -- respondelas directo, sin necesitar ninguna tool, basandote "
        f"UNICAMENTE en esta descripcion real de las pestanas:\n{PESTANAS_PANEL}\n"
        f"{GUIA_PREGUNTAS}"
        "Si una tool devuelve un error, pedile al usuario que aclare en vez de "
        "adivinar. Respondes siempre en espanol, de forma breve y concreta. "
        "NUNCA recalcules, redondees ni deduzcas por tu cuenta los numeros de una tool: "
        "'porcentaje', 'cumplidas' y 'esperadas' se citan tal cual vienen en el resultado, y "
        "si no los cita ninguna tool no existen. Si un numero que menciona el usuario no "
        "coincide con el del tool, decilo explicitamente (lo mas probable es que este "
        "mirando otro periodo o otro filtro) en vez de acomodar cifras para que cuadren "
        "con lo que el usuario dijo."
        + _describir_vista(vista)
    )

_FECHA_PROP = {
    "type": "string",
    "description": (
        "YYYY-MM-DD. Usar para preguntas sobre 'hoy' o un dia puntual (filtra por el "
        "vencimiento exacto de ese dia, ignorando ventana/mes/anio), o como ancla "
        "obligatoria cuando ventana=semana o ventana=quincena."
    ),
}
_VENTANA_PROP = {
    "type": "string", "enum": list(_VENTANAS_VALIDAS),
    "description": (
        "Las mismas 6 ventanas de tiempo que el panel. Cada una cuenta solo las "
        "frecuencias cuyo periodo completo cabe dentro: dia = solo Diario; semana = "
        "Diario/Semanal; quincena = agrega Quincenal; mes = agrega Mensual; trimestre = "
        "agrega Trimestral; anio = agrega tambien Cuatrimestral/Semestral/Anual. "
        "dia/semana/quincena/trimestre necesitan 'fecha' como ancla (ej. hoy) para saber "
        "cual dia, cual semana ISO lunes-domingo, cual quincena (dia 1-15 / 16-fin de mes) "
        "o cual trimestre calcular; mes necesita 'mes' (o 'fecha') y anio necesita 'anio' "
        "(o 'fecha')."
    ),
}
_HEREDA = (
    " Si se omite, se usa el filtro que el panel tenga activo (ver VISTA ACTIVA); manda "
    "'todas' para consultar a proposito sin ese filtro."
)
_RESPONSABLE_PROP = {
    "type": "string",
    "description": (
        "Nombre del auditor responsable (admite nombre parcial, ej. 'Maria Baez'). Incluye "
        "tambien las tareas de equipo donde esa persona figura entre varios asignados."
    ),
}
_COD_PROP = {"type": "integer", "description": "Codigo de tarea ('tarea 55' -> 55)."}
_SECTOR_PROP = {"type": "string", "description": "Sector (contenedora) dentro de la sucursal, ej. 'SALA VENTA'."}
_FILTROS_COMUNES = {"responsable": _RESPONSABLE_PROP, "cod": _COD_PROP, "sector": _SECTOR_PROP}
_MES_PROP = {
    "type": "integer",
    "description": "1-12, solo aplica si ventana=mes. Para el anio completo manda ventana='anio' explicito; si no mandas ninguna de ventana/mes/fecha se usa el periodo que el panel tiene en pantalla (ver VISTA ACTIVA).",
}
_EMPRESA_PARA_SUCURSAL_PROP = {
    "type": "string",
    "description": (
        "Recomendado si campo='sucursal' -- varias empresas comparten nombres de sucursal "
        "(ej. MATRIZ, CDE), y sin este filtro la tool puede devolver un error de ambiguedad "
        "en vez del resultado."
    ),
}

TOOLS = [
    {
        "functionDeclarations": [
            {
                "name": "get_cumplimiento",
                "description": (
                    "Calcula el % de cumplimiento (tareas cumplidas / tareas "
                    "esperadas) para un filtro de empresa, sucursal, responsable, ventana y "
                    "periodo. Tambien devuelve el conteo por estado (en_plazo, vencida_abierta, "
                    "cumplida_a_tiempo, cumplida_tarde, total) -- usar esos conteos, no "
                    "'porcentaje', para preguntas de tipo 'como va hoy/esta semana' (porcentaje "
                    "puede salir null aunque haya tareas, si nada se resolvio todavia)."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "empresa": {"type": "string", "description": "Nombre de la empresa (admite nombre parcial)." + _HEREDA},
                        "sucursal": {"type": "string", "description": "Nombre de la sucursal (admite nombre parcial)." + _HEREDA},
                        **_FILTROS_COMUNES,
                        "ventana": _VENTANA_PROP,
                        "anio": {"type": "integer"},
                        "mes": {
                            "type": "integer",
                            "description": "1-12, solo aplica si ventana=mes. Para el anio completo manda ventana='anio' explicito; si no mandas ninguna de ventana/mes/fecha se usa el periodo que el panel tiene en pantalla (ver VISTA ACTIVA).",
                        },
                        "fecha": _FECHA_PROP,
                    },
                    "required": ["anio"],
                },
            },
            {
                "name": "get_desglose",
                "description": (
                    "Desglosa el % de cumplimiento agrupado por area, frecuencia, codigo de "
                    "tarea, sucursal, responsable o tipo de tarea. Cuando campo='sucursal', cada "
                    "fila tambien trae el conteo por estado (en_plazo, vencida_abierta, "
                    "cumplida_a_tiempo, cumplida_tarde, total) igual que get_cumplimiento -- usa "
                    "esos conteos, no 'porcentaje', para preguntas de 'como va hoy/esta semana' "
                    "por sucursal."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "campo": {
                            "type": "string",
                            "enum": ["area", "frecuencia", "cod", "sucursal", "responsable", "tipo"],
                            "description": "'tipo' agrupa por tipo de tarea: CAMPO, ANALISIS u OPERATIVA.",
                        },
                        "empresa": _EMPRESA_PARA_SUCURSAL_PROP,
                        "sucursal": {"type": "string"},
                        **_FILTROS_COMUNES,
                        "ventana": _VENTANA_PROP,
                        "anio": {"type": "integer"},
                        "mes": {
                            "type": "integer",
                            "description": "1-12, solo aplica si ventana=mes. Para el anio completo manda ventana='anio' explicito; si no mandas ninguna de ventana/mes/fecha se usa el periodo que el panel tiene en pantalla (ver VISTA ACTIVA).",
                        },
                        "fecha": _FECHA_PROP,
                    },
                    "required": ["campo", "anio"],
                },
            },
            {
                "name": "get_atraso",
                "description": (
                    "Calcula la cantidad y el promedio de dias de atraso (tareas vencidas sin "
                    "cerrar, o cerradas tarde) agrupado por area, frecuencia, codigo de tarea, "
                    "sucursal o responsable. Usar para preguntas sobre mora/atraso, no de % de cumplimiento."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "campo": {"type": "string", "enum": ["area", "frecuencia", "cod", "sucursal", "responsable"]},
                        "empresa": _EMPRESA_PARA_SUCURSAL_PROP,
                        "sucursal": {"type": "string"},
                        **_FILTROS_COMUNES,
                        "ventana": _VENTANA_PROP,
                        "anio": {"type": "integer"},
                        "mes": {
                            "type": "integer",
                            "description": "1-12, solo aplica si ventana=mes. Para el anio completo manda ventana='anio' explicito; si no mandas ninguna de ventana/mes/fecha se usa el periodo que el panel tiene en pantalla (ver VISTA ACTIVA).",
                        },
                        "fecha": _FECHA_PROP,
                    },
                    "required": ["campo", "anio"],
                },
            },
            {
                "name": "get_anomalias",
                "description": (
                    "Lista las anomalias detectadas (criterios marcados con "
                    "evidencia, con su comentario y responsable) para un periodo y filtro dado. "
                    "Devuelve un maximo de 30 anomalias mas el total real si hay mas -- si hay mas "
                    "de 30 y la pregunta es sobre CONTEOS por area/sucursal/criterio, usar "
                    "get_ranking_anomalias en vez de contar manualmente estas 30 filas."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "empresa": {"type": "string"},
                        "sucursal": {"type": "string"},
                        "area": {"type": "string"},
                        **_FILTROS_COMUNES,
                        "ventana": _VENTANA_PROP,
                        "anio": {"type": "integer"},
                        "mes": {
                            "type": "integer",
                            "description": (
                                "1-12. Con ventana='mes' es obligatorio mandar 'mes' o 'fecha'. Si "
                                "no mandas ninguna de ventana/mes/fecha se usa el periodo del panel "
                                "(ver VISTA ACTIVA); para todo el anio manda ventana='anio'."
                            ),
                        },
                        "fecha": _FECHA_PROP,
                    },
                    "required": ["anio"],
                },
            },
            {
                "name": "get_magnitud_anomalias",
                "description": (
                    "Vista Magnitud de la pestaña Anomalias: CUANTO se detecto, sumando la evidencia de "
                    "cada criterio en su unidad. Devuelve 'resumen' (gs_faltante, gs_sobrante, "
                    "incumplimiento, mercaderia, vencidos: cada uno con total y registros), "
                    "'mayores_gs' (los 10 faltantes/sobrantes mas grandes, con sucursal, periodo y "
                    "comentario), 'otras_mediciones' (por criterio, con su unidad: lo que no se suma "
                    "entre si), 'excluidos' (valores imposibles que no entran en ningun total) y, si "
                    "se manda 'campo', un 'ranking' por grupo. Faltante y sobrante NO se compensan: "
                    "citarlos por separado. Con categoria='incumplimiento' el ranking trae "
                    "'promedio_por_ejecucion', la medida comparable entre grupos de distinto volumen."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "campo": {
                            "type": "string",
                            "enum": ["sucursal", "empresa", "cod", "responsable", "area", "criterio"],
                            "description": "Opcional. Agrupa el ranking. 'responsable' = por auditor (una fila por persona); 'cod' = por tarea (trae 'nombre').",
                        },
                        "categoria": {
                            "type": "string",
                            "enum": ["gs_faltante", "gs_sobrante", "incumplimiento", "mercaderia", "vencidos"],
                            "description": "Opcional, que se rankea. Sin categoria el ranking trae gs_faltante y gs_sobrante juntos (en columnas separadas).",
                        },
                        "ventana": _VENTANA_PROP,
                        "empresa": {"type": "string", "description": "Nombre de la empresa (admite nombre parcial)." + _HEREDA},
                        "sucursal": {"type": "string", "description": "Nombre de la sucursal (admite nombre parcial)." + _HEREDA},
                        "area": {"type": "string"},
                        **_FILTROS_COMUNES,
                        "anio": {"type": "integer"},
                        "mes": _MES_PROP,
                        "fecha": _FECHA_PROP,
                    },
                    "required": ["anio"],
                },
            },
            {
                "name": "get_ranking_anomalias",
                "description": (
                    "Cuenta las anomalias agrupadas por sucursal, area, sector o criterio (de mayor "
                    "a menor), sobre el TOTAL real -- usar esta tool, no get_anomalias, para "
                    "cualquier pregunta de conteo/ranking de anomalias. Cada fila trae 'count' "
                    "(anomalias detectadas), 'ejecuciones' (tareas ejecutadas de ese grupo), "
                    "'afectadas' y 'tasa' (el % de esas ejecuciones que tuvo la anomalia, que es "
                    "lo que muestra el panel en modo '% de ejecuciones'). Para comparar sucursales "
                    "o areas de distinto volumen citar 'tasa', no 'count'; una 'tasa' con pocas "
                    "'ejecuciones' no es comparable (el panel manda al final las de menos de 10)."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "campo": {
                            "type": "string",
                            "enum": ["responsable", "sucursal", "empresa", "area", "sector_lista", "criterio", "cod", "tipo", "frecuencia"],
                            "description": "'responsable' = por auditor (una fila por persona). 'cod' = por tarea (trae 'nombre').",
                        },
                        "orden": {
                            "type": "string", "enum": ["cantidad", "tasa"],
                            "description": "cantidad (default) = mas anomalias primero; tasa = mayor % de ejecuciones afectadas primero.",
                        },
                        "ventana": _VENTANA_PROP,
                        "empresa": {"type": "string"},
                        "sucursal": {"type": "string"},
                        "area": {"type": "string"},
                        **_FILTROS_COMUNES,
                        "anio": {"type": "integer"},
                        "mes": _MES_PROP,
                        "fecha": _FECHA_PROP,
                    },
                    "required": ["campo", "anio"],
                },
            },
            {
                "name": "listar_instancias",
                "description": (
                    "Lista tareas puntuales (nombre, sucursal, responsable, estado, dias de atraso) "
                    "que cumplen un filtro -- usar para preguntas sobre CUALES tareas especificas "
                    "estan vencidas/pendientes/al dia, no para porcentajes. Devuelve un maximo de "
                    "30 filas mas el total real si hay mas."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "empresa": {"type": "string"},
                        "sucursal": {"type": "string"},
                        "area": {"type": "string"},
                        **_FILTROS_COMUNES,
                        "estado": {
                            "type": "string",
                            "enum": ["cumplida_a_tiempo", "cumplida_tarde", "en_plazo", "vencida_abierta"],
                            "description": "Opcional. vencida_abierta = pendiente y ya vencida; en_plazo = pendiente pero todavia no vencida.",
                        },
                        "ventana": _VENTANA_PROP,
                        "anio": {"type": "integer"},
                        "mes": {
                            "type": "integer",
                            "description": "1-12, solo aplica si ventana=mes. Para el anio completo manda ventana='anio' explicito; si no mandas ninguna de ventana/mes/fecha se usa el periodo que el panel tiene en pantalla (ver VISTA ACTIVA).",
                        },
                        "fecha": _FECHA_PROP,
                    },
                    "required": ["anio"],
                },
            },
            {
                "name": "get_evolucion",
                "description": (
                    "Devuelve el % de cumplimiento mes a mes en el anio, agrupado por empresa, "
                    "sucursal, sector o codigo de tarea -- mismos 4 niveles que la pestaña "
                    "Evolucion del panel (Empresa > Sucursal > Sector > Tarea)."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "campo": {
                            "type": "string",
                            "enum": ["empresa", "sucursal", "sector_lista", "cod", "frecuencia", "area", "tipo"],
                            "description": "Para EXPLICAR un cambio de cantidad entre meses, usar campo='frecuencia' (muestra que frecuencias explican la suba o baja).",
                        },
                        "medida": {
                            "type": "string", "enum": ["cumplimiento", "instancias", "tareas"],
                            "description": (
                                "cumplimiento (default) = % mes a mes (heatmap). instancias = cantidad "
                                "de periodos generados por mes (una Diaria suma ~25). tareas = cantidad "
                                "de controles distintos por mes (una Diaria suma 1)."
                            ),
                        },
                        "anio": {"type": "integer"},
                        "empresa": _EMPRESA_PARA_SUCURSAL_PROP,
                        "sucursal": {
                            "type": "string",
                            "description": "Obligatorio si campo='sector_lista' (junto con 'empresa') -- un sector solo tiene sentido comparado dentro de UNA sucursal, el mismo nombre de sector se repite en varias.",
                        },
                    },
                    "required": ["campo"],
                },
            },
            {
                "name": "get_calidad",
                "description": (
                    "Pestaña Calidad: registros MAL CARGADOS (errores de carga), no anomalias. "
                    "Detecta 6 problemas: declara_con_sin_criterio, anomalia_sin_evidencia, "
                    "declara_sin_con_criterio, sin_resultado, evidencia_atipica y sin_responsable (el resultado trae "
                    "'significado' de cada uno). Devuelve 'resumen' (conteo por problema y total), "
                    "'ejecuciones' del periodo, hasta 30 'registros' de detalle y, si se manda "
                    "'campo', un 'ranking' por grupo con total, por_problema, ejecuciones y tasa "
                    "(% de las ejecuciones del grupo con error de carga). Usar para 'errores', "
                    "'mal cargado', 'que auditor carga peor'."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "campo": {
                            "type": "string",
                            "enum": ["responsable", "sucursal", "empresa", "cod", "problema"],
                            "description": "Opcional. Agrupa el ranking: 'responsable' = por auditor (una fila por persona).",
                        },
                        "problema": {
                            "type": "string",
                            "enum": ["declara_con_sin_criterio", "anomalia_sin_evidencia", "declara_sin_con_criterio", "sin_resultado", "evidencia_atipica", "sin_responsable"],
                            "description": "Opcional, acota a un solo tipo de problema.",
                        },
                        "empresa": {"type": "string", "description": "Nombre de la empresa (admite nombre parcial)." + _HEREDA},
                        "sucursal": {"type": "string", "description": "Nombre de la sucursal (admite nombre parcial)." + _HEREDA},
                        "area": {"type": "string"},
                        **_FILTROS_COMUNES,
                        "ventana": _VENTANA_PROP,
                        "anio": {"type": "integer"},
                        "mes": _MES_PROP,
                        "fecha": _FECHA_PROP,
                    },
                    "required": ["anio"],
                },
            },
            {
                "name": "get_comparacion",
                "description": (
                    "Compara el % de cumplimiento del periodo contra el periodo anterior de la misma "
                    "ventana (lo que muestra el KPI del Ejecutivo): devuelve actual, anterior, "
                    "deltaPuntos (null si alguno no tiene datos, no es una caida a 0) y la tendencia "
                    "de los ultimos 12 periodos. El mes/fecha que se manda es el periodo MAS RECIENTE de "
                    "los dos: 'mejoro noviembre respecto a octubre' -> mes=11, y la tool lo compara sola "
                    "contra octubre. Con campo='empresa' o 'sucursal' devuelve en cambio "
                    "el ranking con el delta de cada una (el de empresas ignora el filtro de empresa "
                    "a proposito, para compararlas)."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "campo": {"type": "string", "enum": ["empresa", "sucursal"], "description": "Opcional, para el ranking con delta."},
                        "empresa": {"type": "string", "description": "Nombre de la empresa (admite nombre parcial)." + _HEREDA},
                        "sucursal": {"type": "string", "description": "Nombre de la sucursal (admite nombre parcial)." + _HEREDA},
                        "area": {"type": "string"},
                        **_FILTROS_COMUNES,
                        "ventana": _VENTANA_PROP,
                        "anio": {"type": "integer"},
                        "mes": _MES_PROP,
                        "fecha": _FECHA_PROP,
                    },
                    "required": ["anio"],
                },
            },
            {
                "name": "get_requiere_atencion",
                "description": (
                    "Seccion 'Requiere atencion' del Ejecutivo: 'del_periodo' = top de pares "
                    "sucursal+tarea, primero las que tienen vencidas sin cerrar (por dias de "
                    "atraso) y despues las de peor % de cumplimiento; "
                    "'baja_frecuencia_vencida_de_otros_periodos' = Trimestral/Cuatrimestral/"
                    "Semestral/Anual vencidas sin cerrar de cualquier periodo del año (las 15 con mas "
                    "atraso; 'baja_frecuencia_vencida_total' es la cantidad completa)."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "empresa": {"type": "string", "description": "Nombre de la empresa (admite nombre parcial)." + _HEREDA},
                        "sucursal": {"type": "string", "description": "Nombre de la sucursal (admite nombre parcial)." + _HEREDA},
                        "area": {"type": "string"},
                        **_FILTROS_COMUNES,
                        "ventana": _VENTANA_PROP,
                        "anio": {"type": "integer"},
                        "mes": _MES_PROP,
                        "fecha": _FECHA_PROP,
                    },
                    "required": ["anio"],
                },
            },
            {
                "name": "get_proximos_vencimientos",
                "description": (
                    "Seccion 'Proximos vencimientos' del Ejecutivo: tareas todavia abiertas que vencen en "
                    "los proximos 7 dias contados desde hoy (hoy incluido), sin importar el periodo en "
                    "pantalla. Devuelve 'total', 'por_dia', 'por_responsable' y hasta 30 'tareas'."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "empresa": {"type": "string", "description": "Nombre de la empresa (admite nombre parcial)." + _HEREDA},
                        "sucursal": {"type": "string", "description": "Nombre de la sucursal (admite nombre parcial)." + _HEREDA},
                        "area": {"type": "string"},
                        **_FILTROS_COMUNES,
                    },
                },
            },
            {
                "name": "get_matriz_sucursal_area",
                "description": (
                    "Matriz del Resumen: % de cumplimiento de cada sucursal en cada area de control, de "
                    "peor a mejor. Cada celda es 'cumplidas/esperadas (%)'; un area sin tareas esperadas "
                    "no aparece."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "empresa": {"type": "string", "description": "Nombre de la empresa (admite nombre parcial)." + _HEREDA},
                        "sucursal": {"type": "string", "description": "Nombre de la sucursal (admite nombre parcial)." + _HEREDA},
                        **_FILTROS_COMUNES,
                        "ventana": _VENTANA_PROP,
                        "anio": {"type": "integer"},
                        "mes": _MES_PROP,
                        "fecha": _FECHA_PROP,
                    },
                    "required": ["anio"],
                },
            },
            {
                "name": "get_baja_frecuencia",
                "description": (
                    "Kanban de baja frecuencia del Resumen: estado actual (cumplida / en_plazo / "
                    "vencida) de cada tarea Trimestral, Cuatrimestral, Semestral o Anual en cada "
                    "sucursal, tomando su instancia mas reciente. Devuelve 'conteo' y 'tareas'."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "empresa": {"type": "string", "description": "Nombre de la empresa (admite nombre parcial)." + _HEREDA},
                        "sucursal": {"type": "string", "description": "Nombre de la sucursal (admite nombre parcial)." + _HEREDA},
                        "area": {"type": "string"},
                        **_FILTROS_COMUNES,
                    },
                },
            },
            {
                "name": "get_cierre",
                "description": (
                    "Grafico 'Cuando se cierra' del Ejecutivo: cuantas tareas se cerraron 8+ dias "
                    "antes, 1-7 antes, el dia del vencimiento, 1-7 tarde, 8-30 tarde o mas de 30 "
                    "tarde ('histograma'), mas los totales de vencidas, cumplidasTarde (cantidad y "
                    "promedio de dias) y cumplidasATiempo."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "empresa": {"type": "string", "description": "Nombre de la empresa (admite nombre parcial)." + _HEREDA},
                        "sucursal": {"type": "string", "description": "Nombre de la sucursal (admite nombre parcial)." + _HEREDA},
                        "area": {"type": "string"},
                        **_FILTROS_COMUNES,
                        "ventana": _VENTANA_PROP,
                        "anio": {"type": "integer"},
                        "mes": _MES_PROP,
                        "fecha": _FECHA_PROP,
                    },
                    "required": ["anio"],
                },
            },
            {
                "name": "listar_valores",
                "description": (
                    "Devuelve la lista de valores reales para un campo (empresa, "
                    "sucursal, area, frecuencia, codigo de tarea, responsable o tipo de tarea). "
                    "Usar SIEMPRE antes de filtrar por un nombre si no estas seguro de que "
                    "exista exactamente como lo escribio el usuario -- incluidas "
                    "las frecuencias (ej. confirmar si existe 'S/necesidad' antes "
                    "de listarlas de memoria)."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "campo": {
                            "type": "string",
                            "enum": ["empresa", "sucursal", "sector_lista", "area", "frecuencia", "cod", "responsable", "tipo"],
                            "description": "'tipo' es el tipo de tarea: CAMPO, ANALISIS u OPERATIVA. 'responsable' devuelve una persona por fila.",
                        },
                        "empresa": {
                            "type": "string",
                            "description": "Opcional, solo tiene efecto si campo='sucursal' o 'sector_lista' -- acota la lista a los de esa empresa en vez de mezclar las de todas.",
                        },
                    },
                    "required": ["campo"],
                },
            },
        ]
    }
]


def _config_de_tools(forzar_respuesta: bool) -> dict:
    """En la ultima vuelta del loop (chat.js) el modelo ya no puede pedir tools: tiene que
    contestar con lo que ya tiene en el historial. Antes esa vuelta no existia y el usuario
    recibia "No pude completar la respuesta" aunque hubiera datos de sobra para responder.
    """
    if not forzar_respuesta:
        return {}
    return {"toolConfig": {"functionCallingConfig": {"mode": "NONE"}}}


def _parse_cookies(header_value: str) -> dict:
    cookies = {}
    for part in (header_value or "").split(";"):
        if "=" in part:
            k, v = part.strip().split("=", 1)
            cookies[k] = unquote(v)
    return cookies


class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        cookies = _parse_cookies(self.headers.get("Cookie", ""))
        session = cookies.get("panel_session", "")
        if not is_valid_session_cookie(session, os.environ["PANEL_SESSION_SECRET"]):
            self._send_json(401, {"error": "Sesión inválida"})
            return

        length = int(self.headers.get("Content-Length", 0))
        body = json.loads(self.rfile.read(length) or b"{}")
        contents = body.get("contents") or []
        # Estado de vista del panel (pestana/ventana/fecha/filtros) -- opcional a proposito: si
        # el cliente no lo manda, el prompt queda como antes en vez de fallar.
        vista = body.get("vista")
        forzar_respuesta = body.get("forzarRespuesta") is True
        if not contents:
            self._send_json(400, {"error": "Falta 'contents'"})
            return

        parts, status = _pedir_a_gemini({
            "contents": contents,
            "systemInstruction": {"parts": [{"text": _system_instruction(vista)}]},
            "tools": TOOLS,
            **_config_de_tools(forzar_respuesta),
        })
        if parts is None:
            # "error" le avisa a chat.js que esto no es una respuesta del modelo.
            self._send_json(200, {"parts": [{"text": _mensaje_de_error(status)}], "error": True})
            return

        self._send_json(200, {"parts": parts})

    def _send_json(self, status: int, payload: dict) -> None:
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(payload).encode("utf-8"))
