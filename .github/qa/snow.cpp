// SPDX-License-Identifier: GPL-3.0-only
// Disposable GitHub-hosted Windows. Compiled separately from both unchanged app builds.
#define main compositor_canary_main
#include "compositor.cpp"
#undef main
#include <windowsx.h>
#include <array>
#include <string>
#include <fstream>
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
    if(mode==1){
        if(m==WM_NCHITTEST) {
            POINT p{GET_X_LPARAM(b),GET_Y_LPARAM(b)};
            ScreenToClient(w,&p);
            return p.y>=0 && p.y<39 ? HTCAPTION : HTCLIENT;
        }
        if(m==WM_ENTERSIZEMOVE) entered++;
        if(m==WM_EXITSIZEMOVE) exited++;
        if(m==WM_MOVING) moving++;
        if(m==WM_LBUTTONUP) clicks++;
        if(m==WM_MOUSEACTIVATE) return MA_ACTIVATE;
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
                HWND win=CreateWindowExW(ex,wc.lpszClassName,L"VibePaw test document",WS_POPUP|WS_VISIBLE,
                        x,y,w,h,nullptr,nullptr,wc.hInstance,(LPVOID)kind);
                if(win) UpdateWindow(win);
                return win;
            };
            // Multiple regular windows and a pinned, non-overlapping HUD.
            // The dark backing panel is smaller than the work area.
            for(int k=0;k<6;k++) add(0,WS_EX_APPWINDOW,110+k*25,136+k*10,440,225);
            add(0,WS_EX_NOACTIVATE|WS_EX_TOOLWINDOW,12,24,916,488);
            add(0,WS_EX_NOACTIVATE|WS_EX_TOPMOST|WS_EX_TOOLWINDOW,16,535,106,51);
            target=add(1,WS_EX_APPWINDOW,originX,originY,width,height);
            other=add(2,WS_EX_APPWINDOW,150,535,152,64);
            SetEvent(ready);
            MSG msg{};
            while(GetMessageW(&msg,nullptr,0,0)>0){
                TranslateMessage(&msg); DispatchMessageW(&msg);
            }
        });
        return WaitForSingleObject(ready,5000)==WAIT_OBJECT_0 && target && other;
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
static bool safePress(HWND target,int x,int y) {
    if(!sendMouse(MOUSEEVENTF_MOVE,x,y)) return false;
    Sleep(55);
    POINT p{};
    if(!GetPhysicalCursorPos(&p) || p.x!=x || p.y!=y ||
       WindowFromPhysicalPoint(p)!=target || (GetAsyncKeyState(VK_LBUTTON)&0x8000)) return false;
    return sendMouse(MOUSEEVENTF_LEFTDOWN);
}
static bool click(HWND target,int x,int y) {
    if(!safePress(target,x,y)) return false;
    Sleep(55);
    bool ok=sendMouse(MOUSEEVENTF_LEFTUP);
    Sleep(175); return ok && GetForegroundWindow()==target;
}
struct Clock {
    HANDLE timer=CreateWaitableTimerExW(nullptr,nullptr,2,TIMER_ALL_ACCESS);
    ~Clock(){ if(timer) CloseHandle(timer); }
    bool delay(double d){
        if(d<=0) return true;
        LARGE_INTEGER t{}; t.QuadPart=-(long long)(d*10000.0+1);
        return timer && SetWaitableTimer(timer,&t,0,nullptr,nullptr,FALSE)
            && WaitForSingleObject(timer,1000)==WAIT_OBJECT_0;
    }
};
constexpr int hDuration=860,vDuration=3100;
struct Drag {
    std::atomic<bool> stop{false},done{false},ok{false};
    std::atomic<long long> start{0};
    std::thread thread;
    ~Drag(){ finish(); }
    void finish(){ stop=true; if(thread.joinable()) thread.join(); }
    void run(HWND target,bool horizontal) {
        thread=std::thread([=](){
            bool success=false;
            Clock timer; RECT r{};
            const int period=horizontal?hDuration:vDuration;
            if(GetWindowRect(target,&r) && safePress(target,r.left+width/2,r.top+21)) {
                auto t0=qpc(); start=t0;
                int samples=0;
                for(;;){
                    double t=ms(qpc()-t0); if(stop) break;
                    double x=0,y=0;
                    if(t>=period) { success=samples>=period/14; break; }
                    if(horizontal) x=135*std::sin(t*2*3.141592653589793/period);
                    else {
                        // 3 cycles at 2.25Hz then 4 at 2.6Hz, vertical-dominant so
                        // three deliberate lateral shakes won't legitimately clear the snow.
                        double phase=t<4000.0/3 ? t*2.25/1000 : 3+(t-4000.0/3)*2.6/1000;
                        y=72*std::sin(2*3.141592653589793*std::min(7.0,phase));x=y*0.5;
                    }
                    if(!sendMouse(MOUSEEVENTF_MOVE,r.left+width/2+(int)std::lround(x),
                                  r.top+21+(int)std::lround(y))) break;
                    samples++;
                    if(!timer.delay(6.5)) break;
                }
                sendMouse(MOUSEEVENTF_MOVE,r.left+width/2,r.top+21);
                timer.delay(25);
                success=sendMouse(MOUSEEVENTF_LEFTUP) && success;
            }
            ok=success; done=true;
        });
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
int wmain(int argc,wchar_t **argv) {
    if(!env("GITHUB_ACTIONS","true") || !env("RUNNER_ENVIRONMENT","github-hosted") ||
       !env("GITHUB_REPOSITORY","Arongjun/VibePaw") || !env("GITHUB_REF","refs/heads/qa/vibepaw-window-lab"))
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
    std::ofstream csv("motion.csv",std::ios::app);
    if(!csv) return fail("cannot_write_numeric_data");
    const int run=_wtoi(argv[2]), variant=_wtoi(argv[3]), saver=_wtoi(argv[4]);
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
                s=observe({data.pBits+cropY*data.Pitch+cropX*4,(int)data.Pitch});
                if(FAILED(dup->UnMapDesktopSurface())) return -1;
            } else {
                ComPtr<ID3D11Texture2D> image; if(FAILED(frame.As(&image))) return -1;
                D3D11_BOX roi{cropX,cropY,0,cropX+cropW,cropY+cropH,1};
                ctx->CopySubresourceRegion(readback.Get(),0,0,0,0,image.Get(),0,&roi);
                D3D11_MAPPED_SUBRESOURCE data{};
                if(FAILED(ctx->Map(readback.Get(),0,D3D11_MAP_READ,0,&data))) return -1;
                s=observe({(const BYTE *)data.pData,(int)data.RowPitch});
                ctx->Unmap(readback.Get(),0);
            }
            accepted=1;
        }
        if(FAILED(dup->ReleaseFrame())) return -1;
        return accepted;
    };
    // No binary hooking, JS injection, custom geometry feed or mutated production settings.
    // Drag an actual native window in front of six windows, below a pinned HUD.
    App app;
    if(!app.start(argv[1])) return fail("start_app",HRESULT_FROM_WIN32(GetLastError()));
    Sleep(1800);
    QaWindows windows; if(!windows.open()) return fail("create_fixtures");
    Sleep(300);
    if(!click(windows.other,190,565)) return fail("control_activation");
    long long boot=qpc();
    int settled=0, markers=0, snow=0;
    while(ms(qpc()-boot)<(saver?54000:29000)){
        Sample s{};
        int ready=sample(s);
        if(ready<0 || !app.alive()) return fail("startup_or_capture");
        if(!ready) continue;
        markers+=s.marker(); snow+=s.hasSnow();
        if(s.horizontal() && std::abs(s.ys-s.y)<3) settled++; else settled=0;
        if(settled>=12 && ms(qpc()-boot)>= (saver?21500:12500)) break;
    }
    printf("settle_ms=%.0f presents=%d markers=%d snow=%d stable=%d processes=%lu\n",
        ms(qpc()-boot),valid,markers,snow,settled,app.processes());
    if(settled<12 || app.processes()<2) return fail("missing_measurable_production_snow");
    auto idleStart=qpc(); auto idleCpu=app.cpu();
    Sleep(1200);
    double idle=100*(app.cpu()-idleCpu)/ms(qpc()-idleStart);
    // Baseline measurement before real title-bar activation, not GetWindowRect proxy.
    for(int part=0;part<2;part++){
        if(!click(windows.other,190,565)) return fail("unowned_front_window");
        int stable=0;
        auto settle=qpc();
        while(ms(qpc()-settle)<1200 && stable<9) {
            Sample s{};int result=sample(s);
            if(result<0) return fail("calibration");
            if(!result) continue;
            if(!s.hasSnow()) continue;
            csv<<run<<','<<variant<<','<<saver<<','<<part<<",-1000,"<<s.x<<','<<s.y<<','<<s.ys<<','<<s.left<<','<<s.right<<'\n';
            stable++;
        }
        if(stable<5 || GetForegroundWindow()!=windows.other) return fail("invalid_initial_focus");
        const int tEnd=part==0?hDuration:vDuration;
        const auto begin=qpc(); const double c0=app.cpu();
        Drag drag;
        int n=0,covered=0,moves=0,seen=0,last=-1;
        int prevEnter=entered.load(),prevExit=exited.load(),prevMove=moving.load(),before=coalesced;
        drag.run(windows.target,part==0);
        while(ms(qpc()-begin)<tEnd+1000) {
            Sample s{};int result=sample(s);
            if(result<0) return fail("capture_drag");
            auto start=drag.start.load();
            if(!start){ if(drag.done) break; continue; }
            if(!result){ if(ms(qpc()-start)>tEnd+320) break;continue; }
            double t=ms(latest-start);
            if(t<0) continue;
            if(t>tEnd+310) break;
            if(t<tEnd){
                n++;covered+=s.hasSnow();seen+=s.marker();
                if(s.marker()) { int z=part==0?s.x:s.y; moves+=last!=-1 && z!=last; last=z; }
            }
            csv<<run<<','<<variant<<','<<saver<<','<<part<<','<<t<<','<<s.x<<','<<s.y<<','<<s.ys<<','<<s.left<<','<<s.right<<'\n';
        }
        drag.finish();
        double cpu=100*(app.cpu()-c0)/ms(qpc()-begin);
        printf("run=%d variant=%d saver=%d phase=%d cpu_one_core=%.1f idle=%.1f entered=%d exited=%d moving=%d sample_n=%d seen=%d snow=%d changed=%d merged=%d\n",
            run,variant,saver,part,cpu,idle,entered.load()-prevEnter,exited.load()-prevExit,moving.load()-prevMove,n,seen,covered,moves,coalesced-before);
        csv.flush();
        if(!app.alive() || !drag.ok || entered!=prevEnter+1 || exited!=prevExit+1 || moving-prevMove<10 ||
           seen<0.90*n || covered<0.80*n || n<tEnd/48 || moves<tEnd/62 || stale)
            return fail("invalid_native_motion_trace");
        Sleep(450);
    }
    RECT client{};
    if(!GetWindowRect(windows.target,&client) || !click(windows.target,client.left+77,client.top+68) || clicks!=1)
        return fail("ordinary_window_single_click");
    printf("ordinary_window_clicks=%d timestamps=%d merged=%d cursor_only=%d stale=%d timeouts=%d\n",
        clicks.load(),valid,coalesced,pointerOnly,stale,timeouts);
    return 0;
}
