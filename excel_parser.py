import re
import pandas as pd

CRITERIO_COLS = [f"CRITERIO {i}" for i in range(7)]

def normalize_columns(columns: list) -> list:
    return [re.sub(r'\s+', ' ', str(c)).strip() for c in columns]

def parse_excel(path: str) -> list[dict]:
    df = pd.read_excel(path, header=0, engine='openpyxl')
    df.columns = normalize_columns(df.columns)

    tasks = []
    for _, row in df.iterrows():
        raw_correos = str(row.get('CORREO RESPONSABLE', '') or '')
        correos = [e.strip() for e in raw_correos.split(',') if e.strip()]

        criterios = []
        for col in CRITERIO_COLS:
            if col in df.columns:
                val = row.get(col)
                if pd.notna(val) and str(val).strip():
                    criterios.append(str(val).strip())

        def safe_str(key: str) -> str:
            val = row.get(key, '')
            return str(val).strip() if pd.notna(val) else ''

        tasks.append({
            'cod': int(row['COD. TAREA']) if pd.notna(row.get('COD. TAREA')) else 0,
            'nombre': safe_str('CONTROLES ESPECÍFICOS'),
            'tipo': safe_str('TIPO DE TAREA'),
            'area': safe_str('ÁREA DE CONTROL'),
            'frecuencia': safe_str('FRECUENCIA'),
            'empresa': safe_str('EMPRESA'),
            'sucursal': safe_str('SUCURSAL'),
            'sector': safe_str('SECTOR'),
            'correos': correos,
            'criterios': criterios,
            'metodologia': safe_str('METODOLOGÍA ACTUALIZADA 2026'),
            'premisas': safe_str('PREMISAS'),
            'evidencia_instruc': safe_str('EVIDENCIA'),
        })
    return tasks
