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
        duration=[860,3100,3100][part]
        axis=['X-first','Y-first','Y-heldFocus'][part]
        index=1 if part==0 else 2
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
        valid=[(r[0],r[index],offset(r)-baseline) for r in rows if 0<=r[0]<duration and offset(r)!=None]
        total=sum(0<=r[0]<duration for r in rows)
        rate=len(valid)/max(1,total)
        if len(valid)<duration/48 or rate<.8:
            errors.append(('weak coverage',run,app,part,len(valid),total))
            continue
        peak=[135,72,72][part]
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
        start=next((t for t,x,d in valid if abs(x-st.median([r[index] for r in rows if r[0]<0 and offset(r)!=None]))>=5),None)
        if len(extrema)<[1,7,7][part] or start is None:
            errors.append(('no trustworthy reversals',run,app,part,len(extrema)))
            continue
        early=[abs(d) for t,x,d in valid if start<=t<start+125]
        turn=[abs(d) for t,x,d in valid if any(abs(t-a)<=60 for a in extrema)]
        steady=[abs(d) for t,x,d in valid if t>=start+125 and all(abs(t-a)>60 for a in extrema)]
        release=[abs(offset(r)-baseline) for r in rows if duration+120<r[0] and offset(r)!=None]
        if not early or not turn or not steady or len(release)<2:errors.append(('insufficient phases',run,app,part))
        frame=[b[0]-a[0] for a,b in zip(valid,valid[1:])]
        v=[1000*abs(b[1]-a[1])/(b[0]-a[0]) for a,b in zip(valid,valid[1:]) if b[0]>a[0]]
        valid_data=[(t,d) for t,x,d in valid if t>=start]
        abs_err=[abs(d) for t,d in valid_data]
        longest=span=streak=0
        prev=0
        step=st.median(frame)
        for row in rows:
            t=row[0]
            if t<start or t>=duration: continue
            d=offset(row)
            if d is None or abs(d-baseline)<=8:
                streak=0
                continue
            if t-prev>1.7*step:streak=0
            if not streak: first=t
            streak+=1
            longest=max(longest,streak)
            span=max(span,t-first)
            prev=t
        worst_t=max(valid_data,key=lambda pair:abs(pair[1]))[0]
        worst=next(row for row in rows if row[0]==worst_t)
        print(f"worst trial={run} app={app} saver={saver} phase={part} t_ms={worst_t:.2f} span_px={worst[5]-worst[4]} base_bias={baseline:.1f} amplitude={max(movement)-min(movement):.0f} drop={total-len(valid)}/{total}")
        over=lambda px:100*sum(d>px for d in abs_err)/len(abs_err)
        keys=('start_px','fast_px','turn_px','rest_px','interval_ms','speed_px_s','abs_max','p99','mae','over8_pct','over16_pct','over8_run','over8_ms')
        values=[q(early),q(steady),q(turn),q(release),q(frame),q(v),max(abs_err),q(abs_err,.99),st.mean(abs_err),over(8),over(16),longest,span]
        print(f"trial={run} app={app} saver={saver} axis={['X-first','Y-first','Y-heldFocus'][part]} valid={len(valid)}/{total} turns={len(extrema)} ", end='')
        print(" ".join(f'{k}={n:.1f}' for k,n in zip(keys,values)))
        if not saver:
            for i,k in enumerate(keys):
                summary[(part,k)][(run,app)]=values[i]
    for (part,key),g in sorted(summary.items()):
        if not all((n,a) in g for n in range(1,6) for a in [0,1]):continue
        old=[g[(n,0)] for n in range(1,6)]
        new=[g[(n,1)] for n in range(1,6)]
        paired=[a-b for a,b in zip(old,new)]
        gap=[abs(a-b) for i,a in enumerate(old) for b in old[:i]]
        fmt=lambda a: f"{st.median(a):.1f}[{min(a):.1f},{max(a):.1f}]"
        print(f"axis={['X-first','Y-first','Y-heldFocus'][part]} {key} baseline={fmt(old)} candidate={fmt(new)} old_minus_new={st.median(paired):.1f} old_old_noise={st.median(gap):.1f} lower={sum(x>0 for x in paired)}/5 paired={[round(p,1) for p in paired]}")
    if errors or len(groups)!=34:
        raise SystemExit(f"INCONCLUSIVE: {len(groups)}/34 phases; errors={errors}")
    print("Completed paired observations on a single virtual display. No claim about physical devices, Explorer interaction, or release readiness.")
if __name__=='__main__':stats('motion.csv')

