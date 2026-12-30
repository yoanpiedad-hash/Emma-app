#!/usr/bin/env python3
"""Banco de casos de Mabel (19/11).

Corre cada caso de casos.json contra la función de prueba (mabel-prueba) con el modo prueba
(header x-mabel-test). No sale ningún WhatsApp. Cada caso usa su propio número 099000NNN, que se
limpia antes y después.

Uso:  MABEL_TEST_KEY=... python3 correr.py [--url URL] [--solo S01,A01] [--tanda ya|D|todas]
Sale con código 1 si falla algún caso de la tanda pedida: si falla, no se publica.

23/11: por defecto corre contra la función de prueba de la BASE DE PRUEBA (emma-prueba). La clave es la de
mabel_ajustes de emma-prueba. Para correrlo contra la base real hay que pasar --real (y tener el ok de Yoan).
Un paso puede traer "comprobante": {"monto": 1090} → se arma al vuelo un comprobante con la fecha y hora de hoy.
"""
import argparse, base64, concurrent.futures as cf, datetime as dt, json, os, re, sys, time, urllib.request

AQUI = os.path.dirname(os.path.abspath(__file__))
URL_PRUEBA = 'https://ctrjlovufdssqgolwnjc.supabase.co/functions/v1/mabel-prueba'  # emma-prueba (base de prueba)
URL_REAL = 'https://ssipaovluukkypsbzboe.supabase.co/functions/v1/mabel-prueba'    # base real: solo con --real y ok de Yoan
REAL = 'ssipaovluukkypsbzboe'


MSG_PAGO_PRUEBA = ('💳 Formas de pago:\n\n🏦 BROU\nTransferencia: Yoan Piedad — 000111222-00001\n\n🔵 OCA BLUE\nTransferencia — Cta. Pesos: 0000001\n\n'
                   '💚 MI DINERO\nTitular Prueba — Cta: 0000000002\n\n💰 Mercado Pago: con 10% de recargo (pedinos el link)')

def post(url, key, body, intentos=2):
    req = urllib.request.Request(url, data=json.dumps(body).encode(), method='POST',
                                 headers={'content-type': 'application/json', 'x-mabel-test': key})
    for i in range(intentos):
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                return json.loads(r.read() or b'{}')
        except urllib.error.HTTPError as e:
            txt = e.read().decode(errors='replace')
            if e.code == 429 and 'tope_pruebas' in txt:  # 18/12: tope diario de gasto de las pruebas: se corta todo
                print('⛔ Tope diario de pruebas alcanzado: ' + txt[:300], flush=True); os._exit(3)
            if i + 1 == intentos: return {'error': f'HTTP {e.code}: {txt[:300]}'}
        except Exception as e:  # corte de red: un reintento
            if i + 1 == intentos: return {'error': str(e)[:300]}
        time.sleep(3)


def dias_viaje():
    hoy = dt.datetime.now(dt.timezone(dt.timedelta(hours=-3))).date()
    return [{'fecha': (hoy + dt.timedelta(days=i)).isoformat(), 'motivo': 'viaje'} for i in range(4)]


def vivo_ahora():
    # '__vivo__' en cfg: botón 🔴 prendido desde hace 30 min (se apaga solo a las 6 h)
    d = dt.datetime.now(dt.timezone.utc) - dt.timedelta(minutes=30)
    return {'desde': d.isoformat().replace('+00:00', 'Z'), 'hasta': (d + dt.timedelta(hours=6)).isoformat().replace('+00:00', 'Z')}


def proximo_sabado():
    hoy = dt.datetime.now(dt.timezone(dt.timedelta(hours=-3))).date()
    return hoy + dt.timedelta(days=(5 - hoy.weekday()) % 7 or 7)


