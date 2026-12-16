// SPDX-License-Identifier: GPL-3.0-only
// Unmodified VibePaw on a disposable hosted runner only.
// Read aggregate statistics of a verified Explorer desktop strip, never save pixels.
#define main explorer_preflight_main
#include "explorer.cpp"
#undef main
#include <dwmapi.h>
#include <d3d11.h>
#include <dxgi1_2.h>
#include <atomic>
#include <thread>
#include <functional>
#include "roll.hpp"
using namespace roll;
static long long qpc() { LARGE_INTEGER t; QueryPerformanceCounter(&t); return t.QuadPart; }
static double ms(long long t) { LARGE_INTEGER f; QueryPerformanceFrequency(&f); return t*1000.0/f.QuadPart; }

static void rate() {
    DEVMODEW mode{}; mode.dmSize=sizeof(mode);
    if(EnumDisplaySettingsW(nullptr,ENUM_CURRENT_SETTINGS,&mode))
        printf("enum_hz=%lu\n",mode.dmDisplayFrequency);
    DWM_TIMING_INFO timing{}; timing.cbSize=sizeof(timing);
    if(SUCCEEDED(DwmGetCompositionTimingInfo(nullptr,&timing)))
        printf("dwm_refresh=%u/%u compose=%u/%u refresh_period_ms=%.3f\n",
            timing.rateRefresh.uiNumerator,timing.rateRefresh.uiDenominator,
            timing.rateCompose.uiNumerator,timing.rateCompose.uiDenominator,ms(timing.qpcRefreshPeriod));
    UINT32 a=0,b=0;
    auto err=GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS,&a,&b);
    if(!err && a>0 && a<=32 && b<=96) {
        std::vector<DISPLAYCONFIG_PATH_INFO> paths(a);
        std::vector<DISPLAYCONFIG_MODE_INFO> modes(b);
        err=QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS,&a,paths.data(),&b,modes.data(),nullptr);
        if(!err) for(UINT32 i=0;i<a;i++)
            printf("path_hz=%u/%u\n",paths[i].targetInfo.refreshRate.Numerator,paths[i].targetInfo.refreshRate.Denominator);
    }
    if(err) printf("display_config_error=%ld\n",err);
}

static bool env(const char *key, const char *want) {
    char value[128]{};
    DWORD n = GetEnvironmentVariableA(key,value,sizeof value);
    return n && n < sizeof value && !strcmp(value,want);
}
static int fail(const char *stage,HRESULT hr=E_FAIL) {
    printf("UNAVAILABLE stage=%s hr=0x%08lx\n",stage,(unsigned long)hr);
    return 2;
}
#define HR(expr) do { HRESULT hres_=(expr); if(FAILED(hres_)) return fail(#expr,hres_); } while(0)

struct App {
    HANDLE job=nullptr, process=nullptr;
    ~App(){
        if(job) CloseHandle(job);
        if(process) {
            WaitForSingleObject(process,5000);
            CloseHandle(process);
        }
    }
    bool start(const wchar_t *path){
        job=CreateJobObjectW(nullptr,nullptr);
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION info{};
        info.BasicLimitInformation.LimitFlags=JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if(!job || !SetInformationJobObject(job,JobObjectExtendedLimitInformation,&info,sizeof info)) return false;
        STARTUPINFOW si{};si.cb=sizeof si;
        PROCESS_INFORMATION pi{};
        if(!CreateProcessW(path,nullptr,nullptr,nullptr,FALSE,CREATE_SUSPENDED|CREATE_NO_WINDOW,
                          nullptr,nullptr,&si,&pi)) return false;
        process=pi.hProcess;
        bool ok=AssignProcessToJobObject(job,process) && ResumeThread(pi.hThread)!=DWORD(-1);
        if(!ok) TerminateProcess(process,4);
        CloseHandle(pi.hThread);
        return ok;
    }
    bool alive(){ return process && WaitForSingleObject(process,0)==WAIT_TIMEOUT; }
    double cpu(){
        JOBOBJECT_BASIC_ACCOUNTING_INFORMATION info{};
        if(!QueryInformationJobObject(job,JobObjectBasicAccountingInformation,&info,sizeof info,nullptr)) return -1;
        return (info.TotalKernelTime.QuadPart+info.TotalUserTime.QuadPart)/10000.0;
    }
    DWORD processes(){
        JOBOBJECT_BASIC_ACCOUNTING_INFORMATION info{};
        if(!QueryInformationJobObject(job,JobObjectBasicAccountingInformation,&info,sizeof info,nullptr)) return 0;
        return info.ActiveProcesses;
    }
};

