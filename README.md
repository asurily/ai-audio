# 映刻 · AI 视频创作

一个 AI 视频创作应用：填写画面描述、选择模型和比例，提交后自动查询异步任务，完成后可预览及下载视频。无需安装依赖，要求 Node.js 22 或更新版本。

## 启动

```bash
cp .env.example .env
```

在 `.env` 中填写申请到的 `VIDEO_API_KEY`，然后运行：

```bash
npm run dev
```

按示例配置打开 <http://localhost:3000>，未设置 PORT 时使用 3002。生产环境可用 `npm start`。模型服务商管理页位于 `/providers`。可新增和编辑服务商名称、服务地址、接口协议与 API Key，再在对应服务商下添加视频或脚本模型，填写上游模型 ID 和显示名称。视频生成与脚本生成按服务商列出已保存的模型。AIT 默认读取环境配置，可在页面更新密钥。接入千问 HappyWan 时，在「千问 AI 平台」填写 API Key，服务地址预设为 `https://maas.qianwenaiapi.com`。生成页可选标准版或 Prime 优速版。页面配置保存在服务端 `.data/providers.json`，读取配置时仅返回地址和配置状态。

任务管理页位于 <http://localhost:3000/admin>。任务记录保存在 `.data/video-tasks.json`，管理页每 20 秒刷新未完成任务的状态。