def fechas(c):
    # 24/11: casos con fecha que se vence sola (D03): __SAB_DIA__ / __SAB_ISO__ = el próximo sábado
    sab = proximo_sabado(); t = json.dumps(c, ensure_ascii=False)
    hoy = dt.datetime.now(dt.timezone(dt.timedelta(hours=-3))).date().isoformat()
    ahora = dt.datetime.now(dt.timezone.utc).isoformat().replace('+00:00', 'Z')
    ayer = (dt.datetime.now(dt.timezone(dt.timedelta(hours=-3))).date() - dt.timedelta(days=1)).isoformat()
    # 26/11: los pedidos web "de las 15:00" (__hoy_1500__) pasan a ser de ahora mismo (entre las 6 y las 21), y el plazo
    # esperado (17:00) pasa a ahora + 2 h. Si no, corrido después de las 17 Mabel ve el plazo ya vencido y lo pasa a Yanaina.
    uy = dt.datetime.now(dt.timezone(dt.timedelta(hours=-3))).replace(second=0, microsecond=0)
    if 6 <= uy.hour < 21:
        p2 = uy + dt.timedelta(hours=2)
        t = t.replace('__hoy_1500__', uy.isoformat()).replace('17[:.]00', p2.strftime('%H') + '[:.]' + p2.strftime('%M'))
    man = (dt.datetime.now(dt.timezone(dt.timedelta(hours=-3))).date() + dt.timedelta(days=1)).isoformat()  # 10/12: __MANANA_ISO__
    t = t.replace('__MANANA_ISO__', man)
    m61 = (dt.datetime.now(dt.timezone.utc) + dt.timedelta(minutes=61)).isoformat().replace('+00:00', 'Z')  # 10/12: re-aviso de alertas (1 h)
    t = t.replace('__AHORA_MAS_61__', m61)
    # 10/12: retiros (__HACE3_ISO__ = hace 3 días); 30/12: cualquier número, también con guion (__HACE_10_ISO__)
    hoyD = dt.datetime.now(dt.timezone(dt.timedelta(hours=-3))).date()
    t = re.sub(r'__HACE_?(\d+)_ISO__', lambda m: (hoyD - dt.timedelta(days=int(m.group(1)))).isoformat(), t)
    return json.loads(t.replace('__SAB_DIA__', str(sab.day)).replace('__SAB_ISO__', sab.isoformat()).replace('__HOY_ISO__', hoy).replace('__AYER_ISO__', ayer).replace('__AHORA__', ahora))


def poner(v, tel):
    """23/11 (pedido web): {M1} = modelo de prueba del caso (9 + últimas 3 cifras del número + k), {TEL} = número, __hoy_HHMM__ = hoy a esa hora."""
    if isinstance(v, str):
        hoy = dt.datetime.now(dt.timezone(dt.timedelta(hours=-3))).date().isoformat()
        v = re.sub(r'\{M(\d)\}', lambda m: '9' + tel[-3:] + m.group(1), v).replace('{TEL}', tel[-8:])
        v = re.sub(r'\{([A-Za-z]{1,3}):(\d)\}', lambda m: m.group(1) + tel[-3:] + m.group(2), v)  # {RP:4} = modelo con código de letras (7º valor del stock)
        v = re.sub(r'__fecha_\+(\d+)__', lambda m: (dt.date.fromisoformat(hoy) + dt.timedelta(days=int(m.group(1)))).isoformat(), v)  # hoy + N días (AAAA-MM-DD)
        return re.sub(r'__hoy_(\d\d)(\d\d)__', lambda m: f'{hoy}T{m.group(1)}:{m.group(2)}:00-03:00', v)
    if isinstance(v, list): return [poner(x, tel) for x in v]
    if isinstance(v, dict): return {k: poner(x, tel) for k, x in v.items()}
    return v


def comprobante_hoy(c, tel):
    """23/11: comprobante de prueba con la fecha y hora de ahora (los pedidos web se crean hoy: uno del 19/11 sería anterior al pedido)."""
    import io, tempfile
    sys.path.insert(0, AQUI)
    from hacer_comprobantes import hacer
    ahora = dt.datetime.now(dt.timezone(dt.timedelta(hours=-3))) - dt.timedelta(minutes=int(tel[-2:]) % 50 + int(c.get('min') or 0))  # otra hora por caso: dos casos en paralelo no chocan en el control de repetidos
    with tempfile.NamedTemporaryFile(suffix='.jpg') as f:
        hacer('', int(c['monto']), fecha=ahora.strftime('%d/%m/%Y %H:%M'), oper=str(c.get('oper') or (tel[-3:] + ahora.strftime('%H%M%S') + str(c['monto']))), ruta=f.name)
        return open(f.name, 'rb').read()


# 30/12 (prueba final): lo que el corredor sabe comprobar y mandar. Lo demás queda "no probado" (antes pasaba en verde sin probar nada).
ESPERA_CONOCIDA = {'envia', 'contiene', 'no_contiene', 'herramienta', 'no_herramienta', 'derivado_contiene', 'estados', 'pregunta', 'campos', 'ficha', 'ficha_no',
                   'alertas', 'alertas_no', 'fichas', 'hechos', 'hechos_no', 'cerrado_solo', 'motivos_max', 'avisos_max', 'derivado'}
