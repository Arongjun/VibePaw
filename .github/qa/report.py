# SPDX-License-Identifier: GPL-3.0-only
"""Numeric fixture traces only. 64 Hz virtual desktops are not physical PCs."""
import csv, math, collections, statistics as st

def q(values,f=.95):
    return sorted(values)[max(0, math.ceil(len(values)*f)-1)] if values else float("nan")

def stats(path):
    groups=collections.defaultdict(list)
    with open(path,encoding='utf8',newline='') as f:
        for fields in csv.reader(f):
            run,app,saver,part=map(int,fields[:4])
            groups[(run,app,saver,part)].append(tuple(map(float,fields[4:])))
    errors=[]
    summary=collections.defaultdict(dict)
    for (run,app,saver,part),rows in sorted(groups.items()):
        duration=[860,3100][part]
        def offset(row):
            t,x,y,ys,left,right=row
            if x<0 or ys<0:return None
            if part==0:
                if left<0 or not 394<=right-left<=476:return None
                return (left+right)/2-(x+232)
            return ys-y
        pre=[offset(r) for r in rows if r[0]<0 and offset(r)!=None]
        if len(pre)<4:
            errors.append(('no calibration',run,app,part))
            continue
        baseline=st.median(pre)
        valid=[(r[0],r[1+part],offset(r)-baseline) for r in rows if 0<=r[0]<duration and offset(r)!=None]
        total=sum(0<=r[0]<duration for r in rows)
        rate=len(valid)/max(1,total)
        if len(valid)<duration/48 or rate<.8:
            errors.append(('weak coverage',run,app,part,len(valid),total))
            continue
        peak=[135,72][part]
        movement=[x for t,x,d in valid]
        if max(movement)-min(movement)<1.7*peak: errors.append(('short travel',run,app,part))
        # Reversals are local extrema of the *composed native bar*, never
        # the requested pointer or coordinates queried after a frame.
        extrema=[]
        for j in range(1,len(valid)-1):
            t,x,d=valid[j]
            values=[v for u,v,_ in valid if abs(u-t)<=70]
            if len(values)<3 or max(values)-min(values)<6: continue
            if x not in (min(values),max(values)):continue
            if not any(u<t and abs(v-x)>2 and t-u<=72 for u,v,_ in valid):continue
            if not any(u>t and abs(v-x)>2 and u-t<=72 for u,v,_ in valid):continue
            if not extrema or t-extrema[-1]>95:extrema.append(t)
        start=next((t for t,x,d in valid if abs(x-st.median([r[1+part] for r in rows if r[0]<0]))>=5),None)
        if len(extrema)<[1,7][part] or start is None:
            errors.append(('no trustworthy reversals',run,app,part,len(extrema)))
            continue
        early=[abs(d) for t,x,d in valid if start<=t<start+125]
        turn=[abs(d) for t,x,d in valid if any(abs(t-a)<=60 for a in extrema)]
        steady=[abs(d) for t,x,d in valid if t>=start+125 and all(abs(t-a)>60 for a in extrema)]
        release=[abs(offset(r)-baseline) for r in rows if duration+120<r[0] and offset(r)!=None]
        if not early or not turn or not steady or len(release)<2:errors.append(('insufficient phases',run,app,part))
        frame=[b[0]-a[0] for a,b in zip(valid,valid[1:])]
        v=[1000*abs(b[1]-a[1])/(b[0]-a[0]) for a,b in zip(valid,valid[1:]) if b[0]>a[0]]
        values=[q(early),q(steady),q(turn),q(release),q(frame),q(v)]
        print(f"trial={run} app={app} saver={saver} axis={'XY'[part]} valid={len(valid)}/{total} turns={len(extrema)} ", end='')
        print(" ".join(f'{k}={n:.1f}' for k,n in zip(('start_px','fast_px','turn_px','rest_px','interval_ms','speed_px_s'),values)))
        if not saver:
            for i,k in enumerate(('start_px','fast_px','turn_px','rest_px','interval_ms','speed_px_s')):
                summary[(part,k)][(run,app)]=values[i]
    for (part,key),g in sorted(summary.items()):
        if not all((n,a) in g for n in range(1,6) for a in [0,1]):continue
        old=[g[(n,0)] for n in range(1,6)]
        new=[g[(n,1)] for n in range(1,6)]
        paired=[a-b for a,b in zip(old,new)]
        gap=[abs(a-b) for i,a in enumerate(old) for b in old[:i]]
        fmt=lambda a: f"{st.median(a):.1f}[{min(a):.1f},{max(a):.1f}]"
        print(f"axis={'XY'[part]} {key} baseline={fmt(old)} candidate={fmt(new)} old_minus_new={st.median(paired):.1f} old_old_noise={st.median(gap):.1f} lower={sum(x>0 for x in paired)}/5")
    if errors or len(groups)!=24:
        raise SystemExit(f"INCONCLUSIVE: {len(groups)}/24 phases; errors={errors}")
    print("Completed paired observations on a single virtual display. No claim about physical devices, Explorer interaction, or release readiness.")
if __name__=='__main__':stats('motion.csv')