static bool sendMouse(DWORD flags,int x=0,int y=0) {
    INPUT input{}; input.type=INPUT_MOUSE; input.mi.dwFlags=flags;
    if(flags&MOUSEEVENTF_MOVE) {
        input.mi.dwFlags|=MOUSEEVENTF_ABSOLUTE;
        input.mi.dx=(LONG)((x+0.5)*65536.0/GetSystemMetrics(SM_CXSCREEN));
        input.mi.dy=(LONG)((y+0.5)*65536.0/GetSystemMetrics(SM_CYSCREEN));
    }
    return SendInput(1,&input,sizeof(INPUT))==1;
}

// Normal test-owned window, well above/left of the entire Explorer test strip.
// A synthetic click is allowed only on its own verified HTCLIENT area.
struct FixtureFocus {
    HANDLE ready=CreateEventW(nullptr,TRUE,FALSE,nullptr);
    HWND target=nullptr;
    std::thread ui;
    DWORD tid=0;
    std::atomic<int> down{0},up{0};
    static LRESULT CALLBACK proc(HWND h,UINT m,WPARAM a,LPARAM b) {
        auto self=(FixtureFocus*)GetWindowLongPtrW(h,GWLP_USERDATA);
        if(m==WM_NCCREATE) {
            self=(FixtureFocus*)((CREATESTRUCTW*)b)->lpCreateParams;
            SetWindowLongPtrW(h,GWLP_USERDATA,(LONG_PTR)self);
        }
        if(self&&m==WM_LBUTTONDOWN)++self->down;
        if(self&&m==WM_LBUTTONUP)++self->up;
        return DefWindowProcW(h,m,a,b);
    }
    bool claim(){
        if(!ready)return false;
        ui=std::thread([this](){
            tid=GetCurrentThreadId();
            WNDCLASSW wc{};wc.lpfnWndProc=proc;wc.hInstance=GetModuleHandleW(nullptr);
            wc.lpszClassName=L"VibePaw_QA_Focus";wc.hbrBackground=GetSysColorBrush(COLOR_WINDOW);
            if(!RegisterClassW(&wc)){SetEvent(ready);return;}
            target=CreateWindowExW(WS_EX_APPWINDOW,wc.lpszClassName,L"VibePaw foreground check",
                WS_OVERLAPPEDWINDOW|WS_VISIBLE,52,92,246,144,nullptr,nullptr,wc.hInstance,this);
            SetEvent(ready);
            if(!target)return;
            MSG m{};
            while(GetMessageW(&m,nullptr,0,0)>0){TranslateMessage(&m);DispatchMessageW(&m);}
        });
        if(WaitForSingleObject(ready,4000)!=WAIT_OBJECT_0||!target)return false;
        Sleep(490);
        if(!sendMouse(MOUSEEVENTF_MOVE,126,168))return false;
        Sleep(140);
        POINT at{};
        if(!GetPhysicalCursorPos(&at)||at.x!=126||at.y!=168||WindowFromPhysicalPoint(at)!=target||
           pidOf(target)!=GetCurrentProcessId()||pidOf(target)==pidOf(GetShellWindow())||
           SendMessageW(target,WM_NCHITTEST,0,MAKELPARAM(at.x,at.y))!=HTCLIENT ||
           (GetAsyncKeyState(VK_LBUTTON)&0x8000)||(GetAsyncKeyState(VK_RBUTTON)&0x8000))return false;
        if(!sendMouse(MOUSEEVENTF_LEFTDOWN))return false;
        Sleep(65);
        if(!sendMouse(MOUSEEVENTF_LEFTUP)){ sendMouse(MOUSEEVENTF_LEFTUP);return false; }
        Sleep(750);
        GUITHREADINFO gi{};gi.cbSize=sizeof gi;
        bool active=GetGUIThreadInfo(0,&gi)&&gi.hwndActive==target&&gi.hwndFocus==target&&GetForegroundWindow()==target;
        printf("fixture prepared=%d separate_down=%d separate_up=%d known_foreground=%d\n",
            target!=nullptr,down.load(),up.load(),active);
        return active&&down==1&&up==1&&!(GetAsyncKeyState(VK_LBUTTON)&0x8000);
    }
    ~FixtureFocus(){
        if(ui.joinable()){PostThreadMessageW(tid,WM_QUIT,0,0);ui.join();}
        if(ready)CloseHandle(ready);
    }
};
struct TemporaryMotion {
    // GitHub VM only. fWinIni=0: no saved system preference, reset on every return.
    bool animations=false, contents=false;
    ~TemporaryMotion(){
        if(contents) SystemParametersInfoW(SPI_SETDRAGFULLWINDOWS,FALSE,nullptr,0);
        if(animations) SystemParametersInfoW(SPI_SETCLIENTAREAANIMATION,0,nullptr,0);
    }
    bool configure(){
        BOOL a=TRUE,d=TRUE;
        if(!SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION,0,&a,0) ||
           !SystemParametersInfoW(SPI_GETDRAGFULLWINDOWS,0,&d,0)) return false;
        printf("dpi=%u initial_animation=%d initial_full_drag=%d\n",GetDpiForSystem(),(int)a,(int)d);
        if(!a) animations=!!SystemParametersInfoW(SPI_SETCLIENTAREAANIMATION,0,(void*)(INT_PTR)TRUE,0);
        if(!d) contents=!!SystemParametersInfoW(SPI_SETDRAGFULLWINDOWS,TRUE,nullptr,0);
        return SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION,0,&a,0) &&
               SystemParametersInfoW(SPI_GETDRAGFULLWINDOWS,0,&d,0) && a && d;
    }
};

