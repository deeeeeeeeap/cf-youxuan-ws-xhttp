<div align="center">

# EDGE ATLAS · CF 优选订阅生成器

**跑在 Cloudflare 边缘的单文件订阅工坊**
填入隧道域名与密钥，它会替你巡访优选域名、实时测速数据与社区源，
装订成一份可直接导入客户端的订阅。

[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers%20%2F%20Pages-F38020?logo=cloudflare&logoColor=white)](https://workers.cloudflare.com/)
[![Single File](https://img.shields.io/badge/部署-单文件%20·%20零依赖-2f6f4e)](./_worker.js)
[![Protocols](https://img.shields.io/badge/VLESS%20·%20Trojan%20·%20VMess-8a6d3b)](#协议与传输)
[![Transport](https://img.shields.io/badge/WS%20·%20XHTTP-906d2c)](#协议与传输)

<img src="docs/ui-desktop-light.jpg" width="900" alt="EDGE ATLAS 主界面">

</div>

---

## 这是什么

一个**订阅生成器**，不是代理服务端。

真正承载流量的代理跑在你自己的 VPS / Argo 隧道上；这个 Worker 只做一件事——
把「你的隧道域名 + UUID」和「Cloudflare 优选 IP / 优选域名」组装成节点链接，
再打包成客户端能直接吃下的订阅格式。

它**不处理 WebSocket 转发，不中转任何流量，也不存储任何数据**，全部配置都写在 URL 查询参数里。

```
你的 Argo / VPS 节点  ─┐
                       ├─►  EDGE ATLAS  ─►  一份优选过的订阅链接  ─►  Clash / v2rayN / ...
CF 优选 IP 与优选域名 ─┘
```

## 亮点

| | |
|---|---|
| **单文件零依赖** | 只有一个 `_worker.js`，无需构建、无需 KV、无需数据库，粘贴即部署 |
| **四路数据源汇总** | 原生地址 + 内置优选域名 + WeTest 实时优选 IP + 任意外部源，自动去重 |
| **外部源格式自动识别** | 纯文本 IP 列表 / CSV 测速表 / Base64 订阅（nodejs-argo、edgetunnel）三种都能吃 |
| **WS 与 XHTTP 双传输** | XHTTP 按 Xray 分享标准输出，扁平参数与 `extra` JSON 双写，兼容两派客户端内核 |
| **客户端能力如实标注** | 内核不支持 XHTTP 的客户端会被置灰并说明原因，而不是给你一份连不上的配置 |
| **Clash 配置本机直出** | mihomo 的 `xhttp-opts` 直接生成，不经过第三方订阅转换 |
| **一份杂志感的界面** | 明暗双主题、响应式，手机 / 平板 / 桌面都排得下 |

## 界面

<div align="center">

|明亮|暗色|
|:-:|:-:|
|<img src="docs/ui-desktop-light.jpg" width="420" alt="亮色主题">|<img src="docs/ui-desktop-dark.jpg" width="420" alt="暗色主题">|

<img src="docs/ui-mobile.jpg" width="300" alt="移动端界面">

</div>

## 快速部署

### 方式一：Cloudflare Pages（推荐）

1. 新建一个 Pages 项目（可以直接连接你 Fork 的这个仓库，或选「直接上传」）
2. 确保 `_worker.js` 位于**输出目录的根部**——这是 Pages 的 Functions 高级模式约定
3. 部署，访问分配的域名即可看到界面

### 方式二：Cloudflare Workers

1. 新建 Worker → 编辑代码
2. 把 [`_worker.js`](./_worker.js) 全文粘贴进去
3. 保存并部署

### 可选环境变量

| 变量 | 说明 | 默认值 |
|---|---|---|
| `scu` | 订阅转换服务地址，供 Surge / Loon / QuantumultX 等格式使用 | `https://url.v1.mk/sub` |

## 怎么用

打开首页，填两个必填项就够了：

- **隧道域名** —— 已绑定 Cloudflare 隧道（如 Argo）的域名，会作为节点的 `Host` / `SNI`
- **UUID / 密钥** —— 须与你 VPS 侧代理服务的配置完全一致

选好协议、传输层与数据源，点「装订订阅」，把生成的链接丢给客户端；
或者直接点下方的客户端图标尝试一键拉起。

订阅地址的形式是：

```
https://<你的域名>/<UUID>/sub?domain=tunnel.example.com&tp=xhttp&xhm=stream-up
```

## 工作原理

```mermaid
flowchart TD
    subgraph S[数据源]
        A[原生地址<br/>Worker 自身域名]
        B[内置优选域名<br/>16 个 + 自定义]
        C[实时优选 IP<br/>WeTest 抓取 · 三网筛选]
        D[外部源 piu<br/>IP 列表 / CSV / Base64 订阅]
    end

    S --> E[按所选协议生成节点<br/>VLESS · Trojan · VMess]
    E --> F[去重<br/>协议+地址+端口+传输]
    F --> G[节点名唯一化<br/>避免 mihomo 拒绝加载]
    G --> H[加前缀 · 截断到上限]

    H --> I[Base64 订阅]
    H --> J[Clash YAML<br/>本机直出]
    H --> K[Surge / QuantumultX]

    style S fill:#f5efe1,stroke:#906d2c
    style J fill:#e8f0e8,stroke:#2f6f4e
```

> 节点名唯一化这一步是必要的：WeTest 同一运营商同一数据中心常返回多个 IP，
> 拼出来的节点名会完全相同，而 **mihomo 遇到重复的 proxy name 会拒绝加载整份配置**。

## 优选数据源

| 数据源 | 开关 | 说明 |
|---|---|---|
| 原生地址 | `native` | Worker 自身域名，作为保底线路 |
| 优选域名 | `epd` | 内置 16 个优选域名（带宽特化 / 延迟优化 / 移动优化等），可用 `cpd` 追加自定义 |
| 优选 IP | `epi` | 从 [wetest.vip](https://www.wetest.vip/) 抓取实时优选 IP，支持 IPv4 / IPv6 与移动 / 联通 / 电信筛选 |
| 外部源 | `egi` | 由 `piu` 指定，自动识别三种格式 |

`piu` 支持的三种格式：

1. **纯文本 IP 列表** —— `1.2.3.4:443#备注`，每行一条
2. **CSV 测速表** —— 自动识别 `IP地址 / 端口 / 数据中心 / TLS` 或 `IP / 延迟 / 下载速度` 两种表头
3. **Base64 订阅** —— nodejs-argo、edgetunnel 等生成的订阅，会自动提取其中的隧道域名与路径作为模板

## 协议与传输

支持 **VLESS**、**Trojan**、**VMess** 三种协议，传输层可选 **WebSocket** 或 **XHTTP**。

<div align="center">
<img src="docs/ui-protocol-xhttp.jpg" width="860" alt="协议与传输设置">
</div>

### XHTTP 的 mode 怎么选

| mode | 上行方式 | 协议要求 | 什么时候用 |
|---|---|---|---|
| **`stream-up`**（默认） | 单条长连接流式 POST | 需 h2 / h3 | Cloudflare 上的推荐值，社区共识是只让上行走 stream |
| `packet-up` | 分包 POST 后重组 | HTTP/1.1 也能跑 | **兼容兜底**，链路异常或自建 CDN 不支持 h2 时换它 |
| `stream-one` | 单连接全双工 | 需 h2 / h3 | 开销最小，但默认带 gRPC header 伪装，CDN 常对 gRPC 限流 |
| `auto` | 交给客户端判断 | — | 在 CF + TLS 场景下通常会落到 `stream-one` |

> **XHTTP 不是改个开关就能用的。** 服务端必须已经配置了对应的 XHTTP inbound，
> 且路径与页面上填的一致；双端 Xray-core 需 ≥ v24.9.30。
> 另外走 Cloudflare 时要确认上行 path 没有被缓存规则命中。

### 关于 VMess + XHTTP

页面在选中 XHTTP 时会自动关闭并置灰 VMess。原因是 VMess 的分享链接是一段字段固定的 Base64 JSON，
里面**没有 xhttp 的位置**；Xray 的 XHTTP 分享标准只覆盖 VLESS / Trojan 的 URL 形式，
mihomo 也仅对 VLESS 开放 `xhttp`。

## 客户端支持矩阵

<div align="center">
<img src="docs/ui-clients-xhttp.jpg" width="860" alt="选中 XHTTP 时不支持的客户端会被置灰">
</div>

| 客户端 | 内核 | WS | XHTTP | 订阅来源 |
|---|---|:-:|:-:|---|
| Clash / mihomo | mihomo | ✅ | ✅ | 本机直出 YAML |
| Stash | Stash（iOS 3.6+ / macOS 4.3+） | ✅ | ✅ | 本机直出 YAML |
| Shadowrocket | Xray（2.2.66+） | ✅ | ✅ | 原始订阅 |
| v2rayN / v2rayNG / NekoRay | Xray-core | ✅ | ✅ | 原始订阅 |
| sing-box | sing-box | ✅ | ❌ | 订阅转换 |
| Surge | Surge | ✅ | ❌ | 订阅转换 |
| Loon | Loon | ✅ | ❌ | 订阅转换 |
| Quantumult X | Quantumult X | ✅ | ❌ | 订阅转换 |

打 ❌ 的四个**不是订阅格式的问题，而是内核至今没有实现 XHTTP 这个传输层**——
换任何配置格式都表达不了。sing-box 主线的
[XHTTP 提案 #4326](https://github.com/SagerNet/sing-box/pull/4326) 至今未合并，
只有第三方 `sing-box-extended` 分支支持。
所以选中 XHTTP 时这四个按钮会被置灰并拦下，而不是塞给你一份注定连不上的配置。

## URL 参数速查

订阅端点：`GET /{UUID}/sub`

| 参数 | 取值 | 默认 | 说明 |
|---|---|---|---|
| `domain` | 域名 | **必填** | 节点的 Host / SNI |
| `path` | 路径 | `/` | 传输路径 |
| `ev` | `yes` | 开 | 生成 VLESS 节点 |
| `et` | `yes` | 关 | 生成 Trojan 节点 |
| `mess` | `yes` | 关 | 生成 VMess 节点（XHTTP 下自动忽略） |
| `tp` | `ws` \| `xhttp` | `ws` | 传输层 |
| `xhm` | `stream-up` \| `packet-up` \| `stream-one` \| `auto` | `stream-up` | XHTTP 运行模式 |
| `xpb` | 如 `100-1000` | 不输出 | XHTTP 填充混淆字节数 |
| `native` | `no` | 开 | 原生地址数据源 |
| `epd` | `no` | 开 | 优选域名数据源 |
| `epi` | `no` | 开 | 实时优选 IP 数据源 |
| `egi` | `no` | 开 | 外部源 |
| `piu` | URL 或多行文本 | 内置源 | 外部优选源地址 |
| `cpd` | 逗号 / 换行分隔 | — | 追加自定义优选域名 |
| `dkby` | `yes` | 关 | 仅保留 TLS 节点，过滤明文端口 |
| `ipv4` / `ipv6` | `no` | 开 | 优选 IP 的地址族筛选 |
| `ispMobile` / `ispUnicom` / `ispTelecom` | `no` | 开 | 运营商筛选 |
| `limit` | 整数 | `0`（不限） | 节点数量上限 |
| `name` | 字符串（≤32） | — | 节点名前缀，同时作为订阅文件名 |
| `target` | `clash` \| `surge` \| `quanx` | Base64 | 输出格式 |

响应头会带上 `Profile-Update-Interval: 24` 与 `X-Node-Count`，客户端可据此显示节点数与自动更新周期。

另有一个调试端点，用于测试某个优选源能否正常解析：

```
GET /test-optimize-api?url=<优选源地址>&port=443&timeout=3000
```

## 注意事项

- **`/test-optimize-api` 是无鉴权的开放端点**，且响应带 `Access-Control-Allow-Origin: *`。
  任何人都能借你的 Worker 去抓取任意 URL。它碰不到你的内网，但会消耗你的免费额度——
  如果部署在公网且不需要这个功能，建议自行删除或加上访问校验。
- 数据源抓取失败时是**静默降级**的。若最终一个节点都没拿到，订阅里会出现一个名为
  「所有节点获取失败」的占位节点，看到它说明所有数据源都没取到东西。
- 优选 IP 依赖 wetest.vip 的页面结构，对方改版可能导致该数据源失效。

## 致谢

本项目基于 [byJoey/yx-auto](https://github.com/byJoey/yx-auto) 二次开发，感谢原作者。

优选域名与 IP 数据来自各优选源维护者与 [wetest.vip](https://www.wetest.vip/)。

XHTTP 的实现细节参考了 Xray-core 的
[XHTTP: Beyond REALITY](https://github.com/XTLS/Xray-core/discussions/4113) 与
[分享链接标准](https://github.com/XTLS/Xray-core/discussions/716)。

---

<div align="center">
<sub>本项目仅供学习与研究网络技术之用，请遵守所在地区的法律法规。</sub>
</div>
