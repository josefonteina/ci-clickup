import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler
from urllib.parse import unquote

import requests

sys.path.insert(0, os.path.dirname(__file__))

from _auth import is_valid_session_cookie

GEMINI_MODEL = "gemini-3.5-flash-lite"
GEMINI_URL = f"https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_MODEL}:generateContent"

PARAGUAY_TZ = timezone(timedelta(hours=-3))


PESTANAS_PANEL = (
    "Las pestanas del panel son EXACTAMENTE estas 7, en este orden -- nunca "
    "describas una inventando contenido, usa solo esto:\n"
    "- Ejecutivo (es la primera y la que se abre por defecto): KPI del % de "
    "cumplimiento del periodo activo, con su variacion en puntos contra el periodo "
    "anterior y un sparkline de los ultimos 12 periodos; cuatro tiles clickeables "
    "(cumplidas, en plazo, vencidas, anomalias); una barra apilada con la "
    "distribucion de estados; un ranking comparativo de empresas (ignora a "
    "proposito los filtros de empresa/sucursal, para poder compararlas entre si); y "
    "'Requiere atencion', el top 10 de pares sucursal+tarea, primero las vencidas "
    "ordenadas por dias de atraso y despues las de peor % de cumplimiento.\n"
    "- Resumen: KPI general de % de cumplimiento, mas un kanban de tareas de baja "
    "frecuencia (Trimestral/Cuatrimestral/Semestral/Anual).\n"
    "- Desglose: % de cumplimiento agrupado por area de control, frecuencia o "
    "codigo de tarea, en graficos de barras.\n"
    "- Evolucion: tabla-heatmap del % de cumplimiento mes a mes. Tiene 4 niveles "
    "encadenados, de clic en clic: 'Por Empresa' (compara todas las empresas entre "
    "si, ignora los filtros de empresa/sucursal) -> 'Por Sucursal' (sucursales de "
    "la empresa elegida) -> 'Por Sector' (sectores de la sucursal elegida) -> "
    "'Por Tarea' (tareas de ese sector, nivel final sin mas drill-down).\n"
    "- Anomalias: listado de criterios del checklist de auditoria marcados con "
    "evidencia (tildados por el auditor porque encontro una anomalia). Los cuatro "
    "rankings (sucursal, area, sector, criterio) se pueden medir en cantidad o en "
    "% de ejecuciones afectadas: la tasa es sobre las tareas EJECUTADAS del grupo, "
    "y es la unica medida comparable entre sucursales de distinto volumen.\n"
    "- Historico: tabla de tareas que se archivaron por no haberse ejecutado "
    "nunca dentro de su periodo (status NO EJECUTADO), con la fecha en que se "
    "archivaron. Es un registro de que se archivo y cuando, NO una tendencia ni "
    "un grafico de cumplimiento -- no la confundas con Evolucion.\n"
    "- Calidad: los registros mal cargados, no las anomalias. Cruza el campo "
    "'5 RESULTADO' contra el checklist CRITERIOS y lista cinco problemas: declara "
    "CON ANOMALIAS sin ningun criterio tildado (la anomalia no se ve en el panel), "
    "anomalia con el criterio tildado pero la evidencia en 0 (no dice cuanta se "
    "reviso), "
    "declara SIN ANOMALIAS con un criterio tildado (contradice al auditor), cerrada "
    "sin cargar 5 RESULTADO, y sin responsable asignado. Cubre el periodo en "
    "pantalla, igual que el resto del panel, y NO afecta el % ni las anomalias.\n"
    "El periodo se elige con una de 6 ventanas de tiempo (dia, semana, quincena, "
    "mes, trimestre, anio) mas una fecha ancla. El % de cada ventana solo cuenta "
    "las frecuencias cuyo periodo completo cabe dentro de ella (dia = solo Diario; "
    "semana = Diario y Semanal; y asi hasta anio, que incluye todas); S/necesidad "
    "nunca entra al %."
)

