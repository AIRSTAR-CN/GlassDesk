// In-process Electron bridge. DWM requires the destination HWND to belong to
// the registering process. Resolve Node-API from the actual (possibly renamed) exe.
#define NOMINMAX
#include <windows.h>
#include <dwmapi.h>
#include <shellapi.h>
#include <node_api.h>
#include <algorithm>
#include <vector>
#include <string>

#define API(f) static auto p_##f = reinterpret_cast<decltype(&f)>(GetProcAddress(GetModuleHandleW(nullptr),#f))
API(napi_create_function); API(napi_set_named_property); API(napi_get_cb_info);
API(napi_get_value_int64); API(napi_get_value_string_utf16); API(napi_get_boolean);
API(napi_get_array_length); API(napi_get_element); API(napi_create_uint32);
API(napi_create_promise); API(napi_resolve_deferred); API(napi_create_string_utf8);
API(napi_create_async_work); API(napi_queue_async_work); API(napi_delete_async_work);
API(napi_add_env_cleanup_hook); API(napi_throw_error);

static napi_value jsBool(napi_env env, bool v) {
    napi_value out; p_napi_get_boolean(env,v,&out); return out;
}
static int64_t number(napi_env env,napi_value v) {
    int64_t n=0; p_napi_get_value_int64(env,v,&n); return n;
}
static napi_value leftDown(napi_env env,napi_callback_info) {
    if(!(GetAsyncKeyState(VK_LBUTTON)&0x8000)) return jsBool(env,false);
    GUITHREADINFO gi={};
    gi.cbSize=sizeof(gi);
    if(GetGUIThreadInfo(0,&gi) && (gi.flags & (GUI_INMOVESIZE|GUI_INMENUMODE))) return jsBool(env,false);
    return jsBool(env,true);
}

struct Tile { HWND dest,source; HTHUMBNAIL thumb; };
static std::vector<Tile> tiles;
static void clear(void*) {
    for(auto t:tiles) DwmUnregisterThumbnail(t.thumb);
    tiles.clear();
}
static napi_value previews(napi_env env,napi_callback_info info) {
    napi_value args[2],v; size_t n=2;
    p_napi_get_cb_info(env,info,&n,args,nullptr,nullptr);
    HWND dest=n==2?(HWND)number(env,args[0]):nullptr;
    DWORD owner=0;
    GetWindowThreadProcessId(dest,&owner);
    uint32_t len=0,mask=0;
    if(owner==GetCurrentProcessId()) p_napi_get_array_length(env,args[1],&len);
    std::vector<Tile> next;
    for(uint32_t i=0;i+5<=len && i<40;i+=5){
        int64_t fields[5]={};
        for(int j=0;j<5;j++){
            if(p_napi_get_element(env,args[1],i+j,&v)==napi_ok) fields[j]=number(env,v);
        }
        HWND src=(HWND)fields[0];
        int x=fields[1],y=fields[2],w=fields[3],h=fields[4];
        if(src==dest || !IsWindow(src) || w<1 || h<1) continue;
        HTHUMBNAIL thumb=nullptr;
        for(auto &t:tiles) if(t.dest==dest && t.source==src){ thumb=t.thumb; t.thumb=nullptr; break; }
        if(!thumb && FAILED(DwmRegisterThumbnail(dest,src,&thumb))) continue;
        SIZE s={};
        if(FAILED(DwmQueryThumbnailSourceSize(thumb,&s)) || s.cx<1 || s.cy<1){
            DwmUnregisterThumbnail(thumb); continue;
        }
        double ratio=std::min(double(w)/s.cx,double(h)/s.cy);
        int width=int(s.cx*ratio),height=int(s.cy*ratio);
        x+=(w-width)/2; y+=(h-height)/2;
        DWM_THUMBNAIL_PROPERTIES t={};
        t.dwFlags=DWM_TNP_RECTDESTINATION|DWM_TNP_VISIBLE|DWM_TNP_OPACITY|DWM_TNP_SOURCECLIENTAREAONLY;
        t.rcDestination={x,y,x+width,y+height}; t.fVisible=TRUE; t.opacity=255; t.fSourceClientAreaOnly=FALSE;
        if(FAILED(DwmUpdateThumbnailProperties(thumb,&t))){ DwmUnregisterThumbnail(thumb); continue; }
        next.push_back({dest,src,thumb});
        mask|=1u<<(i/5);
    }
    for(auto t:tiles) if(t.thumb) DwmUnregisterThumbnail(t.thumb);
    tiles.swap(next);
    napi_value answer; p_napi_create_uint32(env,mask,&answer); return answer;
}

