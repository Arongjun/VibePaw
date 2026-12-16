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
    int cover[3]{},deep[3]{},hits[3]{},gap[3]{},volume[3]{},peak[3]{},lateral[3]{};
    bool ready(int k) const {return cover[k]>=77 && deep[k]>=74 && hits[k]==9;}
};
inline Reading measure(const unsigned char* data,int stride){
    Reading out{};
    for(int k=0;k<3;k++){
        for(int x=cx[k]-78;x<=cx[k];x++) {
            auto whiteAt=[&](int dx,int h){
                const auto *p=data+(H-h)*stride+(x+dx)*4;
                return p[0]>156 && p[1]>149 && p[2]>142;
            };
            bool surface=whiteAt(0,4), deep=whiteAt(0,6);
            out.ok+=surface;out.cover[k]+=surface;out.deep[k]+=deep;
            // Require painted snow two pixels ABOVE the gesture, not only the antialiased rim.
            for(int j=0;j<=8;j++) if(x==cx[k]-78+(j*78+4)/8){
                out.hits[k]+=surface&&deep&&whiteAt(-1,6)&&whiteAt(1,6);
            }
            out.gap[k]+=!whiteAt(0,3);
        }
        // Wider region along the WHOLE drag for partial/progress diagnosis.
        // Run length and integrated row count cannot satisfy the actual final gate.
        for(int h=12;h<=40;h++){
            int run=0;
            for(int x=cx[k]-89;x<=cx[k]+14;x++){
                const auto *p=data+(H-h)*stride+x*4;
                bool body=p[0]>160&&p[1]>150&&p[2]>132;
                out.volume[k]+=body;
                run=body ? run+1 : 0;
                if(run>=6){
                    out.peak[k]=h;
                    out.lateral[k]=x-2-cx[k];
                }
            }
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
