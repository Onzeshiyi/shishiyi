# shishiyi

shi 的 Loon 插件与规则索引。只收录「还能用、还在维护」的仓库（2026-12-17 核实，均在近一个月内有更新）；这里只做索引和链接，不复制别人的插件文件，订阅时直接用原作者的链接，更新也跟原作者走。

## 怎么在 Loon 里用

- **插件（.lpx）**：Loon → 配置 → 插件 → 右上角 + → 粘贴插件的 raw 链接（在仓库里点开 .lpx 文件，复制 Raw 地址）。装好后在插件列表里开关，需要 MitM 的插件要先开 MitM 并信任证书。
- **规则订阅（.list / .lsr）**：Loon → 配置 → 规则 → 添加 → 添加订阅 → 粘贴链接、选策略。注意顺序：去广告规则排前面，国内直连排后面、Final 之前。
- **脚本**：一般随插件一起装；单独的脚本按仓库 README 说明配 BoxJs 使用。

## 去广告

| 仓库 | 简介 | Star | 最近更新 |
|---|---|---|---|
| [217heidai/adblockfilters](https://github.com/217heidai/adblockfilters) | 去广告合并规则，每 8 小时更新，有 Loon 专用版 | 7,960 | 2026-12-17 |
| [fmz200/wool_scripts](https://github.com/fmz200/wool_scripts) | Loon/Surge/QX 等的配置与去广告规则合集 | 6,222 | 2026-12-17 |
| [NobyDa/Script](https://github.com/NobyDa/Script) | 老牌脚本库，去广告、解锁、签到 | 8,433 | 2026-12-17 |

## 插件 / 脚本合集

| 仓库 | 简介 | Star | 最近更新 |
|---|---|---|---|
| [Moli-X/Resources](https://github.com/Moli-X/Resources) | 基于 QX/Loon/Surge 的重写、脚本、插件 | 3,470 | 2026-12-13 |
| [yichahucha/surge](https://github.com/yichahucha/surge) | 实用脚本（B站、YouTube 等净化） | 2,450 | 2026-12-16 |
| [githubdulong/Script](https://github.com/githubdulong/Script) | QX / Surge / Loon 脚本合集 | 2,016 | 2026-12-17 |
| [deezertidal/private](https://github.com/deezertidal/private) | Loon 配置、脚本、插件、规则、解锁 | 933 | 2026-12-17 |
| [chavyleung/scripts](https://github.com/chavyleung/scripts) | BoxJs 本体，脚本数据管理（很多插件依赖它） | 5,529 | 2026-12-17 |

## 分流规则

| 仓库 | 简介 | Star | 最近更新 |
|---|---|---|---|
| [blackmatrix7/ios_rule_script](https://github.com/blackmatrix7/ios_rule_script) | 分流规则大全（ChinaMax 国内直连、Telegram、AI 等），GitHub 为每日同步镜像 | 28,794 | 2026-12-17 |
| [ACL4SSR/ACL4SSR](https://github.com/ACL4SSR/ACL4SSR) | 去广告 ACL、GFWList、Clash 规则碎片 | 7,076 | 2026-12-17 |

## 工具

| 仓库 | 简介 | Star | 最近更新 |
|---|---|---|---|
| [Script-Hub-Org/Script-Hub](https://github.com/Script-Hub-Org/Script-Hub) | 脚本/模块格式转换（QX、Loon、Surge、Stash 互转） | 3,924 | 2026-12-17 |

## 已在用（备忘）

- kelee.one（可莉）的规则订阅：Telegram / TikTok / AI / LAN / CN REGION
- adrules 去广告规则订阅
- blackmatrix7 ChinaMax 普通规则版做国内直连（注意：不要用 `_Domain` 域名集版，它的匹配优先级高于普通规则，会抢在去广告前面放行广告域名）

## 本地规则备忘

- ~~`DOMAIN-SUFFIX,zijieapi.com,DIRECT`~~ — 已移进 Loon 插件末尾（排在广告 REJECT 之后）；**本地这条要删掉**（本地规则优先，会抢在插件前面放行广告子域）
- `DOMAIN-KEYWORD,reading-ad.qznovelvod.com,REJECT` — 红果短剧广告拦截


## 自用插件

- [红果短剧去广告 Loon 插件（hgdj.lpx）](Loon/hgdj.lpx) — 75 条实测规则（来自 abclq/home-dns-adblock，2026-10 抓包）；拦红果短剧/番茄/字节系广告与埋点，白名单保护正片 CDN / 图床 / 核心 API。
  - raw: https://raw.githubusercontent.com/Onzeshiyi/shishiyi/main/Loon/hgdj.lpx
  - CDN: https://fastly.jsdelivr.net/gh/Onzeshiyi/shishiyi@main/Loon/hgdj.lpx
