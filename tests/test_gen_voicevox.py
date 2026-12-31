"""Тесты генератора озвучки (чистые функции). Запуск из папки приложения:  python -m unittest discover -s tests -p "test_*.py" -v"""
import json, os, re, shutil, subprocess, sys, tempfile, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'tools'))
sys.argv = ['gen_voicevox.py', '--kind', 'words', '--dry']
import gen_voicevox as g  # noqa: E402

APP = os.path.join(HERE, '..', 'app.js')
HAVE_NODE = shutil.which('node') is not None


class PackTiming(unittest.TestCase):
    def test_no_drift(self):
        d = [0.1234] * 40
        packed = g.pack_timing(0.1, d)
        t0, ds = packed.split('|'); cs = [int(x) for x in ds.split(',')]
        self.assertEqual(int(t0), 10)
        self.assertLessEqual(abs(sum(cs) - round(sum(d) * 100)), 1)            # накопленное округление: ошибка не растёт с длиной фразы
        self.assertTrue(all(x >= 1 for x in cs))

    def test_format(self):
        self.assertRegex(g.pack_timing(0.1, [0.12, 0.42, 0.12]), r'^\d+\|[1-9]\d*(,[1-9]\d*)*$')


class MoraTiming(unittest.TestCase):
    def test_pause_goes_to_previous_mora(self):
        q = {'prePhonemeLength': 0.1, 'pauseLengthScale': 1.0, 'accent_phrases': [
            {'moras': [{'consonant_length': 0.04, 'vowel_length': 0.08}, {'consonant_length': None, 'vowel_length': 0.10}], 'pause_mora': {'vowel_length': 0.30}},
            {'moras': [{'consonant_length': 0.05, 'vowel_length': 0.07}], 'pause_mora': None}]}
        old = g.api
        g.api = lambda *a, **k: q
        try:
            t0, d = g.mora_timing('テスト', 1)
        finally:
            g.api = old
        self.assertAlmostEqual(t0, 0.1); self.assertEqual(len(d), 3)
        self.assertAlmostEqual(d[1], 0.10 + 0.30); self.assertAlmostEqual(d[2], 0.12)


class AtomicWrite(unittest.TestCase):
    def test_retries_then_succeeds(self):
        tmp = tempfile.mkdtemp(); path = os.path.join(tmp, 'm.json'); calls = {'n': 0}
        real = os.replace
        def flaky(a, b):
            calls['n'] += 1
            if calls['n'] < 3: raise PermissionError('locked')
            return real(a, b)
        os.replace = flaky; old_sleep = g.time.sleep; g.time.sleep = lambda s: None
        try:
            g.safe_write(path, '{"ok": true}\n')
        finally:
            os.replace = real; g.time.sleep = old_sleep
        self.assertEqual(json.load(open(path)), {'ok': True}); self.assertEqual(calls['n'], 3)
        shutil.rmtree(tmp)


@unittest.skipUnless(HAVE_NODE and os.path.exists(APP), 'нужен node и app.js')
class ParityWithApp(unittest.TestCase):
    """Ключи клипов считаются и в генераторе, и в браузере — они обязаны совпадать."""
    WORDS = [['おはようございます', 'おはようございます'], ['～さん', '～さん'], ['私（わたし）', 'わたし'], ['いくら/いくつ', 'いくら/いくつ'],
             ['（～を）見る', '（～を）みる'], ['A…B', 'えー…びー'], ['〜円', '〜えん'], ['あと＋数', 'あと'], ['日本語.', 'にほんご.'], ['どうぞ', '  ']]

    def test_hash_and_tts_text_match_javascript(self):
        with open(APP, encoding='utf-8') as fh:
            src = fh.read()
        gh = re.search(r"function gHash\(s\)\{.*?\n", src).group(0)
        tt = src[src.index('function ttsText(c){'):src.index('function ttsFailMsg')]
        script = gh + '\n' + tt + '\nvar W=' + json.dumps(self.WORDS, ensure_ascii=False) + ';console.log(JSON.stringify(W.map(function(w){var t=ttsText({jp:w[0],reading:w[1]});return [t,gHash(t)];})));'
        out = subprocess.run(['node', '-e', script], capture_output=True, text=True, check=True).stdout
        js = json.loads(out)
        py = [[g.app_tts_text(w[0], w[1]), g.g_hash(g.app_tts_text(w[0], w[1]))] for w in self.WORDS]
        self.assertEqual(js, py)


if __name__ == '__main__':
    unittest.main()