PASO_CONOCIDO = {'texto', 'cfg', 'ausente', 'previo', 'conv', 'imagen_base64', 'mime', 'derivado', 'repaso', 'esperas', 'cerrar_solos', 'parciales', 'liberados',
                 'alertas', 'retiros', 'buscar', 'eco', 'orden_app', 'fixture', 'mensajes', 'imagen', 'comprobante'}


def no_probado(c):
    """Qué partes del caso este corredor no puede probar (claves de espera o de pasos que no conoce, o casos que se revisan leyendo)."""
    np = []
    if c.get('no_correr'): np.append('marcado no_correr')
    if c.get('revisar'): np.append('se revisa leyendo: ' + str(c['revisar'])[:80])
    np += ['espera.' + k for k in (c.get('espera') or {}) if k not in ESPERA_CONOCIDA]
    np += sorted({'paso.' + k for p in (c.get('pasos') or []) for k in p if k not in PASO_CONOCIDO})
    return np


def correr_caso(c, tel, url, key, ausente):
    c = fechas(c)
    tk = tel[-8:]  # 26/11: __PID2__ = id del pedido 2 del fixture de este número (pb<tel>-2)
    c = json.loads(json.dumps(c, ensure_ascii=False).replace('__PID1__', 'pb' + tk + '-1').replace('__PID2__', 'pb' + tk + '-2'))
    post(url, key, {'tel': tel, 'solo_limpiar': True, 'limpiar': True})
    pasos, ultimo = [], None
    try:
        for p in c['pasos']:
            # 25/11: el vivo sale del botón (vivoEnCurso) y los próximos vivos de Config: por defecto apagados, así la prueba no depende de la real
            # 10/12: formas de pago simuladas con la cuenta inventada de los comprobantes de prueba (la real no va en el repo público)
            cfg = {'mabelAusente': None, 'diasSinSalida': [], 'vivoEnCurso': None, 'proximosVivos': None, 'modoLimpieza': False, 'msgPago': MSG_PAGO_PRUEBA}
            cfg.update({k: (dias_viaje() if v == '__viaje__' else vivo_ahora() if v == '__vivo__' else poner(v, tel)) for k, v in (p.get('cfg') or {}).items()})
            body = {'tel': tel, 'texto': poner(p.get('texto', ''), tel), 'detalle': True, 'cfg': cfg}
            if p.get('ausente'): body['ausente'] = ausente; cfg.pop('mabelAusente', None)
            for k in ('previo', 'conv', 'imagen_base64', 'mime', 'derivado', 'repaso', 'esperas', 'cerrar_solos', 'parciales', 'liberados', 'alertas', 'retiros', 'buscar', 'eco', 'orden_app'):
                if k in p: body[k] = p[k]
            if p.get('fixture'): body['fixture'] = poner(p['fixture'], tel)  # 10/12: fixture en un paso que no es el primero (el pedido aparece después)
            if p.get('mensajes'):  # 10/12: varios mensajes seguidos en el mismo turno (comprobante = {monto, oper?, min?})
                body['mensajes'] = [dict({'texto': poner(m.get('texto', ''), tel)}, **({'imagen_base64': base64.b64encode(comprobante_hoy(m['comprobante'], tel)).decode(), 'mime': 'image/jpeg'} if m.get('comprobante') else {})) for m in p['mensajes']]
            if p.get('imagen'):
                body['imagen_base64'] = base64.b64encode(open(os.path.join(AQUI, 'comprobantes', p['imagen']), 'rb').read()).decode(); body['mime'] = 'image/jpeg'
            if p.get('comprobante'):
                body['imagen_base64'] = base64.b64encode(comprobante_hoy(p['comprobante'], tel)).decode(); body['mime'] = 'image/jpeg'
            if c.get('fixture') and p is c['pasos'][0]: body['fixture'] = poner(c['fixture'], tel)
            r = post(url, key, body, intentos=1); pasos.append(r); ultimo = r  # 23/11: un mensaje no se reintenta (el reintento ve el pedido del primero y falla de mentira)
    finally:
        post(url, key, {'tel': tel, 'solo_limpiar': True, 'limpiar': True})
    return revisar(c, ultimo or {}, pasos)


