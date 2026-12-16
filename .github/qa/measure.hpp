// SPDX-License-Identifier: GPL-3.0-only
// Aggregate indicators from one compositor surface. No scene pixels are serialized.
#pragma once
#include <algorithm>
#include <cstdint>
#include <vector>
#include <cmath>
namespace metric {
constexpr int width=464, height=144, originX=242, originY=246;
constexpr int cropX=30, cropY=68, cropW=884, cropH=380;
constexpr int stripe=80, stripeH=19;
inline int clientTopDelta=0;
struct View {
    const uint8_t *data;
    int pitch;
    const uint8_t* at(int x,int y) const { return data+y*pitch+x*4; }
    bool marked(int x,int y) const { auto p=at(x,y); return p[2]>205 && p[0]>165 && p[1]<75; }
    bool shoulder(int x,int y) const {
        auto p=at(x,y);
        return p[0]>170 && p[1]>163 && p[2]>153;
    }
    // Production snow body is blue-tinted, unlike the neutral Windows frame.
    // A single light accent stripe / border is NOT a ledge.
    bool white(int x,int y) const {
        auto p=at(x,y); int b=p[0],g=p[1],r=p[2];
        return b>175 && g>163 && r>153 && b-r>=11 && b-r<=46 && g-r>=4 && b-g>=4;
    }
};
struct Sample {
    int x=-1,y=-1,ys=-1,left=-1,right=-1,density=0;
    bool marker() const { return x>=0; }
    bool hasSnow() const { return marker() && ys>=0; }
    bool horizontal() const {return hasSnow() && left>=0 && right-left>=width-70 && right-left<=width+12;}
};
inline Sample observe(View v){
    Sample s{};
    int top=-1;
    // The bottom reversal can put the last marker row exactly at cropH-1.
    // All stripeH pixels still fit there; do not delete that extremum.
    for(int y=stripe;y<=cropH-stripeH;++y){
        int n=0;
        for(int x=0;x<cropW;x+=8) n+=v.marked(x,y);
        if(n>=width/8-5){ top=y; break; }
    }
    if(top<0) return s;
    int first=cropW,last=-1;
    for(int x=0;x<cropW;++x) {
        int n=0;
        for(int dy=2;dy<stripeH-1;dy+=2) n+=v.marked(x,top+dy);
        if(n>=5){ first=std::min(first,x); last=x; }
    }
    if(std::abs(last-first+1-width)>3) return s;
    const int y0=top-stripe-clientTopDelta;
    s.x=first+cropX; s.y=y0+cropY;
    // The coloured stripe stays visible under a lagging ledge. Never use
    // GetWindowRect from a different instant to infer a displayed pixel gap.
    int yEdge=-1;
    for(int y=std::min(cropH-1,y0+100);y>=std::max(0,y0-100);--y){
        int n=0;
        for(int x=first+60;x<=last-60;x+=2) n+=v.white(x,y);
        if(n<125 || y<2) continue;
        int one=0,two=0;
        for(int x=first+60;x<=last-60;x+=2){ one+=v.white(x,y-1); two+=v.white(x,y-2); }
        if(one>=100 && two>=85){ yEdge=y;s.density=n;break; }
    }
    if(yEdge<0) return s;
    s.ys=yEdge+cropY+1;
    // Width from both supported shoulders. Reject narrow, scattered and obscured ridges.
    // Neutral white surfaces can continue far past the snow edge. A true
    // shoulder must also have the same blue-tinted two-row support as
    // the cold ridge. Search the full crop: x is never clipped to the
    // moving window, and acceptance bounds below remain independent.
    int strip=0, proof=0;
    int ring[14]{},cold[14]{};
    for(int x=0;x<cropW;x++) {
        int w=0;
        for(int y=std::max(0,yEdge-5);y<=yEdge;y++) w+=v.shoulder(x,y);
        strip-=ring[x%14]; ring[x%14]=w>=3; strip+=ring[x%14];
        proof-=cold[x%14];
        cold[x%14]=(v.white(x,yEdge)+v.white(x,yEdge-1)+v.white(x,yEdge-2))>=2;
        proof+=cold[x%14];
        if(strip>=12 && proof>=10 && x>=13) {
            if(s.left<0) s.left=x-13+cropX+2;
            s.right=x+1+cropX-2;
        }
    }
    return s;
}
}

