"""Reranking experimental. El servicio entrega únicamente candidatos del espacio activo."""
from math import isfinite,sqrt
from urllib.parse import urlsplit

MODEL="qwen3-embedding:0.6b"

def rerank(exchange,base,query,candidates,guard):
    url=urlsplit(base)
    if (url.scheme,url.hostname)!=( "http", "127.0.0.1") or url.username or url.password or url.path not in ("","/"):
        raise ValueError("El embedding experimental requiere loopback.")
    if not candidates or not guard.check():
        return []
    allowed=candidates[:12]
    texts=[query[:2000],*[x["title"][:150]+" "+x["text"][:700] for x in allowed]]
    reply=exchange(base.rstrip("/")+"/api/embed",{
        "model":MODEL,"input":texts,"keep_alive":0,"options":{"num_gpu":0,"num_thread":4}
    },timeout=8)
    vectors=reply.get("embeddings",[])
    if not isinstance(vectors,list) or len(vectors)!=len(texts) or not guard.check():
        return []
    def norm(v):
        if not isinstance(v,list) or not v or len(v)>4096 or not all(isinstance(x,(float,int)) and isfinite(x) for x in v):
            return 0
        return sqrt(sum(x*x for x in v))
    query_vector=vectors[0]
    query_norm=norm(query_vector)
    if not query_norm:
        return []
    rows=[]
    for row,vector in zip(allowed,vectors[1:]):
        length=norm(vector)
        if length and len(vector)==len(query_vector):
            score=sum(x*y for x,y in zip(query_vector,vector))/query_norm/length
            if score>=0.35:
                rows.append((score,row))
    return [row for _,row in sorted(rows,key=lambda item:-item[0])[:5]]
