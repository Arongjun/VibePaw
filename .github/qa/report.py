# SPDX-License-Identifier: GPL-3.0-only
"""Same-frame metric guard. Diagnostic only, no product or release approval.
CSV: trial,variant,saver,phase,t_ms,barX,barY,ledgeY,left,right,mergedExtra.
Never read screenshots or include raw screen data. Never interpolate a missing frame.
"""
import csv, math, collections, statistics as st
from pathlib import Path

PLAN = [(n,a,int(n==6),p) for n in range(1,7) for a in (0,1)
        for p in range(2 if n==6 else 3)]
AXIS = ['X-first','Y-first','Y-heldFocus']
NAMES = ['baseline','down40','full','after_movement','first125','steady','turn','release','settled']
def q(values,f=.95):
    return sorted(values)[max(0,math.ceil(len(values)*f)-1)] if values else float('nan')
def reason(r,p):
    _,x,y,ys,l,rgt,_=r
    if x<0 or y<0: return 'no_marker'
    if ys<0: return 'no_cold'
    if not p and (l<0 or not 394<=rgt-l<=476): return 'bad_width'
    return 'ok'
def offset(r,p):
    if reason(r,p)!='ok':return None
    return r[3]-r[2] if p else (r[4]+r[5])*.5-r[1]-232
def read(path,errors):
    groups=collections.defaultdict(list)
    if not Path(path).is_file():
        errors.append('no CSV: aborted before measurement?')
        return groups
    with open(path, encoding='utf8', newline='') as f:
        for i,row in enumerate(csv.reader(f),1):
            try:
                if len(row) not in (10,11):raise ValueError()
                key=tuple(map(int,row[:4]))
                extra=int(row[10]) if len(row)>10 else 0
                if len(row)==10 and 'merged metadata absent' not in errors:
                    errors.append('merged metadata absent')
                v=(float(row[4]),*map(int,row[5:10]),extra)
                if key not in PLAN or not math.isfinite(v[0]) or not 0<=extra<=10000:raise ValueError()
                if any(not -1<=s<=4096 for s in v[1:6]):raise ValueError()
                if v[0]<0 and v[0]!=-1000:raise ValueError()
                groups[key].append(v)
            except (ValueError,IndexError):
                errors.append(('invalid row',i))
    return groups

def extrema_for(marker,index):
    extrema=[]
    for r in marker:
        t,x=r[0],r[index]
        values=[u[index] for u in marker if abs(u[0]-t)<=70]
        if len(values)<3 or max(values)-min(values)<6: continue
        if x not in (min(values),max(values)):continue
        if not any(0<t-u[0]<=72 and abs(u[index]-x)>2 for u in marker): continue
        if not any(0<u[0]-t<=72 and abs(u[index]-x)>2 for u in marker): continue
        if not extrema or t-extrema[-1]>95:extrema.append(t)
    return extrema

def coverage(sample,p,base):
    counts=collections.Counter(reason(r,p) for r in sample)
    extra=sum(r[6] for r in sample)
    # The X shoulder width is logged on Y too, but not a Y exclusion.
    bad_x=sum(reason(r,0)=='bad_width' for r in sample)
    n=len(sample)
    missing=n-counts['ok']
    errors=[abs(offset(r,p)-base) for r in sample if reason(r,p)=='ok'] if base is not None else []
    # Finite/distribution-free rank bounds under the two extremes for
    # censored samples. Never use ordinary observed p95 as population p95.
    def bound(num):
        size=num+len(errors)
        if not size or not errors:return 'NA'
        rank=math.ceil(.95*size)
        e=sorted(errors)
        lo=0 if rank<=num else e[rank-num-1]
        hi=math.inf if rank>len(e) else e[rank-1]
        return f'{lo:.1f}..{hi:.1f}'
    line=(f"ok={n-missing}/{n} no_marker={counts['no_marker']} no_cold={counts['no_cold']} "
          f"bad_width={counts['bad_width']} xwidth_bad_any={bad_x} merged_extra={extra} "
          f"drop_pct={100*missing/n if n else math.nan:.1f} "
          f"observed_abs_q95_px={q(errors):.1f} possible_q95_px={bound(missing)} "
          f"with_merged_sensitivity={bound(missing+extra)}")
    return (n,missing,extra,line)

