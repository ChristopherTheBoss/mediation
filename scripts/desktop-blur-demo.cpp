#define NOMINMAX
#include <windows.h>
#include <DispatcherQueue.h>
#include <initguid.h>
#include <d2d1effects.h>
#include <windows.graphics.effects.interop.h>
#include <windows.ui.composition.interop.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Graphics.Effects.h>
#include <winrt/Windows.System.h>
#include <winrt/Windows.UI.Composition.Desktop.h>

#include <array>
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cwchar>
#include <cstdlib>
#include <string>
#include <string_view>

using namespace winrt;
using namespace Windows::Foundation;
using namespace Windows::Graphics::Effects;
using namespace Windows::UI::Composition;
using namespace std::chrono_literals;

namespace {
namespace EffectInterop = ABI::Windows::Graphics::Effects;
constexpr wchar_t windowClass[] = L"MediationDesktopBlurDemo";
constexpr wchar_t blurProperty[] = L"Blur.BlurAmount";
constexpr float finalBlur = 8.0f;
constexpr float finalTintOpacity = 0x55 / 255.0f;
constexpr auto blurDuration = 1800ms;
constexpr auto hoverDelay = 3142ms; // Pi seconds, rounded to milliseconds.
constexpr auto returnDelay = 1000ms;
constexpr auto fadeOutDuration = 400ms;
constexpr UINT_PTR fadeTimer = 1;
constexpr UINT_PTR hoverTimer = 2;
constexpr UINT refreshHover = WM_APP + 1;
constexpr UINT rendererLeave = WM_APP + 2;
using Clock = std::chrono::steady_clock;

// Match the CSS window surface, including its squircle corners. Coordinates
// are relative to the native client, whose outer pixels contain the shadow.
bool insideFrame(POINT p, RECT client, double scale, bool maximized) {
    // Count the 2px resize band around the 18px frame as inside.
    // Only the outer 25px shadow gutter clears the blur.
    const double gutter = maximized ? 0 : 25 * scale;
    const double radius = maximized ? 0 : (18 + 2) * scale;
    const double x = std::min(p.x + .5 - client.left, client.right - p.x - .5) - gutter;
    const double y = std::min(p.y + .5 - client.top, client.bottom - p.y - .5) - gutter;
    if (x < 0 || y < 0) return false;
    if (x >= radius || y >= radius) return true;
    return std::pow(1 - x / radius, 4) + std::pow(1 - y / radius, 4) <= 1;
}

bool mouseButtonPressed(LPARAM input) {
    RAWINPUT data{};
    UINT size = sizeof(data);
    constexpr USHORT buttons = RI_MOUSE_LEFT_BUTTON_DOWN | RI_MOUSE_RIGHT_BUTTON_DOWN |
        RI_MOUSE_MIDDLE_BUTTON_DOWN | RI_MOUSE_BUTTON_4_DOWN | RI_MOUSE_BUTTON_5_DOWN;
    return input && GetRawInputData(reinterpret_cast<HRAWINPUT>(input), RID_INPUT,
        &data, &size, sizeof(RAWINPUTHEADER)) != static_cast<UINT>(-1) &&
        data.header.dwType == RIM_TYPEMOUSE && (data.data.mouse.usButtonFlags & buttons) != 0;
}

// Describe the stock Direct2D effect to Windows Composition without a Win2D dependency.
struct GaussianBlur : implements<GaussianBlur, IGraphicsEffect, IGraphicsEffectSource,
                                 EffectInterop::IGraphicsEffectD2D1Interop> {
    hstring Name() const { return name; }
    void Name(hstring const& value) { name = value; }

    HRESULT STDMETHODCALLTYPE GetEffectId(GUID* id) noexcept override {
        *id = CLSID_D2D1GaussianBlur;
        return S_OK;
    }

    HRESULT STDMETHODCALLTYPE GetNamedPropertyMapping(
        PCWSTR property, UINT* index, EffectInterop::GRAPHICS_EFFECT_PROPERTY_MAPPING* mapping) noexcept override {
        if (std::wcscmp(property, L"BlurAmount") != 0) return E_INVALIDARG;
        *index = D2D1_GAUSSIANBLUR_PROP_STANDARD_DEVIATION;
        *mapping = EffectInterop::GRAPHICS_EFFECT_PROPERTY_MAPPING_DIRECT;
        return S_OK;
    }

    HRESULT STDMETHODCALLTYPE GetPropertyCount(UINT* count) noexcept override {
        *count = static_cast<UINT>(properties.size());
        return S_OK;
    }

    HRESULT STDMETHODCALLTYPE GetProperty(
        UINT index, ABI::Windows::Foundation::IPropertyValue** value) noexcept override {
        *value = nullptr;
        if (index >= properties.size()) return E_BOUNDS;
        return properties[index].as(guid_of<IPropertyValue>(), reinterpret_cast<void**>(value));
    }

    HRESULT STDMETHODCALLTYPE GetSourceCount(UINT* count) noexcept override {
        *count = 1;
        return S_OK;
    }

    HRESULT STDMETHODCALLTYPE GetSource(
        UINT index, EffectInterop::IGraphicsEffectSource** value) noexcept override {
        *value = nullptr;
        if (index != 0) return E_BOUNDS;
        return source.as(guid_of<IGraphicsEffectSource>(), reinterpret_cast<void**>(value));
    }

private:
    hstring name = L"Blur";
    const CompositionEffectSourceParameter source{L"Backdrop"};
    const std::array<IInspectable, 3> properties{
        PropertyValue::CreateSingle(0.0f),
        PropertyValue::CreateUInt32(D2D1_GAUSSIANBLUR_OPTIMIZATION_BALANCED),
        PropertyValue::CreateUInt32(D2D1_BORDER_MODE_HARD),
    };
};

LRESULT CALLBACK windowProc(HWND window, UINT message, WPARAM key, LPARAM data) {
    switch (message) {
        case WM_LBUTTONUP:
        case WM_MBUTTONUP:
        case WM_RBUTTONUP:
        case WM_XBUTTONUP:
            DestroyWindow(window);
            return 0;
        case WM_KEYDOWN:
            if (key == VK_ESCAPE) {
                DestroyWindow(window);
                return 0;
            }
            break;
        case WM_DESTROY:
            PostQuitMessage(0);
            return 0;
    }
    return DefWindowProcW(window, message, key, data);
}

int runDemo(HINSTANCE instance, bool checkOnly, HWND behind) {
    init_apartment(apartment_type::single_threaded);
    DispatcherQueueOptions options{sizeof(options), DQTYPE_THREAD_CURRENT, DQTAT_COM_NONE};
    Windows::System::DispatcherQueueController queue{nullptr};
    check_hresult(CreateDispatcherQueueController(
        options, reinterpret_cast<ABI::Windows::System::IDispatcherQueueController**>(put_abi(queue))));

    WNDCLASSW windowInfo{};
    windowInfo.lpfnWndProc = windowProc;
    windowInfo.hInstance = instance;
    windowInfo.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    windowInfo.lpszClassName = windowClass;
    check_bool(RegisterClassW(&windowInfo));

    handle ownerProcess;
    HMONITOR monitor;
    if (behind) {
        DWORD ownerId;
        check_bool(GetWindowThreadProcessId(behind, &ownerId) != 0);
        ownerProcess.attach(OpenProcess(SYNCHRONIZE, FALSE, ownerId));
        check_pointer(ownerProcess.get());
        monitor = MonitorFromWindow(behind, MONITOR_DEFAULTTONEAREST);
    } else {
        POINT cursor{};
        check_bool(GetCursorPos(&cursor));
        monitor = MonitorFromPoint(cursor, MONITOR_DEFAULTTONEAREST);
    }
    MONITORINFO display{sizeof(display)};
    check_bool(GetMonitorInfoW(monitor, &display));
    auto const& bounds = display.rcMonitor;
    // A layered, transparent window passes clicks to windows in other processes.
    const DWORD style = WS_EX_NOREDIRECTIONBITMAP | WS_EX_TOOLWINDOW |
        (behind ? WS_EX_NOACTIVATE | WS_EX_LAYERED | WS_EX_TRANSPARENT : WS_EX_TOPMOST);
    const DWORD windowStyle = WS_POPUP | (behind ? WS_DISABLED : 0);
    const auto title = L"Mediation desktop blur " + std::to_wstring(GetCurrentProcessId());
    HWND window = CreateWindowExW(style,
        windowClass, title.c_str(), windowStyle, bounds.left, bounds.top,
        bounds.right - bounds.left, bounds.bottom - bounds.top, nullptr, nullptr, instance, nullptr);
    check_pointer(window);
    if (behind) check_bool(SetLayeredWindowAttributes(window, 0, 255, LWA_ALPHA));

    Compositor compositor;
    Desktop::DesktopWindowTarget target{nullptr};
    check_hresult(compositor.as<ABI::Windows::UI::Composition::Desktop::ICompositorDesktopInterop>()
        ->CreateDesktopWindowTarget(window, TRUE,
            reinterpret_cast<ABI::Windows::UI::Composition::Desktop::IDesktopWindowTarget**>(put_abi(target))));

    auto blurFactory = compositor.CreateEffectFactory(make<GaussianBlur>(), {hstring(blurProperty)});
    CompositionEffectBrush brush{nullptr};

    auto root = compositor.CreateContainerVisual();
    root.RelativeSizeAdjustment({1.0f, 1.0f});
    auto blur = compositor.CreateSpriteVisual();
    blur.RelativeSizeAdjustment({1.0f, 1.0f});
    root.Children().InsertAtTop(blur);

    auto tint = compositor.CreateSpriteVisual();
    tint.RelativeSizeAdjustment({1.0f, 1.0f});
    tint.Brush(compositor.CreateColorBrush({255, 0, 0, 0}));
    tint.Opacity(0.0f);
    root.Children().InsertAtTop(tint);
    target.Root(root);

    auto rampTo = [&](float value, CompositionEasingFunction const& easing) {
        auto animation = compositor.CreateScalarKeyFrameAnimation();
        animation.Duration(blurDuration);
        animation.StopBehavior(AnimationStopBehavior::SetToFinalValue);
        animation.InsertKeyFrame(0.0f, 0.0f);
        animation.InsertKeyFrame(1.0f, value, easing);
        return animation;
    };
    auto blurAnimation = rampTo(finalBlur, compositor.CreateCubicBezierEasingFunction({0, 0}, {0.58f, 1}));
    auto tintAnimation = rampTo(finalTintOpacity, compositor.CreateLinearEasingFunction());

    const wchar_t* initialZoom = _wgetenv(L"MEDIATION_BLUR_ZOOM");
    double zoom = initialZoom ? std::max(.01, _wtof(initialZoom)) : 1;
    auto pointerOverOwner = [&] {
        POINT cursor{};
        if (IsIconic(behind) || !GetCursorPos(&cursor)) return false;
        const HWND hit = WindowFromPoint(cursor);
        RECT client{};
        return hit && GetAncestor(hit, GA_ROOT) == behind &&
            ScreenToClient(behind, &cursor) && GetClientRect(behind, &client) &&
            insideFrame(cursor, client, zoom * GetDpiForWindow(behind) / 96., IsZoomed(behind));
    };
    bool shown = false;
    auto position = [&] {
        MONITORINFO current{sizeof(current)};
        check_bool(GetMonitorInfoW(MonitorFromWindow(behind, MONITOR_DEFAULTTONEAREST), &current));
        const auto& area = current.rcMonitor;
        UINT flags = SWP_NOACTIVATE | SWP_NOOWNERZORDER;
        if (!checkOnly) flags |= SWP_SHOWWINDOW;
        check_bool(SetWindowPos(window, behind, area.left, area.top,
            area.right - area.left, area.bottom - area.top, flags));
    };
    auto reveal = [&] {
        if (!brush) {
            brush = blurFactory.CreateBrush();
            brush.SetSourceParameter(L"Backdrop", compositor.CreateBackdropBrush());
            blur.Brush(brush);
        }
        root.StopAnimation(L"Opacity");
        root.Opacity(1.0f);
        brush.StartAnimation(blurProperty, blurAnimation);
        tint.StartAnimation(L"Opacity", tintAnimation);
        if (behind) position();
        else if (!checkOnly) {
            ShowWindow(window, SW_SHOW);
            SetForegroundWindow(window);
        }
        shown = true;
    };
    auto hide = [&] {
        ShowWindow(window, SW_HIDE);
        shown = false;
        brush.StopAnimation(blurProperty);
        blur.Brush(nullptr);
        brush = nullptr;
    };

    if (behind) {
        RAWINPUTDEVICE mouse{0x01, 0x02, RIDEV_INPUTSINK, window};
        check_bool(RegisterRawInputDevices(&mouse, 1, sizeof(mouse)));
    }
    if (!behind || checkOnly) reveal();

    if (checkOnly && !behind) {
        SendMessageW(window, WM_LBUTTONUP, 0, 0);
        return IsWindow(window) ? 1 : 0;
    }
    if (checkOnly) {
        constexpr LONG_PTR clickThroughStyles = WS_EX_LAYERED | WS_EX_TRANSPARENT;
        if (IsWindowEnabled(window) ||
            (GetWindowLongPtrW(window, GWL_EXSTYLE) & clickThroughStyles) != clickThroughStyles) return 1;
    }

    const HANDLE ownerHandle = ownerProcess.get();
    const DWORD handleCount = ownerHandle ? 1 : 0;
    bool inside = false, shortReturn = false, closing = false;
    float fadeFrom = 1.0f, fadeTo = 1.0f;
    auto fadeStart = Clock::now();
    auto fadeTime = 0ms;
    auto hoverAt = Clock::time_point::max();
    auto opacityAt = [&](Clock::time_point now) {
        if (fadeTime == 0ms) return fadeTo;
        const float fraction = std::clamp(std::chrono::duration<float>(now - fadeStart) / fadeTime, 0.0f, 1.0f);
        return fadeFrom + (fadeTo - fadeFrom) * fraction;
    };
    auto animateOpacity = [&](float value, Clock::time_point now) {
        KillTimer(window, fadeTimer);
        fadeFrom = opacityAt(now);
        fadeTo = value;
        fadeStart = now;
        fadeTime = std::chrono::round<std::chrono::milliseconds>(fadeOutDuration * std::abs(value - fadeFrom));
        auto fade = compositor.CreateScalarKeyFrameAnimation();
        fade.Duration(std::max(1ms, fadeTime));
        fade.StopBehavior(AnimationStopBehavior::SetToFinalValue);
        fade.InsertExpressionKeyFrame(0.0f, L"this.StartingValue");
        fade.InsertKeyFrame(1.0f, value, compositor.CreateLinearEasingFunction());
        root.StartAnimation(L"Opacity", fade);
        if (value == 0.0f) {
            check_bool(SetTimer(window, fadeTimer, static_cast<UINT>((fadeTime + 16ms).count()), nullptr) != 0);
        }
    };
    auto setHover = [&](bool next, bool clickedOutside, Clock::time_point now) {
        if (closing) return;
        if (clickedOutside) shortReturn = false;
        if (next == inside) return;
        inside = next;
        KillTimer(window, hoverTimer);
        hoverAt = Clock::time_point::max();
        if (!inside) {
            shortReturn = !clickedOutside;
            if (shown && fadeTo != 0.0f) animateOpacity(0.0f, now);
        } else if (shortReturn && shown && opacityAt(now) > 0.0f) {
            position();
            animateOpacity(1.0f, now);
        } else {
            const auto delay = shortReturn ? returnDelay : hoverDelay;
            hoverAt = now + delay;
            check_bool(SetTimer(window, hoverTimer, static_cast<UINT>(delay.count()), nullptr) != 0);
        }
    };
    auto updateHover = [&](LPARAM input = 0) {
        const bool over = pointerOverOwner();
        setHover(over && GetForegroundWindow() == behind, !over && mouseButtonPressed(input), Clock::now());
    };
    if (behind && checkOnly) {
        const auto now = Clock::now();
        const auto firstBrush = brush;
        inside = true;
        setHover(false, false, now);
        setHover(true, false, now + 100ms);
        if (fadeTime != 100ms || fadeTo != 1.0f || brush != firstBrush) return 1;
        setHover(false, false, now + 200ms);
        hide();
        if (brush || blur.Brush()) return 1;
        setHover(true, false, now + 700ms);
        if (hoverAt != now + 700ms + returnDelay) return 1;
        setHover(false, true, now + 800ms);
        setHover(true, false, now + 900ms);
        if (hoverAt != now + 900ms + hoverDelay) return 1;
        fadeFrom = fadeTo = 1.0f;
        fadeTime = 0ms;
        reveal();
        if (!brush || brush == firstBrush) return 1;
        check_bool(PostMessageW(window, WM_CLOSE, 0, 0));
    } else if (behind) updateHover();
    for (;;) {
        const DWORD status = MsgWaitForMultipleObjectsEx(
            handleCount, ownerHandle ? &ownerHandle : nullptr, INFINITE, QS_ALLINPUT, MWMO_INPUTAVAILABLE);
        check_bool(status != WAIT_FAILED);
        if (ownerHandle && status == WAIT_OBJECT_0) return 0;
        MSG message;
        while (PeekMessageW(&message, nullptr, 0, 0, PM_REMOVE)) {
            if (message.message == WM_QUIT) return 0;
            if (behind && message.hwnd == window) {
                if (message.message == WM_INPUT) {
                    updateHover(message.lParam);
                    if (message.lParam) DispatchMessageW(&message);
                    continue;
                }
                if (message.message == rendererLeave) {
                    setHover(false, false, Clock::now());
                    continue;
                }
                if (message.message == refreshHover) {
                    if (message.wParam) zoom = message.wParam / 1000.;
                    updateHover();
                    if (inside && shown && fadeTo == 1.0f) position();
                    continue;
                }
                if (message.message == WM_CLOSE) {
                    closing = true;
                    KillTimer(window, hoverTimer);
                    if (!shown) DestroyWindow(window);
                    else if (fadeTo != 0.0f) animateOpacity(0.0f, Clock::now());
                    continue;
                }
                if (message.message == WM_TIMER && message.wParam == hoverTimer) {
                    if (Clock::now() < hoverAt) continue;
                    KillTimer(window, hoverTimer);
                    hoverAt = Clock::time_point::max();
                    updateHover();
                    if (inside && !closing) {
                        fadeFrom = fadeTo = 1.0f;
                        fadeTime = 0ms;
                        reveal();
                    }
                    continue;
                }
                if (message.message == WM_TIMER && message.wParam == fadeTimer) {
                    if (fadeTo != 0.0f || Clock::now() < fadeStart + fadeTime) continue;
                    KillTimer(window, fadeTimer);
                    if (closing) DestroyWindow(window);
                    else hide();
                    continue;
                }
            }
            TranslateMessage(&message);
            DispatchMessageW(&message);
        }
    }
}
}

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE, PWSTR commandLine, int) {
    std::wstring_view args = commandLine;
    if (args == L"--check-frame") {
        const RECT client{0, 0, 640, 480};
        return !(insideFrame({27, 240}, client, 1, false) &&
            insideFrame({25, 240}, client, 1, false) &&
            !insideFrame({24, 240}, client, 1, false) &&
            insideFrame({614, 240}, client, 1, false) &&
            !insideFrame({615, 240}, client, 1, false) &&
            !insideFrame({27, 27}, client, 1, false) &&
            !insideFrame({36, 240}, client, 1.5, false) &&
            insideFrame({37, 240}, client, 1.5, false) &&
            insideFrame({0, 0}, client, 1, true));
    }
    const bool checkOnly = args == L"--check" || args.substr(0, 8) == L"--check ";
    if (checkOnly) args.remove_prefix(args.size() == 7 ? 7 : 8);
    HWND behind = nullptr;
    if (args.substr(0, 9) == L"--behind ") {
        const auto number = args.substr(9);
        wchar_t* end;
        const auto address = std::wcstoull(number.data(), &end, 10);
        if (!address || end != number.data() + number.size()) return ERROR_INVALID_PARAMETER;
        behind = reinterpret_cast<HWND>(address);
    } else if (!args.empty()) {
        return ERROR_INVALID_PARAMETER;
    }
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    try {
        return runDemo(instance, checkOnly, behind);
    } catch (hresult_error const& error) {
        if (!checkOnly && !behind) MessageBoxW(nullptr, error.message().c_str(), L"Desktop blur demo", MB_OK | MB_ICONERROR);
        return error.code().value;
    }
}