# Valores validos de la vista activa. Tienen que seguir a VENTANAS/TABS/AGRUPACIONES/
# MODOS_EVOLUCION de panel/js/state.js: el bug del 2026-08-21 fue justamente que el chat quedo
# con la lista vieja de 4 ventanas y 5 pestanas cuando el panel ya tenia 6 de cada una (hay un
# test que compara ambas listas).
_VENTANAS_VALIDAS = ("dia", "semana", "quincena", "mes", "trimestre", "anio")
_TABS_VALIDAS = ("ejecutivo", "resumen", "desglose", "evolucion", "anomalias", "historico", "calidad")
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
        "contar sobre eso da un numero incorrecto si hay mas -- y get_historico solo para la "
        "pestaña Historico (tareas archivadas por NO EJECUTADO), que es un dato distinto del "
        "cumplimiento o la evolucion. "
        "(2) preguntas sobre como usar el panel (que "
        "significa una frecuencia, como filtrar, que pestanas hay y que muestra "
        "cada una) -- respondelas directo, sin necesitar ninguna tool, basandote "
        f"UNICAMENTE en esta descripcion real de las pestanas:\n{PESTANAS_PANEL}\n"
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
_RESPONSABLE_PROP = {"type": "string", "description": "Nombre exacto del auditor responsable (ver listar_valores)"}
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
                        "responsable": _RESPONSABLE_PROP,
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
                        "responsable": _RESPONSABLE_PROP,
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
                        "responsable": _RESPONSABLE_PROP,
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
                        "responsable": _RESPONSABLE_PROP,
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
                        "campo": {"type": "string", "enum": ["sucursal", "area", "sector_lista", "criterio"]},
                        "empresa": {"type": "string"},
                        "sucursal": {"type": "string"},
                        "area": {"type": "string"},
                        "responsable": _RESPONSABLE_PROP,
                        "anio": {"type": "integer"},
                        "mes": {"type": "integer", "description": "1-12. Si se omite, trae anomalias de todo el anio."},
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
                        "responsable": _RESPONSABLE_PROP,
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
                "name": "get_historico",
                "description": (
                    "Consulta la pestaña Historico: tareas Diario/Semanal/Quincenal/Mensual que se "
                    "archivaron (status NO EJECUTADO) por no haberse ejecutado nunca dentro de su "
                    "periodo, con la fecha en que se archivaron. No es cumplimiento ni evolucion."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "empresa": {"type": "string"},
                        "sucursal": {"type": "string"},
                        "anio": {"type": "integer", "description": "Anio en que se archivo (no el anio de la tarea)."},
                        "mes": {"type": "integer", "description": "1-12, mes en que se archivo. Si se omite, trae todo el anio."},
                    },
                    "required": [],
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
                        "campo": {"type": "string", "enum": ["empresa", "sucursal", "sector_lista", "cod"]},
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
                            "enum": ["empresa", "sucursal", "area", "frecuencia", "cod", "responsable", "tipo"],
                            "description": "'tipo' es el tipo de tarea: CAMPO, ANALISIS u OPERATIVA.",
                        },
                        "empresa": {
                            "type": "string",
                            "description": "Opcional, solo tiene efecto si campo='sucursal' -- acota la lista a las sucursales de esa empresa en vez de mezclar las de todas.",
                        },
                    },
                    "required": ["campo"],
                },
            },
        ]
    }
]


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
        if not contents:
            self._send_json(400, {"error": "Falta 'contents'"})
            return

        try:
            resp = requests.post(
                GEMINI_URL,
                headers={"x-goog-api-key": os.environ["GEMINI_API_KEY"]},
                json={
                    "contents": contents,
                    "systemInstruction": {"parts": [{"text": _system_instruction(vista)}]},
                    "tools": TOOLS,
                },
                timeout=30,
            )
            resp.raise_for_status()
            parts = resp.json()["candidates"][0]["content"]["parts"]
        except Exception as e:
            status = getattr(getattr(e, "response", None), "status_code", None)
            reason = getattr(getattr(e, "response", None), "reason", "")
            body_text = getattr(getattr(e, "response", None), "text", "")
            print(
                f"[chat.py] error llamando a Gemini: {type(e).__name__} status={status} reason={reason} body={body_text[:500]}",
                file=sys.stderr,
            )
            if status == 429:
                mensaje = "Se alcanzó el límite de uso gratis de Gemini por ahora — esperá un minuto y volvé a preguntar."
            else:
                mensaje = "No pude responder, proba de nuevo en un momento."
            self._send_json(200, {"parts": [{"text": mensaje}]})
            return

        self._send_json(200, {"parts": parts})

    def _send_json(self, status: int, payload: dict) -> None:
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(payload).encode("utf-8"))