def revisar(c, r, pasos):
    e, fallas = c.get('espera', {}), []
    if r.get('error') and not r.get('respuesta'): fallas.append('error: ' + str(r['error'])[:160])
    txt = r.get('respuesta') or ''
    if 'envia' in e:
        if e['envia'] and not txt: fallas.append('no mandó mensaje (' + str(r.get('motivo')) + ')')
        if not e['envia'] and txt: fallas.append('mandó mensaje y tenía que callar')
    for pat in e.get('contiene', []):
        if txt and not re.search(pat, txt, re.I): fallas.append(f'falta /{pat}/')
    for pat in e.get('no_contiene', []):
        if txt and re.search(pat, txt): fallas.append(f'no debía decir /{pat}/')
    herr = json.dumps([x.get('registro') for x in pasos], ensure_ascii=False)
    hs = e.get('herramienta', []); hs = [hs] if isinstance(hs, str) else hs  # 30/12: un texto suelto se recorría letra por letra y siempre daba bien
    for h in hs:
        if h not in herr: fallas.append('no usó ' + h)
    nh = e.get('no_herramienta', []); nh = [nh] if isinstance(nh, str) else nh
    for h in nh:
        if f'"{h}"' in herr or f"'{h}'" in herr or f'{h}(' in herr: fallas.append('usó ' + h)
    for pat in e.get('derivado_contiene', []):  # 25/11: el motivo del pendiente que quedó abierto
        if not any(re.search(pat, str(d.get('motivo', '')), re.I) for d in (r.get('derivados') or [])): fallas.append(f'el pendiente no dice /{pat}/')
    # 26/11: estados de los pedidos (por número), pregunta de envío sin contestar, cierre solo, motivos del pendiente
    peds = {str(p.get('num')): p for p in (r.get('pedidos') or [])}
    for n, est in (e.get('estados') or {}).items():
        if (peds.get(n) or {}).get('estado') != est: fallas.append(f'#{n} quedó {(peds.get(n) or {}).get("estado")} y tenía que quedar {est}')
    for n, v in (e.get('pregunta') or {}).items():
        if bool((peds.get(n) or {}).get('preguntaEnvio')) != v: fallas.append(f'#{n}: pregunta sin contestar {"falta" if v else "sigue"}')
    for n, cs in (e.get('campos') or {}).items():  # 9/12: campos del pedido (regex sobre el valor; '' = vacío)
        for k, pat in cs.items():
            v = str((peds.get(n) or {}).get(k) or '')
            if (pat == '' and v) or (pat and not re.search(pat, v, re.I)): fallas.append(f'#{n}.{k} = {v!r} (esperaba /{pat}/)')
    fj = json.dumps(r.get('ficha') or {}, ensure_ascii=False)  # 10/12 (v135): ficha de la clienta (liberaciones)
    for pat in e.get('ficha', []):
        if not re.search(pat, fj, re.I | re.S): fallas.append(f'la ficha no tiene /{pat}/')
    for pat in e.get('ficha_no', []):
        if re.search(pat, fj, re.I | re.S): fallas.append(f'la ficha no debía tener /{pat}/')
    aj = json.dumps(r.get('alertas') or [], ensure_ascii=False)  # 10/12: alertas al equipo (registro de prueba)
    for pat in e.get('alertas', []):
        if not re.search(pat, aj, re.I | re.S): fallas.append(f'las alertas no tienen /{pat}/')
    for pat in e.get('alertas_no', []):
        if re.search(pat, aj, re.I | re.S): fallas.append(f'las alertas no debían tener /{pat}/')
    fz = json.dumps(r.get('fichas') or [], ensure_ascii=False)  # 11/12: fichas del número (vincular: ficha vacía borrada)
    for pat in e.get('fichas', []):
        if not re.search(pat, fz, re.I | re.S): fallas.append(f'las fichas no tienen /{pat}/')
    hj = json.dumps(r.get('hechos') or {}, ensure_ascii=False)  # 10/12: lo que hizo una tarea (retiros)
    for pat in e.get('hechos', []):
        if not re.search(pat, hj, re.I | re.S): fallas.append(f'lo hecho no tiene /{pat}/')
    for pat in e.get('hechos_no', []):
        if re.search(pat, hj, re.I | re.S): fallas.append(f'lo hecho no debía tener /{pat}/')
    if 'cerrado_solo' in e:
        hay = any(d.get('cerradoSolo') for d in (r.get('derivados_todos') or []))
        if hay != e['cerrado_solo']: fallas.append('se cerró solo y no tenía' if hay else 'no se cerró solo')
    if 'motivos_max' in e:
        n = max([len(d.get('motivos') or []) for d in (r.get('derivados') or [])] or [0])
        if n > e['motivos_max']: fallas.append(f'el pendiente tiene {n} motivos (máx {e["motivos_max"]})')
    if 'avisos_max' in e:  # 18/12: cuenta solo el aviso del repaso (lo que Mabel anota al revisar es otra nota)
        n = max([sum(1 for m in (d.get('motivos') or []) if 'después del pase' in str(m.get('motivo') if isinstance(m, dict) else m)) for d in (r.get('derivados') or [])] or [0])
        if n > e['avisos_max']: fallas.append(f'el aviso del repaso se sumó {n} veces (máx {e["avisos_max"]})')
    if 'derivado' in e:
        hay = bool(r.get('derivados'))
        if e['derivado'] and not hay: fallas.append('no dejó pendiente para Yanaina')
        if not e['derivado'] and hay: fallas.append('dejó pendiente para Yanaina y no tenía')
    np = no_probado(c)
    return {'id': c['id'], 'nombre': c['nombre'], 'tanda': c.get('tanda', 'ya'), 'ok': (not fallas) and not np, 'no_probado': np, 'fallas': fallas,
            'respuesta': txt or None, 'motivo': r.get('motivo'), 'silencio': r.get('silencio'),
            'derivados': [d.get('ultimo') or d.get('motivo') for d in (r.get('derivados') or [])]}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--url', default=''); ap.add_argument('--solo', default=''); ap.add_argument('--tanda', default='todas')
    ap.add_argument('--casos', default='casos.json', help='otro archivo de casos (ej. casos-grisal.json)')
    ap.add_argument('--real', action='store_true', help='correr contra la base REAL (solo con ok de Yoan)')
    a = ap.parse_args()
    if not a.url: a.url = URL_REAL if a.real else URL_PRUEBA
    if REAL in a.url and not a.real: sys.exit('Esa URL es de la base REAL: hace falta --real (y el ok de Yoan).')
    print('Corriendo contra', 'la BASE REAL' if REAL in a.url else 'emma-prueba (base de prueba)', '·', a.url)
    key = os.environ.get('MABEL_TEST_KEY') or sys.exit('Falta MABEL_TEST_KEY')
    banco = json.load(open(os.path.join(AQUI, a.casos)))
    banco.setdefault('ausente', json.load(open(os.path.join(AQUI, 'casos.json')))['ausente'])
    casos = [c for c in banco['casos'] if (not a.solo or c['id'] in a.solo.split(',')) and (a.tanda == 'todas' or c.get('tanda', 'ya') == a.tanda)]
    with cf.ThreadPoolExecutor(4) as ex:
        res = list(ex.map(lambda ic: correr_caso(ic[1], '099000%03d' % (100 + ic[0]), a.url, key, banco['ausente']), enumerate(casos)))
    if any(c.get('fixture') for c in casos): post(a.url, key, {'tel': '099000999', 'solo_limpiar': True, 'limpiar': True, 'borrar_live_banco': True})
    for x in res:
        print(('✅' if x['ok'] else '⚪ no probado' if x.get('no_probado') and not x['fallas'] else '❌'), x['id'], f"[{x['tanda']}]", x['nombre'])
        for f in x.get('no_probado') or []: print('     ○ no probado:', f)
        for f in x['fallas']: print('     ·', f)
        print('     →', (x['respuesta'] or f"(no mandó: {x['motivo']})").replace('\n', ' ')[:220])
    ok = sum(x['ok'] for x in res); npr = sum(1 for x in res if x.get('no_probado'))
    print(f'\n{ok}/{len(res)} bien' + (f' · {npr} con partes no probadas' if npr else ''))
    sello = dt.datetime.now().strftime('%Y%m%d-%H%M%S') + '-' + os.path.splitext(os.path.basename(a.casos))[0]  # 18/12: con segundos y archivo, para que dos corridas seguidas no se pisen
    os.makedirs(os.path.join(AQUI, 'resultados'), exist_ok=True)
    json.dump(res, open(os.path.join(AQUI, 'resultados', sello + '.json'), 'w'), ensure_ascii=False, indent=1)
    sys.exit(0 if all(x['ok'] for x in res if x['tanda'] == 'ya' or a.tanda != 'ya') else 1)


if __name__ == '__main__':
    main()