HappyWan 支持文生视频、首尾帧、参考生成、编辑和延长。参考视频通过公网或临时 OSS 地址提交。编辑使用自适应比例和智能时长，延长仅接受参考视频。任务和下载链接有效期为 24 小时，请在有效期内保存成片。[创建任务](https://platform.qianwenai.com/docs/api-reference/video-generation/happywan-video/create-task) · [查询结果](https://platform.qianwenai.com/docs/api-reference/video-generation/happywan-video/query-result)

选择 HappyWan 标准版或 Prime 后，可在「生成素材」中直接添加最多 50 张参考图。支持分批选择本地图片，也可每行粘贴一个公网或临时 OSS 地址。两种来源合计计数，提交顺序为本地选图顺序、链接行序。自动模式下，添加参考图后会按参考素材生成，不能同时使用首尾帧。若要同时添加视频或音频，请选择「参考素材生成」。

本地图片每张最多 30 MB。工作台单次请求上限为 1.6 亿字符，包含所有素材的 Base64 编码和提示词。总大小超限时，可压缩图片或将部分本地图片改为链接。

## 登录与人员管理

工作台从 `/login` 登录，初始管理员账号为 `admin`。在账号菜单或侧栏进入「人员管理」可创建账号、分配角色和重设密码。普通用户可以使用视频生成、脚本生成和共享的任务管理页，管理员还可以管理服务商和人员。

账号与密码摘要保存在 `.data/accounts.json`。每次登录的会话最多持续 12 小时，退出登录、重设密码或重启服务后需重新登录。

## MiniMax 官方视频接口

在「模型服务商」为「MiniMax 开放平台」配置 API Key，也可使用环境变量 `MINIMAX_API_KEY`。视频生成页和脚本目标模型按服务商分组。官方直连提供 H3、Highspeed、Lite 和 Max，可提交文本、首尾帧或参考素材，完成后在工作台预览和下载。H3 支持 768P 和 2K，其余三款支持 480P 和 768P。参考素材可上传文件或填写公网地址、MiniMax 文件 ID。服务端按原服务商查询任务。[创建任务](https://platform.minimax.cn/docs/api-reference/video-generation-v2-create) · [查询任务](https://platform.minimax.cn/docs/api-reference/video-generation-v2-query)

## 当前设置

- 可选模型：`Doubao-Seedance-2.5`、`Doubao-Seedance-2.0`、`Doubao-Seedance-2.0-fast`、`Doubao-Seedance-2.0-mini`、`MiniMax-H3`、`MiniMax-H3-Max`，也可以填写其他已开通的模型 ID。
- 支持比例：`16:9`、`9:16`、`1:1`、`4:3`、`3:4`。实际支持范围以模型接口为准。
- `Doubao-Seedance-2.5` 可按 1 秒步长选择 5–30 秒，HappyWan 支持 2–45 秒或智能时长，其他模型可按 1 秒步长选择 5–15 秒；切换模型时页面会自动调整时长上限。
- MiniMax 模型可选择分辨率：`MiniMax-H3` 仅 `2K`，`MiniMax-H3-Max` 支持 `768P` / `480P`。
- `Doubao-Seedance-2.5` 可选择 `480p`、`720p`、`1080p` 分辨率，页面默认选择 `720p`。
- `MiniMax-H3` 与 `MiniMax-H3-Max` 支持上传首帧 / 尾帧图片（图生视频，比例自动跟随图片）；`MiniMax-H3` 额外支持参考图片（最多 5 张）、参考视频与参考音频（多模态参考生视频）。
- `Doubao-Seedance-2.5` 支持多模态参考素材：最多 30 张参考图片、10 段参考视频、10 段参考音频，比例使用显式值（如 16:9）。
- 本地文件以 base64 方式随任务提交。MiniMax 首尾帧与参考素材不能混用，且参考不能只输入音频。
- 音频可独立选择是否生成，视频不添加水印。
- 可开启画面字幕，并填写指定字幕；留空时会要求模型根据旁白生成中文字幕。字幕通过提示词交给视频模型生成，效果取决于模型的文字渲染能力。
- 可在浏览器中保存主体模板，通过 `@模板名` 在画面描述中引用。生成时会自动展开固定形象描述，并要求模型在所有镜头中保持主体特征一致。
- 首次提交后快速查询一次任务状态，之后每 60 秒查询一次；刷新页面后会继续查询当前任务。上游若未返回失败原因，页面会显示任务 ID 供排查。
## yingke 命令行与 Codex

在项目根目录执行一次以下命令。全局链接跟随当前 Node.js 安装，修改源码后直接生效。也可以用 `node cli/index.mjs` 替代 `yingke`。

```bash
npm link --offline --ignore-scripts --no-audit --no-fund
mkdir -p "${CODEX_HOME:-$HOME/.codex}/skills"
ln -s "$PWD/skills/yingke" "${CODEX_HOME:-$HOME/.codex}/skills/yingke"
```

工作台需保持运行。CLI 按 `--url`、环境变量 `YINGKE_URL`、本项目 .env 的 PORT 选择服务，未设置时连接 localhost:3002。若启动服务时临时改了端口，请设置 `YINGKE_URL`。远程服务需要 HTTPS。CLI 只取项目配置中的端口，不加载模型密钥到环境变量。

```bash
yingke login
yingke models --json
yingke --help
```

登录密码在终端隐藏输入。自动化可将密码通过管道传给 `yingke login --username 用户名 --password-stdin`。会话按服务地址保存在 `~/.yingke/`，文件权限为 0600，最长有效 12 小时。服务重启或会话过期后需重新登录，退出使用 `yingke logout`。在新 Codex 会话中可输入「用 $yingke 列出可用模型」。

### 生成和下载

以下命令会使用已配置的模型，生成和 AI 复核可能产生费用。请按 `models` 中 configured 为 true 的服务商选择模型 id。省略模型时使用列表中首个已配置的对应模型。

```bash
yingke script create --prompt "海面日出，帆船缓慢驶过" --duration 10 --json > draft.json
yingke script review draft.json --json
yingke video create --script draft.json --ratio 16:9 --json
```

直接生成视频也可以使用以下命令。去掉 `--image` 即为文生视频。参考素材使用可重复的 `--reference-image`、`--reference-video`、`--reference-audio`，不能与首尾帧混用。CLI 不读取浏览器中的主体模板，请写出完整描述。

```bash
yingke video create --model Doubao-Seedance-2.5 --image ./frame.jpg --prompt "镜头缓慢推近" --duration 5 --json
yingke video list
id=替换为创建结果中的id
yingke video status "$id"
yingke video wait "$id" --interval 60 --timeout 1800 && yingke video download "$id" -o ./output.mp4
```

等待超时只结束本地轮询，保留原任务 ID 即可继续。提交后连接中断时先核对共享任务列表，避免重复计费。下载不会覆盖已有文件。所有命令支持 `--json`，退出码 0 表示命令成功（提交成功仍需等待成片），1 表示命令错误（stderr），2 表示任务失败或取消（stdout）。

## 脚本生成

在「模型服务商」编辑 DeepSeek 并填写官方 API Key，也可通过环境变量 `DEEPSEEK_API_KEY` 配置。脚本页可选择 DeepSeek Flash 或 V4 Pro，用于分镜生成和 AI 复核。

左侧「脚本生成」入口位于 `/scripts`。输入视频画面描述，选择脚本模型（`deepseek-v4.1-flash`、`qwen3.8-flash`、`doubao-seed-2.1-turbo`）和目标视频模型，生成包含画面构图、运镜、声音与转场的分镜脚本。

- 与视频生成共用模型列表、时长上限和主体模板：Seedance 2.5 最长 30 秒，HappyWan 最长 45 秒，其他模型最长 15 秒。默认使用最大时长，也可指定更短时长。服务端校验分镜时长总和。
- 点击模板或输入 `@模板名` 引用当前浏览器保存的主体描述。模板按站点来源隔离，需使用相同域名和端口。
- 支持最多 20 轮讨论，切换模型或时长后，下一轮会按新设置重写完整脚本。失败保留输入和上一版结果。当前讨论及草稿保存在当前标签页的 sessionStorage，刷新可恢复。每轮成功生成的脚本会按账号存入服务端历史。点击「历史记录」可回填原始输入、讨论、模型设置和分镜，重新生成该轮或继续讨论，也可单独删除记录。
- 可复制完整脚本，或点击「用于视频生成」回填生成描述、目标模型和时长；不会自动提交视频任务。
- 复用 `VIDEO_API_BASE_URL` 和 `VIDEO_API_KEY`，经服务端调用兼容 OpenAI 格式的 `/v1/chat/completions`。上游服务需要开通对应文本模型，Key 不会发给浏览器。

运行 `npm test` 验证脚本接口、模型时长、模板展开、多轮消息及原有视频功能。

### 脚本自检与声音分层

新脚本将 `speech`（说话者和实际朗读原文）与 `audio`（环境音、音效、音乐）分开。生成提示要求台词只出现一次、跨镜头旁白只写未读出的部分，并在交付前自检。

- 每次生成或恢复脚本后自动检查同镜头 / 跨镜头重复台词、近似重复、台词在多个字段出现、台词时长（每秒约 5 字的粗略阈值）。结果给出原文、镜头链接和修正建议。连续环境音不会按重复台词处理。
- 点击「AI 复核」使用当前选择的脚本模型检查语义重复、声音指令冲突和镜头连续性，额外调用一次文本模型。失败保留原脚本与已有检查结果。
- 点击「按自检修正脚本」会在当前讨论中提交修改要求，保持原稿模型和总时长；新稿重新检查，不继承旧稿的 AI 复核结论。
- 旧脚本仍能读取并提取明确标注的台词，但会显示声音字段尚未分离的提示，避免将检查不完整显示为通过。
- 自检针对脚本文本，不分析实际生成的视频音轨，也无法保证视频模型一定遵循声音指令。
