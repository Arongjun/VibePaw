// SPDX-License-Identifier: GPL-3.0-only
// Pixel statistics confined to the strip above a verified Explorer taskbar.
#pragma once
#include <array>
#include <cstdint>
#include <algorithm>
namespace roll {
constexpr int W=384,H=104;
constexpr int cx[3]={113,223,333};
struct Reading {
    int ok=0, red=0, gold=0;
    int tops[3]{}, spans[3]{};
};
inline Reading measure(const unsigned char* data,int stride){
    Reading out{};
    for(int k=0;k<3;k++){
        for(int x=cx[k]-78;x<=cx[k];x++) {
            const auto *p=data+(H-4)*stride+x*4;
            out.ok+=p[0]>156&&p[1]>149&&p[2]>142;
        }
        for(int h=12;h<H;h++){
            int white=0;
            for(int dx=-12;dx<=12;dx++){
                const auto *p=data+(H-h)*stride+(cx[k]+dx)*4;
                int b=p[0],g=p[1],r=p[2];
                if(k==0 && h>=24 && h<=69){
                    out.red+=r>145&&r-g>87&&r-b>84&&g<105;
                    out.gold+=r>169&&g>=105&&g<=180&&r-g>48&&g-b>56;
                }
                if(dx>=-5&&dx<=5) white+=b>160&&g>150&&r>132;
            }
            if(white>=6){
                out.tops[k]=h;
                out.spans[k]++;
            }
        }
    }
    return out;
}
}

