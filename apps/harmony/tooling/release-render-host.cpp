#include "../harmony/entry/src/main/cpp/FoundationReleaseRender.h"
#include <array>
#include <functional>
#include <iostream>
#include <map>
#include <stdexcept>
#include <thread>
#include <future>
#include <set>
#include <mutex>
#include <utility>
#if defined(FOUNDATION_RELEASE_RNOH_HOST_PORTS)
// Compile the ACTUAL production adapter below with explicit bottom RNOH/ArkUI,
// clock/entropy/scheduler ports. Not an SDK/device drawing or admission proof.
#include <atomic>
#include <cmath>
#include <deque>
#include <optional>
#include <variant>
#include <dlfcn.h>
#include <algorithm>
namespace folly {
class dynamic {
  using Map = std::map<std::string,dynamic>;
  std::variant<std::monostate,double,std::string,Map> value;
public:
  struct ObjectMaker;
  dynamic() = default;
  dynamic(const char* v):value(std::string(v)){}
  dynamic(const std::string& v):value(v){}
  template<class T, std::enable_if_t<std::is_arithmetic_v<T>,int> = 0> dynamic(T v):value(double(v)){}
  static ObjectMaker object(const char* k,const dynamic& v);
  dynamic(const ObjectMaker&) = delete;
  dynamic(ObjectMaker&& maker);
  bool isObject()const{return std::holds_alternative<Map>(value);}
  size_t size()const{return isObject()?std::get<Map>(value).size():0;}
  bool isString()const{return std::holds_alternative<std::string>(value);}
  bool isNumber()const{return std::holds_alternative<double>(value);}
  size_t count(const char* k)const{return isObject()?std::get<Map>(value).count(k):0;}
  dynamic& operator[](const char* k){return std::get<Map>(value)[k];}
  const dynamic& operator[](const char* k)const{return std::get<Map>(value).at(k);}
  std::string asString()const{return std::get<std::string>(value);}
  double asDouble()const{return std::get<double>(value);}
};
// Narrow real-Folly construction contract: object() returns a move-only maker,
// chaining returns an rvalue reference, and only an rvalue converts to dynamic.
// Maker has no operator[]; a named auto maker must not become a message object.
// Matches vendor folly/json/dynamic.h and dynamic-inl.h, not full Folly behavior.
struct dynamic::ObjectMaker {
  friend class dynamic;
  explicit ObjectMaker(const char* k,const dynamic& v){value_.value=Map{};value_[k]=v;}
  ObjectMaker(ObjectMaker&&) = default;
  ObjectMaker(const ObjectMaker&) = delete;
  ObjectMaker& operator=(const ObjectMaker&) = delete;
  ObjectMaker& operator=(ObjectMaker&&) = delete;
  ObjectMaker&& operator()(const char* k,const dynamic& v){value_[k]=v;return std::move(*this);}
private:
  dynamic value_;
};
inline dynamic::ObjectMaker dynamic::object(const char* k,const dynamic& v){return ObjectMaker(k,v);}
inline dynamic::dynamic(ObjectMaker&& maker):value(std::move(maker.value_.value)){}
template<class T,class=void>struct HasObjectSubscript:std::false_type{};
template<class T>struct HasObjectSubscript<T,std::void_t<decltype(std::declval<T&>()["kind"])>>:std::true_type{};
static_assert(std::is_same_v<decltype(dynamic::object("kind","test")),dynamic::ObjectMaker>);
static_assert(!std::is_copy_constructible_v<dynamic::ObjectMaker>);
static_assert(!std::is_copy_assignable_v<dynamic::ObjectMaker>);
static_assert(!std::is_move_assignable_v<dynamic::ObjectMaker>);
static_assert(std::is_same_v<decltype(std::declval<dynamic::ObjectMaker&>()("kind","test")),dynamic::ObjectMaker&&>);
static_assert(std::is_constructible_v<dynamic,dynamic::ObjectMaker&&>);
static_assert(!std::is_constructible_v<dynamic,dynamic::ObjectMaker&>);
static_assert(!std::is_constructible_v<dynamic,const dynamic::ObjectMaker&>);
static_assert(!HasObjectSubscript<dynamic::ObjectMaker>::value);
}
using ArkUI_NodeHandle=void*;
struct ArkUI_IntSize {int32_t width,height;};
struct ArkUI_HostWindowInfo {};
namespace hostNative {
inline uint64_t now=100;
using Callback=std::pair<void*,void(*)(void*)>;
inline std::map<std::pair<void*,bool>,Callback> installed;
inline std::map<void*,void*> parents;
inline unsigned installs=0,removals=0;
inline bool failRemoval=false;
inline std::function<int(void*)> window;
inline int32_t add(void* n,bool draw,void* data,void(*fn)(void*)){++installs;installed[{n,draw}]={data,fn};return 0;}
inline int32_t remove(void* n,bool draw){++removals;if(failRemoval)return 1;installed.erase({n,draw});return 0;}
}
uint64_t foundationRenderHostMillis(){return hostNative::now;}
int32_t OH_ArkUI_RegisterLayoutCallbackOnNodeHandle(void*n,void*d,void(*f)(void*)){return hostNative::add(n,false,d,f);}
int32_t OH_ArkUI_RegisterDrawCallbackOnNodeHandle(void*n,void*d,void(*f)(void*)){return hostNative::add(n,true,d,f);}
int32_t OH_ArkUI_UnregisterLayoutCallbackOnNodeHandle(void*n){return hostNative::remove(n,false);}
int32_t OH_ArkUI_UnregisterDrawCallbackOnNodeHandle(void*n){return hostNative::remove(n,true);}
int32_t OH_ArkUI_NodeUtils_GetLayoutSize(void*,ArkUI_IntSize*s){*s={50,50};return 0;}
void* OH_ArkUI_NodeUtils_GetParentInPageTree(void*n){auto i=hostNative::parents.find(n);return i==hostNative::parents.end()?nullptr:i->second;}
int32_t OH_ArkUI_NodeUtils_GetWindowInfo(void*n,ArkUI_HostWindowInfo**w){*w=nullptr;return hostNative::window?hostNative::window(n):0;}
void OH_ArkUI_HostWindowInfo_Destroy(ArkUI_HostWindowInfo*){}
namespace rnoh {
enum TaskThread {MAIN};
class TaskExecutor {
public:
  using Task=std::function<void()>;struct DelayedTask {unsigned id;};
  std::thread::id main=std::this_thread::get_id();std::mutex mutex;
  std::deque<Task> queue;std::map<unsigned,Task> timers;unsigned next=0,cancelled=0;
  std::function<void()> workerSchedule;
  bool isOnTaskThread(TaskThread)const{return std::this_thread::get_id()==main;}
  void runTask(TaskThread,Task&& task){if(!isOnTaskThread(MAIN)&&workerSchedule)workerSchedule();std::lock_guard<std::mutex> l(mutex);queue.push_back(std::move(task));}
  DelayedTask runDelayedTask(TaskThread,Task&&task,uint64_t,uint64_t=0){timers.emplace(++next,std::move(task));return {next};}
  void cancelDelayedTask(DelayedTask t){++cancelled;timers.erase(t.id);}
  void runAll(){for(unsigned n=0;n<128;++n){Task work;{std::lock_guard<std::mutex>l(mutex);if(queue.empty())return;work=std::move(queue.front());queue.pop_front();}work();}throw std::runtime_error("host task queue not bounded");}
};
class Surface {};
class ArkUINode {public:void*handle=nullptr;void*getArkUINodeHandle()const{return handle;}void markDirty(){}};
class ComponentInstance {public:
  int tag;std::string id;ArkUINode node;std::weak_ptr<ComponentInstance> parent;std::vector<std::shared_ptr<ComponentInstance>> children;
  ComponentInstance(int t,std::string i):tag(t),id(std::move(i)){node.handle=this;}
  int getTag()const{return tag;}std::string getId()const{return id;}
  ArkUINode&getLocalRootArkUINode(){return node;}
  std::weak_ptr<ComponentInstance>getParent()const{return parent;}
  const std::vector<std::shared_ptr<ComponentInstance>>&getChildren()const{return children;}
};
class RNInstance {public:virtual~RNInstance()=default;};
class RNInstanceCAPI:public RNInstance {public:
  std::shared_ptr<TaskExecutor>executor=std::make_shared<TaskExecutor>();std::shared_ptr<Surface>surface=std::make_shared<Surface>();
  std::map<int,std::shared_ptr<ComponentInstance>>nodes;std::vector<folly::dynamic>replies;
  auto getTaskExecutor(){return executor;}
  std::shared_ptr<ComponentInstance>findComponentInstanceByTag(int tag){auto i=nodes.find(tag);return i==nodes.end()?nullptr:i->second;}
  std::optional<int>findComponentInstanceTagById(const std::string&id){for(const auto&p:nodes)if(p.second->id==id)return p.first;return std::nullopt;}
  std::optional<std::weak_ptr<Surface>>getSurfaceByRootTag(int tag){if(tag!=1)return std::nullopt;return surface;}
  void postMessageToArkTS(const char*,const folly::dynamic&d){replies.push_back(d);}
};
class ArkTSMessageHandler {public:struct Context{std::string messageName;folly::dynamic messagePayload;std::weak_ptr<RNInstance>rnInstance;};virtual~ArkTSMessageHandler()=default;virtual void handleArkTSMessage(const Context&)=0;};
}
#include "../harmony/entry/src/main/cpp/FoundationReleaseRender.cpp"
namespace foundation::release {namespace {
// Only supplies native fixture inputs/observes state; recovery, reservation,
// cleanup, retry, message parsing, timer/drain decisions are the real class body.
struct NativeHandlerHostAccess {
 static void start(const std::shared_ptr<RnohHandler>&h,const std::shared_ptr<rnoh::RNInstanceCAPI>&n){h->instance=n;h->secret=std::string(64,'c');h->claim="host-native-claim";h->ownerEpoch=1;h->policyEpoch=1;h->expiry=hostNative::now+20000;h->surfaceTag=1;h->waitDeadline=hostNative::now+5000;h->waiting=true;std::weak_ptr<RnohHandler>w=h;h->timer=n->getTaskExecutor()->runDelayedTask(rnoh::MAIN,[w]{if(auto s=w.lock())s->tick();},25,25);h->tryReserve();}
 static void formal(const std::shared_ptr<RnohHandler>&h){h->hostFormalContract=true;}
 static void send(const std::shared_ptr<RnohHandler>&h,const std::shared_ptr<rnoh::RNInstanceCAPI>&n,folly::dynamic d){h->handleArkTSMessage({kNativeMessage,d,n});}
 static uint64_t next(const std::shared_ptr<RnohHandler>&h){return h->sequence+1;}
 static const std::string& nonce(const std::shared_ptr<RnohHandler>&h){return h->commitNonce;}
 static bool pending(const std::shared_ptr<RnohHandler>&h){return h->pendingEvidence.has_value();}
 static void tick(const std::shared_ptr<RnohHandler>&h){h->tick();}
 static void deadline(const std::shared_ptr<RnohHandler>&h,uint64_t expiry){h->expiry=expiry;if(h->port)h->port->grant.validUntilMillis=expiry;}
 static auto port(const std::shared_ptr<RnohHandler>&h){return h->port;}
 static bool unknown(const std::shared_ptr<RnohHandler>&h){return h->physicalUnknown;}
 static bool closing(const std::shared_ptr<RnohHandler>&h){return h->closing;}
 static const std::string& failure(const std::shared_ptr<RnohHandler>&h){return h->failure;}
 static void retry(const std::shared_ptr<RnohHandler>&h){h->tryReserve();}
 static void close(const std::shared_ptr<RnohHandler>&h,const std::shared_ptr<rnoh::RNInstanceCAPI>&n){folly::dynamic d=folly::dynamic::object("protocolVersion",1)("command","drain")("challenge",h->secret)("sequence",h->sequence+1)("claimId",h->claim);h->handleArkTSMessage({kNativeMessage,d,n});}
};
}}
namespace {
using namespace foundation::release;
using Access=NativeHandlerHostAccess;
void need(bool v,const char*m){if(!v)throw std::runtime_error(m);}
template<class Work>void refuses(Work work,const char*code){try{work();}catch(const std::exception&e){need(std::string(e.what())==code,e.what());return;}throw std::runtime_error("expected refusal");}
struct HandlerFixture {
 std::shared_ptr<rnoh::RNInstanceCAPI>instance=std::make_shared<rnoh::RNInstanceCAPI>();
 std::shared_ptr<RnohHandler>handler=std::make_shared<RnohHandler>();
 std::shared_ptr<rnoh::ComponentInstance>root,a,b;
 HandlerFixture(){
  static std::vector<std::weak_ptr<rnoh::RNInstanceCAPI>> priorFixtures;
  for(const auto&w:priorFixtures)need(w.expired(),"prior actual native fixture still alive");
  priorFixtures.clear();priorFixtures.push_back(instance);sdkOwners.clear(); // explicit isolated fake-SDK teardown between cases only
  need(callbackRouter().activeCount()==0,"prior fixture route leaked");hostNative::installed.clear();hostNative::parents.clear();hostNative::installs=hostNative::removals=0;hostNative::failRemoval=false;hostNative::window={};hostNative::now=100;
  root=std::make_shared<rnoh::ComponentInstance>(1,"root");a=std::make_shared<rnoh::ComponentInstance>(2,"foundation-release-slot-module-a");b=std::make_shared<rnoh::ComponentInstance>(3,"foundation-release-slot-module-b");root->children={a,b};a->parent=root;b->parent=root;instance->nodes={{1,root},{2,a},{3,b}};hostNative::parents[a->node.handle]=root->node.handle;hostNative::parents[b->node.handle]=root->node.handle;
 }
 folly::dynamic plan()const{return folly::dynamic::object("schemaVersion",1)("planId","native-plan")("planEpoch",1)("contentDigest",std::string(64,'d'))("scopeKey",std::string(64,'a'))("bootId","boot")("realmId","realm")("ticketId","ticket")("releaseId","r-"+std::string(64,'b'))("selectionGeneration",1)("selectionRevision",2)("moduleA","a")("moduleB","b");}
 folly::dynamic message(const char* command)const{return folly::dynamic::object("protocolVersion",1)("command",command)("challenge",std::string(64,'c'))("sequence",Access::next(handler))("claimId","native-claim")("mode","formal")("ownerEpoch",1)("policyEpoch",1)("validUntilMillis",20100)("sampledAtMillis",hostNative::now)("clockDomain","ohos-startup-boottime-ms-v1")("scopeKey",std::string(64,'a'))("surfaceTag",1)("planBinding",plan());}
 void send(const char* command){auto d=message(command);if(std::string(command)=="commit")d["commitNonce"]=Access::nonce(handler);Access::send(handler,instance,std::move(d));}
 void reserveFormal(){Access::formal(handler);Access::send(handler,instance,folly::dynamic::object("protocolVersion",1)("command","challenge"));send("reserve");need(said("reserved"),"actual formal reserve");}
 std::shared_ptr<rnoh::ComponentInstance> addRoot(const std::shared_ptr<rnoh::ComponentInstance>&slot,int tag){auto n=std::make_shared<rnoh::ComponentInstance>(tag,"module-content");n->parent=slot;slot->children={n};instance->nodes[tag]=n;hostNative::parents[n->node.handle]=slot->node.handle;return n;}
 void rootsAndDraw(){auto x=addRoot(a,10),y=addRoot(b,11);send("arm");for(auto n:{x,y}){auto cb=hostNative::installed.at({n->node.handle,true});cb.second(cb.first);}}
 unsigned count(const char*kind)const{unsigned n=0;for(const auto&r:instance->replies)if(r["kind"].asString()==kind)++n;return n;}
 void closeFormal(){send("drain");instance->executor->runAll();}
 bool said(const char*kind)const{for(const auto&r:instance->replies)if(r["kind"].asString()==kind)return true;return false;}
 void faultAfterFirst(){auto target=b->node.handle;hostNative::window=[target](void*n){return n==target&&hostNative::installs==1?1:0;};}
 ~HandlerFixture(){hostNative::window={};instance->executor->workerSchedule={};}
};
}
int main(){unsigned pass=0,fail=0;auto test=[&](const char*name,const std::function<void()>&fn){try{fn();++pass;std::cout<<"ok "<<pass+fail<<" - "<<name<<'\n';}catch(const std::exception&e){++fail;std::cout<<"not ok "<<pass+fail<<" - "<<name<<": "<<e.what()<<'\n';}};
 test("formal actual handler two roots require fresh native precommit before drawn; one-shot commit and all cleanup",[]{HandlerFixture f;f.reserveFormal();f.rootsAndDraw();need(f.said("precommit")&&!f.said("drawn")&&Access::pending(f.handler),"must remain pending, no direct delivery");auto nonce=Access::nonce(f.handler);need(nonce.size()==64,"native nonce");f.send("commit");need(f.count("drawn")==1&&!Access::pending(f.handler)&&Access::nonce(f.handler).empty(),"one precommit consumption");f.closeFormal();need(f.said("drained")&&hostNative::installed.empty(),"actual cleanup");});
 test("formal replayed commit never delivers twice and remains terminal after first success",[]{HandlerFixture f;f.reserveFormal();f.rootsAndDraw();auto old=f.message("commit");old["commitNonce"]=Access::nonce(f.handler);f.send("commit");old["sequence"]=Access::next(f.handler);Access::send(f.handler,f.instance,std::move(old));f.instance->executor->runAll();need(f.count("drawn")==1&&Access::closing(f.handler),"replay terminal");});
 test("formal foreign nonce rejected and invalidated before async cleanup",[]{HandlerFixture f;f.reserveFormal();f.rootsAndDraw();auto d=f.message("commit");d["commitNonce"]=std::string(64,'f');Access::send(f.handler,f.instance,std::move(d));need(!Access::pending(f.handler)&&Access::nonce(f.handler).empty()&&!f.said("drawn"),"invalidated synchronously");f.instance->executor->runAll();});
 for(const auto*key:{"planId","contentDigest","bootId","realmId","ticketId","releaseId","moduleA","moduleB"})test(key,[key]{HandlerFixture f;f.reserveFormal();f.rootsAndDraw();auto d=f.message("commit");d["commitNonce"]=Access::nonce(f.handler);d["planBinding"][key]=std::string(key)=="contentDigest"?std::string(64,'e'):std::string(key)=="releaseId"?"r-"+std::string(64,'e'):"foreign";Access::send(f.handler,f.instance,std::move(d));f.instance->executor->runAll();need(!f.said("drawn")&&Access::closing(f.handler),"different immutable identity");});
 for(const auto*key:{"planEpoch","selectionGeneration","selectionRevision"})test(key,[key]{HandlerFixture f;f.reserveFormal();f.rootsAndDraw();auto d=f.message("commit");d["commitNonce"]=Access::nonce(f.handler);d["planBinding"][key]=9;Access::send(f.handler,f.instance,std::move(d));f.instance->executor->runAll();need(!f.said("drawn"),"changed generation/epoch");});
 test("formal precommit exact five-second expiry is terminal even before main lease TTL",[]{HandlerFixture f;f.reserveFormal();f.rootsAndDraw();hostNative::now=5100;f.send("commit");f.instance->executor->runAll();need(!f.said("drawn"),"five-second nonce expired");});
 test("formal nonce sample older than fresh request cannot consume",[]{HandlerFixture f;f.reserveFormal();hostNative::now=101;f.rootsAndDraw();auto d=f.message("commit");d["commitNonce"]=Access::nonce(f.handler);d["sampledAtMillis"]=100;Access::send(f.handler,f.instance,std::move(d));f.instance->executor->runAll();need(!f.said("drawn"),"must revalidate after this request");});
 test("formal cancellation clears pending before late echo and never resurrects",[]{HandlerFixture f;f.reserveFormal();f.rootsAndDraw();auto late=f.message("commit");late["commitNonce"]=Access::nonce(f.handler);f.send("revoke");need(!Access::pending(f.handler)&&Access::nonce(f.handler).empty(),"pending invalid before physical drain");late["sequence"]=Access::next(f.handler);Access::send(f.handler,f.instance,std::move(late));f.instance->executor->runAll();need(!f.said("drawn")&&f.said("drained"),"late echo noop/refused");});
 test("formal final checkpoint rejects same-nativeID actual node replacement",[]{HandlerFixture f;f.reserveFormal();f.rootsAndDraw();auto next=std::make_shared<rnoh::ComponentInstance>(2,"foundation-release-slot-module-a");next->parent=f.root;f.root->children[0]=next;f.instance->nodes[2]=next;hostNative::parents[next->node.handle]=f.root->node.handle;f.send("commit");f.instance->executor->runAll();need(!f.said("drawn"),"actual graph changed between draw and commit");});
 test("formal final native PlanIdentity object replacement rejected even with equal contents",[]{HandlerFixture f;f.reserveFormal();f.rootsAndDraw();auto p=Access::port(f.handler);auto prior=p->grant.plan;p->grant.plan=std::make_shared<const PlanIdentity>(prior->id,prior->digest,prior->scope,prior->boot,prior->realm,prior->ticket,prior->release,prior->moduleA,prior->moduleB,prior->epoch,prior->generation,prior->revision);f.send("commit");f.instance->executor->runAll();need(!f.said("drawn"),"different native incarnation");});
 test("formal final graph query crossing TTL rejects before drawn",[]{HandlerFixture f;f.reserveFormal();Access::deadline(f.handler,200);f.rootsAndDraw();hostNative::now=199;bool queried=false;hostNative::window=[&](void*){queried=true;hostNative::now=200;return 0;};f.send("commit");f.instance->executor->runAll();need(queried&&hostNative::now==200&&!f.said("drawn"),"last-mile graph actually queried and crossed clock");});
 test("formal handler cannot adopt a different concrete RNInstance after old weak instance dies",[]{HandlerFixture f;Access::send(f.handler,f.instance,folly::dynamic::object("protocolVersion",1)("command","challenge"));std::weak_ptr<rnoh::RNInstanceCAPI>old=f.instance;f.instance.reset();need(old.expired(),"actual original instance expired");f.instance=std::make_shared<rnoh::RNInstanceCAPI>();Access::send(f.handler,f.instance,folly::dynamic::object("protocolVersion",1)("command","challenge"));need(f.instance->replies.empty()&&hostNative::installs==0,"private handler cannot rebind another instance");});
 test("formal late precommit timeout invalidates and cleanup completes without echoed authority",[]{HandlerFixture f;f.reserveFormal();f.rootsAndDraw();hostNative::now=5100;Access::tick(f.handler);need(!Access::pending(f.handler),"pending cleared at timeout");f.instance->executor->runAll();need(!f.said("drawn")&&f.said("drained"),"no echo/no delivery");});

 test("actual handler recoverable detach plus unregister failure is terminal unknown, retains original port, never rebinds or ACKs drained",[]{HandlerFixture f;f.faultAfterFirst();hostNative::failRemoval=true;Access::start(f.handler,f.instance);auto old=Access::port(f.handler);need(hostNative::installs==1&&hostNative::removals==1,"actual core precondition");need(old&&old->cleanupUnknown&&Access::unknown(f.handler)&&Access::closing(f.handler),"unknown port must survive catch");need(Access::failure(f.handler)=="E_RENDER_NODE_DETACHED","business primary retained");hostNative::window={};Access::retry(f.handler);need(hostNative::installs==1&&Access::port(f.handler)==old,"unknown must not retry");Access::close(f.handler,f.instance);f.instance->executor->runAll();need(!f.said("drained")&&f.said("drain-unknown"),"not a successful physical ACK");need(hostNative::removals==1,"unknown unregister must not be repeated");});
 test("actual SDK reservation survives Binding wrapper death while actual Component stays live",[]{HandlerFixture f;auto p=std::make_shared<RnohPort>(f.instance,1);auto node=p->compiledSlot(0);auto sub=p->watchLayout(node,[]{});hostNative::failRemoval=true;refuses([&]{p->unregister(sub);},"E_RENDER_UNREGISTER");std::weak_ptr<Binding>wrapper=std::dynamic_pointer_cast<Binding>(node);node.reset();p.reset();need(wrapper.expired()&&!f.a->getParent().expired(),"actual node live after wrapper death");auto next=std::make_shared<RnohPort>(f.instance,1);refuses([&]{next->watchLayout(next->compiledSlot(0),[]{});},"E_RENDER_REGISTRATION_OWNED");need(hostNative::installs==1&&sdkOwners.size()==1,"must not overwrite unknown SDK callback");});
 test("actual Component death permits reservation reclamation and new incarnation; old token remains a map miss",[]{HandlerFixture f;auto p=std::make_shared<RnohPort>(f.instance,1);auto node=p->compiledSlot(0);auto sub=p->watchLayout(node,[]{});auto old=hostNative::installed.at({f.a->node.handle,false});auto address=f.a->node.handle;hostNative::failRemoval=true;refuses([&]{p->unregister(sub);},"E_RENDER_UNREGISTER");node.reset();p.reset();std::weak_ptr<rnoh::ComponentInstance>weak=f.a;f.root->children.erase(f.root->children.begin());f.instance->nodes.erase(2);f.a.reset();need(weak.expired(),"actual old object dead");hostNative::failRemoval=false;auto replacement=std::make_shared<rnoh::ComponentInstance>(2,"foundation-release-slot-module-a");replacement->node.handle=address;replacement->parent=f.root;f.root->children.insert(f.root->children.begin(),replacement);f.instance->nodes[2]=replacement;auto next=std::make_shared<RnohPort>(f.instance,1);auto fresh=next->watchLayout(next->compiledSlot(0),[]{});need(hostNative::installs==2&&sdkOwners.size()==1,"new actual incarnation can register");need(!callbackRouter().invoke(old.first),"old closed token map miss");next->unregister(fresh);need(sdkOwners.empty(),"successful native cleanup clears reservation");});
 test("actual handler recoverable detach with complete successful cleanup can retry and reserve normally",[]{HandlerFixture f;f.faultAfterFirst();Access::start(f.handler,f.instance);need(hostNative::installs==1&&hostNative::removals==1&&!Access::port(f.handler),"successful construction cleanup");need(!Access::closing(f.handler)&&!Access::unknown(f.handler),"valid retry remains allowed");hostNative::window={};Access::retry(f.handler);need(hostNative::installs==3&&f.said("reserved"),"actual second attempt succeeds");Access::close(f.handler,f.instance);f.instance->executor->runAll();need(f.said("drained")&&!f.said("drain-unknown")&&sdkOwners.empty(),"clean final drain");});
 test("actual handler successful removal retains in-flight old port, stops retry and waits native callback before physical ACK",[]{HandlerFixture f;std::promise<void>entered,finish;auto done=finish.get_future();std::thread worker;auto target=f.b->node.handle;f.instance->executor->workerSchedule=[&]{entered.set_value();done.wait();};hostNative::window=[&](void*n){if(n==target&&hostNative::installs==1){auto cb=hostNative::installed.begin()->second;worker=std::thread([cb]{cb.second(cb.first);});entered.get_future().wait();return 1;}return 0;};Access::start(f.handler,f.instance);auto old=Access::port(f.handler);bool held=old&&!old->cleanupUnknown&&!old->drained();hostNative::window={};Access::retry(f.handler);bool noRetry=Access::port(f.handler)==old&&hostNative::installs==1;Access::close(f.handler,f.instance);f.instance->executor->runAll();bool early=f.said("drained");finish.set_value();worker.join();f.instance->executor->runAll();need(held&&noRetry,"must retain and wait old in-flight port");need(!early&&f.said("drained")&&!f.said("drain-unknown"),"ACK only after real router flight and MAIN queue drain");need(f.instance->executor->timers.empty()&&f.instance->executor->cancelled==1,"physical timer cancelled exactly once");});
 test("actual handler does not discard a drained route while its MAIN native revocation is still queued",[]{HandlerFixture f;auto target=f.b->node.handle;hostNative::window=[&](void*n){if(n==target&&hostNative::installs==1){auto cb=hostNative::installed.begin()->second;std::thread worker([cb]{cb.second(cb.first);});worker.join();return 1;}return 0;};Access::start(f.handler,f.instance);auto old=Access::port(f.handler);need(old&&old->drained()&&!old->cleanupUnknown,"callback returned but posted work still owns old lease");hostNative::window={};Access::retry(f.handler);need(Access::port(f.handler)==old&&hostNative::installs==1,"queued native revoke must prevent reset/rebind");f.instance->executor->runAll();need(Access::closing(f.handler)&&f.said("drained")&&!f.said("reserved"),"queued native invalidation is processed before any new lease");});
 test("actual public handler formal admission remains false under host ports",[]{HandlerFixture f;folly::dynamic challenge=folly::dynamic::object("protocolVersion",1)("command","challenge");f.handler->handleArkTSMessage({kNativeMessage,challenge,f.instance});folly::dynamic d=folly::dynamic::object("protocolVersion",1)("command","reserve")("challenge",std::string(64,'c'))("sequence",1)("claimId","synthetic-native-claim")("mode","formal");f.handler->handleArkTSMessage({kNativeMessage,d,f.instance});f.instance->executor->runAll();need(!kFormalRenderAuthorityReady&&!kNativeObservationFixture&&hostNative::installs==0&&!f.said("reserved"),"no JS/test flag enabled production admission");});
 std::cout<<"1.."<<pass+fail<<"\n# pass "<<pass<<"\n# fail "<<fail<<'\n';return fail?1:0;
}
#else
using namespace foundation::release;
namespace {
void check(bool condition, const char* message) { if (!condition) throw std::runtime_error(message); }
std::string message(std::exception_ptr error) {
  try { if (error) std::rethrow_exception(error); }
  catch (const std::exception& value) { return value.what(); }
  return "";
}
template<class Work> void throws(Work work, const char* expected) {
  try { work(); } catch (const std::exception& error) { check(std::string(error.what()) == expected, error.what()); return; }
  throw std::runtime_error("expected rejection");
}
struct Node : NativeObject { explicit Node(int value) : numericId(value) {} int numericId; };
struct Sub : Subscription { unsigned id; explicit Sub(unsigned value): id(value) {} };
struct Port final : NativeRenderPort {
  struct Entry { std::weak_ptr<NativeObject> object; bool draw; std::function<void()> callback; bool removed = false; };
  std::thread::id main = std::this_thread::get_id();
  Object instance = std::make_shared<Node>(1), surface = std::make_shared<Node>(2);
  std::array<Object,2> slots{{std::make_shared<Node>(3), std::make_shared<Node>(4)}};
  Authority current{instance, surface, "native-ticket", 1, 1, true, true};
  std::map<NativeObject*, NodeState> nodes;
  std::vector<Entry> entries;
  std::vector<unsigned> removed;
  uint64_t now = 100;
  unsigned requests = 0;
  bool synchronous = false, dirtyDraws = false;
  std::map<unsigned, std::string> unregisterErrors;
  std::function<void()> onUnregister, onRegister, onInspect;
  unsigned authorityReads = 0;
  Port() {
    nodes[surface.get()] = {{}, instance, surface, {}, 100, 100, true};
    for (auto& slot : slots) nodes[slot.get()] = {surface, instance, surface, {}, 100, 100, true};
  }
  bool isMainThread() const override { return std::this_thread::get_id() == main; }
  uint64_t monotonicMillis() override { return now; }
  Authority authority() override { ++authorityReads; return current; }
  Object compiledSlot(unsigned i) override { return slots.at(i); }
  NodeState inspect(const Object& object) override {
    const auto hook = onInspect; if (hook) hook();
    if (!object || nodes.find(object.get()) == nodes.end()) throw std::runtime_error("port-no-object");
    return nodes.at(object.get());
  }
  std::shared_ptr<Subscription> add(const Object& object, bool draw, std::function<void()> cb) {
    const auto index = unsigned(entries.size());
    entries.push_back({object, draw, cb, false});
    if (synchronous) cb();
    if (onRegister) onRegister();
    return std::make_shared<Sub>(index);
  }
  std::shared_ptr<Subscription> watchLayout(const Object& o, std::function<void()> cb) override { return add(o, false, std::move(cb)); }
  std::shared_ptr<Subscription> watchDraw(const Object& o, std::function<void()> cb) override { return add(o, true, std::move(cb)); }
  void unregister(const std::shared_ptr<Subscription>& subscription) override {
    auto id = std::dynamic_pointer_cast<Sub>(subscription)->id;
    removed.push_back(id); entries.at(id).removed = true;
    if (onUnregister) onUnregister();
    if (unregisterErrors.count(id)) throw std::runtime_error(unregisterErrors.at(id));
  }
  void requestDraw(const Object& o) override { ++requests; if (dirtyDraws) fire(o, true); }
  Object child(unsigned i, int id = 10) {
    auto value = std::make_shared<Node>(id);
    nodes[value.get()] = {slots[i], instance, surface, {}, 50, 50, true};
    nodes[slots[i].get()].children = {value}; return value;
  }
  void fire(const Object& object, bool draw) {
    // Dispatch copied real registered closures, including removed ones to model
    // already queued native callbacks. No direct core event/token API exists.
    auto copy = entries;
    for (auto& entry : copy) if (entry.draw == draw && entry.object.lock() == object) entry.callback();
  }
  void allLate() { auto copy = entries; for (auto& entry : copy) entry.callback(); }
};
struct Fixture {
  std::shared_ptr<Port> port = std::make_shared<Port>();
  unsigned evidence = 0;
  std::unique_ptr<FoundationReleaseRender> session;
  std::array<Object,2> roots;
  void reserve() { session = FoundationReleaseRender::reserve(port, [this](const DrawEvidence& receipt) {
    check(receipt.ticket == "native-ticket" && receipt.lifecycle == 1 && receipt.policy == 1 && receipt.observedAt == port->now, "receipt scope"); ++evidence;
  }); }
  void arm() { roots = {port->child(0), port->child(1,11)}; session->arm(); }
  void draw() { port->fire(roots[0], true); port->fire(roots[1], true); }
};
}
int main() {
  unsigned passed = 0, failed = 0;
  auto test = [&](const char* name, const std::function<void()>& work) {
    try { work(); ++passed; std::cout << "ok " << passed + failed << " - " << name << '\n'; }
    catch (const std::exception& error) { ++failed; std::cout << "not ok " << passed + failed << " - " << name << ": " << error.what() << '\n'; }
  };
  test("two actual registered draw callbacks yield one scoped evidence", [] { Fixture f; f.reserve(); f.arm(); check(f.evidence==0,"markDirty is not proof"); f.port->fire(f.roots[0],true); check(f.evidence==0,"partial"); f.draw(); f.draw(); check(f.evidence==1,"once"); });
  test("initial slot must be empty", [] { Fixture f; f.port->child(0); throws([&]{f.reserve();},"E_RENDER_SLOT_NOT_EMPTY"); check(f.port->removed.empty(),"no subscriptions"); });
  test("layout before arm never adopts a root", [] { Fixture f; f.reserve(); f.roots[0]=f.port->child(0); f.port->fire(f.port->slots[0],false); check(f.port->entries.size()==2,"no draw watcher before arm"); });
  test("late layout after arm adopts exact native children", [] { Fixture f; f.reserve(); f.session->arm(); check(f.port->requests==0,"empty"); f.roots={f.port->child(0),f.port->child(1)}; f.port->fire(f.port->slots[0],false); f.port->fire(f.port->slots[1],false); f.draw(); check(f.evidence==1,"adopted callbacks"); });
  test("registration-time callbacks cannot count as draw", [] { Fixture f; f.port->synchronous=true; f.reserve(); f.arm(); check(f.evidence==0,"sync callback ignored"); f.draw(); check(f.evidence==1,"later actual event"); });
  test("same native numeric ID replacement cannot inherit old root evidence", [] { Fixture f; f.reserve(); f.arm(); auto old=f.roots[0]; auto replacement=f.port->child(0,10); check(std::static_pointer_cast<Node>(old)->numericId==std::static_pointer_cast<Node>(replacement)->numericId,"same id"); f.draw(); check(f.evidence==0 && f.session->result()->phase==RenderPhase::Failed,"reject replacement"); });
  test("compiled slot replacement rejects even with identical numeric ID", [] { Fixture f; f.reserve(); auto old=f.port->slots[0]; auto fresh=std::make_shared<Node>(3); f.port->nodes[fresh.get()]=f.port->nodes[old.get()]; f.port->slots[0]=fresh; check(!f.session->checkpoint(),"slot identity"); });
  test("expired weak root rejects queued draw", [] { Fixture f; f.reserve(); f.arm(); auto queued=f.port->entries.at(2).callback; f.port->nodes[f.port->slots[0].get()].children.clear(); f.roots[0].reset(); queued(); check(f.evidence==0 && f.session->result()->phase==RenderPhase::Failed,"weak gone"); });
  test("expired concrete owner cannot be recreated with matching ticket", [] { Fixture f; f.reserve(); f.port->nodes.clear(); f.port->instance.reset(); f.port->surface.reset(); f.port->slots={}; check(!f.session->checkpoint(),"owner gone"); });
  test("wrong surface blocks native draw", [] { Fixture f; f.reserve(); f.arm(); f.port->nodes[f.roots[0].get()].surface=std::make_shared<Node>(2); f.draw(); check(f.evidence==0,"wrong surface"); });
  test("broken actual parent link blocks native draw", [] { Fixture f; f.reserve(); f.arm(); f.port->nodes[f.roots[0].get()].parent=f.port->slots[1]; f.draw(); check(f.evidence==0,"wrong parent"); });
  test("cycle in surface ancestry fails closed", [] { Fixture f; f.port->nodes[f.port->slots[0].get()].parent=f.port->slots[0]; throws([&]{f.reserve();},"E_RENDER_PARENT_CYCLE"); });
  test("zero dimensions cannot be ready", [] { Fixture f; f.reserve(); f.roots={f.port->child(0),f.port->child(1)}; f.port->nodes[f.roots[0].get()].width=0; throws([&]{f.session->arm();},"E_RENDER_LAYOUT"); check(f.evidence==0,"zero"); });
  test("oversized native root cannot be ready", [] { Fixture f; f.reserve(); f.roots={f.port->child(0),f.port->child(1)}; auto& node=f.port->nodes[f.roots[0].get()]; node.width=16384;node.height=16384; throws([&]{f.session->arm();},"E_RENDER_LAYOUT"); });
  test("policy epoch change revokes both partial and pending draw", [] { Fixture f; f.reserve(); f.arm(); f.port->fire(f.roots[0],true); ++f.port->current.policy; f.port->fire(f.roots[1],true); check(f.evidence==0,"epoch"); });
  test("foreground loss invalidates issued native evidence", [] { Fixture f; f.reserve(); f.arm(); f.draw(); f.port->current.foreground=false; check(!f.session->checkpoint() && f.session->result()->phase==RenderPhase::Failed,"no continued authority"); });
  test("deadline checkpoint expires with no callbacks", [] { Fixture f; f.reserve(); f.port->now+=30000; check(!f.session->checkpoint(),"deadline"); });
  test("monotonic clock rollback is refused", [] { Fixture f; f.reserve(); --f.port->now; check(!f.session->checkpoint(),"clock rollback"); });
  test("cancel invalidates queued and reentrant unregister callbacks first", [] { Fixture f; f.reserve(); f.arm(); f.port->onUnregister=[&]{f.port->allLate();}; f.session->cancel(); f.port->allLate(); check(f.evidence==0 && f.port->removed.size()==4,"late callback"); f.session->cancel(); check(f.port->removed.size()==4,"no retry"); });
  test("multiple unregister failures attempt every handle and preserve first", [] { Fixture f; f.reserve(); f.arm(); f.port->unregisterErrors={{0,"first-unregister"},{2,"second-unregister"}}; throws([&]{f.session->cancel();},"first-unregister"); check(f.port->removed.size()==4,"all attempted"); check(message(f.session->result()->firstError)=="first-unregister","first preserved"); });
  test("callback business exception survives cleanup errors", [] { auto p=std::make_shared<Port>(); auto s=FoundationReleaseRender::reserve(p,[](const DrawEvidence&){throw std::runtime_error("sink-primary");}); auto a=p->child(0),b=p->child(1); s->arm(); p->unregisterErrors={{0,"cleanup-secondary"}}; p->fire(a,true);p->fire(b,true); check(message(s->result()->firstError)=="sink-primary" && p->removed.size()==4,"primary retained"); });
  test("destructor attempts all cleanup and keeps first thrown callback error", [] { Fixture f; f.reserve(); f.arm(); auto report=f.session->result(); f.port->onUnregister=[]{throw std::runtime_error("destroy-callback");}; f.session.reset(); check(f.port->removed.size()==4 && message(report->firstError)=="destroy-callback","destruction first error"); f.port->allLate(); check(f.evidence==0,"destroyed callback"); });
  test("reentrant cancellation during draw registration cleans late handle", [] { Fixture f; f.reserve(); f.roots={f.port->child(0),f.port->child(1)}; f.port->onRegister=[&]{f.session->cancel();}; throws([&]{f.session->arm();},"E_RENDER_CLOSED"); check(f.port->removed.size()==3 && f.evidence==0,"inflight registration cleaned"); });
  test("wrong thread public call cannot perform native UI cleanup", [] { Fixture f; f.reserve(); std::string code; std::thread other([&]{try{f.session->cancel();}catch(const std::exception& error){code=error.what();}});other.join(); check(code=="E_RENDER_MAIN_THREAD" && f.port->removed.empty(),"thread refused");f.session->cancel(); });
  test("all late native closures after destruction are safe noops", [] { Fixture f; f.reserve(); f.arm(); auto callbacks=f.port->entries; f.session.reset(); for(auto& callback:callbacks)callback.callback(); check(f.evidence==0,"weak state"); });
  test("native request can synchronously draw only after membership committed", [] { Fixture f; f.port->dirtyDraws=true; f.reserve();f.arm();check(f.evidence==1,"actual callback after ownership"); });
  test("off MAIN native callback cannot create evidence and next checkpoint rejects", [] { Fixture f; f.reserve(); f.arm(); auto callback=f.port->entries.at(2).callback; std::thread other(callback);other.join(); check(f.evidence==0 && !f.session->checkpoint(),"callback thread"); });
  test("sink may destroy wrapper synchronously without use after free", [] { auto p=std::make_shared<Port>(); std::unique_ptr<FoundationReleaseRender> s; unsigned count=0; s=FoundationReleaseRender::reserve(p,[&](const DrawEvidence&){++count;s.reset();});auto a=p->child(0),b=p->child(1);p->dirtyDraws=true;auto report=s->result();s->arm();check(!s && count==1 && p->removed.size()==4 && report->phase==RenderPhase::Cancelled,"destruction during callback");p->fire(a,true);p->fire(b,true);check(count==1,"no revival"); });

  test("independent same raw pointer with different ownership cannot inherit root membership", [] { Fixture f; f.reserve(); f.arm(); Object alias(f.roots[0].get(), [](NativeObject*){}); f.port->nodes[f.port->slots[0].get()].children={alias}; f.draw(); check(f.evidence==0 && f.session->result()->phase==RenderPhase::Failed,"ownership identity must reject"); });
  test("independent checkpoint may synchronously destroy wrapper inside native query without UAF", [] { auto p=std::make_shared<Port>(); auto s=FoundationReleaseRender::reserve(p,[](const DrawEvidence&){});p->child(0);p->child(1);s->arm();auto report=s->result();p->onInspect=[&]{s.reset();};check(!s->checkpoint(),"destroyed checkpoint must refuse");check(!s && p->removed.size()==4 && report->phase==RenderPhase::Failed,"all memberships revoked");p->allLate(); });
  test("independent deadline crossed inside final native query must not deliver stale evidence", [] { auto p=std::make_shared<Port>();unsigned count=0;uint64_t observed=0;auto s=FoundationReleaseRender::reserve(p,[&](const DrawEvidence& receipt){++count;observed=receipt.observedAt;});auto a=p->child(0),b=p->child(1);s->arm();p->fire(a,true);p->now=30099;const auto target=p->authorityReads+2;p->onInspect=[&]{if(p->authorityReads>=target)p->now=30100;};p->fire(b,true);std::cout<<"# deadline counterexample sink="<<count<<" observedAt="<<observed<<" now="<<p->now<<" finalFailed="<<(s->result()->phase==RenderPhase::Failed)<<'\n';check(p->now==30100,"deadline hook must actually fire");check(count==0,"sink received evidence after deadline had expired during final native query"); });
  test("independent native policy mutation inside final query must not deliver previous epoch", [] { Fixture f;f.reserve();f.arm();f.port->fire(f.roots[0],true);const auto target=f.port->authorityReads+2;bool changed=false;f.port->onInspect=[&]{if(!changed && f.port->authorityReads>=target){changed=true;++f.port->current.policy;}};f.port->fire(f.roots[1],true);std::cout<<"# policy counterexample sink="<<f.evidence<<" policy="<<f.port->current.policy<<" finalFailed="<<(f.session->result()->phase==RenderPhase::Failed)<<'\n';check(changed,"policy hook must actually fire");check(f.evidence==0,"sink received captured policy1 after current native authority became policy2"); });
  test("fresh delivery timestamp is sampled after native graph queries", [] { Fixture f;f.reserve();f.arm();f.port->fire(f.roots[0],true);const auto target=f.port->authorityReads+2;bool changed=false;f.port->onInspect=[&]{if(!changed && f.port->authorityReads>=target){changed=true;f.port->now+=7;}};f.port->fire(f.roots[1],true);check(changed && f.evidence==1 && f.session->result()->phase==RenderPhase::EvidenceReady,"fresh timestamp"); });
  test("owner instance replaced during final tree query cannot reach sink", [] { Fixture f;f.reserve();f.arm();f.port->fire(f.roots[0],true);const auto target=f.port->authorityReads+2;bool changed=false;Object replacement=std::make_shared<Node>(1);f.port->onInspect=[&]{if(!changed && f.port->authorityReads>=target){changed=true;f.port->current.instance=replacement;}};f.port->fire(f.roots[1],true);check(changed && f.evidence==0 && f.session->result()->phase==RenderPhase::Failed,"fresh owner"); });
  test("cancel during final tree query cannot reach sink", [] { Fixture f;f.reserve();f.arm();f.port->fire(f.roots[0],true);const auto target=f.port->authorityReads+2;bool changed=false;f.port->onInspect=[&]{if(!changed && f.port->authorityReads>=target){changed=true;f.session->cancel();}};f.port->fire(f.roots[1],true);check(changed && f.evidence==0 && f.port->removed.size()==4,"cancel before delivery"); });
  test("off MAIN callback during final tree query cannot reach sink", [] { Fixture f;f.reserve();f.arm();f.port->fire(f.roots[0],true);const auto target=f.port->authorityReads+2;bool changed=false;auto late=f.port->entries.at(2).callback;f.port->onInspect=[&]{if(!changed && f.port->authorityReads>=target){changed=true;std::thread other(late);other.join();}};f.port->fire(f.roots[1],true);check(changed && f.evidence==0 && message(f.session->result()->firstError)=="E_RENDER_CALLBACK_THREAD","late thread refused"); });
  test("monotonic rollback during final tree query cannot reach sink", [] { Fixture f;f.reserve();f.arm();f.port->fire(f.roots[0],true);const auto target=f.port->authorityReads+2;bool changed=false;f.port->onInspect=[&]{if(!changed && f.port->authorityReads>=target){changed=true;--f.port->now;}};f.port->fire(f.roots[1],true);check(changed && f.evidence==0 && message(f.session->result()->firstError)=="E_RENDER_DEADLINE","late rollback"); });
  test("native draw reentry inside query fails closed instead of recursive proof", [] { Fixture f;f.reserve();f.arm();f.port->fire(f.roots[0],true);bool changed=false;auto draw=f.port->entries.at(2).callback;f.port->onInspect=[&]{if(!changed){changed=true;draw();}};f.port->fire(f.roots[1],true);check(changed && f.evidence==0 && message(f.session->result()->firstError)=="E_RENDER_QUERY_REENTRY","no recursive delivery"); });
  test("native checkpoint reentry cannot recursively validate a query", [] { Fixture f;f.reserve();f.arm();bool changed=false;f.port->onInspect=[&]{if(!changed){changed=true;check(!f.session->checkpoint(),"nested checkpoint refused");}};check(!f.session->checkpoint() && changed && f.evidence==0 && message(f.session->result()->firstError)=="E_RENDER_QUERY_REENTRY","no nested validation"); });
  test("stale delivery rejection preserves primary error and attempts every cleanup", [] { Fixture f;f.reserve();f.arm();f.port->fire(f.roots[0],true);const auto target=f.port->authorityReads+2;bool changed=false;f.port->unregisterErrors={{0,"cleanup-secondary"},{3,"cleanup-third"}};f.port->onInspect=[&]{if(!changed && f.port->authorityReads>=target){changed=true;++f.port->current.policy;}};f.port->fire(f.roots[1],true);check(changed && f.evidence==0 && f.port->removed.size()==4 && message(f.session->result()->firstError)=="E_RENDER_AUTHORITY","primary remains authority"); });
  test("revocation inside delivered sink remains a later consumer precommit boundary", [] { auto p=std::make_shared<Port>();unsigned count=0;auto session=FoundationReleaseRender::reserve(p,[&](const DrawEvidence& receipt){check(receipt.policy==p->current.policy,"valid at delivery");++count;++p->current.policy;});auto a=p->child(0),b=p->child(1);session->arm();p->fire(a,true);p->fire(b,true);check(count==1 && session->result()->phase==RenderPhase::Failed && !session->checkpoint(),"after delivery revoked: never health authority"); });
  test("native policy TTL crossed during last inspect rejects before sink despite longer render timeout", [] { Fixture f;f.port->current.validUntilMillis=200;f.reserve();f.arm();f.port->fire(f.roots[0],true);auto target=f.port->authorityReads+2;bool changed=false;f.port->onInspect=[&]{if(!changed&&f.port->authorityReads>=target){changed=true;f.port->now=200;}};f.port->fire(f.roots[1],true);check(changed&&f.evidence==0&&message(f.session->result()->firstError)=="E_RENDER_DEADLINE","policy terminal TTL"); });
  test("policy deadline one millisecond before expiry still delivers current evidence", [] { Fixture f;f.port->current.validUntilMillis=200;f.reserve();f.arm();f.port->now=199;f.draw();check(f.evidence==1,"valid TTL"); });
  test("native committed handshake survives initial timeout only under fresh current authority lease", [] { Fixture f;f.port->current.validUntilMillis=50000;f.reserve();f.arm();f.draw();f.session->completeHandshake();f.port->now=40000;check(f.session->checkpoint(),"committed owner must not reuse initial acquisition timeout");f.port->now=50000;check(!f.session->checkpoint()&&message(f.session->result()->firstError)=="E_RENDER_DEADLINE","fresh native lease remains mandatory"); });
  test("handshake completion cannot replace actual dual-root draw evidence", [] { Fixture f;f.reserve();f.arm();throws([&]{f.session->completeHandshake();},"E_RENDER_HANDSHAKE_INCOMPLETE"); });
  test("zero policy deadline is rejected rather than treated as unbounded", [] { Fixture f;f.port->current.validUntilMillis=0;throws([&]{f.reserve();},"E_RENDER_DEADLINE"); });
  test("policy epoch rollback during query never delivers", [] { Fixture f;f.reserve();f.arm();bool changed=false;f.port->onInspect=[&]{if(!changed){changed=true;f.port->current.policy=0;}};f.draw();check(changed&&f.evidence==0,"no epoch rollback"); });
  test("native empty fragment root is not content evidence", [] { Fixture f;f.reserve();f.roots={f.port->child(0),f.port->child(1)};f.port->nodes[f.roots[0].get()].renderContentPresent=false;throws([&]{f.session->arm();},"E_RENDER_CONTENT_ABSENT");check(f.evidence==0,"empty native root"); });
  test("opaque callback token is never dereferenced; unknown and closed tokens miss", [] { NativeCallbackRouter r;unsigned calls=0;auto registration=r.open([&]{++calls;});auto opaque=NativeCallbackRouter::userData(registration);check(reinterpret_cast<uintptr_t>(opaque)==NativeCallbackRouter::token(registration),"ABI roundtrip");check(!r.invoke(reinterpret_cast<void*>(uintptr_t(0xdeadbeef))),"unknown pointer value is opaque");check(r.invoke(opaque)&&calls==1,"live callback");r.close(registration);check(!r.invoke(opaque)&&calls==1&&r.activeCount()==0,"late map miss"); });
  test("token allocator never repeats across router/session lifetimes", [] { uintptr_t old=0;for(unsigned i=0;i<5000;++i){NativeCallbackRouter router;auto registration=router.open([]{});auto token=NativeCallbackRouter::token(registration);check(token>old,"strictly increasing process token");old=token;router.close(registration);check(router.activeCount()==0,"no permanent cookie");} });
  test("callback router reclaims closed registration while keeping running callback alive", [] { NativeCallbackRouter router;std::promise<void> entered,finish;auto ready=finish.get_future();auto registration=router.open([&]{entered.set_value();ready.wait();});auto opaque=NativeCallbackRouter::userData(registration);std::weak_ptr<NativeCallbackRouter::Registration> weak=registration;std::thread worker([&]{router.invoke(opaque);});entered.get_future().wait();check(NativeCallbackRouter::inFlight(registration)==1,"physical flight");router.close(registration);check(router.activeCount()==0&&!router.invoke(opaque),"no new flight after close");registration.reset();check(!weak.expired(),"inflight owns actual registration");finish.set_value();worker.join();check(weak.expired(),"reclaimed after physical callback"); });
  test("router callback can close itself without deadlock or dropping in-flight lifetime", [] { NativeCallbackRouter router;std::shared_ptr<NativeCallbackRouter::Registration> registration;registration=router.open([&]{check(NativeCallbackRouter::inFlight(registration)==1,"running");router.close(registration);});check(router.invoke(NativeCallbackRouter::userData(registration)),"dispatch");check(NativeCallbackRouter::inFlight(registration)==0&&router.activeCount()==0,"drained"); });
  test("router catches callback exceptions without throwing across C ABI", [] { NativeCallbackRouter router;auto registration=router.open([]{throw std::runtime_error("first-callback-error");});check(router.invoke(NativeCallbackRouter::userData(registration)),"called");check(message(NativeCallbackRouter::firstError(registration))=="first-callback-error"&&NativeCallbackRouter::inFlight(registration)==0,"preserved native-only first error");router.close(registration); });
  test("router active capacity refusal never overwrites existing registration", [] { NativeCallbackRouter router(1);unsigned count=0;auto a=router.open([&]{++count;});throws([&]{router.open([]{});},"E_RENDER_ROUTER_CAPACITY");check(router.invoke(NativeCallbackRouter::userData(a))&&count==1,"original remains");router.close(a);auto b=router.open([]{});check(NativeCallbackRouter::token(b)>NativeCallbackRouter::token(a),"no ABA reuse");router.close(b); });
  test("token overflow guard rejects zero and maximum without wrapping", [] {using Token=NativeCallbackRouter::Token;const auto max=Token(std::numeric_limits<intptr_t>::max());check(NativeCallbackRouter::checkedNext(max-1)==max,"last transition bounded");throws([&]{NativeCallbackRouter::checkedNext(max);},"E_RENDER_TOKEN_EXHAUSTED");throws([&]{NativeCallbackRouter::checkedNext(0);},"E_RENDER_TOKEN_EXHAUSTED");});
  test("concurrent router opens have unique process tokens and all can be reclaimed", [] { NativeCallbackRouter router;std::mutex mutex;std::set<uintptr_t> ids;std::vector<std::thread> workers;for(unsigned i=0;i<8;++i)workers.emplace_back([&]{for(unsigned j=0;j<200;++j){auto registration=router.open([]{});{std::lock_guard<std::mutex> lock(mutex);ids.insert(NativeCallbackRouter::token(registration));}router.invoke(NativeCallbackRouter::userData(registration));router.close(registration);}});for(auto& worker:workers)worker.join();check(ids.size()==1600&&router.activeCount()==0,"unique and zero active");});
  test("business failure with all physical removals succeeding is not an unknown drain", [] {auto p=std::make_shared<Port>();auto s=FoundationReleaseRender::reserve(p,[](const DrawEvidence&){throw std::runtime_error("business-primary");});auto a=p->child(0),b=p->child(1);s->arm();p->fire(a,true);p->fire(b,true);auto r=s->result();check(message(r->firstError)=="business-primary"&&r->cleanupAttempts==4&&r->cleanupFailures==0&&!r->unsafeCleanupSkipped,"physical diagnostics separate from logical refusal");});
  test("every failed removal is counted without replacing business primary", [] {auto p=std::make_shared<Port>();auto s=FoundationReleaseRender::reserve(p,[](const DrawEvidence&){throw std::runtime_error("business-primary");});auto a=p->child(0),b=p->child(1);s->arm();p->unregisterErrors={{0,"cleanup-one"},{3,"cleanup-two"}};p->fire(a,true);p->fire(b,true);auto r=s->result();check(message(r->firstError)=="business-primary"&&r->cleanupAttempts==4&&r->cleanupFailures==2&&!r->unsafeCleanupSkipped,"all cleanup failures retained");});
  std::cout << "1.." << passed+failed << "\n# pass " << passed << "\n# fail " << failed << '\n';
  return failed ? 1 : 0;
}

#endif // FOUNDATION_RELEASE_RNOH_HOST_PORTS
