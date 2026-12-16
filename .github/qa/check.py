import pathlib,re,sys
groups={}
for mode in ('before','after'):
 for trial in (1,2):
  lines=pathlib.Path(f'{mode}-{trial}.log').read_text(encoding='utf-8-sig')
  matches=re.findall(r'observer_calibration axis=(\d+) measured=(\d+) merged_extra=(\d+) gap_p95_ms=([\d.]+) markers=(\d+) false_positive=(\d+)',lines)
  if len(matches)!=2 or {m[0] for m in matches}!={'0','1'}:
   sys.exit(f'Unqualified fixture output {mode}-{trial}')
  for axis,n,extra,gap,markers,false_positive in matches:
   n,extra,gap,markers,false_positive=int(n),int(extra),float(gap),int(markers),int(false_positive)
   if n<20 or markers<n*.90 or false_positive or gap<=0: sys.exit(f'Invalid geometry/time control {mode}-{trial} axis={axis}')
   rate=100*extra/(n+extra)
   groups.setdefault((mode,axis),[]).append((rate,gap))
   print(f'CALIBRATION mode={mode} trial={trial} axis={axis} sampled={n} combined={extra} combine_pct={rate:.2f} gap95_ms={gap:.2f}')
good=all(len(v)==2 and all(rate<5 and gap<=36 for rate,gap in v) for (mode,_),v in groups.items() if mode=='after')
print(f'CALIBRATION low_loss={int(good)}. Synthetic Windows only; no app or latency release test performed.')
sys.exit(0 if good else 1)
