# يولّد ملفات الترجمة من keys.json وملفات t*.tsv
import json, glob, re, sys
keys = json.load(open('i18n/keys.json'))
rows = {}
for f in sorted(glob.glob('i18n/t*.tsv')):
    for ln, line in enumerate(open(f, encoding='utf-8'), 1):
        line = line.rstrip('\n')
        if not line.strip(): continue
        parts = line.split('\t')
        if len(parts) != 5:
            print('BAD COLUMNS', f, ln, len(parts), line[:60]); sys.exit(1)
        rows[int(parts[0])] = parts[1:]
missing = [i for i in range(len(keys)) if i not in rows]
if missing: print('MISSING', missing[:20]); sys.exit(1)
ph = re.compile(r'\{[a-z]+\}')
langs = ['en', 'ur', 'tr', 'de']
dicts = {l: {} for l in langs}
bad = 0
for i, k in enumerate(keys):
    for j, l in enumerate(langs):
        v = rows[i][j]
        if sorted(ph.findall(k)) != sorted(ph.findall(v)):
            print('PLACEHOLDER', l, i, k[:40], '=>', v[:40]); bad += 1
        dicts[l][k] = v
for l in langs:
    with open(f'src/ui/lang/{l}.js', 'w', encoding='utf-8') as fp:
        fp.write('// مُولّد تلقائيًا من i18n/ — لا تعدّله يدويًا\nexport default ' + json.dumps(dicts[l], ensure_ascii=False, indent=0) + ';\n')
print('ok', len(keys), 'placeholder issues:', bad)