struct Mouse {
    Uia probe;
    DWORD pid=0;
    int origin=0, floor=0,downs=0,ups=0;
    HWND initial=nullptr;
    bool held=false;
    ComPtr<IUIAutomationCacheRequest> focusCache;
    ComPtr<IUnknown> unsupported;
    std::function<void(const char*,int,int)> evidence;
    int lane=0;
    long long started=0;
    bool traceReady(){
        if(FAILED(probe.api->CreateCacheRequest(focusCache.GetAddressOf())))return false;
        return SUCCEEDED(focusCache->put_TreeScope(TreeScope_Element)) &&
            SUCCEEDED(focusCache->put_AutomationElementMode(AutomationElementMode_None)) &&
            SUCCEEDED(focusCache->AddProperty(UIA_IsPasswordPropertyId)) &&
            SUCCEEDED(focusCache->AddProperty(UIA_ControlTypePropertyId)) &&
            SUCCEEDED(probe.api->get_ReservedNotSupportedValue(unsupported.GetAddressOf()));
    }
    bool trace(const char *phase,int index){
        auto begin=qpc();
        POINT p{};
        if(!GetPhysicalCursorPos(&p))return false;
        const int x=p.x-origin,above=floor-p.y;
        if(x<5||x>=W || above<3||above>87)return false;
        HWND fg=GetForegroundWindow(),wnd=WindowFromPhysicalPoint(p);
        HWND root=wnd?GetAncestor(wnd,GA_ROOT):nullptr;
        GUITHREADINFO gi{};gi.cbSize=sizeof gi;
        bool gui=GetGUIThreadInfo(0,&gi)!=FALSE;
        SetLastError(0);
        LONG style=gi.hwndFocus?GetWindowLongW(gi.hwndFocus,GWL_STYLE):0;
        bool styleOK=gi.hwndFocus && (style!=0 || GetLastError()==0);
        bool primary=(GetAsyncKeyState(VK_LBUTTON)&0x8000)!=0;
        bool right=(GetAsyncKeyState(VK_RBUTTON)&0x8000)!=0;
        const auto u=qpc();
        bool desktop=probe.clear(p,pid);
        double pointMs=ms(qpc()-u);
        ComPtr<IUIAutomationElement> focused;
        CONTROLTYPEID type=0;
        int password=-1; // 0 false, 1 true, 2 explicitly unsupported, -1 unknown/error.
        if(SUCCEEDED(probe.api->GetFocusedElementBuildCache(focusCache.Get(),&focused)) && focused){
            focused->get_CachedControlType(&type);
            VARIANT prop;VariantInit(&prop);
            if(SUCCEEDED(focused->GetCachedPropertyValueEx(UIA_IsPasswordPropertyId,TRUE,&prop))){
                if(prop.vt==VT_BOOL && prop.boolVal==VARIANT_FALSE)password=0;
                if(prop.vt==VT_BOOL && prop.boolVal==VARIANT_TRUE)password=1;
                if(prop.vt==VT_UNKNOWN && prop.punkVal && prop.punkVal==unsupported.Get())password=2;
            }
            VariantClear(&prop);
        }
        bool stable=fg==GetForegroundWindow() && wnd==WindowFromPhysicalPoint(p);
        printf("gesture=%d phase=%s step=%d elapsed_ms=%.1f pos=%d,%d held=%d primary=%d other=%d foreground=%d fg_shell_pid=%d fg_point_root=%d gui=%d active_is_fg=%d system_capture=%d focus_exists=%d focus_is_list=%d style_read=%d style_bit32=%d focused_uia_type=%d password_state=%d uia_list=%d uia_ms=%.2f stable=%d trace_ms=%.2f\n",
           downs,phase,index,ms(begin-started),x,above,held,primary,right,fg!=nullptr,pidOf(fg)==pid,fg==root,
           gui,gi.hwndActive==fg,gi.hwndCapture!=nullptr,gi.hwndFocus!=nullptr,hasClass(gi.hwndFocus,L"SysListView32"),styleOK,
           int((style&0x20)!=0),int(type),password,desktop,pointMs,stable,ms(qpc()-begin));
        if(evidence)evidence(phase,lane,index);
        const bool before=!strcmp(phase,"pre_down");
        const bool initialDown=before&&downs==0;
        const bool own=fg==initial&&gi.hwndFocus==initial&&pidOf(fg)==GetCurrentProcessId();
        const bool explorer=fg==root&&pidOf(fg)==pid&&gui&&gi.hwndActive==fg&&
            pidOf(gi.hwndFocus)==pid && hasClass(gi.hwndFocus,L"SysListView32");
        // The 18ms observation is diagnostic only: allow ordinary Explorer
        // activation latency. Require the genuine shell before moving or lifting.
        if(initialDown ? !own : (!explorer && strcmp(phase,"down")!=0))return false;
        // No inputs into icons, apps, protected controls or non-shell areas.
        // The actual VibePaw process enforces its stricter own origin/focus/freshness rules.
        return desktop && pointMs<55 && stable && !right && held==primary && password!=1;
    }
    ~Mouse(){ if(held) sendMouse(MOUSEEVENTF_LEFTUP); }
    bool clear(int x,int above) {
        if(x<5||x>=W||above<3||above>87)return false;
        POINT p{origin+x,floor-above};
        const auto now=qpc();
        bool pass=probe.clear(p,pid);
        return pass&&ms(qpc()-now)<55;
    }
    bool go(int x,int above) {
        if(!clear(x,above)) return false;
        if(!sendMouse(MOUSEEVENTF_MOVE,origin+x,floor-above)) return false;
        Sleep(28);
        POINT p{};
        return GetPhysicalCursorPos(&p)&&p.x==origin+x&&p.y==floor-above;
    }
    bool down(int x,int above) {
        if(held || !go(x,above))return false;
        Sleep(65);
        started=qpc();
        if(!trace("pre_down",0))return false;
        if(!clear(x,above) || (GetAsyncKeyState(VK_LBUTTON)&0x8000) ||
           (GetAsyncKeyState(VK_RBUTTON)&0x8000) || !sendMouse(MOUSEEVENTF_LEFTDOWN))return false;
        held=true;downs++;auto sent=qpc();Sleep(18);
        if(!trace("down",0))return false;
        double left=145.-ms(qpc()-sent);
        if(left>0)Sleep((DWORD)left);
        return trace("held",0);
    }
    bool release(){
        Sleep(100);
        if(!held || !sendMouse(MOUSEEVENTF_LEFTUP))return false;
        held=false; ups++;
        Sleep(90);return trace("up",9);
    }
    bool rollTo(int x,bool press){
        if(press?!down(x-78,4):!go(x-78,4))return false;
        for(int i=1;i<=8;++i) {
            if(!go(x-78+(i*78+4)/8,4))return false;
            if(press && !trace("drag",i))return false;
        }
        return !press||release();
    }
    bool stack(int k) {
        lane=k;
        if(k<1 || k>2 || !down(cx[k],8))return false;
        const int lift=k==1?27:46;
        for(int i=1;i<=4;i++) if(!go(cx[k],8+(lift-8)*i/4))return false;
        for(int x=cx[k]-10;x>=cx[0];x-=10) if(!go(x,lift))return false;
        return release();
    }
};
struct Com {
    HRESULT hr=CoInitializeEx(nullptr,COINIT_MULTITHREADED);
    ~Com(){if(SUCCEEDED(hr))CoUninitialize();}
};
int wmain(int argc,wchar_t **argv) {
    if(!env("GITHUB_ACTIONS","true") || !env("RUNNER_ENVIRONMENT","github-hosted") ||
       !env("GITHUB_REPOSITORY","Arongjun/VibePaw") || !env("GITHUB_REF","refs/heads/qa/vibepaw-windows-final"))
        return fail("not_disposable_ci");
    if(argc!=2 || !env("VP_ISOLATED_RUN","1")) return fail("requires_isolated_fixture");
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    DWORD session=0;
    BOOL composited=FALSE;
    HR(DwmIsCompositionEnabled(&composited));
    if(!ProcessIdToSessionId(GetCurrentProcessId(),&session) || session==0 || !composited)
        return fail("no_interactive_compositor");
    HDESK desktop=OpenInputDesktop(0,FALSE,DESKTOP_READOBJECTS);
    if(!desktop) return fail("no_input_desktop",HRESULT_FROM_WIN32(GetLastError()));
    CloseDesktop(desktop);
    ComPtr<IDXGIFactory1> factory;
    HR(CreateDXGIFactory1(IID_PPV_ARGS(factory.GetAddressOf())));
    ComPtr<IDXGIAdapter1> adapter;
    ComPtr<IDXGIOutput> out;
    DXGI_OUTPUT_DESC desc{};
    HMONITOR primary=MonitorFromPoint({0,0},MONITOR_DEFAULTTOPRIMARY);
    for(UINT i=0; i<16 && !out; i++) {
        adapter.Reset();
        if(FAILED(factory->EnumAdapters1(i,&adapter))) break;
        for(UINT j=0;j<16;j++) {
            ComPtr<IDXGIOutput> test;
            if(FAILED(adapter->EnumOutputs(j,&test))) break;
            if(SUCCEEDED(test->GetDesc(&desc)) && desc.AttachedToDesktop && desc.Monitor==primary) {
                out=test; break;
            }
        }
    }
    if(!out) return fail("no_attached_output");
    rate();
    const RECT r=desc.DesktopCoordinates;
    printf("display=%ldx%ld rotation=%d\n",r.right-r.left,r.bottom-r.top,(int)desc.Rotation);
    if(r.right-r.left<640 || r.bottom-r.top<480 || desc.Rotation!=DXGI_MODE_ROTATION_IDENTITY)
        return fail("output_shape");
    ComPtr<ID3D11Device> device; ComPtr<ID3D11DeviceContext> ctx;
    HR(D3D11CreateDevice(adapter.Get(),D3D_DRIVER_TYPE_UNKNOWN,nullptr,D3D11_CREATE_DEVICE_BGRA_SUPPORT,
        nullptr,0,D3D11_SDK_VERSION,&device,nullptr,&ctx));
    ComPtr<IDXGIOutput1> output; HR(out.As(&output));
    ComPtr<IDXGIOutputDuplication> dup; HR(output->DuplicateOutput(device.Get(),&dup));
    if(r.left!=0 || r.top!=0 || r.right<980 || r.bottom<700) return fail("geometry_outside_protocol");
    Com com; if(FAILED(com.hr))return fail("com_init",com.hr);
    if(GetDpiForSystem()!=96||GetSystemMetrics(SM_CMONITORS)!=1)return fail("dpi_or_display_count");
    if(inspect()!=0)return fail("no_safe_Explorer_desktop");
    Mouse mouse; mouse.pid=pidOf(GetShellWindow()); mouse.origin=190;
    RECT bar{};
    if(!mouse.pid || !GetWindowRect(FindWindowW(L"Shell_TrayWnd",nullptr),&bar) || bar.top<600 || bar.top>r.bottom-8)
        return fail("taskbar");
    mouse.floor=bar.top;
    HR(mouse.probe.init());
    if(!mouse.traceReady())return fail("uia_diagnostic_init");
    const UINT cropX=mouse.origin,cropY=mouse.floor-H,cropW=W,cropH=H;
    TemporaryMotion motion;
    if(!motion.configure()) return fail("desktop_motion_policy");
    D3D11_TEXTURE2D_DESC td{}; td.Width=cropW; td.Height=cropH; td.MipLevels=td.ArraySize=td.SampleDesc.Count=1;
    td.Format=DXGI_FORMAT_B8G8R8A8_UNORM; td.Usage=D3D11_USAGE_STAGING; td.CPUAccessFlags=D3D11_CPU_ACCESS_READ;
    ComPtr<ID3D11Texture2D> readback; HR(device->CreateTexture2D(&td,nullptr,&readback));
    DXGI_OUTDUPL_DESC dd{};dup->GetDesc(&dd);
    printf("direct_mapping=%d\n",int(dd.DesktopImageInSystemMemory));
    int pointerOnly=0,timeouts=0,coalesced=0,valid=0,stale=0;
    long long latest=0;
    auto sample=[&](Reading &s,UINT wait=70)->int {
        ComPtr<IDXGIResource> frame;DXGI_OUTDUPL_FRAME_INFO info{};
        HRESULT h=dup->AcquireNextFrame(wait,&info,&frame);
        if(h==DXGI_ERROR_WAIT_TIMEOUT) { timeouts++;return 0; }
        if(FAILED(h)){ fail("capture_lost",h);return -1; }
        int accepted=0;
        if(!info.LastPresentTime.QuadPart || !info.AccumulatedFrames) ++pointerOnly;
        else if(info.LastPresentTime.QuadPart<=latest) ++stale;
        else {
            latest=info.LastPresentTime.QuadPart;valid++;coalesced+=info.AccumulatedFrames>1;
            if(dd.DesktopImageInSystemMemory) {
                DXGI_MAPPED_RECT data{};
                if(FAILED(dup->MapDesktopSurface(&data))) return -1;
                s=measure(data.pBits+cropY*data.Pitch+cropX*4,(int)data.Pitch);
                if(FAILED(dup->UnMapDesktopSurface())) return -1;
            } else {
                ComPtr<ID3D11Texture2D> image; if(FAILED(frame.As(&image))) return -1;
                D3D11_BOX roi{cropX,cropY,0,cropX+cropW,cropY+cropH,1};
                ctx->CopySubresourceRegion(readback.Get(),0,0,0,0,image.Get(),0,&roi);
                D3D11_MAPPED_SUBRESOURCE data{};
                if(FAILED(ctx->Map(readback.Get(),0,D3D11_MAP_READ,0,&data))) return -1;
                s=measure((const BYTE *)data.pData,(int)data.RowPitch);
                ctx->Unmap(readback.Get(),0);
            }
            accepted=1;
        }
        if(FAILED(dup->ReleaseFrame())) return -1;
        return accepted;
    };
    mouse.evidence=[&](const char *phase,int k,int index){
        // Observe only. The normal post-release gate remains authoritative.
        Reading s{};auto before=qpc();int status=sample(s,0);
        printf("strip=%d stage=%s step=%d new=%d age_ms=%.1f bright4=%d deep6=%d critical=%d/9 gaps3=%d peak=%d lateral=%d area=%d tip_h=%d tip_span=%d\n",
          k,phase,index,status,status==1?ms(before-latest):-1.,s.cover[k],s.deep[k],s.hits[k],s.gap[k],s.peak[k],s.lateral[k],s.volume[k],s.tops[k],s.spans[k]);
    };
    auto uncovered=[&](){
        for(int i=6;i<W;i+=12)for(int a:{4,8,16,27,46,73})
           if(!mouse.clear(i,a))return false;
        return true;
    };
    if(!uncovered())return fail("lane_not_clear_before_test");
    Reading bare{};
    int baseStatus=0;
    for(int tries=0; tries<15 && !baseStatus; tries++)baseStatus=sample(bare);
    if(baseStatus!=1 || bare.ok>28 || bare.tops[0]>13 || bare.tops[1]>13 || bare.tops[2]>13 || bare.red>4)
        return fail("poor_contrast_before_app");
    App app;
    if(!app.start(argv[1])) return fail("start_app",HRESULT_FROM_WIN32(GetLastError()));
    auto settle=qpc(); int readyFrames=0,best=0;Reading last{};
    while(ms(qpc()-settle)<47000){
        Reading s{};
        int status=sample(s);
        if(status<0 || !app.alive())return fail("production_startup");
        if(!status)continue;
        last=s;best=std::max(best,s.deep[0]+s.deep[1]+s.deep[2]);
        readyFrames=s.ready(0)&&s.ready(1)&&s.ready(2)?readyFrames+1:0;
        if(readyFrames>=10 && ms(qpc()-settle)>15700)break;
    }
    printf("strip_settle_ms=%.0f visible=%d active_processes=%lu\n",ms(qpc()-settle),readyFrames,app.processes());
    printf("deep6_px=%d,%d,%d peak_deep=%d/237 critical=%d,%d,%d safe_floor=%d shell_pid_confirmed=%d\n",
        last.deep[0],last.deep[1],last.deep[2],best,last.hits[0],last.hits[1],last.hits[2],mouse.floor,pidOf(FindWindowW(L"Shell_TrayWnd",nullptr))==mouse.pid);
    if(readyFrames<10||app.processes()<2)return fail("insufficient_real_snow");
    if(!uncovered())return fail("lane_not_clear_with_app");
    // Each stage needs 7/10 *new* presents with no mouse selection marquee.
    // Keep pointer above the snow, away from the observed columns.
    auto confirm=[&](const char *stage,int count,int stacked)->bool{
        if(!mouse.go(10,71))return false;
        Sleep(260);
        int ok=0,n=0;
        int white[3]{},total[3]{},scarlet=0,carrot=0;
        int gaps=0,area=0,peaks=0,left=1000,right=-1000,nWide=0;
        int focus=mouse.lane;
        auto start=qpc();
        while(n<10 && ms(qpc()-start)<1800){
            Reading s{};int status=sample(s);
            if(status<0||!app.alive())return false;
            if(!status || latest<start)continue;
            n++;
            bool pass=true;
            for(int k=0;k<3;k++){
                bool ball=k<count && (k==0 || k>stacked);
                int minHeight=k==0?std::array<int,3>{14,26,41}[stacked]:14;
                if(ball)pass=pass&&s.tops[k]>=minHeight&&s.spans[k]>=(k==0?std::array<int,3>{3,11,17}[stacked]:3);
                else pass=pass&&s.spans[k]<=2;
                white[k]+=s.tops[k];total[k]+=s.spans[k];
            }
            gaps+=s.gap[focus];area+=s.volume[focus];peaks+=s.peak[focus];
            if(s.peak[focus]>=14) {
                left=std::min(left,s.lateral[focus]);right=std::max(right,s.lateral[focus]);nWide++;
            }
            scarlet+=s.red;carrot+=s.gold;
            if(stacked==2) pass=pass&&s.red>=14&&s.gold>=1;
            else pass=pass&&s.red<6;
            ok+=pass;
        }
        printf("stage=%s confirmed=%d/%d heights10x=%d,%d,%d bodies10x=%d,%d,%d scarf10x=%d nose10x=%d down=%d up=%d\n",
            stage,ok,n,white[0],white[1],white[2],total[0],total[1],total[2],scarlet,carrot,mouse.downs,mouse.ups);
        printf("stage=%s lane=%d sampled=%d total_gap3=%d total_area12=%d total_peak=%d seen_wide=%d min_dx=%d max_dx=%d\n",
            stage,focus,n,gaps,area,peaks,nWide,nWide?left:0,nWide?right:0);
        return n==10&&ok>=7;
    };
    if(!confirm("snow_only",0,0))return fail("background_not_clean");
    if(!mouse.rollTo(cx[0],false) || !confirm("hover_only",0,0))return fail("hover_not_clean");
    FixtureFocus fixture;
    if(!fixture.claim())return fail("no_controlled_foreground");
    mouse.initial=fixture.target;
    if(!mouse.go(10,71))return fail("lane_not_clear_after_fixture");
    Sleep(280);
    if(GetForegroundWindow()!=fixture.target || !confirm("non_shell_hover",0,0))return fail("unexpected_first_focus");
    // Three genuine OS left drags, two separate picks and drops. No IPC,
    // workshop, interactive mode, screen hooks, shared files or DOM access.
    bool all=true;
    for(int i=0;i<3;i++){
        mouse.lane=i;
        int deep=0;auto t0=qpc();Reading recent{};
        while(ms(qpc()-t0)<2400&&deep<6){
            Reading s{};int status=sample(s);
            if(status<0||!app.alive())return fail("pre_roll_capture");
            if(status==0||latest<t0)continue;
            recent=s;deep=s.ready(i)?deep+1:0;
        }
        printf("lane=%d pre_roll=%d deep6=%d critical=%d/9\n",i,deep,recent.deep[i],recent.hits[i]);
        if(deep<6)return fail("pre_roll_insufficient_depth");
        if(!mouse.rollTo(cx[i],true))return fail("roll_gesture_not_safe");
        if(!confirm("released_roll",i+1,0))all=false;
        // A missed first-activation trial must fail the job. The next two untouched
        // strips still diagnose already-foreground behavior; never lift phantom balls.
    }
    if(!all)return fail("roll_unconfirmed");
    for(int i=1;i<=2;i++){
        if(!mouse.stack(i))return fail("lift_gesture_not_safe");
        if(!confirm("released_stack",3,i))return fail("stack_unconfirmed");
    }
    if(!mouse.rollTo(cx[2],false) || !confirm("after_hover",3,2))return fail("after_release");
    if(fixture.down!=1 || fixture.up!=1 || mouse.downs!=5||mouse.ups!=5||stale||!app.alive())return fail("invalid_input_or_presentation");
    printf("EXPLORER_PLAY_CONFIRMED down=%d up=%d presents=%d cursor_only=%d coalesced=%d stale=%d timeouts=%d\n",
        mouse.downs,mouse.ups,valid,pointerOnly,coalesced,stale,timeouts);
    return 0;
}
