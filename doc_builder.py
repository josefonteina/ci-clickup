import re

EMPRESA_TO_KEY = {
    "APOLO IMPORT SA": "GRUPO APOLO",
    "NEOMARKET SA": "BOX",
    "DUCHEFF SA": "GRUPO APOLO",
    "LOGIPAR SA": "GRUPO APOLO",
    "DON JOSE AGROGANADERA SA": "GRUPO APOLO",
    "TRENTINO SA": "GRUPO APOLO",
    "CASAGRANDE SA": "GRUPO APOLO",
    "BETANZOS SA": "GRUPO APOLO",
    "SANTA MONICA SA": "GRUPO APOLO",
    "TIEAGRI SA": "GRUPO APOLO",
    "COTA SA": "GRUPO APOLO",
    "MONTA SA": "GRUPO APOLO",
    "EMPOWER SA": "GRUPO APOLO",
    "SINERGIS SA": "GRUPO APOLO",
    "GREENPOINT SA": "GRUPO APOLO",
}

KNOWN_MARKERS = ["GRUPO APOLO", "LOS JARDINES", "BOX"]

def extract_company_section(text: str, company_key: str) -> str:
    if not text or not isinstance(text, str):
        return ""

    marker_pattern = '|'.join(re.escape(m) for m in KNOWN_MARKERS)
    header_re = re.compile(
        rf'(?:(?:{marker_pattern})(?:\s*-\s*(?:{marker_pattern}))*)\s*:',
        re.IGNORECASE
    )

    matches = list(header_re.finditer(text))
    if not matches:
        return text.strip()

    result = []
    for i, match in enumerate(matches):
        header = match.group(0).rstrip(':').strip().upper()
        start = match.end()
        end = matches[i + 1].start() if i + 1 < len(matches) else len(text)
        content = text[start:end].strip()
        if company_key.upper() in header:
            result.append(content)

    return '\n\n'.join(result)

def build_doc_content(task: dict, empresa: str) -> str:
    company_key = EMPRESA_TO_KEY.get(empresa, empresa)

    metodologia = extract_company_section(task.get('metodologia', ''), company_key)
    premisas = extract_company_section(task.get('premisas', ''), company_key)
    evidencia = extract_company_section(task.get('evidencia_instruc', ''), company_key)

    placeholder = "_Sin información registrada_"

    lines = [
        f"# Tarea {task['cod']}: {task['nombre']}",
        "",
        "## Metodología",
        metodologia or placeholder,
        "",
        "## Premisas (definición de criterios)",
        premisas or placeholder,
        "",
        "## Evidencia requerida",
        evidencia or placeholder,
    ]
    return '\n'.join(lines)
