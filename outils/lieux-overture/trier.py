"""Fabrique backend/guesthouse/donnees/lieux_ci.json.gz (Sorties en ville) depuis Overture Maps, base publique de lieux réels.
Étape 1 : ci.parquet = thème « places » limité à la Côte d Ivoire (extraire.py). Étape 2 : ce tri. Besoin : pip install pyarrow."""
import pyarrow.dataset as ds, pyarrow.fs as fs, pyarrow.parquet as pq, collections, re, json, gzip, struct, unicodedata
R="2026-12-16.0"
s=fs.S3FileSystem(anonymous=True,region="us-west-2",request_timeout=60,connect_timeout=20)
d=ds.dataset(f"overturemaps-us-west-2/release/{R}/theme=divisions/type=division/",filesystem=s,format="parquet")
f=(ds.field("country")=="CI")
q=d.to_table(filter=f,columns=["id","names","subtype","class","bbox"]).to_pylist()
print("divisions",len(q),collections.Counter((x["subtype"],x["class"]) for x in q))
CAT={"restaurant":"restaurant","fast_food_restaurant":"restaurant","food_and_drink":"restaurant","bar":"maquis","lounge":"maquis","dance_club":"loisir","music_venue":"loisir","movie_theater":"loisir","beach":"loisir","gym":"loisir","art_gallery":"loisir","cultural_center":"loisir","park":"loisir","resort":"hotel",
"cafe":"cafe","coffee_shop":"cafe","hotel":"hotel","bed_and_breakfast":"hotel","shopping_mall":"supermarche","department_store":"supermarche","convenience_store":"supermarche","pharmacy_and_drug_store":"sante","hospital":"sante","bank_or_credit_union":"banque"}
TAX={"bakery":"cafe","ice_cream_shop":"cafe","dessert_shop":"cafe","sandwich_shop":"restaurant","gastropub":"maquis","airport_lounge":None,"grocery_store":"supermarche","supermarket":"supermarche","lodging":"hotel","lodge":"hotel"}
def plat(v): return "".join(c for c in unicodedata.normalize("NFD",v.lower()) if unicodedata.category(c)!="Mn")
t=[x for x in pq.read_table("ci.parquet").to_pylist() if any((a or {}).get("country")=="CI" for a in (x["addresses"] or []))]
pt=collections.Counter((round(x["bbox"]["xmin"],4),round(x["bbox"]["ymin"],4)) for x in t)
out,vus=[],set()
for x in sorted(t,key=lambda x:-x["confidence"]):
    nom=" ".join((x["names"]["primary"] or "").split())[:160]; n=plat(nom); p=(x["taxonomy"] or {}).get("primary")
    c=TAX[p] if p in TAX else CAT.get(x["basic_category"])
    if re.match(r"(grand )?marche\b",n) and not re.search(r"public|digital|online|conclu|samsung|discoth",n): c="marche"
    elif re.search(r"\bmaquis\b|allocodrome",n) and c=="restaurant": c="maquis"
    if not c or x["confidence"]<.6 or x["operating_status"] in ("temporarily_closed","permanently_closed"): continue
    if pt[(round(x["bbox"]["xmin"],4),round(x["bbox"]["ymin"],4))]>6: continue      # pages posées au centre de la ville : position fausse
    if len(n)<3 or not re.search("[a-z]",n): continue
    if c=="sante" and not re.search(r"pharma|hopital|hospital|clinique|polyclinique|chu\b|chr\b|medical|sante|pisam|maternite",n): continue
    if c=="banque" and not re.search(r"ban[kq]|sgb|sgci|bicici|nsia|coris|boa\b|uba\b|ecobank|credit|caisse",n): continue
    lat,lng=round(x["bbox"]["ymin"],6),round(x["bbox"]["xmin"],6)
    k=(n,round(lat,2),round(lng,2))
    if k in vus: continue
    vus.add(k)
    a=x["addresses"][0]; ad=", ".join(dict.fromkeys(v.strip() for v in (a.get("freeform"),a.get("locality")) if v and v.strip()))[:200]
    out.append([x["id"].replace("-","")[:20],nom,c,lat,lng,ad,((x["phones"] or [""])[0] or "")[:60]])
nq=0
for x in q:
    n=x["names"] and x["names"]["primary"]
    if not n or x["subtype"] not in ("locality","neighborhood","macrohood","microhood","localadmin","borough"): continue
    if x["subtype"]=="locality" and x["class"] not in ("town","city"): continue
    out.append([x["id"].replace("-","")[:20],n[:160],"quartier",round(x["bbox"]["ymin"],6),round(x["bbox"]["xmin"],6),"",""]); nq+=1
print(len(out),collections.Counter(o[2] for o in out)); ids=[o[0] for o in out]; print(len(ids),len(set(ids)))
print([o[1] for o in out if o[2]=="marche"][:15],[o[1] for o in out if o[2]=="quartier" and 5.25<o[3]<5.45 and -4.1<o[4]<-3.85][:25])
import os; os.makedirs("../../backend/guesthouse/donnees",exist_ok=True)
with gzip.GzipFile("../../backend/guesthouse/donnees/lieux_ci.json.gz","wb",mtime=0) as g: g.write(json.dumps({"version":R,"source":"Overture Maps Foundation","lieux":out},ensure_ascii=False,separators=(",",":")).encode())
print(os.path.getsize("../../backend/guesthouse/donnees/lieux_ci.json.gz")//1024,"Ko")
