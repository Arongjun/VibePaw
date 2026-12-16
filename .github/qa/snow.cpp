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
#include <cstring>
#include "measure.hpp"
using namespace metric;
// Aggregate each rejection path; emitted on every return, including early
// exits. Merged presents are accounting metadata, NOT app-side dropped frames.
struct Ledger {
    int run,variant,saver,part; const char* stage;
    int sampled=0,missMarker=0,missBody=0,missWidth=0,ridge=0,aligned=0;
    long long extra=0;
    int &cursors,&timeouts,&stale;
    int c0,t0,s0;
    Ledger(int r,int a,int b,int p,const char* label,int& c,int& t,int& s):
        run(r),variant(a),saver(b),part(p),stage(label),cursors(c),timeouts(t),stale(s),c0(c),t0(t),s0(s){}
    void observe(const Sample& s,UINT n) {
        ++sampled;extra+=n>0?n-1:0;
        if(!s.marker()) ++missMarker;
        else if(!s.hasSnow()) ++missBody;
        else if(!s.horizontal()) ++missWidth;
        else {++ridge;aligned+=std::abs(s.ys-s.y)<3;}
    }
    void emit(){
        printf("ledger run=%d app=%d saver=%d phase=%d stage=%s sampled=%d missing_marker=%d missing_cold=%d failed_width=%d x_ok=%d y_ok=%d x_and_aligned=%d merged_extra=%lld pointer_only=%d timeouts=%d stale=%d\n",
        run,variant,saver,part,stage,sampled,missMarker,missBody,missWidth,ridge,ridge+missWidth,aligned,extra,cursors-c0,timeouts-t0,stale-s0);
        fflush(stdout);
    }
    ~Ledger(){ emit(); }
};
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
    std::atomic<int> witnessed{0};
    std::thread thread;
    ~Drag(){ finish(); }
    void finish(){ stop=true; if(thread.joinable()) thread.join(); }
    void run(HWND target,bool horizontal) {
        thread=std::thread([=](){
            bool success=false;
            Clock timer; RECT r{};
            const int period=horizontal?hDuration:vDuration;
            if(GetWindowRect(target,&r) && safePress(target,r.left+width/2,r.top+21,true)) {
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
                    if(samples%6==1){
                        GUITHREADINFO gi{};gi.cbSize=sizeof gi;
                        DWORD id=GetWindowThreadProcessId(target,nullptr);
                        if(id && GetGUIThreadInfo(id,&gi) && (gi.flags&GUI_INMOVESIZE) &&
                           gi.hwndMoveSize==target && GetForegroundWindow()==target) witnessed++;
                    }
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
// SPDX-License-Identifier: GPL-3.0-only
// Include after the lab's qpc()/ms()/Clock definitions. GitHub-hosted preflight only.
// In a preflight trial: QaActivation edge(windows.target); drag.run(...);
// After drag.finish(): edge.report(drag.start.load(), part);
// Press release and input generation stay entirely in the existing lab.
struct QaActivation {
    HWND target;
    std::atomic<bool> stop{false};
    std::thread observer;
    long long lastBack=0, firstFront=0, lastNoMove=0, firstMove=0, lastQpc=0, maxGap=0;
    int frontWithoutMove=0, errors=0, observations=0;
    bool otherInitially=false, lost=false;
    explicit QaActivation(HWND w) : target(w) {
        DWORD pid=0;
        const DWORD tid=GetWindowThreadProcessId(target,&pid);
        if(!tid || pid!=GetCurrentProcessId()) { ++errors; return; }
        observer=std::thread([this,tid](){
            Clock wait;
            const auto began=qpc();
            otherInitially=GetForegroundWindow()!=target;
            while(!stop.load() && ms(qpc()-began)<800.0) {
                const auto t=qpc();
                if(lastQpc && t-lastQpc>maxGap) maxGap=t-lastQpc;
                lastQpc=t;
                ++observations;
                if(GetForegroundWindow()!=target) {
                    if(firstFront) { lost=true; break; }
                    lastBack=t;
                } else if(GetAsyncKeyState(VK_LBUTTON)&0x8000) {
                    const auto afterFront=qpc();
                    GUITHREADINFO gi{}; gi.cbSize=sizeof(gi);
                    const auto beforeQuery=qpc();
                    if(!GetGUIThreadInfo(tid,&gi)) { ++errors; break; }
                    const auto afterQuery=qpc();
                    if(GetForegroundWindow()!=target || !(GetAsyncKeyState(VK_LBUTTON)&0x8000)) {lost=true;break;}
                    if(!firstFront) firstFront=afterFront;
                    if((gi.flags & GUI_INMOVESIZE) && gi.hwndMoveSize==target) {
                        firstMove=afterQuery; break;
                    }
                    ++frontWithoutMove; lastNoMove=beforeQuery;
                }
                if(!wait.delay(0.35)) { ++errors; break; }
            }
        });
    }
    void join() { stop=true; if(observer.joinable()) observer.join(); }
    ~QaActivation(){join();}
    void report(long long downReturn,int part) {
        join();
        const bool valid=downReturn && firstMove && firstFront && otherInitially && lastBack && !lost && !errors;
        // Conservative interval, not a point estimate. Missing observations are -1, not zero.
        printf("focus_edge phase=%d switched_valid=%d other=%d observations=%d held_fg_nonmove=%d lost=%d errors=%d poll_gap_max_ms=%.3f first_held_fg_from_send_return_ms=%.3f first_move_from_send_return_ms=%.3f edge_lo_ms=%.3f edge_hi_ms=%.3f\n",
            part,(int)valid,(int)otherInitially,observations,frontWithoutMove,(int)lost,errors,ms(maxGap),
            downReturn&&firstFront?ms(firstFront-downReturn):-1.0,downReturn&&firstMove?ms(firstMove-downReturn):-1.0,
            valid?(lastNoMove?ms(lastNoMove-firstFront):0.0):-1.0,valid?ms(firstMove-lastBack):-1.0);
    }
};
int wmain(int argc,wchar_t **argv) {
    if(!env("GITHUB_ACTIONS","true") || !env("RUNNER_ENVIRONMENT","github-hosted") ||
       !env("GITHUB_REPOSITORY","Arongjun/VibePaw") || !env("GITHUB_REF","refs/heads/qa/vibepaw-observer-short"))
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
    int pointerOnly=0,timeouts=0,coalesced=0,valid=0,stale=0;
    long long latest=0;
    UINT accumulated=0;
    // Reuse a single ROI buffer. The detector must not hold the shared desktop
    // surface while it walks rows; both coordinates still come from one present.
    std::vector<uint8_t> roiPixels(static_cast<size_t>(cropW) * cropH * 4);
    struct CaptureCost {
        std::array<std::array<unsigned, 101>, 5> bins{};
        unsigned count=0;
        void add(const std::array<double, 5>& times) {
            for(size_t i=0;i<times.size();++i)
                ++bins[i][static_cast<size_t>(std::min(100.0,std::max(0.0,times[i])))];
            ++count;
        }
        unsigned q(size_t stage, unsigned fraction) const {
            unsigned seen=0, target=(count*fraction+99)/100;
            for(unsigned i=0;i<bins[stage].size();++i) {
                seen+=bins[stage][i];
                if (seen>=target) return i;
            }
            return 100;
        }
        ~CaptureCost() {
            if(!count)return;
            static const char* names[]{"acquire","map","copy","unmap_and_release","detect"};
            for(size_t i=0;i<bins.size();++i)
                printf("observer_cost stage=%s n=%u p50_ms_floor=%u p95_ms_floor=%u\n",names[i],count,q(i,50),q(i,95));
        }
    } cost;
    auto copyROI=[&](const BYTE* src, ptrdiff_t pitch) {
        constexpr size_t row=static_cast<size_t>(cropW)*4;
        for(int y=0;y<cropH;++y)
            std::memcpy(roiPixels.data()+static_cast<size_t>(y)*row,src+static_cast<ptrdiff_t>(y)*pitch,row);
    };
    auto sample=[&](Sample &s)->int {
        ComPtr<IDXGIResource> frame;DXGI_OUTDUPL_FRAME_INFO info{};
        const auto a=qpc();
        const HRESULT h=dup->AcquireNextFrame(70,&info,&frame);
        const auto b=qpc();
        if(h==DXGI_ERROR_WAIT_TIMEOUT) { timeouts++;return 0; }
        if(FAILED(h)){ fail("capture_lost",h);return -1; }
        long long c=b,d=b;
        bool copied=false;
        if(!info.LastPresentTime.QuadPart || !info.AccumulatedFrames) ++pointerOnly;
        else if(info.LastPresentTime.QuadPart<=latest) ++stale;
        else {
            latest=info.LastPresentTime.QuadPart;accumulated=info.AccumulatedFrames;valid++;coalesced+=info.AccumulatedFrames>1;
            if(dd.DesktopImageInSystemMemory) {
                DXGI_MAPPED_RECT data{};
                if(SUCCEEDED(dup->MapDesktopSurface(&data))) {
                    c=qpc();
                    copyROI(data.pBits+static_cast<ptrdiff_t>(cropY)*data.Pitch+cropX*4,data.Pitch);
                    d=qpc();
                    copied=SUCCEEDED(dup->UnMapDesktopSurface());
                }
            } else {
                ComPtr<ID3D11Texture2D> image;
                if(SUCCEEDED(frame.As(&image))) {
                    D3D11_BOX roi{cropX,cropY,0,cropX+cropW,cropY+cropH,1};
                    ctx->CopySubresourceRegion(readback.Get(),0,0,0,0,image.Get(),0,&roi);
                    D3D11_MAPPED_SUBRESOURCE data{};
                    if(SUCCEEDED(ctx->Map(readback.Get(),0,D3D11_MAP_READ,0,&data))) {
                        c=qpc();
                        copyROI(static_cast<const BYTE*>(data.pData),data.RowPitch);
                        d=qpc();
                        ctx->Unmap(readback.Get(),0);
                        copied=true;
                    }
                }
            }
            if(!copied){ dup->ReleaseFrame(); return -1; }
        }
        if(FAILED(dup->ReleaseFrame())) return -1;
        if(!copied)return 0;
        const auto e=qpc();
        s=observe({roiPixels.data(),cropW*4});
        const auto f=qpc();
        cost.add({ms(b-a),ms(c-b),ms(d-c),ms(e-d),ms(f-e)});
        return 1;
    };
    if(run!=0 || variant!=0 || saver!=0 || std::wcscmp(argv[1],L"-"))return fail("fixture_only");
    // No binary hooking, JS injection, custom geometry feed or mutated production settings.
    // Drag an actual native window in front of six windows, below a pinned HUD.
    App app;
    if(run && !app.start(argv[1])) return fail("start_app",HRESULT_FROM_WIN32(GetLastError()));
    if(run) Sleep(3900);
    QaWindows windows; if(!windows.open()) return fail("create_fixtures");
    clientTopDelta=windows.surfaceOffset;
    Sleep(680);
    if(run==0){
        int passed=0;
        for(int dir=0;dir<2;dir++){
            if(!click(windows.other,72,502))return fail("precheck_focus");
            int n=0,changed=0,bare=0,last=-1,lo=999,hi=-999,hitsX=0,fr=0,missing=0; long long prev=0; std::vector<double> gaps;
            int a=entered.load(),b=exited.load(),c=moving.load();
            Drag drag;
            QaActivation edge(windows.target);
            drag.run(windows.target,dir==0);
            auto t0=qpc();
            while(!drag.done && ms(qpc()-t0)<5300){
                Sample s{}; int ready=sample(s);
                if(ready<0)return fail("preflight_capture");
                if(ready && drag.start.load()>0 && latest>=drag.start.load()) {
                    ++fr;
                    missing+=static_cast<int>(accumulated)-1;
                    if(prev)gaps.push_back(ms(latest-prev));
                    prev=latest;
                }
                if(ready && s.marker()) {
                    int z=dir==0?s.x:s.y;
                    n++; changed+=last!=-1&&z!=last; last=z;
                    if(s.hasSnow()){ ++bare; lo=std::min(lo,s.ys-s.y); hi=std::max(hi,s.ys-s.y); hitsX+=s.horizontal(); }
                }
            }
            drag.finish();
            edge.report(drag.start.load(),dir);
            printf("preflight axis=%d entered=%d exited=%d moving=%d foreground_movesize=%d frame_count=%d changed=%d blank_faux_snow=%d blank_minY=%d blank_maxY=%d blank_valid_x=%d\n",
                dir,entered.load()-a,exited.load()-b,moving.load()-c,drag.witnessed.load(),n,changed,bare,bare?lo:0,bare?hi:0,hitsX);
            std::sort(gaps.begin(),gaps.end());
            const double gap95=gaps.empty()?0.:gaps[(gaps.size()-1)*95/100];
            printf("observer_calibration axis=%d measured=%d merged_extra=%d gap_p95_ms=%.2f markers=%d false_positive=%d\n",
                 dir,fr,missing,gap95,n,bare);
            if(!drag.ok || entered!=a+1 || exited!=b+1 || moving-c<10 || drag.witnessed<4 ||
                changed<14 || bare>n/20 || GetForegroundWindow()!=windows.target)return fail("preflight_rejected");
            passed++;
        }
        return passed==2?0:2;
    }

    std::ofstream csv("motion.csv",std::ios::app);
    if(!csv) return fail("cannot_write_numeric_data");
    if(!click(windows.other,72,502)) return fail("control_activation");
    long long boot=qpc();
    int settled=0, markers=0, snow=0;
    {
    Ledger warm(run,variant,saver,-1,"settle",pointerOnly,timeouts,stale);
    while(ms(qpc()-boot)<(saver?54000:29000)){
        Sample s{};
        int ready=sample(s);
        if(ready<0 || !app.alive()) return fail("startup_or_capture");
        if(!ready) continue;
        warm.observe(s,accumulated);
        markers+=s.marker(); snow+=s.hasSnow();
        if(s.horizontal() && std::abs(s.ys-s.y)<3) settled++; else settled=0;
        if(settled>=12 && ms(qpc()-boot)>= (saver?24000:15300)) break;
    }
    }
    printf("settle_ms=%.0f presents=%d markers=%d snow=%d stable=%d processes=%lu\n",
        ms(qpc()-boot),valid,markers,snow,settled,app.processes());
    if(settled<12 || app.processes()<2) return fail("missing_measurable_production_snow");
    auto idleStart=qpc(); auto idleCpu=app.cpu();
    Sleep(1200);
    double idle=100*(app.cpu()-idleCpu)/ms(qpc()-idleStart);
    // Baseline measurement before real title-bar activation, not GetWindowRect proxy.
    for(int part=0;part<(saver?2:3);part++){
        if(part!=2 && !click(windows.other,72,502)) return fail("unowned_front_window");
        int stable=0;
        {
        Ledger pre(run,variant,saver,part,"baseline",pointerOnly,timeouts,stale);
        auto settle=qpc();
        while(ms(qpc()-settle)<1200 && stable<9) {
            Sample s{};int result=sample(s);
            if(result<0) return fail("calibration");
            if(!result) continue;
            pre.observe(s,accumulated);
            csv<<run<<','<<variant<<','<<saver<<','<<part<<",-1000,"<<s.x<<','<<s.y<<','<<s.ys<<','<<s.left<<','<<s.right<<','<<(accumulated-1)<<'\n';
            if(s.hasSnow()) stable++;
        }
        csv.flush();
        }
        if(stable<5 || GetForegroundWindow()!=(part==2?windows.target:windows.other)) return fail("invalid_initial_focus");
        const int tEnd=part==0?hDuration:vDuration;
        const auto begin=qpc(); const double c0=app.cpu();
        Ledger body(run,variant,saver,part,"motion_and_tail",pointerOnly,timeouts,stale);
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
            body.observe(s,accumulated);
            if(t<tEnd){
                n++;covered+=s.hasSnow();seen+=s.marker();
                if(s.marker()) { int z=part==0?s.x:s.y; moves+=last!=-1 && z!=last; last=z; }
            }
            csv<<run<<','<<variant<<','<<saver<<','<<part<<','<<t<<','<<s.x<<','<<s.y<<','<<s.ys<<','<<s.left<<','<<s.right<<','<<(accumulated-1)<<'\n';
        }
        drag.finish();
        double cpu=100*(app.cpu()-c0)/ms(qpc()-begin);
        printf("run=%d variant=%d saver=%d phase=%d cpu_one_core=%.1f idle=%.1f entered=%d exited=%d moving=%d sample_n=%d seen=%d snow=%d changed=%d merged=%d foreground_movesize=%d\n",
            run,variant,saver,part,cpu,idle,entered.load()-prevEnter,exited.load()-prevExit,moving.load()-prevMove,n,seen,covered,moves,coalesced-before,drag.witnessed.load());
        csv.flush();
        if(!app.alive() || !drag.ok || drag.witnessed<4 || entered!=prevEnter+1 || exited!=prevExit+1 || moving-prevMove<10 ||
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