def stats(path):
    errors=[]
    groups=read(path,errors)
    ledger={}
    summary=collections.defaultdict(dict)
    for key in PLAN:
        n,a,b,p=key
        label=f'trial={n} app={a} saver={b} axis={AXIS[p]}'
        rows=groups[key]
        index=1 if p==0 else 2
        duration=3100 if p else 860
        baseline=[r for r in rows if r[0]<0]
        pre=[r for r in baseline if reason(r,p)=='ok']
        base=st.median(offset(r,p) for r in pre) if len(pre)>=4 else None
        during=[r for r in rows if 0<=r[0]<duration]
        marker=[r for r in during if r[1]>=0 and r[2]>=0]
        ref=st.median(r[index] for r in pre) if pre else None
        start=next((r[0] for r in marker if ref is not None and abs(r[index]-ref)>=5),None)
        extrema=extrema_for(marker,index)
        # Derive masks using only marker/time, even if the region of snow
        # above the marker was unreadable for the entire reversal.
        moving=[r for r in during if start is not None and r[0]>=start]
        def is_turn(r):return any(abs(r[0]-t)<=60 for t in extrema)
        phases=dict(baseline=baseline,down40=[r for r in during if r[0]<40],full=during,
            after_movement=moving,first125=[r for r in moving if r[0]<start+125],
            steady=[r for r in moving if r[0]>=start+125 and not is_turn(r)],
            turn=[r for r in during if is_turn(r)],
            release=[r for r in rows if r[0]>=duration],
            settled=[r for r in rows if r[0]>duration+120])
        for name,subset in phases.items():
            count,missing,extra,line=coverage(subset,p,base)
            ledger[key,name]=(count,missing,extra)
            print(f'coverage {label} section={name} {line}')
            if name in ('full','after_movement','first125','steady','turn','settled'):
                if count and 20*missing>=count: errors.append((key,name,'detector tail censored'))
                if count and 20*(missing+extra)>=count+extra:errors.append((key,name,'capture tail censored'))
        if not rows:
            errors.append((key,'no rows / not run'))
            continue
        if any(b[0]<=a[0] and a[0]>=0 for a,b in zip(rows,rows[1:])) or any(r[0]>duration+310.01 for r in rows):
            errors.append((key,'bad timing'))
            continue
        if base is None:
            errors.append((key,'no calibration'))
            continue
        valid=[r for r in during if reason(r,p)=='ok']
        if len(valid)<duration/48 or len(valid)<.8*len(during):
            errors.append((key,'weak coverage'))
            continue
        if start is None or len(extrema)<(7 if p else 1):
            errors.append((key,'insufficient reversals'))
            continue
        travel=max(r[index] for r in valid)-min(r[index] for r in valid)
        if travel<1.7*(72 if p else 135):errors.append((key,'short travel'))
        def values(name):
            return [abs(offset(r,p)-base) for r in phases[name] if reason(r,p)=='ok']
        early,turn,steady,release,abs_err=map(values,['first125','turn','steady','settled','after_movement'])
        if not early or not turn or not steady or len(release)<2 or not abs_err:
            errors.append((key,'insufficient subphase'))
            continue
        frame=[v[0]-u[0] for u,v in zip(during,during[1:])]
        speed=[1000*abs(v[index]-u[index])/(v[0]-u[0]) for u,v in zip(during,during[1:]) if u[1]>=0 and v[1]>=0]
        longest=span=streak=0
        step=st.median(frame)
        prev=0
        for r in moving:
            t=r[0]
            d=offset(r,p)
            if d is None or abs(d-base)<=8:
                streak=0
                continue
            if t-prev>1.7*step or r[6]:streak=0
            if not streak:first=t
            streak+=1
            longest=max(longest,streak)
            span=max(span,t-first)
            prev=t
        worst=max((r for r in moving if reason(r,p)=='ok'),key=lambda r:abs(offset(r,p)-base))
        print(f"observed_worst {label} t_ms={worst[0]:.2f} left={worst[4]} right={worst[5]} width_px={worst[5]-worst[4]} base_bias={base:.1f} amplitude={travel:.0f} turns={len(extrema)}")
        over=lambda px:100*sum(d>px for d in abs_err)/len(abs_err)
        qs=('start_px','fast_px','turn_px','rest_px','interval_ms','speed_px_s','abs_max','p99','mae','over8_pct','over16_pct','over8_run','over8_ms')
        numbers=[q(early),q(steady),q(turn),q(release),q(frame),q(speed),max(abs_err),q(abs_err,.99),st.mean(abs_err),over(8),over(16),longest,span]
        print(f"observed_only {label} "+" ".join(f'{k}={z:.1f}' for k,z in zip(qs,numbers)))
        if not b:
            for k,z in zip(qs,numbers):summary[p,k][n,a]=z
    for n,a,b,p in PLAN:
        if a: continue
        for name in NAMES:
            old,d0,c0=ledger[(n,0,b,p),name]
            new,d1,c1=ledger[(n,1,b,p),name]
            if not old or not new:continue
            skew=100*abs(d0/old-d1/new)
            all_skew=100*abs((d0+c0)/(old+c0)-(d1+c1)/(new+c1))
            count_skew=100*abs(old-new)/max(old,new)
            if skew>=5 or all_skew>=5:
                errors.append((n,b,p,name,'dropout skew >=5pp'))
            print(f'pair_coverage trial={n} axis={AXIS[p]} section={name} old_drop={d0}/{old} new_drop={d1}/{new} skew_pp={skew:.2f} with_merged_skew_pp={all_skew:.2f} count_difference_pct={count_skew:.1f}')
    if errors:
        print('No version comparison. Missing data may hide large offsets.')
        raise SystemExit(f"INCONCLUSIVE: {sum(bool(groups[k]) for k in PLAN)}/34 recorded phases; errors={errors}")
    for (part,key),g in sorted(summary.items()):
        old=[g[(n,0)] for n in range(1,6)]
        new=[g[(n,1)] for n in range(1,6)]
        paired=[a-b for a,b in zip(old,new)]
        gap=[abs(a-b) for i,a in enumerate(old) for b in old[:i]]
        fmt=lambda a: f"{st.median(a):.1f}[{min(a):.1f},{max(a):.1f}]"
        print(f"observed_pair axis={AXIS[part]} {key} baseline={fmt(old)} candidate={fmt(new)} old_minus_new={st.median(paired):.1f} old_old_noise={st.median(gap):.1f} lower={sum(x>0 for x in paired)}/5 paired={[round(p,1) for p in paired]}")
    print("Observed conditional statistics only. Not a physical-device, Explorer or release approval.")
if __name__=='__main__':stats('motion.csv')
