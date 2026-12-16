// SPDX-License-Identifier: GPL-3.0-only
// Disposable GitHub-hosted Windows. Compiled separately from both unchanged app builds.
#define main compositor_canary_main
#include "compositor.cpp"
#undef main
#include <windowsx.h>
#include <array>
#include <string>
#include <map>
#include <cwchar>
#include "measure.hpp"
using namespace metric;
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
static std::atomic<int> entered{0}, exited{0}, moving{0}, clicks{0};
static LRESULT CALLBACK fixture(HWND w, UINT m, WPARAM a, LPARAM b) {
    auto mode=GetWindowLongPtrW(w,GWLP_USERDATA);
    if(m==WM_NCCREATE) {
        auto cs=(const CREATESTRUCTW*)b; mode=(LONG_PTR)cs->lpCreateParams;
        SetWindowLongPtrW(w,GWLP_USERDATA,mode);
    }
    if(m==WM_MOUSEACTIVATE)return MA_ACTIVATE;
    if(mode==1){
        if(m==WM_ENTERSIZEMOVE) entered++;
        if(m==WM_EXITSIZEMOVE) exited++;
        if(m==WM_MOVING) moving++;
        if(m==WM_LBUTTONUP) clicks++;
    }
    if(m!=WM_PAINT) return DefWindowProcW(w,m,a,b);
    PAINTSTRUCT ps{}; HDC dc=BeginPaint(w,&ps);
    HBRUSH br=(HBRUSH)GetStockObject(DC_BRUSH);
    RECT rc; GetClientRect(w,&rc);
    SetDCBrushColor(dc,mode==1?RGB(11,68,94):RGB(14,27,47)); FillRect(dc,&rc,br);
    if(mode==1){
        RECT strip{0,stripe,width,stripe+stripeH};
        SetDCBrushColor(dc,RGB(237,17,208)); FillRect(dc,&strip,br);
    }
    EndPaint(w,&ps);
    return 0;
}
struct QaWindows {
    HWND target=nullptr,other=nullptr;
    int surfaceOffset=0;
    bool frameReady=false;
    HANDLE ready=CreateEventW(nullptr,TRUE,FALSE,nullptr);
    DWORD tid=0;
    std::thread ui;
    bool open(){
        ui=std::thread([this](){
            tid=GetCurrentThreadId();
            WNDCLASSW wc{};wc.hInstance=GetModuleHandleW(nullptr);wc.lpfnWndProc=fixture;
            wc.lpszClassName=L"VibePaw-QA-controlled";
            if(!RegisterClassW(&wc)){SetEvent(ready);return;}
            auto add=[&](LONG_PTR kind,DWORD ex,int x,int y,int w,int h){
                constexpr DWORD style=WS_OVERLAPPEDWINDOW|WS_VISIBLE;
                // Request client dimensions explicitly to keep the marker independent of frames.
                RECT size{0,0,w,h};
                if(!AdjustWindowRectEx(&size,style,FALSE,ex))return (HWND)nullptr;
                HWND win=CreateWindowExW(ex,wc.lpszClassName,L"VibePaw QA",style,x+size.left,y,
                    size.right-size.left,size.bottom-size.top,nullptr,nullptr,wc.hInstance,nullptr);
                if(!win){printf("CreateWindow failed=%lu\n",GetLastError()); return win;}
                SetWindowLongPtrW(win,GWLP_USERDATA,kind);
                const COLORREF dark=RGB(11,68,94);
                HRESULT cap=DwmSetWindowAttribute(win,35,&dark,sizeof dark);
                HRESULT border=DwmSetWindowAttribute(win,34,&dark,sizeof dark);
                RedrawWindow(win,nullptr,nullptr,RDW_INVALIDATE|RDW_UPDATENOW|RDW_FRAME);
                if(kind==1){
                    POINT client{}; RECT bounds{},actual{};
                    frameReady=SUCCEEDED(cap)&&SUCCEEDED(border)&&ClientToScreen(win,&client)&&
                      GetClientRect(win,&actual)&&actual.right==width&&
                      SUCCEEDED(DwmGetWindowAttribute(win,DWMWA_EXTENDED_FRAME_BOUNDS,&bounds,sizeof bounds));
                    surfaceOffset=(int)(client.y-bounds.top);
                    printf("app_frame=%ldx%ld client_width=%ld top_delta=%d dark=0x%08lx border=0x%08lx\n",
                        bounds.right-bounds.left,bounds.bottom-bounds.top,actual.right,surfaceOffset,(unsigned long)cap,(unsigned long)border);
                }
                return win;
            };
            // Multiple regular windows and a pinned, non-overlapping HUD.
            // Keep the native snowfall path to the test ledge open.
            for(int k=0;k<6;k++) add(0,WS_EX_APPWINDOW,310+k*25,470+k*11,320,91);
            add(0,WS_EX_NOACTIVATE|WS_EX_TOPMOST|WS_EX_TOOLWINDOW,18,546,140,51);
            target=add(1,WS_EX_APPWINDOW,originX,originY,width,height);
            other=add(2,WS_EX_APPWINDOW,24,438,145,47);
            SetEvent(ready);
            MSG msg{};
            while(GetMessageW(&msg,nullptr,0,0)>0){
                TranslateMessage(&msg); DispatchMessageW(&msg);
            }
        });
        return WaitForSingleObject(ready,5000)==WAIT_OBJECT_0 && target && other && frameReady && surfaceOffset>10 && surfaceOffset<55;
    }
    ~QaWindows(){
        if(ui.joinable()){ PostThreadMessageW(tid,WM_QUIT,0,0); ui.join(); }
        CloseHandle(ready);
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
static bool safePress(HWND target,int x,int y,bool caption=false) {
    if(!sendMouse(MOUSEEVENTF_MOVE,x,y)) { printf("pointer_move_failed=%lu\n",GetLastError());return false; }
    Sleep(100);
    POINT p{};
    bool pos=!!GetPhysicalCursorPos(&p);
    HWND actual=pos?WindowFromPhysicalPoint(p):nullptr;
    DWORD owner=0; if(actual)GetWindowThreadProcessId(actual,&owner);
    const bool released=(GetAsyncKeyState(VK_LBUTTON)&0x8000)==0;
    if(!pos || std::abs(p.x-x)>1 || std::abs(p.y-y)>1 || actual!=target || !released) {
        printf("pointer_precheck valid=%d dx=%ld dy=%ld on_target=%d on_process=%d released=%d\n",
           (int)pos,p.x-x,p.y-y,(int)(actual==target),(int)(owner==GetCurrentProcessId()),(int)released);
        return false;
    }
    LRESULT hit=SendMessageW(target,WM_NCHITTEST,0,MAKELPARAM(p.x,p.y));
    if(hit!=(caption?HTCAPTION:HTCLIENT)){printf("wrong_hit=%lld title=%d\n",(long long)hit,(int)caption);return false;}
    if(!sendMouse(MOUSEEVENTF_LEFTDOWN)){printf("left_down_failed=%lu\n",GetLastError());return false;}
    return true;
}
static bool click(HWND target,int x,int y) {
    if(!safePress(target,x,y)) return false;
    Sleep(55);
    bool ok=sendMouse(MOUSEEVENTF_LEFTUP);
    Sleep(175);
    if(!ok || GetForegroundWindow()!=target){
        printf("activation up=%d focused=%d\n",(int)ok,(int)(GetForegroundWindow()==target));return false;
    }
    return true;
}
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
// SPDX-License-Identifier: GPL-3.0-only
// Include after the lab's qpc()/ms()/Clock definitions. GitHub-hosted preflight only.
// Preserve the exact original detector. Only logical counters; no image serialization.
struct Diagnostic {
    int phase=0,report=0;
    Sample inspect(View v){
        Sample s=observe(v);
        if(!report || !s.marker())return s;
        int x0=s.x-cropX, y0=s.y-cropY;
        if(y0<20 || y0+35>=cropH || x0<5 || x0+width+5>=cropW)return s;
        printf("profile phase=%d count=%d y_from_bottom=%d cold_n=%d ",phase,report,s.ys-s.y,s.density);
        for(int delta:{-15,-10,-7,-5,-4,-3,-2,-1,0,1,2,3,5,8,12,20,30}){
            int n=0,m=0,otherCold=0,otherWhite=0;
            for(int x=x0+60;x<x0+width-60;x+=2){
                n+=v.white(x,y0+delta);m+=v.shoulder(x,y0+delta);
            }
            for(int x=0;x<cropW;x+=2)if(x<x0-10 || x>=x0+width+10){
                otherCold+=v.white(x,y0+delta);otherWhite+=v.shoulder(x,y0+delta);
            }
            printf("dy%d=%d:%d:%d:%d ",delta,n,m,otherCold,otherWhite);
        }
        putchar('\n');
        report=0;
        return s;
    }
};
int wmain(int argc,wchar_t **argv) {
    if(!env("GITHUB_ACTIONS","true") || !env("RUNNER_ENVIRONMENT","github-hosted") ||
       !env("GITHUB_REPOSITORY","Arongjun/VibePaw") || !env("GITHUB_REF","refs/heads/qa/vibepaw-window-calibration"))
        return fail("not_disposable_ci");
    if(argc!=5 || !env("VP_ISOLATED_RUN","1")) return fail("requires_isolated_fixture");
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
    TemporaryMotion motion;
    if(!motion.configure()) return fail("desktop_motion_policy");
    D3D11_TEXTURE2D_DESC td{}; td.Width=cropW; td.Height=cropH; td.MipLevels=td.ArraySize=td.SampleDesc.Count=1;
    td.Format=DXGI_FORMAT_B8G8R8A8_UNORM; td.Usage=D3D11_USAGE_STAGING; td.CPUAccessFlags=D3D11_CPU_ACCESS_READ;
    ComPtr<ID3D11Texture2D> readback; HR(device->CreateTexture2D(&td,nullptr,&readback));
    DXGI_OUTDUPL_DESC dd{};dup->GetDesc(&dd);
    printf("direct_mapping=%d\n",int(dd.DesktopImageInSystemMemory));
    const int run=_wtoi(argv[2]), variant=_wtoi(argv[3]), saver=_wtoi(argv[4]);
    Diagnostic diag;
    if(run!=1 || variant!=0 || saver!=0)return fail("stable_only");
    int pointerOnly=0,timeouts=0,coalesced=0,valid=0,stale=0;
    long long latest=0;
    auto sample=[&](Sample &s)->int {
        ComPtr<IDXGIResource> frame;DXGI_OUTDUPL_FRAME_INFO info{};
        HRESULT h=dup->AcquireNextFrame(70,&info,&frame);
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
                s=diag.inspect({data.pBits+cropY*data.Pitch+cropX*4,(int)data.Pitch});
                if(FAILED(dup->UnMapDesktopSurface())) return -1;
            } else {
                ComPtr<ID3D11Texture2D> image; if(FAILED(frame.As(&image))) return -1;
                D3D11_BOX roi{cropX,cropY,0,cropX+cropW,cropY+cropH,1};
                ctx->CopySubresourceRegion(readback.Get(),0,0,0,0,image.Get(),0,&roi);
                D3D11_MAPPED_SUBRESOURCE data{};
                if(FAILED(ctx->Map(readback.Get(),0,D3D11_MAP_READ,0,&data))) return -1;
                s=diag.inspect({(const BYTE *)data.pData,(int)data.RowPitch});
                ctx->Unmap(readback.Get(),0);
            }
            accepted=1;
        }
        if(FAILED(dup->ReleaseFrame())) return -1;
        return accepted;
    };
    // No binary hooking, JS injection, custom geometry feed or mutated production settings.
    // Real native window against six windows, below a pinned HUD.
    App app;
    if(run && !app.start(argv[1])) return fail("start_app",HRESULT_FROM_WIN32(GetLastError()));
    if(run) Sleep(3900);
    QaWindows windows; if(!windows.open()) return fail("create_fixtures");
    clientTopDelta=windows.surfaceOffset;
    Sleep(680);
    // Initial inactive ledge, foreground ledge, then inactive again. No window is dragged.
    int good=0;
    for(int phase=0;phase<3;phase++){
        HWND front=phase==1?windows.target:windows.other;
        if(!click(front,phase==1?originX+85:72,phase==1?originY+75:502))return fail("focus_change");
        diag.phase=phase;
        RECT raw{},frame{};POINT cl{};
        if(!GetWindowRect(windows.target,&raw) || !ClientToScreen(windows.target,&cl) ||
           FAILED(DwmGetWindowAttribute(windows.target,DWMWA_EXTENDED_FRAME_BOUNDS,&frame,sizeof(frame))))return fail("fixture_bounds");
        printf("geometry phase=%d dpi=%u raw=%ld,%ld,%ld,%ld dwm=%ld,%ld,%ld,%ld client=%ld,%ld\n",phase,GetDpiForWindow(windows.target),raw.left,raw.top,raw.right,raw.bottom,frame.left,frame.top,frame.right,frame.bottom,cl.x,cl.y);
        int total=0,markers=0,snow=0,center=0,widthOK=0,stable=0,longest=0,focused=0;
        int next=0,profileAt=phase==0?4300:2600;
        std::map<std::pair<int,int>,int> distribution;
        std::map<std::pair<int,int>,int> offsets;
        auto start=qpc();
        while(ms(qpc()-start)<(phase==0?25200:7300)){
            auto dt=ms(qpc()-start);
            if(dt>=profileAt){diag.report=total+1;profileAt+=phase==0?6100:3200;}
            Sample s{};int ready=sample(s);
            if(ready<0||!app.alive())return fail("capture_or_app");
            if(!ready||latest<start)continue;
            total++;focused+=GetForegroundWindow()==front;
            if(!s.marker()){stable=0;continue;}
            markers++;
            ++offsets[{s.x-(int)frame.left,s.y-(int)frame.top}];
            if(s.hasSnow()){
                ++snow;
                int span=s.right-s.left;
                int dy=s.ys-s.y;
                ++distribution[{dy,span/10*10}];
                center+=std::abs(dy)<3;widthOK+=s.horizontal();
            }
            if(s.horizontal()&&std::abs(s.ys-s.y)<3)++stable;else stable=0;
            longest=std::max(longest,stable);
            if(dt>=next){
                printf("edge phase=%d t=%.0f x=%d y=%d ys=%d left=%d right=%d dx=%d dy=%d width=%d density=%d consecutive=%d\n",
                   phase,dt,s.x,s.y,s.ys,s.left,s.right,s.left>=0?s.left-s.x:-999,s.ys>=0?s.ys-s.y:-999,s.right-s.left,s.density,stable);
                next+=1200;
            }
        }
        auto clusters=[](const char *label,const auto &counts){
            std::vector<std::array<int,3>> ranked;
            for(auto &kv:counts)ranked.push_back({kv.second,kv.first.first,kv.first.second});
            std::sort(ranked.rbegin(),ranked.rend());
            printf("%s",label);
            for(size_t i=0;i<std::min<size_t>(8,ranked.size());++i)printf(" %d:%d=%d",ranked[i][1],ranked[i][2],ranked[i][0]);
            putchar('\n');
        };
        printf("static_summary phase=%d desired_focus=%d/%d markers=%d snow=%d y_ok=%d width_ok=%d longest=%d ready_end=%d active_processes=%lu\n",
           phase,focused,total,markers,snow,center,widthOK,longest,stable,app.processes());
        clusters("marker_vs_dwm_dx_dy",offsets);
        clusters("snow_dy_width_bin10",distribution);
        if(total>=100 && focused==total && markers>=.95*total && longest>=12 && stable>=12 && app.processes()>=2)good++;
    }
    printf("STATIC_ONLY confirmed=%d/3 new=%d stale=%d pointer=%d timeouts=%d merged=%d\n",good,valid,stale,pointerOnly,timeouts,coalesced);
    return good==3 && stale==0?0:fail("static_not_qualified");
}
