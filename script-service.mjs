import { maxVideoDuration } from './studio-shared.js';
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
export function buildScriptMessages(body) {
  if (typeof body.videoModel !== 'string' || !body.videoModel.trim() || body.videoModel.length > 120) fail('请输入目标视频模型。');
  const max = maxVideoDuration(body.videoModel);
  if (!Number.isInteger(body.duration) || body.duration < 5 || body.duration > max) fail(`目标视频时长必须为 5–${max} 秒的整数。`);
  if (!Array.isArray(body.messages) || !body.messages.length || body.messages.length > 40) fail('每次讨论最多 20 轮，请开启新讨论。');
  let length = 0;
  const messages = body.messages.map((item, i) => {
    if (!item || item.role !== (i % 2 === 0 ? 'user' : 'assistant') || typeof item.content !== 'string' || !item.content.trim() || item.content.length > 20000) fail('讨论消息格式不正确或内容过长。');
    length += item.content.length;
    return { role: item.role, content: item.content };
  });
  if (messages.at(-1).role !== 'user' || length > 120000) fail('讨论内容过长或缺少本轮要求，请开启新讨论。');
  return [{ role: 'system', content: `你是专业视频导演和分镜编剧。根据用户画面描述以及多轮讨论，生成可直接执行的中文视频脚本。
当前目标视频模型：${body.videoModel}，单段最大时长 ${max} 秒。本次脚本总时长必须恰好 ${body.duration} 秒。当前配置优先于历史讨论中的时长。不要擅自拆成多个超长视频。
合理拆分镜头，每个镜头给出具体景别与构图、主体动作与环境光线、运镜方向速度与起止、旁白/对白/环境音、转场。保持主体模板的身份、服装与视觉风格一致，将引用的模板细节完整融入脚本，确保动作和台词能在镜头时间内完成。
用户后续可以讨论、提问或修改；reply 回答本轮问题并说明修改，shots 始终返回当前完整脚本（未修改则保持原稿）。
只返回 JSON，不要代码围栏。格式：{"reply":"本轮说明","title":"标题","style":"统一视觉风格与主体设定（包含引用模板的具体特征）","shots":[{"duration":5,"scene":"景别、构图、场景和动作","camera":"运镜","audio":"声音和台词，无则写无","transition":"转场"}]}。
shots 非空，各 duration 是正整数，总和恰好 ${body.duration}。脚本总文字尽量控制在 6000 字以内。` }, ...messages];
}
export function parseScriptResponse(content, duration) {
  let result;
  try { result = JSON.parse(content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')); }
  catch { fail('脚本模型未返回有效的分镜格式，请重试本轮。', 502); }
  const validText = (value) => typeof value === 'string' && value.trim().length > 0 && value.length <= 10000;
  if (!result || !['reply', 'title', 'style'].every((key) => validText(result[key])) || !Array.isArray(result.shots) || !result.shots.length || result.shots.length > duration) fail('脚本缺少完整的分镜内容，请重试本轮。', 502);
  let elapsed = 0;
  const shots = result.shots.map((shot) => {
    if (!shot || !Number.isInteger(shot.duration) || shot.duration <= 0 || !['scene', 'camera', 'audio', 'transition'].every((key) => validText(shot[key]))) fail('镜头时长或内容无效，请重试本轮。', 502);
    const start = elapsed;
    elapsed += shot.duration;
    return { start, end: elapsed, duration: shot.duration, scene: shot.scene, camera: shot.camera, audio: shot.audio, transition: shot.transition };
  });
  if (elapsed !== duration) fail(`模型生成了 ${elapsed} 秒的脚本，与要求的 ${duration} 秒不符，请重试本轮。`, 502);
  const prompt = `${result.title}\n总时长：${duration} 秒\n统一风格与主体：${result.style}\n\n` + shots.map((shot, i) => `镜头 ${i + 1}（${shot.start}–${shot.end} 秒）\n画面：${shot.scene}\n运镜：${shot.camera}\n声音：${shot.audio}\n转场：${shot.transition}`).join('\n\n');
  if (prompt.length > 10000) fail('脚本超过视频描述长度限制，请精简要求后重试。', 502);
  return { reply: result.reply, title: result.title, style: result.style, shots, prompt };
}
