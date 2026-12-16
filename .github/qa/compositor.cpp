// Disposable runner only. No screenshots/files, input injection or network.
// Read only the marker-row strip; reject cursor-only and stale frames.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <dwmapi.h>
#include <d3d11.h>
#include <dxgi1_2.h>
#include <wrl/client.h>
#include <algorithm>
#include <cstdio>
#include <cstring>
#include <vector>
using Microsoft::WRL::ComPtr;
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
static LRESULT CALLBACK paint(HWND w, UINT m, WPARAM a, LPARAM b) {
    if(m!=WM_PAINT) return DefWindowProcW(w,m,a,b);
    PAINTSTRUCT ps{};
    HDC dc=BeginPaint(w,&ps);
    RECT left{0,0,48,72}, right{48,0,96,72};
    HBRUSH br=(HBRUSH)GetStockObject(DC_BRUSH);
    SetDCBrushColor(dc,RGB(237,17,208)); FillRect(dc,&left,br);
    SetDCBrushColor(dc,RGB(18,221,194)); FillRect(dc,&right,br);
    EndPaint(w,&ps);
    return 0;
}
int main() {
    if(!env("GITHUB_ACTIONS","true") || !env("RUNNER_ENVIRONMENT","github-hosted") ||
       !env("GITHUB_REPOSITORY","Arongjun/VibePaw") || !env("GITHUB_REF","refs/heads/qa/vibepaw-window-lab"))
        return fail("not_disposable_ci");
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
    const RECT r=desc.DesktopCoordinates;
    printf("display=%ldx%ld rotation=%d\n",r.right-r.left,r.bottom-r.top,(int)desc.Rotation);
    if(r.right-r.left<640 || r.bottom-r.top<480 || desc.Rotation!=DXGI_MODE_ROTATION_IDENTITY)
        return fail("output_shape");
    ComPtr<ID3D11Device> device; ComPtr<ID3D11DeviceContext> ctx;
    HR(D3D11CreateDevice(adapter.Get(),D3D_DRIVER_TYPE_UNKNOWN,nullptr,D3D11_CREATE_DEVICE_BGRA_SUPPORT,
        nullptr,0,D3D11_SDK_VERSION,&device,nullptr,&ctx));
    ComPtr<IDXGIOutput1> output; HR(out.As(&output));
    ComPtr<IDXGIOutputDuplication> dup; HR(output->DuplicateOutput(device.Get(),&dup));
    D3D11_TEXTURE2D_DESC td{}; td.Width=384; td.Height=1; td.MipLevels=td.ArraySize=td.SampleDesc.Count=1;
    td.Format=DXGI_FORMAT_B8G8R8A8_UNORM; td.Usage=D3D11_USAGE_STAGING; td.CPUAccessFlags=D3D11_CPU_ACCESS_READ;
    ComPtr<ID3D11Texture2D> row; HR(device->CreateTexture2D(&td,nullptr,&row));
    WNDCLASSW wc{}; wc.hInstance=GetModuleHandleW(nullptr); wc.lpfnWndProc=paint; wc.lpszClassName=L"VpProbe";
    if(!RegisterClassW(&wc)) return fail("window_class");
    auto w=CreateWindowExW(WS_EX_TOPMOST|WS_EX_TOOLWINDOW,wc.lpszClassName,L"",WS_POPUP|WS_VISIBLE,
        r.left+136,r.top+120,96,72,nullptr,nullptr,wc.hInstance,nullptr);
    if(!w) return fail("create_marker");
    UpdateWindow(w);
    LARGE_INTEGER freq{}; QueryPerformanceFrequency(&freq);
    LONGLONG previous=0;
    int pointerOnly=0, presents=0, changes=0, matched=0, coalesced=0, stale=0, last=-1;
    std::vector<double> gaps;
    for(int i=0;i<130;i++) {
        MSG msg{};
        while(PeekMessageW(&msg,nullptr,0,0,PM_REMOVE)) DispatchMessageW(&msg);
        int offset=8+(i*17)%258;
        if(!SetWindowPos(w,HWND_TOPMOST,r.left+128+offset,r.top+120,0,0,SWP_NOSIZE|SWP_NOACTIVATE))
            return fail("move_marker");
        HR(DwmFlush());
        ComPtr<IDXGIResource> frame; DXGI_OUTDUPL_FRAME_INFO info{};
        HRESULT h=dup->AcquireNextFrame(55,&info,&frame);
        if(h==DXGI_ERROR_WAIT_TIMEOUT) continue;
        HR(h);
        if(!info.LastPresentTime.QuadPart || !info.AccumulatedFrames) {
            pointerOnly++; HR(dup->ReleaseFrame()); continue;
        }
        if(info.LastPresentTime.QuadPart<=previous) {
            stale++; HR(dup->ReleaseFrame()); continue;
        }
        if(previous) gaps.push_back((info.LastPresentTime.QuadPart-previous)*1000.0/freq.QuadPart);
        previous=info.LastPresentTime.QuadPart; presents++; coalesced+=info.AccumulatedFrames>1;
        ComPtr<ID3D11Texture2D> image; HR(frame.As(&image));
        D3D11_BOX roi{128,156,0,512,157,1};
        ctx->CopySubresourceRegion(row.Get(),0,0,0,0,image.Get(),0,&roi);
        D3D11_MAPPED_SUBRESOURCE mapped{}; HR(ctx->Map(row.Get(),0,D3D11_MAP_READ,0,&mapped));
        auto p=(const BYTE *)mapped.pData;
        auto pink=[&](int x){ return p[x*4+2]>220 && p[x*4+1]<40 && p[x*4]>180; };
        auto teal=[&](int x){ return p[x*4+2]<45 && p[x*4+1]>195 && p[x*4]>175; };
        if(pink(offset+10) && pink(offset+45) && teal(offset+50) && teal(offset+86)) {
            matched++; changes+=last!=-1 && last!=offset; last=offset;
        }
        ctx->Unmap(row.Get(),0); HR(dup->ReleaseFrame());
    }
    DestroyWindow(w);
    std::sort(gaps.begin(),gaps.end());
    double p50=gaps.empty()?0:gaps[gaps.size()/2], p95=gaps.empty()?0:gaps[gaps.size()*95/100];
    printf("valid=%d matched=%d changes=%d pointer_only=%d coalesced=%d stale=%d p50_ms=%.2f p95_ms=%.2f\n",
        presents,matched,changes,pointerOnly,coalesced,stale,p50,p95);
    if(matched<96 || changes<94 || stale || coalesced>20 || p50<3 || p50>22 || p95>42)
        return fail("not_reliably_60Hz");
    puts("CANARY_READY: composed marker only. No application test performed.");
    return 0;
}
