// SPDX-License-Identifier: GPL-3.0-only
// Only reads owner identity, types and bounds in a disposable hosted VM.
// No inspection of icon names, input, screenshots or Explorer memory.

// Microsoft MIDL headers require COM's `interface` before any forward declarations.
#define NOMINMAX
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <objbase.h>
#include <ole2.h>
#include <oleacc.h>
#include <shellapi.h>
#ifdef _MSC_VER
#include <UIAutomation.h>
#else
#include <uiautomation.h>
#endif
#include <wrl/client.h>
#include <cstdio>
#include <cwchar>
#include <cstring>
#include <algorithm>
#include <vector>
#include <map>
using Microsoft::WRL::ComPtr;
static DWORD pidOf(HWND h){DWORD pid=0;if(h)GetWindowThreadProcessId(h,&pid);return pid;}
static bool hasClass(HWND h,const wchar_t *want){wchar_t s[48]{};return h&&GetClassNameW(h,s,48)>0&&!wcscmp(s,want);}
static bool var(const char *k,const char *v){
    char got[120]{};DWORD n=GetEnvironmentVariableA(k,got,sizeof got);
    return n && n<sizeof got && !strcmp(got,v);
}
struct Uia {
    ComPtr<IUIAutomation> api;
    ComPtr<IUIAutomationCacheRequest> cache;
    HRESULT init(){
        HRESULT hr=CoCreateInstance(__uuidof(CUIAutomation8),nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(api.GetAddressOf()));
        if(FAILED(hr))return hr;
        ComPtr<IUIAutomation2> bounded;
        if(FAILED(hr=api.As(&bounded)))return hr;
        if(FAILED(hr=bounded->put_ConnectionTimeout(100)))return hr;
        if(FAILED(hr=bounded->put_TransactionTimeout(100)))return hr;
        if(FAILED(hr=api->CreateCacheRequest(cache.GetAddressOf())))return hr;
        if(FAILED(hr=cache->put_TreeScope(TreeScope_Element)))return hr;
        if(FAILED(hr=cache->put_AutomationElementMode(AutomationElementMode_None))) return hr;
        return cache->AddProperty(UIA_ControlTypePropertyId);
    }
    std::map<int,std::map<int,int>> types;
    int row=0;
    bool clear(POINT p,DWORD shell){
        auto tagged=[&](int type,bool ok=false){++types[row][type];return ok;};
        HWND h=WindowFromPhysicalPoint(p);
        if(!hasClass(h,L"SysListView32")||pidOf(h)!=shell)return tagged(pidOf(h)!=shell?-1:-2);
        HWND par=GetAncestor(h,GA_PARENT),root=GetAncestor(h,GA_ROOT);
        if(!hasClass(par,L"SHELLDLL_DefView") || pidOf(par)!=shell || pidOf(root)!=shell ||
            !(hasClass(root,L"WorkerW")||hasClass(root,L"Progman")))return tagged(-3);
        ComPtr<IUIAutomationElement> el;
        CONTROLTYPEID type=0;
        HRESULT hr=api->ElementFromPointBuildCache(p,cache.Get(),&el);
        if(FAILED(hr)||!el) return tagged(FAILED(hr)?(int)hr:-4);
        hr=el->get_CachedControlType(&type);
        if(FAILED(hr)) return tagged((int)hr);
        if(h!=WindowFromPhysicalPoint(p)) return tagged(-5);
        return tagged(type,type==UIA_ListControlTypeId);
    }
};
static int inspect() {
    HWND shell=GetShellWindow(),task=FindWindowW(L"Shell_TrayWnd",nullptr);
    DWORD pid=pidOf(shell);
    RECT bar{},work{};const int w=GetSystemMetrics(SM_CXSCREEN),h=GetSystemMetrics(SM_CYSCREEN);
    APPBARDATA appbar{};appbar.cbSize=sizeof(appbar);
    if(!pid || !task || pidOf(task)!=pid || !IsWindowVisible(task) ||
       !GetWindowRect(task,&bar) || !SystemParametersInfoW(SPI_GETWORKAREA,0,&work,0) ||
       bar.bottom<h-24 || bar.top<work.bottom-6 || bar.top>h-8 ||
       (SHAppBarMessage(ABM_GETSTATE,&appbar)&ABS_AUTOHIDE)!=0) {
        printf("UNAVAILABLE shell=%d taskbar=%d measured=%ld\n",!!shell,!!task,h-work.bottom);
        return 2;
    }
    Uia u;
    HRESULT hr=u.init(); if(FAILED(hr)){printf("UNAVAILABLE UIA=0x%08lx\n",(unsigned long)hr);return 2;}
    LARGE_INTEGER f{};QueryPerformanceFrequency(&f);
    std::vector<double> costs; int gap=0,peak=0;
    printf("bar_left=%ld right=%ld top=%ld bottom=%ld work_bottom=%ld screen_height=%d\n",bar.left,bar.right,bar.top,bar.bottom,work.bottom,h);
    std::map<int,int> gaps,peaks;
    for(int x=std::max(100,w/6);x<w*3/4;x+=12) {
        bool ok=true;
        for(int y:{3,4,6,8,12,13,16,22,29,36,47,56,80,118}) {
            u.row=y;
            LARGE_INTEGER a{},b{};QueryPerformanceCounter(&a);
            bool list=u.clear({x,bar.top-y},pid);
            QueryPerformanceCounter(&b);
            double dt=(b.QuadPart-a.QuadPart)*1000.0/f.QuadPart;
            costs.push_back(dt);
            bool valid=list&&dt<55;
            gaps[y]=valid?gaps[y]+12:0;peaks[y]=std::max(gaps[y],peaks[y]);
            ok=ok&&valid;
        }
        gap=ok?gap+12:0;peak=std::max(gap,peak);
    }
    std::sort(costs.begin(),costs.end());
    printf("shell=1 bottom_taskbar=1 safe_span_px=%d dpi=%u uia_points=%zu p50_ms=%.3f p95_ms=%.3f\n",
        peak,GetDpiForSystem(),costs.size(),costs.empty()?0:costs[costs.size()/2],costs.empty()?0:costs[costs.size()*95/100]);
    for(auto const& [row,types]:u.types){
        printf("above_taskbar_px=%d safe_span_px=%d",row,peaks[row]);
        for(auto const& [type,n]:types)printf(" code_%d=%d",type,n);
        putchar('\n');
    }
    if(peak<366)return 2;
    puts("EXPLORER_READY: read-only shell capability; no snow app started or mouse input sent.");
    return 0;
}
int main(){
    if(!var("GITHUB_ACTIONS","true")||!var("RUNNER_ENVIRONMENT","github-hosted")||
       !var("GITHUB_REPOSITORY","Arongjun/VibePaw")||!var("GITHUB_REF","refs/heads/qa/vibepaw-windows-final"))
       return 2;
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    if(FAILED(CoInitializeEx(nullptr,COINIT_MULTITHREADED)))return 2;
    int code=inspect();CoUninitialize();return code;
}

