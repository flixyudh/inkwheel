"""Builds src/i18n/en.json and id.json from the code's default strings plus the files in scripts/.

English comes from the defaults in t('key', 'English') calls; Indonesian from i18n-id-*.json.
Run: python3 apps/client/scripts/build-i18n.py   (it fails if an Indonesian string is missing)
"""
import glob, json, os, re, sys

here = os.path.dirname(os.path.abspath(__file__))
src = os.path.join(here, '..', 'src')
pats = [
    re.compile(r"""\bt\(\s*[`'"]([a-zA-Z0-9_.\-]+)[`'"]\s*,\s*'((?:[^'\\]|\\.)*)'"""),
    re.compile(r"""\bt\(\s*[`'"]([a-zA-Z0-9_.\-]+)[`'"]\s*,\s*"((?:[^"\\]|\\.)*)\""""),
    re.compile(r"""\bt\(\s*[`'"]([a-zA-Z0-9_.\-]+)[`'"]\s*,\s*\{[^{}]*?defaultValue:\s*'((?:[^'\\]|\\.)*)'""", re.S),
]
en = {}
for dp, _, fn in os.walk(src):
    for f in fn:
        if f.endswith(('.ts', '.tsx')):
            s = open(os.path.join(dp, f), encoding='utf8').read()
            for p in pats:
                for k, v in p.findall(s):
                    v = v.replace("\\'", "'")
                    if v and (k not in en or not en[k]):
                        en[k] = v
                    en.setdefault(k, v)
idm = {}
for f in sorted(glob.glob(os.path.join(here, 'i18n-id-*.json'))):
    idm.update(json.load(open(f, encoding='utf8')))
for k, (e, i) in json.load(open(os.path.join(here, 'i18n-extra.json'), encoding='utf8')).items():
    en[k] = e
    idm[k] = i
for code, (e, i) in json.load(open(os.path.join(here, 'i18n-errors.json'), encoding='utf8')).items():
    en[f'errors.{code}'] = e
    idm[f'errors.{code}'] = i
en = {k: v for k, v in en.items() if v}
missing = sorted(k for k in en if k not in idm)
if missing:
    print('missing Indonesian for:', ', '.join(missing))
    sys.exit(1)

def nest(flat):
    out = {}
    for k in sorted(flat):
        d = out
        parts = k.split('.')
        for p in parts[:-1]:
            if not isinstance(d.setdefault(p, {}), dict):
                sys.exit(f'key clash at {k}')
            d = d[p]
        if isinstance(d.get(parts[-1]), dict):
            sys.exit(f'key clash at {k}')
        d[parts[-1]] = flat[k]
    return out

for lang, flat in (('en', en), ('id', {k: idm[k] for k in en})):
    with open(os.path.join(src, 'i18n', f'{lang}.json'), 'w', encoding='utf8') as fh:
        json.dump(nest(flat), fh, ensure_ascii=False, indent=1)
        fh.write('\n')
print(f'{len(en)} strings in en and id')
