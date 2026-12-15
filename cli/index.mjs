#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { client } from './client.mjs';
import { models } from './commands/models.mjs';
import { scriptCommand } from './commands/script.mjs';
import { videoCommand } from './commands/video.mjs';

const help = `映刻 · yingke <命令> [--json] [--url 服务根地址]
  login [--username 用户名] [--password-stdin]    登录并保存会话
  logout                                      退出登录
  models                                      查询模型与配置状态
  script create --prompt 描述 [--model 脚本ID] [--video-model 视频ID] [--duration 秒]
  script review 脚本.json [--model 脚本ID]      调用模型复核分镜
  video create --prompt 描述 | --script 脚本.json
    [--model 视频ID] [--duration 秒] [--ratio 16:9] [--resolution 720p]
    [--image 首帧] [--last-image 尾帧] [--no-audio] [--subtitle 字幕]
    [--reference-image 图片] [--reference-video 视频] [--reference-audio 音频]
    [--task-type auto|reference|edit|extend]     HappyWan 专用
  video list [--refresh]                       共享任务列表
  video status 任务ID
  video wait 任务ID [--interval 60] [--timeout 1800]  单位为秒
  video download 任务ID [-o 文件.mp4]           默认 video-任务ID.mp4，不覆盖
参考素材可重复传入。默认使用首个已配置的对应模型，脚本默认 15 秒，视频默认 5 秒。
地址按 --url、YINGKE_URL、本项目 .env 的 PORT 依次选择，未配置时使用 localhost:3002。`;

const commands = {
  login: 'username password-stdin', logout: '', models: '',
  'script create': 'prompt model video-model duration', 'script review': 'model',
  'video create': 'prompt model duration ratio resolution image last-image no-audio subtitle reference-image reference-video reference-audio task-type script',
  'video list': 'refresh', 'video status': '', 'video wait': 'interval timeout', 'video download': 'output',
};
const options = { json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, url: { type: 'string' } };
for (const key of Object.values(commands).join(' ').split(' ').filter(Boolean)) {
  options[key] = { type: ['password-stdin', 'refresh', 'no-audio'].includes(key) ? 'boolean' : 'string',
    multiple: key.startsWith('reference-'), ...(key === 'output' && { short: 'o' }) };
}

async function run(args) {
  const { values, positionals, tokens } = parseArgs({ args, options, allowPositionals: true, tokens: true });
  if (values.help || !args.length || positionals[0] === 'help') return { help };
  const [group, action, file] = positionals;
  const nested = ['video', 'script'].includes(group);
  const command = nested ? group + ' ' + action : group;
  if (!Object.hasOwn(commands, command)) throw new Error('未知命令，请运行 yingke --help。');
  const needsFile = ['script review', 'video status', 'video wait', 'video download'].includes(command);
  if (positionals.length !== (nested ? 2 : 1) + Number(needsFile)) throw new Error('参数数量错误，请运行 yingke --help。');
  const allowed = new Set(['json', 'url', ...commands[command].split(' ')]);
  for (const token of tokens.filter(t => t.kind === 'option')) {
    if (!allowed.has(token.name)) throw new Error('不支持或重复的参数 --' + token.name);
    if (!options[token.name].multiple) allowed.delete(token.name);
  }
  const api = client(values.url);
  if (group === 'login') return api.login(values);
  if (group === 'logout') return api.logout();
  if (group === 'models') return models(api);
  if (group === 'script') return scriptCommand(api, action, values, file);
  return videoCommand(api, action, values, file);
}

const args = process.argv.slice(2);
const json = args.includes('--json');
try {
  const result = await run(args);
  console.log(json ? JSON.stringify(result) : result.help ?? JSON.stringify(result, null, 2));
  if (['failed', 'error', 'cancelled', 'canceled'].includes(result.status)) process.exitCode = 2;
} catch (error) {
  console.error(json ? JSON.stringify({ error: error.message }) : '映刻：' + error.message);
  process.exitCode = 1;
}
