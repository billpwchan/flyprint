#!/usr/bin/env python3
"""On which side of the cabin Mount Fuji is, measured on flights that were flown.

    python3 measure.py [first day] [how many days, ten apart]      writes runs.jsonl and days.jsonl here
    python3 table.py                                               makes side.json of them

Of each route up to two flights a day are drawn at random. A day's contents come from
this repository's releases, each flight's own track from adsb.lol's archive, by range.
Data: adsb.lol and its volunteers, ODbL 1.0.
"""
import gzip,json,math,struct,sys,time,urllib.request,threading,datetime as D,collections,os
from concurrent.futures import ThreadPoolExecutor
SKY="https://github.com/billpwchan/flyprint/releases/download/sky"; FUJI=(35.3606,138.7274)
TOKYO={"HND","NRT"}
WANT={(a,b) for a in("HKG","TPE","ICN","PVG","PEK","SIN","BKK","KIX","ITM","FUK","OKA","CTS","LHR","LAX","SFO","JFK","KUL","MNL","SYD","HNL") for b in TOKYO}|{(a,"HND") for a in("HIJ","KMJ","KOJ","NGS")}|{(a,"KIX") for a in("SIN","HKG","TPE","ICN")}; WANT|={(b,a) for a,b in WANT}; ALL={c for w in WANT for c in w}
# The end beside the mountain: Tokyo, and Osaka for a flight that does not go to Tokyo.
def near_last(a,b): return b in TOKYO or b=="KIX" and a not in TOKYO
gate=threading.Semaphore(4)
def part(u,a,n):
    for k in range(4):
        try:
            with gate: return urllib.request.urlopen(urllib.request.Request(u,headers={"User-Agent":"flyprint-sky/1.0 (https://github.com/billpwchan/flyprint)","Range":f"bytes={a}-{a+n-1}"}),timeout=30).read()
        except Exception as e:
            if getattr(e,"code",0) in(404,416): return None
            time.sleep(3*(k+1))
    return None
def load(day):
    f=f"{SKY}/{day[:4]}/{day}.sky"; h=part(f,0,49152)
    if not h: return None
    n=struct.unpack(">I",h[:4])[0]
    if len(h)<n+4: h+=part(f,len(h),n+4-len(h))
    head=json.loads(gzip.decompress(h[4:n+4])); m=D.datetime.fromisoformat(day+"T00:00:00+00:00").timestamp(); out=[]
    for c in sorted(ALL):
        if c in head["airports"]:
            a,l=head["airports"][c]
            for r in json.loads(gzip.decompress(part(f,n+4+a,l))): out.append(r[:5]+[r[5] and r[5]+m,r[6],r[7] and r[7]+m]+r[8:])
    return head["parts"],out
# A day is UTC's: a flight over midnight is two halves, put together by its aircraft and callsign. The half at the near end is the one looked at.
def day_rows(day):
    a,b=load(day),load((D.date.fromisoformat(day)+D.timedelta(days=1)).isoformat())
    if not a or not b: return None
    out=[]; halves={(r[1],r[0]):r for r in b[1] if not r[4] and r[6] and r[7]}; late=D.datetime.fromisoformat(day+"T00:00:00+00:00").timestamp()+86400
    for r in a[1]:
        if not r[4] or not r[5]: continue
        if r[6] and r[7]:
            if (r[4],r[6]) in WANT: out.append((a[0],late-86400,late,r))
        elif (r[1],r[0]) in halves:
            h=halves[(r[1],r[0])]
            if (r[4],h[6]) in WANT and 3600<h[7]-r[5]<60000: out.append((b[0],late,late+86400,r[:6]+[h[6],h[7]]+h[8:]) if near_last(r[4],h[6]) else (a[0],late-86400,late,r[:6]+[h[6],h[7]]+r[8:]))
    return out
def trace(parts,place,size):
    for u,n in parts:
        if place<n: b=part(u,place,min(size,n-place)); return json.loads(gzip.decompress(b)) if b else None
        place-=n
