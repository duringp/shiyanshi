#!/usr/bin/env python3
"""Archive only publicly referenced homepage media using curl; never uses login APIs."""
import concurrent.futures, hashlib, json, pathlib, re, subprocess, sys
from urllib.parse import urlsplit, quote
ROOT = pathlib.Path(__file__).resolve().parents[1]
SOURCE = pathlib.Path(sys.argv[1]) if len(sys.argv)>1 else pathlib.Path('/Users/du/Documents/project/逆向/wuyuan-analysis/sources')
PUBLIC = ROOT / 'public'
(PUBLIC/'data').mkdir(parents=True, exist_ok=True)
api = PUBLIC/'data/homepage.json'
subprocess.run(['curl','-fsSL','--max-time','60','https://wuyuan.me/api/homepage/public','-o',str(api)],check=True)
content = api.read_text()
for rel in ['index.html','assets/site.css','assets/site.js']:
    content += '\n' + (SOURCE/rel).read_text()
paths = sorted({urlsplit(s).path for s in re.findall(r'/(?:assets|media)/[^\s\"\'<>\)]+',content) if re.search(r'\.(?:webp|png|jpg|jpeg|svg|mp4|webm|mp3|wav|woff2?|ttf|docx|pdf)(?:\?|$)',s)})
def fetch(path):
    dest = PUBLIC/path.lstrip('/')
    dest.parent.mkdir(parents=True, exist_ok=True)
    url = 'https://wuyuan.me'+quote(path, safe='/')
    result = subprocess.run(['curl','-fsSL','--retry','2','--max-time','180',url,'-o',str(dest)],capture_output=True,text=True)
    if result.returncode:
        dest.unlink(missing_ok=True)
        return {'path':path,'url':url,'status':'failed','error':result.stderr.strip()}
    raw=dest.read_bytes()
    return {'path':path,'url':url,'status':'downloaded','bytes':len(raw),'sha256':hashlib.sha256(raw).hexdigest()}
with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
    assets = list(pool.map(fetch,paths))
manifest={'source':'https://wuyuan.me/','scope':'Public homepage resources explicitly referenced in public API and archived HTML/CSS/JS; excludes authenticated data.','assets':assets,'downloaded':sum(x['status']=='downloaded' for x in assets),'failed':sum(x['status']=='failed' for x in assets),'bytes':sum(x.get('bytes',0) for x in assets)}
(ROOT/'assets-manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n')
print(json.dumps({k:v for k,v in manifest.items() if k!='assets'},ensure_ascii=False))
for asset in assets:
    if asset['status']=='failed': print(json.dumps(asset,ensure_ascii=False))
