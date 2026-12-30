# 公開する前に実行する。中身が変わると版の番号が変わり、端末に「新しい版」のボタンが出る
import hashlib,re,os
d=os.path.dirname(os.path.abspath(__file__));p=os.path.join(d,'sw.js');s=open(p,encoding='utf-8').read()
s=re.sub(r"const V='\w+'","const V='dev'",s);h=hashlib.sha256(s.encode())
for f in re.search(r"FILES=\[(.*?)\]",s)[1].replace("'","").split(','): h.update(open(os.path.join(d,f),'rb').read())
v=h.hexdigest()[:10];open(p,'w',encoding='utf-8').write(s.replace("const V='dev'",f"const V='{v}'"));print(v)
