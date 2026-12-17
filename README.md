# shishiyi

shi 的 Loon 插件与规则索引。只收录「还能用、还在维护」的仓库；这里只做索引和链接，不复制别人的插件文件，订阅时直接用原作者的链接，更新也跟原作者走。

> 审计备注（2026-12-17）：下表「最近推送」为仓库实际代码推送时间（pushed_at），不是 star/fork 活动时间；超过半年没推送的条目已删除。仓库是公开的，订阅链接、auth-key、密码、secret 绝不写进这里。

## 怎么在 Loon 里用

- **插件（.lpx）**：Loon → 配置 → 插件 → 右上角 + → 粘贴插件的 raw 链接（在仓库里点开 .lpx 文件，复制 Raw 地址）。装好后在插件列表里开关，需要 MitM 的插件要先开 MitM 并信任证书。
- **规则订阅（.list / .lsr）**：Loon → 配置 → 规则 → 添加 → 添加订阅 → 粘贴链接、选策略。注意顺序：去广告规则排前面，国内直连排后面、Final 之前。
- **脚本**：一般随插件一起装；单独的脚本按仓库 README 说明配 BoxJs 使用。
- **注意**：不要用 `_Domain` 结尾的域名集版规则做直连，它的匹配优先级高于普通规则，会抢在去广告前面放行广告域名（2026-12-17 实测踩坑）。

## 去广告

| 仓库 | 用途 / 适用场景 | 注意 | Star | 最近推送 |
|---|---|---|---|---|
| [217heidai/adblockfilters](https://github.com/217heidai/adblockfilters) | 去广告合并规则，每 8 小时更新，有 Loon 专用版；适合做主力去广告订阅 | 规则量大，和 adrules 二选一或注意重复拦截误伤 | 7,960 | 2026-12-17 |
| [fmz200/wool_scripts](https://github.com/fmz200/wool_scripts) | Loon/Surge/QX 等的配置与去广告规则合集；找单个 App 去广告插件时翻 | 合集类，按需取单个插件，别整包套用别人的配置 | 6,222 | 2026-12-17 |
| [NobyDa/Script](https://github.com/NobyDa/Script) | 老牌脚本库，去广告、解锁、签到 | 2026-08 后未再推送，观察中；单个脚本失效先怀疑它 | 8,433 | 2026-08-12 |

## 插件 / 脚本合集

| 仓库 | 用途 / 适用场景 | 注意 | Star | 最近推送 |
|---|---|---|---|---|
| [Moli-X/Resources](https://github.com/Moli-X/Resources) | 基于 QX/Loon/Surge 的重写、脚本、插件 | 合集类，按需取单个；重写类插件多需 MitM | 3,470 | 2026-12-17 |
| [githubdulong/Script](https://github.com/githubdulong/Script) | QX / Surge / Loon 脚本合集 | 同上，按需取单个 | 2,022 | 2026-12-17 |
| [deezertidal/private](https://github.com/deezertidal/private) | Loon 配置、脚本、插件、规则、解锁 | 内容杂，装插件前看清它拦/改什么 | 934 | 2026-12-17 |
| [chavyleung/scripts](https://github.com/chavyleung/scripts) | BoxJs 本体，脚本数据管理；很多签到/解锁插件依赖它存数据 | 只在用需要 BoxJs 的插件时装 | 5,529 | 2026-12-16 |

## 分流规则

| 仓库 | 用途 / 适用场景 | 注意 | Star | 最近推送 |
|---|---|---|---|---|
| [blackmatrix7/ios_rule_script](https://github.com/blackmatrix7/ios_rule_script) | 分流规则大全（ChinaMax 国内直连、Telegram、AI 等）；shi 在用 ChinaMax 普通规则版 | GitHub 仓库已归档、为同步镜像，最后推送 2026-10-27；规则目前可用，长期看要留意替代源。只用 `ChinaMax.list` 普通版，不要 `_Domain` 域名集版 | 28,794 | 2026-10-27 |
| [ACL4SSR/ACL4SSR](https://github.com/ACL4SSR/ACL4SSR) | 去广告 ACL、GFWList、Clash 规则碎片 | 偏 Clash 生态，Loon 里用前确认格式 | 7,078 | 2026-12-11 |

## 工具

| 仓库 | 用途 / 适用场景 | 注意 | Star | 最近推送 |
|---|---|---|---|---|
| [Script-Hub-Org/Script-Hub](https://github.com/Script-Hub-Org/Script-Hub) | 脚本/模块格式转换（QX、Loon、Surge、Stash 互转）；只有 QX 版插件时转 Loon 用 | 转换后规则顺序/策略名要自己核对 | 3,924 | 2026-12-03 |

## 已在用（备忘）

- kelee.one（可莉）的规则订阅：Telegram / TikTok / AI / LAN / CN REGION
- adrules 去广告规则订阅（排在国内直连前面）
- blackmatrix7 ChinaMax 普通规则版 `ChinaMax.list` 做国内直连，DIRECT，排在 adrules 等订阅之后、Final 之前

## 本地规则备忘

- ~~`DOMAIN-SUFFIX,zijieapi.com,DIRECT`~~ — 已移进下面红果插件末尾（排在广告 REJECT 之后）；**本地这条要删掉**（本地规则优先，会抢在插件前面放行广告子域）
- `DOMAIN-KEYWORD,reading-ad.qznovelvod.com,REJECT` — 红果广告视频拦截，和插件重叠，留着当保险无妨

## 自用插件

- [红果短剧去广告 Loon 插件（hgdj.lpx）](Loon/hgdj.lpx) — 70 条规则（69 REJECT + 1 DIRECT），来自 abclq/home-dns-adblock 2026-10 实机抓包；拦红果短剧/番茄/字节系广告计费、广告位调度、广告视频与埋点，末尾字节接口直连。不拦正片 `*-reading-video`、正片签名 `-novel-sign`。
  - raw: https://raw.githubusercontent.com/Onzeshiyi/shishiyi/main/Loon/hgdj.lpx
  - CDN: https://fastly.jsdelivr.net/gh/Onzeshiyi/shishiyi@main/Loon/hgdj.lpx
  - 注意：装了插件就删本地 `zijieapi.com DIRECT`（见上）；插件含友盟/小米/小红书等第三方埋点拦截，范围比红果本身宽，某个 App 异常时先关插件排查。
