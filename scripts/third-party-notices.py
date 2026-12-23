#!/usr/bin/env python3
"""Writes THIRD_PARTY_NOTICES.md from the installed production dependencies.
Run after `pnpm install`:  pnpm licenses list --prod --json > /tmp/lic.json && python3 scripts/third-party-notices.py /tmp/lic.json"""
import json, os, sys, glob

data = json.load(open(sys.argv[1]))
rows = []
for lic, pkgs in data.items():
    for p in pkgs:
        rows.append((p['name'], ', '.join(p['versions']), lic, p.get('homepage') or '', p['paths'][0]))
rows.sort(key=lambda r: r[0].lower())
out = ['# Third-party notices', '',
       'Inkwheel ships with the open-source packages below. Each keeps its own licence.',
       'Licence texts follow the table, copied from each package.', '',
       '| Package | Version | Licence |', '|---|---|---|']
for n, v, l, h, _ in rows:
    out.append(f'| {n} | {v} | {l} |')
out.append('')
for n, v, l, h, path in rows:
    files = [f for f in glob.glob(os.path.join(path, '*')) if os.path.basename(f).upper().startswith(('LICENSE', 'LICENCE', 'COPYING', 'NOTICE', 'OFL'))]
    out.append(f'## {n} {v}')
    out.append('')
    out.append(f'Licence: {l}' + (f'. Home: {h}' if h else ''))
    out.append('')
    for f in sorted(files):
        try:
            txt = open(f, encoding='utf-8', errors='replace').read().strip()
        except IsADirectoryError:
            continue
        out.append('```text')
        out.append(txt.replace('```', "'''"))
        out.append('```')
        out.append('')
    if not files:
        out.append(f'(No licence file in the package; it declares {l}.)')
        out.append('')
open('THIRD_PARTY_NOTICES.md', 'w').write('\n'.join(out) + '\n')
print(len(rows), 'packages')
