#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""gen_voicevox.py — озвучка слов и примеров через локальный VOICEVOX (http://127.0.0.1:50021).

Работает отдельно от браузера: кладёт готовые записи в audio/ и обновляет audio/manifest.json в формате player.js
(одна запись на подборку + таймкоды t0/t1 каждой реплики). Нужен Python 3.8+, сторонних пакетов не требуется.

Запуск из папки приложения (на Windows вместо python3 — py или python):
  python3 tools/gen_voicevox.py --list-speakers                 список голосов (id и стиль)
  python3 tools/gen_voicevox.py --lesson 1 --dry                только показать, что будет озвучено
  python3 tools/gen_voicevox.py --lesson 1                      слова Урока 1  -> audio/vocab-1.wav, audio/vocab-1-p2.wav ...
  python3 tools/gen_voicevox.py --lesson 1 --kind examples      примеры к словам Урока 1 -> audio/vocabex-1-p1.wav ...
  python3 tools/gen_voicevox.py --lesson 1-3 --kind all --speakers 8,3 --format mp3
  python3 tools/gen_voicevox.py --lesson 1-23 --kind stories    истории глав: голос каждой реплики — по персонажу из tools/voicevox-cast.json

Параметры:
  --lesson N | 1,3,5-7 | all     уроки (0 = введение). Обязательный.
  --kind vocab|examples|stories|sentences|words|everything|all
                                 слова / примеры из data-vocab-meta.js / истории глав (story-N, номер = глава 1-23) / всё сразу
                                 (по умолчанию vocab)
  --speaker ID | --speakers A,B  один голос или несколько (реплики идут по очереди A, B, A, B...) для слов и примеров.
                                 Без ключа берутся defaults из voicevox-cast.json (иначе 8). Истории всегда озвучиваются по cast.
  --cast ФАЙЛ                    таблица голосов персонажей (по умолчанию tools/voicevox-cast.json)
  --speed 1.0                    speedScale VOICEVOX (0.5-2.0)
  --pause 0.5                    тишина между репликами в файле, сек
  --chunk 24                     реплик в одной подборке (как в плеере)
  --no-rest                      для слов: только первые 24 (встроенная подборка плеера vocab-N), без «частей»
  --examples-text kana|kanji     примеры: озвучивать по чтениям (kana, надёжнее) или по написанию (kanji)
  --format wav|mp3|ogg           mp3/ogg нужен ffmpeg в PATH; для iPhone/Safari берите mp3. По умолчанию wav
  --host URL                     адрес движка (по умолчанию http://127.0.0.1:50021)
  --force                        пересоздать даже существующие файлы
Уже озвученные фразы лежат в tools/.voicevox-cache/ и повторно не синтезируются; подборка с тем же набором фраз,
голосом и настройками и существующим файлом пропускается.
"""
import argparse, hashlib, json, os, re, shutil, struct, subprocess, sys, time
import urllib.error, urllib.parse, urllib.request

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
AUDIO = os.path.join(ROOT, 'audio')
CACHE = os.path.join(HERE, '.voicevox-cache')
MF = os.path.join(AUDIO, 'manifest.json')

# ситуации плеера (player.js, SIT): к какой подборке по теме привязать «свои» записи
THEME = {'meet': [0, 1, 7], 'food': [2, 20], 'city': [4, 11, 19], 'fun': [5, 8, 9], 'fest': [3, 6, 14, 22],
         'work': [10, 12, 16], 'travel': [13, 15, 21, 23], 'polite': [17, 18]}


def theme_of(n):
    for k, v in THEME.items():
        if n in v:
            return k
    return 'custom'


def sha(s):
    return hashlib.sha1(s.encode('utf-8')).hexdigest()


def parse_args():
    p = argparse.ArgumentParser(description='Озвучка слов и примеров через локальный VOICEVOX', formatter_class=argparse.RawDescriptionHelpFormatter,
                                epilog='Подробности — в начале файла.')
    p.add_argument('--lesson'); p.add_argument('--kind', default='vocab', choices=['vocab', 'examples', 'stories', 'sentences', 'words', 'everything', 'all'])
    p.add_argument('--speaker'); p.add_argument('--speakers')
    p.add_argument('--speed', type=float, default=1.0); p.add_argument('--pause', type=float, default=0.5)
    p.add_argument('--chunk', type=int, default=24); p.add_argument('--no-rest', action='store_true')
    p.add_argument('--examples-text', default='kana', choices=['kana', 'kanji'])
    p.add_argument('--format', default='wav', choices=['wav', 'mp3', 'ogg'])
    p.add_argument('--host', default='http://127.0.0.1:50021')
    p.add_argument('--force', action='store_true'); p.add_argument('--dry', action='store_true')
    p.add_argument('--list-speakers', action='store_true')
    p.add_argument('--cast', default=os.path.join(HERE, 'voicevox-cast.json'))
    return p.parse_args()


A = parse_args()
HOST = A.host.rstrip('/')
try:
    CLI_SPK = [int(x) for x in str(A.speakers or A.speaker).split(',') if x.strip() != ''] if (A.speakers or A.speaker) else None
except ValueError:
    CLI_SPK = []
SPEED, PAUSE, CHUNK = A.speed, A.pause, max(1, A.chunk)


# ---------- персонажи приложения (app.js: CAST, gHash, gCastPick, GSEQ) ----------
CAST = [('yuki', 'f'), ('ken', 'm'), ('haru', 'f'), ('sota', 'f'), ('baba', 'f'), ('jiji', 'm'), ('misaki', 'f'), ('take', 'm')]
GSEQ = [0, 1, 0, 1, 2, 1, 0, 2]


def g_hash(s):
    h = 0
    for ch in str(s):
        h = (h * 31 + ord(ch)) & 0xFFFFFFFF                                 # как (h * 31 + charCodeAt) | 0
    if h >= 0x80000000:
        h -= 0x100000000
    return abs(h)


def g_cast_pick(key):
    h = g_hash(key)
    a = CAST[h % len(CAST)]
    other = [x for x in CAST if x[1] != a[1]]
    b = other[(h >> 3) % len(other)]
    rest = [x for x in CAST if x is not a and x is not b]
    c = rest[(h >> 5) % len(rest)]
    return [a, b, c]


def load_cfg():
    if not os.path.exists(A.cast):
        return {}
    try:
        return json.load(open(A.cast, encoding='utf-8'))
    except Exception as e:                                                  # noqa: BLE001
        raise RuntimeError('не удалось прочитать %s: %s' % (A.cast, e))


CFG = load_cfg()


def cast_speaker(cid):
    v = (CFG.get('cast') or {}).get(cid)
    if v is None:
        raise RuntimeError('в %s нет голоса для персонажа «%s» (раздел cast)' % (os.path.basename(A.cast), cid))
    return int(v)


def default_spk(kind):
    if CLI_SPK:
        return CLI_SPK
    d = (CFG.get('defaults') or {}).get(kind)
    if d:
        return [int(x) for x in (d if isinstance(d, list) else [d])]
    return [8]


def read_file(name):
    f = os.path.join(ROOT, name)
    return open(f, encoding='utf-8').read() if os.path.exists(f) else ''


def load_stories():
    src = read_file('data-grammar.js')
    k = src.find('var GSTORIES = ')
    if k < 0:
        return []
    return json.JSONDecoder().raw_decode(src[k + len('var GSTORIES = '):])[0]


# ---------- данные приложения ----------
def load_data():
    """data-vocab.js — это `var VOCAB = {...};` (чистый JSON); data-vocab-meta.js разбираем регулярным выражением."""
    def read(name):
        f = os.path.join(ROOT, name)
        return open(f, encoding='utf-8').read() if os.path.exists(f) else ''
    src = read('data-vocab.js')
    i = src.index('var VOCAB'); a = src.index('{', i); b = src.rindex('}')
    vocab = json.loads(src[a:b + 1])
    meta = {}
    S = r'"((?:[^"\\]|\\.)*)"'
    rx = re.compile(S + r'\s*:\s*\{\s*pos\s*:\s*' + S + r'\s*,\s*exJp\s*:\s*' + S + r'\s*,\s*exRu\s*:\s*' + S + r'\s*\}')
    un = lambda s: json.loads('"' + s + '"')
    for m in rx.finditer(read('data-vocab-meta.js')):
        meta[un(m.group(1))] = {'pos': un(m.group(2)), 'exJp': un(m.group(3)), 'exRu': un(m.group(4))}
    return vocab, meta


def parse_lessons(s):
    if not s:
        return None
    if s == 'all':
        return list(range(24))
    out = set()
    for part in s.split(','):
        m = re.fullmatch(r'\s*(\d+)(?:-(\d+))?\s*', part)
        if not m:
            continue
        a = int(m.group(1)); b = int(m.group(2)) if m.group(2) else a
        out.update(range(a, b + 1))
    return sorted(n for n in out if 0 <= n <= 23)


# ---------- тексты для синтеза ----------
def tts_vocab(jp, reading):
    """Как в приложении: чтение, первое из «a/b», без ~ … и пометок вроде （～を）."""
    t = (reading or jp or '').split('/')[0]
    t = re.sub(r'[（(][^）)]*[～〜][^）)]*[）)]', '', t)
    t = re.sub(r'[（）()]', '', t)
    t = re.sub(r'[～〜….＋]', '', t).strip()
    if not t:
        t = re.sub(r'[～〜（）()….＋]', '', jp or '').strip()
    return t


def ex_tokens(s):
    return [t.split(':') for t in (s or '').split()]


def ex_plain(s):
    return ''.join(t[0] for t in ex_tokens(s))


def ex_speak(s, mode):
    r = ''.join(t[0] if mode == 'kanji' else (t[1] if len(t) > 1 and t[1] else t[0]) for t in ex_tokens(s))
    return re.sub(r'[「」]', '', r)


# ---------- подборки ----------
def plan_tracks(vocab, meta, lessons):
    out = []
    STORIES = load_stories() if A.kind in ('stories', 'all') else []
    for L in lessons:
        words = [{'jp': e[1], 'reading': e[2], 'ru': e[3]} for e in vocab['entries'] if e[0] == L]
        label = 'Урок %d' % L if L else 'Введение'

        def mk(id_, lst, title, builtin):
            sp = default_spk('vocab')
            return {'id': id_, 'builtin': builtin, 'title': title, 'kind': 'vocab', 'theme': theme_of(L), 'sub': 'лексика урока',
                    'segs': [{'text': tts_vocab(w['jp'], w['reading']), 'spk': sp[i % len(sp)], 'jp': w['jp'], 'ru': w['ru'],
                              'rd': w['reading'] if w['reading'] != w['jp'] else ''} for i, w in enumerate(lst)]}
        if A.kind in ('vocab', 'all') and words:
            out.append(mk('vocab-%d' % L, words[:24], label + ' · Слова', True))      # совпадает со встроенной подборкой плеера
            if not A.no_rest:
                p = 2
                for i in range(24, len(words), CHUNK):
                    out.append(mk('vocab-%d-p%d' % (L, p), words[i:i + CHUNK], '%s · Слова (часть %d)' % (label, p), False)); p += 1
        if A.kind in ('examples', 'all'):
            ex = [(w, meta.get(w['jp'] + '|' + w['reading'])) for w in words]
            ex = [(w, m) for w, m in ex if m and m.get('exJp')]
            parts = -(-len(ex) // CHUNK)
            sp = default_spk('examples')
            for p, i in enumerate(range(0, len(ex), CHUNK), 1):
                out.append({'id': 'vocabex-%d-p%d' % (L, p), 'builtin': False, 'kind': 'ex', 'theme': theme_of(L), 'sub': 'примеры к словам',
                            'title': '%s · Примеры слов (%d/%d)' % (label, p, parts),
                            'segs': [{'text': ex_speak(m['exJp'], A.examples_text), 'spk': sp[j % len(sp)], 'jp': ex_plain(m['exJp']), 'ru': m.get('exRu', ''), 'label': w['jp']}
                                     for j, (w, m) in enumerate(ex[i:i + CHUNK])]})
        if A.kind in ('stories', 'all') and 1 <= L <= len(STORIES):
            st = STORIES[L - 1]
            cs = g_cast_pick('%d-s' % (L - 1))                              # как gCastPick(gq.c + '-s') в gpStoryRead
            segs = []
            for i, r in enumerate(st['s']):
                cid = cs[GSEQ[i % len(GSEQ)] % len(cs)][0]
                segs.append({'text': ex_speak(r[0], 'kana'), 'spk': cast_speaker(cid), 'who': cid, 'jp': ex_plain(r[0]), 'ru': r[1]})
            out.append({'id': 'story-%d' % L, 'builtin': True, 'kind': 'story', 'theme': theme_of(L), 'sub': '', 'title': 'Глава %d · %s' % (L, st.get('t', '')), 'segs': segs})
    return [t for t in out if t['segs']]


# ---------- VOICEVOX ----------
def api(path, data=None, tries=3, as_json=True):
    last = None
    for i in range(tries):
        try:
            req = urllib.request.Request(HOST + path, data=data if data is not None else None, method='POST' if data is not None else 'GET',
                                         headers={'Content-Type': 'application/json'} if data else {})
            with urllib.request.urlopen(req, timeout=120) as r:
                body = r.read()
            return json.loads(body.decode('utf-8')) if as_json else body
        except urllib.error.HTTPError as e:
            last = RuntimeError('HTTP %s %s' % (e.code, e.read()[:120].decode('utf-8', 'replace')))
        except Exception as e:                                              # noqa: BLE001 — сеть/таймаут
            last = e
        time.sleep(0.4 * (i + 1))
    raise last


def synth(text, speaker):
    q = api('/audio_query?speaker=%d&text=%s' % (speaker, urllib.parse.quote(text)), data=b'')
    q['speedScale'] = SPEED; q['outputSamplingRate'] = 24000; q['outputStereo'] = False
    return api('/synthesis?speaker=%d' % speaker, data=json.dumps(q).encode('utf-8'), as_json=False)


def clip(text, speaker):
    f = os.path.join(CACHE, sha('%d|%s|%s' % (speaker, SPEED, text))[:20] + '.wav')
    if not A.force and os.path.exists(f):
        return open(f, 'rb').read(), True
    buf = synth(text, speaker)
    with open(f, 'wb') as fh:
        fh.write(buf)
    return buf, False


# ---------- WAV ----------
def parse_wav(b):
    if len(b) < 44 or b[0:4] != b'RIFF' or b[8:12] != b'WAVE':
        raise RuntimeError('ответ движка — не WAV')
    o, fmt, data = 12, None, None
    while o + 8 <= len(b):
        cid = b[o:o + 4]; n = struct.unpack_from('<I', b, o + 4)[0]; s = o + 8
        if cid == b'fmt ':
            tag, ch, rate, _, _, bits = struct.unpack_from('<HHIIHH', b, s)
            fmt = (tag, ch, rate, bits)
        if cid == b'data':
            data = b[s:s + n]
            break
        o = s + n + (n & 1)
    if not fmt or data is None:
        raise RuntimeError('в WAV нет fmt/data')
    if fmt[0] != 1 or fmt[1] != 1 or fmt[3] != 16:
        raise RuntimeError('ожидался WAV PCM 16 бит, моно')
    return fmt[2], data


def make_wav(rate, pcm):
    h = b'RIFF' + struct.pack('<I', 36 + len(pcm)) + b'WAVEfmt ' + struct.pack('<IHHIIHH', 16, 1, 1, rate, rate * 2, 2, 16) + b'data' + struct.pack('<I', len(pcm))
    return h + pcm


def silence(rate, sec):
    return b'\x00\x00' * int(round(rate * max(0.0, sec)))


# ---------- манифест ----------
def read_manifest():
    try:
        m = json.load(open(MF, encoding='utf-8'))
        if isinstance(m, dict) and isinstance(m.get('tracks'), list):
            return m
    except Exception:                                                       # noqa: BLE001
        pass
    return {'tracks': []}


def num(x):
    x = round(x, 3)
    return int(x) if x == int(x) else x


def dumps(o):
    return json.dumps(o, ensure_ascii=False, separators=(',', ':'))


def safe_write(path, text):
    tmp = path + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        f.write(text)
    for _ in range(10):                                                     # Windows: антивирус/редактор/сервер могут на миг держать файл
        try:
            os.replace(tmp, path); return
        except PermissionError:
            time.sleep(0.5)
    try:                                                                    # запасной путь: записать прямо в файл
        with open(path, 'w', encoding='utf-8') as f:
            f.write(text)
        os.remove(tmp)
    except PermissionError as e:
        raise RuntimeError('не удаётся записать %s (доступ запрещён). Закройте программы, где он открыт (редактор, превью, локальный сервер), '
                           'снимите «Только чтение» (attrib -R) и запустите команду снова — готовые клипы берутся из кэша. %s' % (path, e))


def write_manifest(m):
    rows = []
    for t in m['tracks']:
        rest = {k: v for k, v in t.items() if k != 'segs'}
        rows.append('    {' + dumps(rest)[1:-1] + ',\n      "segs": [\n' + ',\n'.join('        ' + dumps(s) for s in t['segs']) + '\n      ]}')
    safe_write(MF, '{\n  "tracks": [\n' + ',\n'.join(rows) + '\n  ]\n}\n')


# ---------- отдельные предложения (грамматика: уровни, аудирование, истории по строкам) ----------
GFILES = ['GR', 'GX', 'GX2', 'GX3', 'GX4', 'GX5', 'GX6', 'GX7', 'GX8', 'GV', 'GV2', 'GV3', 'GV4', 'GSTORIES']


def load_gvars():
    src = read_file('data-grammar.js'); dec = json.JSONDecoder(); out = {}
    for name in GFILES:
        k = src.find('var %s = ' % name)
        if k < 0:
            continue
        try:
            out[name] = dec.raw_decode(src[k + len('var %s = ' % name):])[0]
        except ValueError:
            print('⚠ %s в data-grammar.js не разобран — пропускаю' % name)
    return out


SENT_END = re.compile(r'[。？！?!]$')


def walk_sentences(v, acc):
    """Любой список, где за строкой-предложением (токены «слово:чтение», в конце 。？！) идёт строка-перевод."""
    if isinstance(v, list):
        for i in range(len(v) - 1):
            a, b = v[i], v[i + 1]
            if isinstance(a, str) and isinstance(b, str) and SENT_END.search(a.strip()) and re.search(r'[\u3040-\u30ff\u4e00-\u9fff]', a):
                acc.append(a)
        for x in v:
            walk_sentences(x, acc)
    elif isinstance(v, dict):
        for x in v.values():
            walk_sentences(x, acc)



# ---------- тексты, зашитые в app.js: диалоги мини-уроков (GREG) и фразы историй «Мастер» (MST_FR) ----------
NAMEMAP = {'ゆき': 'yuki', 'けん': 'ken', 'おじいさん': 'jiji'}               # как в app.js: кто говорит в диалоге мини-урока
KANA_RX = re.compile(r'[\u3040-\u30ff\u4e00-\u9fff]')


def _block(src, start, end_rx):
    i = src.find(start)
    if i < 0:
        return ''
    m = re.compile(end_rx, re.M).search(src, i + len(start))
    return src[i:m.start()] if m else src[i:]


def app_strings():
    """[(plain, who, text)]. plain — ровно то, что app.js отдаёт в speakWait; text — что синтезировать."""
    f = os.path.join(ROOT, 'app.js')
    if not os.path.exists(f):
        return []
    src = open(f, encoding='utf-8').read()
    out = []
    greg = _block(src, 'var GREG = [', r'^\];')
    for m in re.finditer(r"\[\s*'([^'\\：\n]{1,12})：([^'\\\n]*)'\s*,\s*'[^'\\\n]*'\s*\]", greg):
        name, jp = m.group(1), m.group(2)
        plain = re.sub(r'[【】]', '', jp).strip()
        if plain and KANA_RX.search(plain):
            who = NAMEMAP.get(name) or CAST[g_hash(plain) % len(CAST)][0]
            out.append((plain, who, plain.replace('「', '').replace('」', '')))
    mst = _block(src, 'var MST_FR = {', r'^\};')
    for m in re.finditer(r"'([^'\\\n]*)'", mst):
        t = m.group(1)
        if '{m}' in t or not KANA_RX.search(t):
            continue
        parts = t.split('{X}') if '{X}' in t else [t]
        for piece in parts:
            piece = piece.strip()
            if piece and KANA_RX.search(piece):
                for who in ('yuki', 'ken'):
                    out.append((piece, who, piece.replace('「', '').replace('」', '')))
    return out


def plan_sentences():
    """[{plain, text, who, spk, key}]. Голос по правилам приложения: у каждого предложения — «свой» (CAST[gHash % 8]);
    у строк историй — ещё и голос по сценарию истории (gCastPick + GSEQ)."""
    G = load_gvars(); raw = []
    for name, v in G.items():
        walk_sentences(v, raw)
    by_plain = {}
    for a in raw:
        plain = ex_plain(a)
        by_plain.setdefault(plain, a)
    need = {}                                                               # (plain, who) -> текст для синтеза
    for plain, a in by_plain.items():
        who = CAST[g_hash(plain) % len(CAST)][0]
        need[(plain, who)] = ex_speak(a, 'kana')
    for n, st in enumerate(G.get('GSTORIES', [])):
        cs = g_cast_pick('%d-s' % n)
        for i, r in enumerate(st['s']):
            who = cs[GSEQ[i % len(GSEQ)] % len(cs)][0]
            need[(ex_plain(r[0]), who)] = ex_speak(r[0], 'kana')
    for plain, who, text in app_strings():
        need.setdefault((plain, who), text)
    # коллизии gHash у разных предложений: такие не кладём в индекс (приложение прочитает их голосом браузера)
    seen = {}
    for plain, who in need:
        seen.setdefault(g_hash(plain), set()).add(plain)
    clash = {h for h, ps in seen.items() if len(ps) > 1}
    if clash:
        print('⚠ коллизий gHash: %d — эти предложения без файлов' % len(clash))
    out = []
    for (plain, who), text in sorted(need.items(), key=lambda kv: (kv[0][0], kv[0][1])):
        if g_hash(plain) in clash:
            continue
        out.append({'plain': plain, 'text': text, 'who': who, 'spk': cast_speaker(who), 'key': '%d.%s' % (g_hash(plain), who)})
    return out


def encode_clip(pcm, rate, out, fmt):
    wav = make_wav(rate, pcm + silence(rate, 0.12))                         # небольшой «хвост», чтобы декодер не съел конец
    if fmt == 'wav':
        with open(out, 'wb') as f:
            f.write(wav)
        return
    tmp = out + '.tmp.wav'
    with open(tmp, 'wb') as f:
        f.write(wav)
    codec = ['-codec:a', 'libmp3lame', '-q:a', '4'] if fmt == 'mp3' else ['-codec:a', 'libvorbis', '-q:a', '3']
    r = subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', tmp] + codec + [out], capture_output=True)
    os.remove(tmp)
    if r.returncode != 0:
        raise RuntimeError('ffmpeg: ' + r.stderr.decode('utf-8', 'replace')[:200])


def mora_timing(text, speaker):
    """Тайминги мор из audio_query: (начало речи, [длительности мор в секундах]); пауза добавляется к предыдущей море."""
    q = api('/audio_query?speaker=%d&text=%s' % (speaker, urllib.parse.quote(text)), data=b'')
    sp = SPEED or 1.0; ps = q.get('pauseLengthScale', 1.0) or 1.0
    t0 = (q.get('prePhonemeLength', 0.1) or 0) / sp; d = []
    for ph in q.get('accent_phrases', []):
        for m in ph.get('moras', []):
            d.append(((m.get('consonant_length') or 0) + (m.get('vowel_length') or 0)) / sp)
        pm = ph.get('pause_mora')
        if pm and d:
            d[-1] += (pm.get('vowel_length') or 0) * ps / sp
    return t0, d


def pack_timing(t0, d):
    """'начало|д1,д2,…' в сотых долях секунды; границы округляются накопленно, чтобы ошибка не копилась."""
    acc, prev, out = t0, int(round(t0 * 100)), []
    for x in d:
        acc += x; b = int(round(acc * 100)); out.append(str(max(1, b - prev))); prev = b
    return '%d|%s' % (int(round(t0 * 100)), ','.join(out))


def run_clip_set(plan, subdir, idx_name, what, idx_ver=1, moras=False):
    if not plan:
        print('Нечего озвучивать (%s).' % what); return 0
    used = sorted({s['spk'] for s in plan})
    print('Клипов (%s): %d, голоса: %s, формат: %s' % (what, len(plan), ','.join(map(str, used)), A.format))
    if A.dry:
        for s in plan[:12]:
            print('   [%s/%s] %s   <- %s' % (s['spk'], s.get('who', '-'), s['text'], s.get('plain', s['text'])))
        print('   ...'); return 0
    try:
        ver = api('/version', tries=1); names = {}
        for sp in api('/speakers', tries=1):
            for st in sp['styles']:
                names[st['id']] = sp['name']
    except Exception as e:                                                  # noqa: BLE001
        print('\n✗ VOICEVOX не отвечает на %s (%s). Запустите VOICEVOX и повторите.' % (HOST, e)); return 1
    missing = [i for i in used if i not in names]
    if missing:
        print('\n✗ В вашем движке нет голосов с id: %s (см. --list-speakers и %s).' % (', '.join(map(str, missing)), os.path.basename(A.cast))); return 1
    credit = 'VOICEVOX:' + '、'.join(dict.fromkeys(names[i] for i in used))
    print('VOICEVOX %s · %s' % (ver, credit))
    fmt = A.format
    if fmt != 'wav' and not shutil.which('ffmpeg'):
        print('⚠ ffmpeg не найден — сохраняю в WAV.'); fmt = 'wav'
    sdir = os.path.join(AUDIO, subdir); os.makedirs(sdir, exist_ok=True); os.makedirs(CACHE, exist_ok=True)
    IDX = os.path.join(AUDIO, idx_name); idx = {'v': idx_ver, 'fmt': fmt, 'credit': credit, 'h': {}}
    if os.path.exists(IDX) and not A.force:
        try:
            old = json.load(open(IDX, encoding='utf-8'))
            if isinstance(old.get('h'), dict) and old.get('v', 1) == idx_ver:   # индекс другого формата начинаем заново (клипы берутся из кэша)
                idx['h'] = old['h']
        except Exception:                                                   # noqa: BLE001
            pass

    def save():
        rows = ',\n'.join('    %s:%s' % (dumps(k), dumps(v)) for k, v in sorted(idx['h'].items()))
        if moras:
            keep = set(idx['h'].values()); rows2 = ',\n'.join('    %s:%s' % (dumps(k), dumps(v)) for k, v in sorted(mdb['m'].items()) if k in keep)
            safe_write(MP, '{\n  "v": 1,\n  "m": {\n%s\n  }\n}\n' % rows2)
        safe_write(IDX, '{\n  "v": %d,\n  "fmt": %s,\n  "credit": %s,\n  "h": {\n%s\n  }\n}\n' % (idx_ver, dumps(fmt), dumps(credit), rows))

    MP = os.path.join(AUDIO, 'moras.json'); mdb = {'v': 1, 'm': {}}
    if moras and os.path.exists(MP) and not A.force:
        try:
            old = json.load(open(MP, encoding='utf-8'))
            if isinstance(old.get('m'), dict):
                mdb['m'] = old['m']
        except Exception:                                                   # noqa: BLE001
            pass

    def add_timing(it, fname):
        if not moras or fname in mdb['m']:
            return
        try:
            t0, d = mora_timing(it['text'], it['spk'])
            if d:
                mdb['m'][fname] = pack_timing(t0, d)
        except Exception:                                                   # noqa: BLE001
            pass                                                            # без тайминга приложение делит запись поровну

    synth_n = cached_n = made = skipped = 0
    for n, s in enumerate(plan, 1):
        fname = sha('%d|%s|%s|%s' % (s['spk'], SPEED, s['text'], fmt))[:14] + '.' + fmt
        out = os.path.join(sdir, fname)
        if not A.force and idx['h'].get(s['key']) == fname and os.path.exists(out):
            add_timing(s, fname); skipped += 1; continue
        buf, was_cached = clip(s['text'], s['spk'])
        if was_cached: cached_n += 1
        else: synth_n += 1
        rate, pcm = parse_wav(buf)
        encode_clip(pcm, rate, out, fmt)
        idx['h'][s['key']] = fname; made += 1; add_timing(s, fname)
        sys.stdout.write('\r   %d/%d  %s   ' % (n, len(plan), s['text'][:28].ljust(28))); sys.stdout.flush()
        if made % 50 == 0:
            save()
    save(); print()
    print('Готово: клипов создано %d, пропущено %d (синтезировано %d, из кэша %d). Индекс: audio/%s, файлы: audio/%s/.\n'
          'Если публикуете записи, укажите: %s' % (made, skipped, synth_n, cached_n, idx_name, subdir, credit))
    return 0


def run_sentences():
    return run_clip_set(plan_sentences(), 's', 'sentences.json', 'предложения грамматики', moras=True)


def app_tts_text(jp, reading):
    """Ровно то, что приложение отдаёт в speak() для карточки слова (ttsText в app.js) — по этому тексту ищется клип."""
    t = re.sub(r'[～〜（）()….＋]', '', (reading or jp or '').split('/')[0]).strip()
    if not t:
        t = re.sub(r'[～〜（）()….＋]', '', jp or '').strip()
    return t


def plan_words():
    vocab, _meta = load_data()
    lessons = parse_lessons(A.lesson) if A.lesson else None
    spk, ken = default_spk('vocab')[0], cast_speaker('ken')
    texts = {}
    for e in vocab['entries']:
        if lessons is not None and e[0] not in lessons:
            continue
        t = app_tts_text(e[1], e[2])
        if t:
            texts[t] = 1
    out = [{'text': t, 'spk': spk, 'key': t} for t in sorted(texts)]       # ключ — сам текст: хэш у коротких слов часто совпадает
    out += [{'text': t, 'spk': ken, 'key': t + '|ken'} for t in sorted(texts)]
    return out


def run_words():
    return run_clip_set(plan_words(), 'w', 'words.json', 'слова для карточек и тестов', idx_ver=2)


# ---------- основной ход ----------
def main():
    if A.list_speakers:
        for s in api('/speakers', tries=1):
            print('%s: %s' % (s['name'], ' | '.join('%d %s' % (st['id'], st['name']) for st in s['styles'])))
        return 0
    if A.kind in ('sentences', 'words', 'everything') and CLI_SPK is not None and A.kind != 'words':
        print('Для --kind %s голоса берутся из voicevox-cast.json; --speaker не используется.' % A.kind); return 2
    if A.kind == 'sentences':
        return run_sentences()
    if A.kind == 'words':
        return run_words()
    if A.kind == 'everything':                                              # всё сразу: предложения, слова, подборки для «Слушать», истории
        for fn in (run_sentences, run_words):
            r = fn()
            if r:
                return r
        A.kind = 'all'; A.lesson = 'all'
    lessons = parse_lessons(A.lesson)
    if not lessons:
        print('Укажите уроки: --lesson 1   (или 1,3,5-7 / all). Справка: --help'); return 2
    if CLI_SPK is not None and not CLI_SPK:
        print('--speaker: нужен числовой id голоса (--list-speakers)'); return 2
    vocab, meta = load_data()
    plan = plan_tracks(vocab, meta, lessons)
    if not plan:
        print('Для выбранных уроков нет реплик.'); return 0
    total = sum(len(t['segs']) for t in plan)
    used = sorted({s['spk'] for t in plan for s in t['segs']})
    print('Подборок: %d, реплик: %d, голоса: %s, формат: %s' % (len(plan), total, ','.join(map(str, used)), A.format))
    if A.dry:
        for t in plan:
            print('\n%s — %s (%d)' % (t['id'], t['title'], len(t['segs'])))
            for s in t['segs'][:6]:
                print('   [%s%s] %s   <- %s' % (s['spk'], '/' + s['who'] if s.get('who') else '', s['text'], s['jp']))
            if len(t['segs']) > 6:
                print('   ...')
        return 0

    try:
        ver = api('/version', tries=1)
        names = {}
        for s in api('/speakers', tries=1):
            for st in s['styles']:
                names[st['id']] = s['name']
    except Exception as e:                                                  # noqa: BLE001
        print('\n✗ VOICEVOX не отвечает на %s.\n  Запустите приложение VOICEVOX (движок стартует вместе с ним) или Docker:\n'
              '  docker run --rm -p 127.0.0.1:50021:50021 voicevox/voicevox_engine:cpu-latest\n  (%s)' % (HOST, e))
        return 1
    missing = [i for i in used if i not in names]
    if missing:
        print('\n✗ В вашем движке нет голосов с id: %s. Откройте список: --list-speakers (и поправьте %s).' % (', '.join(map(str, missing)), os.path.basename(A.cast)))
        return 1

    def credit_of(ids):
        seen = []
        for i in ids:
            n = names.get(i, 'id %d' % i)
            if n not in seen:
                seen.append(n)
        return 'VOICEVOX:' + '、'.join(seen)
    credit = credit_of(used)
    print('VOICEVOX %s · %s' % (ver, credit))
    fmt = A.format
    if fmt != 'wav' and not shutil.which('ffmpeg'):
        print('⚠ ffmpeg не найден — сохраняю в WAV (для mp3/ogg установите ffmpeg).'); fmt = 'wav'
    os.makedirs(AUDIO, exist_ok=True); os.makedirs(CACHE, exist_ok=True)

    mf = read_manifest(); done = skipped = synth_n = cached_n = 0
    for t in plan:
        sig = sha(json.dumps([[[s['text'], s['spk']] for s in t['segs']], SPEED, PAUSE, fmt], ensure_ascii=False))[:16]
        fname = '%s.%s' % (t['id'], fmt); out = os.path.join(AUDIO, fname)
        old = next((x for x in mf['tracks'] if x.get('id') == t['id']), None)
        if not A.force and old and old.get('sig') == sig and os.path.exists(out):
            print('= %s — без изменений, пропускаю' % t['id']); skipped += 1; continue
        print('→ %s (%d)' % (t['id'], len(t['segs'])))
        parts, segs, rate, cur = [], [], 0, 0.1
        for i, s in enumerate(t['segs']):
            buf, was_cached = clip(s['text'], s['spk'])
            if was_cached: cached_n += 1
            else: synth_n += 1
            r, pcm = parse_wav(buf)
            if rate and r != rate:
                raise RuntimeError('разная частота дискретизации в клипах')
            rate = r
            dur = len(pcm) / 2 / rate; t0, t1 = cur, cur + dur
            parts += [pcm, silence(rate, PAUSE)]; cur = t1 + PAUSE
            if t['builtin']:
                seg = {'t0': num(t0), 't1': num(t1)}
                if s.get('who'): seg['who'] = s['who']
            else:
                seg = {'jp': s['jp'], 'ru': s['ru']}
                if s.get('rd'): seg['rd'] = s['rd']
                if s.get('label'): seg['label'] = s['label']
                seg['t0'] = num(t0); seg['t1'] = num(t1)
            segs.append(seg)
            sys.stdout.write('\r   %d/%d  %s   ' % (i + 1, len(t['segs']), s['text'][:28].ljust(28))); sys.stdout.flush()
        wav = make_wav(rate, silence(rate, 0.1) + b''.join(parts)); print()
        if fmt == 'wav':
            with open(out, 'wb') as f: f.write(wav)
        else:
            tmp = os.path.join(CACHE, '_tmp_%s.wav' % t['id'])
            with open(tmp, 'wb') as f: f.write(wav)
            codec = ['-codec:a', 'libmp3lame', '-q:a', '4'] if fmt == 'mp3' else ['-codec:a', 'libvorbis', '-q:a', '3']
            r = subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', tmp] + codec + [out], capture_output=True)
            os.remove(tmp)
            if r.returncode != 0:
                raise RuntimeError('ffmpeg: ' + r.stderr.decode('utf-8', 'replace')[:200])
        entry = {'id': t['id']}
        if not t['builtin']:
            entry.update({'title': t['title'], 'theme': t['theme'], 'kind': t['kind'], 'sub': t['sub']})
        entry.update({'src': 'audio/' + fname, 'credit': credit_of([s['spk'] for s in t['segs']]), 'sig': sig, 'segs': segs})
        k = next((j for j, x in enumerate(mf['tracks']) if x.get('id') == t['id']), -1)
        if k >= 0: mf['tracks'][k] = entry
        else: mf['tracks'].append(entry)
        write_manifest(mf); done += 1                                       # после каждой подборки — прерывание безопасно
        print('   ✓ %s  %.1f МБ, %d с' % (fname, os.path.getsize(out) / 1048576, round(cur)))
    print('\nГотово: собрано %d, пропущено %d; фраз синтезировано %d, из кэша %d.\nМанифест: audio/manifest.json. '
          'Если публикуете записи, укажите: %s' % (done, skipped, synth_n, cached_n, credit))
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        print('\nПрервано. Готовые подборки и кэш фраз сохранены — запустите команду снова, она продолжит.'); sys.exit(130)
    except Exception as e:                                                  # noqa: BLE001
        print('\n✗ %s' % e); sys.exit(1)