R=6371.0; rad=math.radians
def dist(a,b): p,q=rad(a[0]),rad(b[0]); h=math.sin((q-p)/2)**2+math.cos(p)*math.cos(q)*math.sin(rad(b[1]-a[1])/2)**2; return 2*R*math.asin(math.sqrt(h))
def bearing(a,b): p,q,l=rad(a[0]),rad(b[0]),rad(b[1]-a[1]); return math.degrees(math.atan2(math.sin(l)*math.cos(q),math.cos(p)*math.sin(q)-math.sin(p)*math.cos(q)*math.cos(l)))%360
def measure(t,r,near_end_last,begins,ends):
    base=t["timestamp"]; off,on=r[5],r[7]; pts=[(base+p[0],p[1],p[2],p[3]) for p in t["trace"] if off+45<=base+p[0]<=on-45 and p[1] is not None and p[3]!="ground"]
    if len(pts)<10: return {"why":"few points"}
    # Where the UTC day turned within forty minutes of the near end, what was seen of it is cut.
    if near_end_last and off<begins and on-begins<2400 or not near_end_last and on>ends and ends-off<2400: return {"why":"cut by midnight"}
    # Whole where it matters: heard from or to the near end, and no hole of three minutes within 200 km of the mountain.
    if near_end_last and on-pts[-1][0]>150 or not near_end_last and pts[0][0]-off>150: return {"why":"not heard at the near end"}
    if any(b[0]-a[0]>180 and min(dist(a[1:3],FUJI),dist(b[1:3],FUJI))<200 for a,b in zip(pts,pts[1:])): return {"why":"hole"}
    best=None; mins={"L":0.0,"R":0.0}; clear={"L":0.0,"R":0.0}
    for a,b in zip(pts,pts[1:]):
        gap=b[0]-a[0]
        if gap<=0 or gap>180 or min(dist(a[1:3],FUJI),dist(b[1:3],FUJI))>300: continue
        head=bearing(a[1:3],b[1:3]) if dist(a[1:3],b[1:3])>0.05 else None; n=max(1,int(gap/4))
        for i in range(n):
            k=i/n; q=(a[1]+(b[1]-a[1])*k,a[2]+(b[2]-a[2])*k); d=dist(q,FUJI); off_nose=None if head is None else (bearing(q,FUJI)-head)%360; side=None if off_nose is None else "R" if off_nose<180 else "L"
            if best is None or d<best[0]: best=(d,a[0]+gap*k,side,off_nose,a[3])
            # Seen out of a cabin window: from 30 to 150 degrees off the nose, above 3000 ft.
            if side and d<=150 and isinstance(a[3],(int,float)) and a[3]>=3000:
                turned=off_nose if off_nose<180 else 360-off_nose
                if 30<=turned<=150: mins[side]+=gap/n/60
    if not best: return {"why":"never within 300 km","far":True}
    d,at,side,nose,alt=best
    return {"km":round(d,1),"side":side,"nose":None if nose is None else round(nose),"after_off":round((at-off)/60,1),"before_on":round((on-at)/60,1),"alt_ft":alt,"min_L":round(mins["L"],1),"min_R":round(mins["R"],1)}
if __name__=="__main__":
    import random
    first,count=D.date.fromisoformat(sys.argv[1] if len(sys.argv)>1 else "2026-01-03"),int(sys.argv[2]) if len(sys.argv)>2 else 36
    out=open("runs.jsonl","a"); lock=threading.Lock(); days=[(first+D.timedelta(days=10*k)).isoformat() for k in range(count)]; done={json.loads(l)["day"] for l in open("days.jsonl")} if os.path.exists("days.jsonl") else set()
    for day in days:
        if day in done: continue
        rows=day_rows(day)
        if not rows: print(day,"no contents",flush=True); continue
        by=collections.defaultdict(list)
        for x in rows: by[(x[3][4],x[3][6])].append(x)
        rnd=random.Random(day); take=[x for k,l in sorted(by.items()) for x in rnd.sample(l,min(2,len(l)))]
        def one(x):
            parts,begins,ends,r=x
            try:
                t=trace(parts,r[8],r[9]); m=measure(t,r,near_last(r[4],r[6]),begins,ends) if t else {"why":"no track"}
            except Exception as e: m={"why":"error "+repr(e)[:60]}
            with lock: out.write(json.dumps({"day":day,"from":r[4],"to":r[6],"type":r[3],**m})+"\n")
        with ThreadPoolExecutor(4) as p: list(p.map(one,take))
        out.flush(); open("days.jsonl","a").write(json.dumps({"day":day,"heard":{f"{a}-{b}":len(l) for (a,b),l in by.items()}})+"\n"); print(day,len(rows),len(take),flush=True)
