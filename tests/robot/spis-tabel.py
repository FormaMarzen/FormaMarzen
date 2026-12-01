# Generuje spis: która strona czyta i zapisuje którą tabelę (docs/bezpieczenstwo-rls.md).
# Użycie: python3 tests/robot/spis-tabel.py > /tmp/spis.md
import re,os,json,collections
root='src'
ops=collections.defaultdict(lambda: collections.defaultdict(set))
def role_of(path):
    if re.search(r'app/(raporty|ustawienia|komunikacja)/',path): return 'admin'
    if path.startswith('src/app/api/'): return 'serwer'
    return 'wspólna'
for dp,_,fs in os.walk(root):
    for f in fs:
        if not f.endswith(('.ts','.tsx')): continue
        p=os.path.join(dp,f); s=open(p).read()
        for m in re.finditer(r"""from\(\s*['"]([a-z_]+)['"]\s*\)""", s):
            t=m.group(1); chain=s[m.end():m.end()+500]
            # stop at next .from( to avoid bleeding
            nxt=re.search(r"\.from\(|;\s*\n", chain); 
            if nxt: chain=chain[:nxt.start()]
            kinds=[k for k in ('select','insert','update','upsert','delete') if re.search(r'\.'+k+r'\(',chain)]
            if not kinds: kinds=['?']
            page=p.replace('src/app','').replace('/page.tsx','').replace('src/','') or '/'
            for k in kinds: ops[t][k].add((role_of(p),page))
        for m in re.finditer(r"""\.rpc\(\s*['"]([a-z_]+)['"]""", s):
            ops['rpc:'+m.group(1)]['wywołanie'].add((role_of(p),p))
out=['| Tabela | Odczyt | Zapis (insert/update/upsert/delete) |','|---|---|---|']
for t in sorted(ops):
    r=ops[t]
    def fmt(keys):
        items=sorted({(ro,pg) for k in keys for (ro,pg) in r.get(k,set())})
        return '<br>'.join(f'{pg} ({ro})' for ro,pg in items) or '—'
    out.append(f"| `{t}` | {fmt(['select','?','wywołanie'])} | {fmt(['insert','update','upsert','delete'])} |")
print('\n'.join(out))
print(f"\n<!-- tabel: {len(ops)} -->")
