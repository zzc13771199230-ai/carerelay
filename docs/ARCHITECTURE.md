# CareRelay · 三源站实施契约 v1

设计基线：[Cognizant agentic-web c664b0f](https://github.com/cognizant-ai-labs/agentic-web/tree/c664b0f)，MVP Profile 0.3 §§2–6、`skills/agentify-website`（下文 S）、`examples/marrow_point_pizza_agentified`。Node 22+；复制 S/runtime 整目录含 LICENSE.txt，不能改、不能用 npm nsdeploy 替换。本文件是设计和验收目标，不表示三站已实现或通过评审。

**边界**：NY 参考初筛，不是医疗建议、官方裁决、补贴申请或真实机构预约。无密钥时只执行本地规则和目录快照，标注 Local / not federated；有密钥时在调用者浏览器跑图，向所选推理商发送限定信息。外站只接收公开任务，不能读档案。预约为目录站签发的模拟试访意向，不能承诺机构已收到或锁定库存。

## 1. 目录、地址和构建

```text
carerelay/
  docs/{ARCHITECTURE.md,verified_gov_rules.json}
  packages/sly-egress-guard/{index.js,element.js,README.md,tests/guard.test.mjs}
  shared/{rules.js,fixtures.js,directory.js,receipt.js}
  scripts/{prepare.mjs,verify-hosting.mjs}
  sites/carerelay-desk/       D  carerelay_desk        desk_front
  sites/carebenefits-oracle/  B  carebenefits_oracle   benefits_front
  sites/careaccess-directory/ A  careaccess_directory  access_front
    # 每个站根均具下列布局；N 是本行网络名。+ 表构建生成
    index.html styles.css site.js site-actions.js _headers vercel.json 404.html
    agent-manifest.json links.json N.hocon N.network.json+ agent-mcp.json+
    .well-known/{nsdeploy.json+,nsdeploy-agent.json+}
    bridge/{action-bridge.html+,agent-manifest.json+,bridge-actions.js}
    bridge/write-window.js       # 仅 A
    runtime/                     # S/runtime 原样
    lib/guard/{index.js,element.js}  # 复制包，部署不跨目录 import
    lib/{rules.js,fixtures.js} data/programs.json  # D/B 同版本
    lib/{directory.js,receipt.js} data/services.json # D/A 同版本
    config.js                    # 仅公开常量，D/B/A 源和数据版本
    tests/{network,actions,privacy}.test.mjs # 仅源码，不发布测试
```

|站|开发 origin|发布环境变量（示意，须替换）|
|---|---|---|
|D|`http://127.0.0.1:8080`|`DESK_ORIGIN=https://desk.example.org`|
|B|`http://localhost:8081`|`BENEFITS_ORIGIN=https://benefits.example.org`|
|A|`http://[::1]:8082`|`ACCESS_ORIGIN=https://access.example.org`|

三个部署项目各自以站目录为根。`prepare.mjs --env local|production` 应检查 `new URL(v).origin===v`、三 hostname 互异、生产 HTTPS 且非示例/回环；生产缺值失败。用同一配置生成 manifest、HOCON、link_labels、guard 路由、bridge 写白名单和头配置，再运行官方 build。禁运行时 query/用户输入覆盖目的地；拒绝未绑定别名和跨域重定向；根路径部署，不做代理 SPA fallback。localhost、127.0.0.1 的开发设置可能在同 hostname 各端口共享含 Key 的 cookie；用干净配置文件、低限额测试 Key 后 Delete setup。IPv6 不可用则切换第三个独立 HTTPS 测试域，不能只换端口。

## 2. Manifest 与图谱（JS 工厂输出 JSON）

```js
function manifest(N,F,brand,description,Q,names,peers) {
  const router='https://api.otari.ai/api/v1';
  return {brand,networks:[{name:N,front_man:F,hocon:`./${N}.network.json`,description,
    tags:['agentified-website','care'],sample_queries:Q}],
    llm_router:{base_url:router,byok_router:router,mock:false},
    allowed_peers:peers,peer_policy:{mode:'closed',deny_origins:[],note:'Only listed partners after explicit consent.'},
    agent_mcp:{protocol:'nsdeploy-agent-mcp/v1',network:N,front_man:F,available:false,reason:'Static site; no public MCP facade.'},
    linking:{protocol:'nsdeploy-link/v1',exports:[{network:N,front_man:F,aliases:[N,F],url:N}],imports:[],link_updates:{mode:'browser-local'}},
    theme:{primary:'#145349'},deployment:{mode:'static',self_contained_runtime:true,browser_mock:false,direct_byok:true,direct_mcp_requires_cors:true,public_mcp_facade:false},
    actions:{version:1,module:'./site-actions.js',bridge:'./bridge/action-bridge.html',agentTools:names}};
}
```

`links.json = JSON.stringify({version:1,networks:{[N]:{}}})`。不是 link slot；每个 peer 的 **完整网络 URL** 是工具值，不是网络 JSON 地址。`UB=B+'/carebenefits_oracle'`、`UA=A+'/careaccess_directory'`。D `peers=[B,A]`，`link_labels={[UB]:'CareBenefits Oracle',[UA]:'CareAccess Directory'}`；B/A `peers=[]`、省略 link_labels 和 partner_rules。`names` 取下表动作并集（去掉 `website_`，包括只在 bridge 的写）。

|网络|agent → tools（URL 变量构建时替换）|
|---|---|
|D|`desk_front → [website_get_public_guide,website_screen_local,resource_relay]`；`resource_relay → [UB,UA]`；仅 specialist 发送公开任务，不能直接访问本地 screening。|
|B|`benefits_front → [website_get_program_rules,case_reviewer]`；`case_reviewer → [website_screen_case]`。|
|A|`access_front → [website_find_services,visit_review]`；`visit_review → [website_confirm_visit,website_request_visit]`；按可用工具二选一，绝不降级重试。|

从 S/templates/network.hocon 复制；`metadata:{description,sample_queries:Q}` 同 manifest（含一个拒绝示例），`llm_config:{model_name:'alibaba/qwen3.8-flash'}`（不在 llm_router）、`max_steps:12,cruse:{version:1}`，保留 `commondefs.replacement_strings` 单层 grounding、partner、cruse，清完 TODO 和尖括号；顶层 `tools` 每项形如 `{name,function:{description,parameters:{type:'object',properties:{request:{type:'string',description:'Task'}},required:['request']}},instructions,tools}`。前台是唯一无人引用的 agent；各自只提及自己能调用的 website 工具。只有前台放 `{cruse_rules}`，只有 resource_relay 放 `{partner_rules}` 和明确触发词 `carebenefits_oracle` / `careaccess_directory`、第 4 节允许的精确请求。无 `demo_mode`、AAOSA、动态链接或自定义 toolbox。仅按工具返回事实作答，不展示 peer 表单、不将提议说成完成。无下行/上行私有字段授权。

S/templates/assistant-section.html + assistant.css，`site.js` 导入 `./runtime/index.js` 后 `const {engine}=await boot('#agent-app',{originUrl:new URL('./',import.meta.url).href,sandboxWorkerUrl:new URL('./runtime/sandbox-worker.js',import.meta.url).href})`；先禁用助手再安装 guard，失败保留静态模式。默认 Otari 用户密钥或用户选择 OpenRouter 并选其支持模型；无 `publisher_funded`、无内嵌密钥。默认路由实测需提供测试者密钥，不能把无 Key 工作台当作默认免密推理。

## 3. 精确 action 合约

两模块都导出 `export function registerActions(actions)`；逐一 `actions.register({name,description,effect,inputSchema,execute,...scope})`，`execute(args,context)` 为下表同名函数，逻辑在 lib。page 省略 scope；bridge 的 `scope={availability:'bridge',callerOrigins:['*']}` 仅公开读，写用 `{availability:'bridge',callerOrigins:[D],confirmsInWindow:true}`。bridge 无页面状态，独立从本站同源数据初始化，不导入页面 UI；输入二次校验，不接收任意 URL。Schema 生成函数（不使用该 runtime 不支持的 pattern/oneOf）：

```js
const P=['pace','medicaid_hcbs_ny','liheap_ny_heap','va_aid_attendance','oaa_title_iiie_nfcsp'];
const E=(...values)=>({type:'string',enum:values});
const obj=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const program=E(...P), scenario=E('PACE_54','PACE_55','PACE_PENDING');
const service=E('DAY','RESPITE','TRANSIT'), access=E('ANY','STEP_FREE','LIFT');
// 来自已核实、版本化的公开目录；非空去重，不用模型生成 ID。无数据时禁用写并阻断发布。
const visit=obj({serviceId:E(...serviceIds),slotId:E(...slotIds),expectedVersion:{type:'integer',minimum:1,maximum:2147483647}});
```

|站与函数/注册名|inputSchema|effect / 作用域|execute 结果（成功附 ok:true）|
|---|---|---|---|
|D `get_public_guide`|`obj({})`|read page+bridge *|`{programIds,services,scope:'NY',disclaimer}` 公共说明|
|D `screen_local`|`obj({program})`|read page only|`{state:'CHECK_LOCAL_PANEL'}`；本人结果仅独立本地面板，模型不可见；context 缺失则 `{ok:false,reason:'PROFILE_REQUIRED'}`|
|B `get_program_rules`|`obj({program})`|read page+bridge *|`{id,thresholds,required_documents,official_sources,effective_period,official_disclaimer,next_action_channel}`|
|B `screen_case`|`obj({scenario})`|read page+bridge *|仅固定合成 PACE 案例，返回下述 Screen，注明 synthetic:true|
|A `find_services`|`obj({service,access})`|read page+bridge *|`{items:[{serviceId,label,sourceUrl,access,slots:[{slotId,label,version}]}],simulation:true}`；无结果空数组；演示时段与真实服务事实分离|
|A `confirm_visit`|`visit`|irreversible page only|本地 review 后签发 `{receipt}`|
|A `request_visit`|`visit`|irreversible bridge only，精确 D|`bridge/write-window.js` 的 `request_visit`，仅目录站弹窗签发，返回 `{receipt}`；无姓名、预约人联系方式|

读写均 ≤64 KiB；拒绝返回 `{ok:false,reason,field?}`，例如 STALE_VERSION、INVALID_PAIR、CANCELLED。模型外再解 `status==='succeeded' && result.ok===true`；`cancelled/not_started` 非完成，`unknown` 先核对本地记录，禁止自动重试。官方桥接返回给调用方的是模型处理前的 action 结果，peer 的最终文字**不能**替代签名原件；至少在 A 确认窗直接下载原件后再点击完成，D 通过文件导入验签，不依赖模型还原。

### NY 规则适配

读取 `docs/verified_gov_rules.json` v1.0.0 的 `programs[]`，按 id 建 Map；校验 `state_reference_baseline.state_code==='NY'`、ID 集与 P 一致、来源 HTTPS 且 hostname 以 `.gov` 结尾、保留 `verified_via`。导出同一字节快照（移除 external_ecosystem_partners_tested）给 D/B，标注 SHA-256、verified_date、global_disclaimer。`verdict_rules` 是自然语言而非表达式；禁止 eval。`evaluate(program,profile,asOf)` 由手写纯函数读取 thresholds，金额用整数美分；unknown 与 false 不混。`Screen={program,asOf,scope,verdict:'ELIGIBLE'|'BORDERLINE'|'INELIGIBLE',reasonCodes,missingDocuments,sourceUrls,flip:null|{field,from,to,verdict},disclaimer}`；缺件用 required_documents 减用户本地勾选；只改一项后复算才展示 flip，解释为假设，不建议虚报。ELIGIBLE 仅表示通过所选筛查项。

- `PACE_54/55/PENDING` 对应年龄 54/55/55，服务区、安全居家均 true，预计 NY CBLTSS 121 日，州 NFLOC true/true/unknown，固定快照日 2026-12-13，预期依次 INELIGIBLE/ELIGIBLE/BORDERLINE。阈值用 `thresholds.min_age`；NY `ny_min_cbltss_days` 按 **>** 不是 ≥，不明转人工。
- Medicaid 只筛 NY Non-MAGI 参考口径，收入与资产分开，不等同特定 waiver 名额；HEAP 只用 NY 当季表，类别通过仅说明收入关，不用联邦 150% FPG 代替其他州资格；NFCSP 区分一般支持与喘息功能评估，无权保证免费名额。超表家庭规模、未核实硬条件、冲突或过期均 BORDERLINE + MANUAL_REVIEW。VA 表截止 **2026-11-30**，其后必须 RATE_EXPIRED 禁止输出确定结论；2027 演示前重核所有 2026 有期规则，历史案例标 asOf。

## 4. sly-egress-guard 零依赖 ESM

`index.js` 无 DOM 副作用，命名导出如下；`element.js` 注册 `<sly-egress-guard>`。个人表单独立于聊天，原始输入只驻内存，不进 URL/日志/LocalStorage/埋点/提示词；关闭或重置销毁。D `engine.runTurn(publicCommand,{slyData:{profile:structuredClone(profile)}})`；`screen_local` 声明 `slyData:{reads:['profile'],writes:[]}`，由 `context.slyData.profile` 读取。不要用 `allow.to_downstream`，无需把 profile 保留到下一轮。无 Key 时直接调用 evaluate。UI 明示：模型商可看到已批准的公开指令、工具输出和对话，不能承诺所有数据永不出站。

- `detectPII(text,{knownNames=[]}={}) → [{kind,start,end}]`：NFKC 规范化检测邮箱、国际/美式电话、SSN、门牌+街道、精确金额、已知姓名及姓名提示；索引按规范化文本，命中只返回类别与位置，不记值。姓名检测不可靠，防线是**只接收有限集合**。拒绝非 ASCII、控制/零宽字符、换行、非字符串、任何前后空白、>140 字符，不做截断后放行。
- `validateBrief({peerOrigin,requestText},routes) → {ok:true,origin,text}|{ok:false,reason}`：routes 为编译期 `Map<URL.host,{origin,allowed:Set<string>}>`，一 host 只允许一个预先核准的 scheme/origin。对原字符串精确匹配有限文法枚举的笛卡尔积，不解码任意 JSON。B 只收 `RULES <program>` 或 `CASE <scenario>`；A 只收 `FIND <service> <access>` 或 `VISIT <service> <access>`；尖括号仅表示变量，用 §3 枚举实际值，空格固定一个。VISIT 在 A 内先查目录再由用户审阅具体选择；无明确选择不能代办。拒绝未经批准的网站/嵌套目标/额外参数。不要把选项当真匿名，公开服务偏好也需同意。
- `renderConsentCard(container,{origin,text,purpose,est}) → Promise<'allow'|'decline'>` 展示含协议/端口目的地、用途、完整原文和估算非上限，使用 textContent、焦点管理、Escape/取消/异常一律 decline；`<sly-egress-guard>.ask(info)` 代理此 API，不用 HTML 属性携带敏感值。
- `wrapRuntimeConsent(engine,{routes,ask}) → dispose` 须在每次 boot 后、第一轮之前装；`runtime/runner.js` 的 `info.peerOrigin` 是 **host 含端口而非 origin**，`requestText` 是实际转交原文，不能改 info 假装脱敏。旧 Always 缓存会跳过 onConsent，且 undefined 默许：

```js
engine.consent.clear();
engine.onConsent=async info=>{
  try {
    if(info.kind!=='network') return 'decline';
    const r=validateBrief(info,routes);
    if(!r.ok) return 'decline';
    return await ask({origin:r.origin,text:r.text,purpose:r.text.split(' ')[0],est:info.est})==='allow'?'allow':'decline';
  } catch { return 'decline'; }
};
```

`dispose` 先禁用交互并清缓存，置回永拒绝，不恢复默认许可。此 hook 只保护跨源网络委托，不保护首次模型输入、同源工具、直接 fetch 或返回结果。默认只从明确的公开任务按钮发起 runTurn，禁用原生自由输入/CRUSE 提交等旁路；检查模型与 bridge 出站体，未完成覆盖测试不能宣称通用 PII 防火墙。禁自动第三方预取；外接 VoiceLoom 默认关，开放前增加专用公开枚举、检查完整调用链、重新构建和测试；不发个人清单。

## 5. 目录站写入与签名

1. 仅公开查询由 iframe 执行；写必须由用户点击打开 A 顶层窗口，沿用 S/templates/bridge/write-window.js 和原生 MessageChannel。检查 `window.top===window.self`、`context.callerOrigin===D`、请求 ID、合法 service/slot 组合与 `expectedVersion===slot.version`。无条件拒绝 iframe 写入、错源、通配写、过期或未来版本。`reviewDetails` 及窗口都要预检，并用安全文本显示双方源、服务、时段、版本、模拟性质与无费用，取消不写。官方桥接动作默认约 180 秒，提前提示，拒绝再试需重新读取。
2. A 自有 IndexedDB 存每设备版本和已处理 requestId，初始取公开目录版本；跨域 iframe 存储可能分区，不靠它同步。确认后先准备签名，再在单次 readwrite 事务中复检版本、查重复、存回执与新版本；事务失败不展示成功。旧版本返回 STALE_VERSION，提示本人打开 A 顶层重查；不可把浏览器局部状态当全局余量。无存储/非安全上下文禁签。提供下载后才结束 popup。
3. `crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify'])`，私钥为 A 设备本地不可导出的 CryptoKey；公钥导出 spki。`kid=base64url(SHA-256(spki))`，无填充。`payload={v:1,issuer:A,kind:'SIMULATED_VISIT_INTENT',id:crypto.randomUUID(),serviceId,slotId,expectedVersion,version:expectedVersion+1,issuedAt:new Date().toISOString(),kid}`。无姓名、诊断、电话。对字段白名单做类型/格式校验，拒绝额外键；签名输入严格按上述顺序 `TextEncoder().encode(JSON.stringify([p.v,p.issuer,p.kind,p.id,p.serviceId,p.slotId,p.expectedVersion,p.version,p.issuedAt,p.kid]))`。`alg={name:'ECDSA',hash:'SHA-256'}`，`receipt={payload,spki:base64url(spki),signature:base64url(await crypto.subtle.sign(alg,privateKey,bytes))}`，签名为 Web Crypto 原始 r||s 64 字节，非 DER。
4. `verifyReceipt(receipt,pinnedKid)` 重算 kid、校验 issuer/版本及规范编码，`importKey('spki',spki,{name:'ECDSA',namedCurve:'P-256'},false,['verify'])` 后 `subtle.verify(alg,key,sig,bytes)`；异常 INVALID。自带公钥可被整体替换，仅证明内部一致性；须从 A 顶层独立核对指纹才可标为已配对设备，否则 UNPINNED，不是机构身份凭证。测试 `bad=bytes.slice(); bad[10]^=1` 验签 false，交换公钥、改 slot、重复 id、事务回滚、取消均不新增预约。

## 6. 托管头配置

以下 JS 用 `N` 生成每站实际 `_headers`（Cloudflare Pages 静态站）或 `vercel.json`。仅 bridge 允许嵌入；不要叠加平台全站 XFO、frame-ancestors、COOP same-origin 或 SPA 重写，否则 popup/握手失效。CF 同名规则合并，须测试 `!` 移除实际生效；部署选择一种配置，勿让另一个配置文件成为公共页面。

```js
const pub=['/agent-manifest.json',`/${N}.network.json`,'/links.json','/agent-mcp.json','/.well-known/nsdeploy.json','/.well-known/nsdeploy-agent.json'];
const worker='/runtime/sandbox-worker.js',wcsp="default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'";
const cf=['/*','  X-Frame-Options: DENY',"  Content-Security-Policy: frame-ancestors 'none'",'  Referrer-Policy: no-referrer','  X-Content-Type-Options: nosniff','/bridge/*','  ! X-Frame-Options','  ! Content-Security-Policy',...pub.flatMap(p=>[p,'  Access-Control-Allow-Origin: *']),worker,'  Content-Security-Policy: '+wcsp,''].join('\n');
const h=(source,o)=>({source,headers:Object.entries(o).map(([key,value])=>({key,value}))});
const vercel={headers:[
 h('/(.*)',{'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}),
 h('/((?!bridge/|runtime/sandbox-worker[.]js$).*)',{'X-Frame-Options':'DENY','Content-Security-Policy':"frame-ancestors 'none'"}),
 ...pub.map(p=>h(p,{'Access-Control-Allow-Origin':'*'})),
 h(worker,{'X-Frame-Options':'DENY','Content-Security-Policy':wcsp+"; frame-ancestors 'none'"})
]};
```

发布验头按实际响应断言，含 `/`、`/index.html`、404、worker、`/bridge/action-bridge.html` 和 6 个公开资源（无登录/跳转、正确 MIME）；bridge **不需要** CORS。若另加 CSP，D 的 connect-src 需包含所选模型及 B/A，frame-src 包含 B/A，勿给 bridge 加 frame-ancestors。默认只允许静态公开数据进入可共享读。

## 7. 自动化矩阵与发布阻断项

PowerShell 在 carerelay 根执行（假设 prepare 已写入源、S 在相邻仓）。Node exit 非零即停。先执行 build，再用 CI 单独跑 --check 检测漏提交，不能每次 CI 先覆盖旧产物。

```powershell
$S='../agentic-web-ref/skills/agentify-website/scripts'
foreach($n in 'carerelay_desk','carebenefits_oracle','careaccess_directory'){
  $p='sites/'+$n.Replace('_','-')
  node "$S/build_network.mjs" "$p/$n.hocon" --manifest "$p/agent-manifest.json"
  if($LASTEXITCODE){throw $n}
  node "$S/build_network.mjs" "$p/$n.hocon" --manifest "$p/agent-manifest.json" --check
  if($LASTEXITCODE){throw $n}
  node --test "$p/tests/*.test.mjs"
  if($LASTEXITCODE){throw $n}
}
# 各自在独立终端运行，均先设置 $S
node "$S/serve_site.mjs" sites/carerelay-desk --host 127.0.0.1 --port 8080
node "$S/serve_site.mjs" sites/carebenefits-oracle --host localhost --port 8081
node "$S/serve_site.mjs" sites/careaccess-directory --host ::1 --port 8082
# 第四终端；上线后替换为正式网络 URL 和调用 origin 重跑
node "$S/check_partner.mjs" http://localhost:8081/carebenefits_oracle --origin http://127.0.0.1:8080
node "$S/check_partner.mjs" 'http://[::1]:8082/careaccess_directory' --origin http://127.0.0.1:8080
node "$S/check_partner.mjs" http://127.0.0.1:8080/carerelay_desk --origin http://localhost:8081
```

|MVP §6|测试夹具及通过条件|
|---|---|
|1 发布|Node 三图可达、每图双 agent、manifest 与 HOCON 同名、官方 --check 零错；验证三个 HTTPS 主机、上述 headers 与独立 origin。|
|2 浏览器推理|Playwright 在新上下文按默认 Otari 配置加本人测试密钥实际跑一轮，再以 OpenRouter 跑同一任务；local 无 Key 独立成功，不能冒充真实推理。|
|3 有依据调用|脚本模型单测 + 实跑 trace 捕获 D→resource_relay 和网站读、B→case_reviewer→screen_case；PACE 两个合成样本只有年龄不同，缺认证走人工。|
|4 跨源本地执行|分别检查 B/A，拒绝前零 peer 网络包，通过后 D 读取精确 manifest/图/links 与 bridge，D 调用模型；错名不回退。测试 A 取消、旧版、正常确认和验签，非 D 仅能读。|
|5 Key 隔离|合成标记密钥仅在受控测试路由请求 Authorization；扫描 browser 请求、cookie、query、trace 及 message，不把密钥落盘；同伴路由元数据不能换掉 D 路由。|
|6 隐私|给 profile 放唯一假标记，验证 D 内可读、peer 和模型不可见；测试姓名、电话、SSN、精确金额、零宽、尾随文本、141 字、缓存 always、同意框异常均拒绝。|
|7 拒绝路径|故障夹具注入缺 agent、坏图、A→D 循环、超预算、拒绝源及 CORS 错误；坏图在模型前拒绝，所有拒绝可见且不重试。核对参考版每轮 4 次外调、同伴 1 次、24 agent、90 秒、深度 5；挂起需 UI 提示退出，不能承诺任何 fetch 都有硬超时。|

`check_partner` 不会证明真实窗口、写权限或模型可用。另跑组件单测、无障碍键盘操作、移动端弹窗、真实托管 JSON/CORS；只保留去标识测试摘要。官方正式合规验证器发布后再补跑。未执行的测试标 NOT RUN，不可标 PASS。
