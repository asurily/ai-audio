---
name: yingke
description: 使用映刻（yingke CLI）查询模型、生成和复核分镜、用文字或参考素材生成视频、跟踪任务和下载成片。适用于映刻工作台、Seedance、HappyWan 或 MiniMax H3 视频任务。
---

# 映刻视频创作

通过终端调用 `yingke`，参数以 `yingke --help` 为准。使用 `--json` 获取单个 JSON 对象。默认连接本机项目 .env 指定的端口（未设置时为 3002），远程服务使用用户指定的 `YINGKE_URL`。在项目根目录也可以运行 `node cli/index.mjs`。

- 先运行 `yingke models --json`，从 `items` 内选择 `configured: true` 的服务商，按 `models[].type` 区分 video 和 script。传递 `models[].id`，同名模型可能来自不同服务商。用户指定的模型不可用时说明情况，避免擅自切换计费渠道。
- 登录失效时请用户在自己的终端运行 `yingke login`。不要索取密码、读取会话文件或输出密钥。
- 生成、AI 复核和提交视频可能计费。按用户授权执行，只要求写提示词或脚本时不提交视频。只上传用户为本次任务提供或指定的素材。

## 常用流程

按任务选用命令，示例中的模型 ID 需与当前服务的模型列表匹配。脚本文件使用新的路径，避免覆盖已有内容。

```bash
yingke script create --prompt "清晨海面，帆船驶过" --model deepseek-v4.1-flash --video-model Doubao-Seedance-2.5 --duration 10 --json > draft.json
yingke script review draft.json --json
yingke video create --script draft.json --ratio 16:9 --json
```

脚本结果含自检 `review`。AI 复核会额外调用文本模型。`--script` 使用文件中的 `prompt`、`videoModel` 和 `duration`，只改 shots 不会更新 prompt。直接生成可跳过脚本步骤。首帧传 `--image`，参考图传可重复的 `--reference-image`，两种模式互斥。

```bash
yingke video create --model Doubao-Seedance-2.5 --prompt "固定机位，帆船向右驶出画面" --duration 5 --image frame.jpg --json
yingke video wait "$id" --timeout 1800 --json
yingke video download "$id" -o ./result.mp4 --json
```

将创建返回的 `id` 用作后续任务 ID。提交后若响应丢失，先用 `yingke video list --json` 核对共享记录，避免重复扣费。超时不取消任务，用原 ID 继续 wait 或 status。退出码 1 表示命令出错，读取 stderr。退出码 2 表示任务失败或取消，读取 stdout 中的 status 和 error。仅在完成后下载，向用户报告任务 ID、实际文件路径及未完成事项。