struct Transfer {
    napi_async_work work; napi_deferred deferred;
    HWND parent; std::wstring files,folder;
    bool move,ok=false;
};
static std::wstring text(napi_env env,napi_value v){
    size_t len=0;
    if(p_napi_get_value_string_utf16(env,v,nullptr,0,&len)!=napi_ok || len>32767) return {};
    std::wstring s(len+1,0);
    p_napi_get_value_string_utf16(env,v,(char16_t*)s.data(),len+1,&len);
    s.resize(len); return s;
}
static void execute(napi_env,void *data){
    Transfer *op=(Transfer*)data;
    HRESULT init=CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED);
    SHFILEOPSTRUCTW s={};
    s.hwnd=op->parent; s.wFunc=op->move?FO_MOVE:FO_COPY;
    s.pFrom=op->files.c_str(); s.pTo=op->folder.c_str();
    // Explorer handles cross-volume operations, progress, undo and collisions.
    s.fFlags=FOF_ALLOWUNDO|FOF_RENAMEONCOLLISION|FOF_NOCONFIRMMKDIR|FOF_NO_CONNECTED_ELEMENTS;
    op->ok=SHFileOperationW(&s)==0 && !s.fAnyOperationsAborted;
    if(SUCCEEDED(init)) CoUninitialize();
}
static void complete(napi_env env,napi_status status,void* data){
    Transfer *op=(Transfer*)data;
    p_napi_resolve_deferred(env,op->deferred,jsBool(env,op->ok && status==napi_ok));
    if(op->work)p_napi_delete_async_work(env,op->work);
    delete op;
}
static napi_value transfer(napi_env env,napi_callback_info info){
    napi_value args[4],item,result,name;size_t n=4;uint32_t len=0;
    p_napi_get_cb_info(env,info,&n,args,nullptr,nullptr);
    if(n!=4 || p_napi_get_array_length(env,args[1],&len)!=napi_ok || !len || len>256) return jsBool(env,false);
    auto folder=text(env,args[2]); if(folder.empty()) return jsBool(env,false);
    std::wstring files;
    for(uint32_t i=0;i<len;i++){
        if(p_napi_get_element(env,args[1],i,&item)!=napi_ok) return jsBool(env,false);
        auto file=text(env,item); if(file.empty())return jsBool(env,false);
        files+=file;files+=L'\0';
    }
    Transfer *op=new Transfer{};
    op->parent=(HWND)number(env,args[0]);op->move=number(env,args[3])==1;
    op->files=files; op->folder=folder+L'\0';
    p_napi_create_promise(env,&op->deferred,&result);
    p_napi_create_string_utf8(env,"GlassDeskTransfer",NAPI_AUTO_LENGTH,&name);
    if(p_napi_create_async_work(env,nullptr,name,execute,complete,op,&op->work)!=napi_ok ||
       p_napi_queue_async_work(env,op->work)!=napi_ok) complete(env,napi_generic_failure,op);
    return result;
}
NAPI_MODULE_INIT(){
    if(!p_napi_create_function || !p_napi_add_env_cleanup_hook) return nullptr;
    p_napi_add_env_cleanup_hook(env,clear,nullptr);
    auto bindFn=[&](const char *name,napi_callback cb){
        napi_value f;
        p_napi_create_function(env,name,NAPI_AUTO_LENGTH,cb,nullptr,&f);
        p_napi_set_named_property(env,exports,name,f);
    };
    bindFn("previews",previews);
    bindFn("leftDown",leftDown);
    bindFn("transfer",transfer);
    return exports;
}
